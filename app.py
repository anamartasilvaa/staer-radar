"""
Fase 2 - Servidor web (Flask) com API REST e mapa interativo.

    python app.py                              # coletor + servidor em http://0.0.0.0:5000
    python app.py --url http://.../aircraft.json
    python app.py --no-collector               # só o servidor (coletor a correr à parte)

API:
    GET /api/aircraft            aeronaves atuais (com filtros, ver abaixo)
                                 ?src=prof (recetor local, por omissão) | src=rede (rede ADS-B mundial)
    GET /api/fontes              fontes de dados disponíveis e o seu estado
    GET /api/aircraft/<hex>      detalhe de uma aeronave
    GET /api/track/<hex>         trajeto (histórico de posições)
    GET /api/replay              posições gravadas: ?minutes=N (últimos N minutos) ou ?from=&to= (epoch, s)
    GET /api/replay/gravacoes    períodos em que há posições gravadas
    GET /api/espacos             limites oficiais do espaço aéreo (openAIP), para o filtro e o mapa
    GET /api/airports            aeroportos de origem/destino conhecidos agora
    GET /api/coverage            análise de cobertura (alcance por azimute)
    GET /api/antena              alcance medido por direção, sombras e recordes da antena
    GET /api/antena/voo/<hex>    voo gravado que passa pelo instante ?ts= (epoch, s)
    GET /api/stats               estatísticas globais
    GET /api/status              estado do coletor
    GET /data/aircraft.json      proxy no formato dump1090 (dados da BD local)

Filtros de /api/aircraft (query string):
    q=texto         hex, callsign ou matrícula
    dest=LPPR       destino (ICAO ou IATA)     origin=LIS   origem (ICAO ou IATA)
    alt_min, alt_max (ft)   radius_km (distância ao recetor)   country=Portugal
    espaco=<id>     dentro de um espaço aéreo (ids em /api/espacos), espaco=controlado (CTR, TMA e CTA)
                    ou espaco=tipo:4 (todos os de um tipo)
    hide_ground=1   only_pos=1   emergency=1   max_age=60 (s)
"""
import argparse
import collections
import gzip
import os
import logging
import threading
import time

from flask import Flask, abort, jsonify, make_response, render_template, request, send_from_directory

import analysis
import antena
import config
import db
import espaco_aereo
import fontes
import geo
import paises
from collector import Collector

app = Flask(__name__, static_folder="static", template_folder="templates")
app.config["TEMPLATES_AUTO_RELOAD"] = True   # alterações ao index.html entram sem reiniciar
app.jinja_env.auto_reload = True
collector = None

SELECT = """
SELECT l.*, a.registration, a.icao_type, a.type_name, a.manufacturer, a.owner,
       a.country, a.photo_url, a.first_seen,
       r.airline, r.origin_icao, r.origin_iata, r.origin_name, r.origin_city,
       r.origin_lat, r.origin_lon, r.dest_icao, r.dest_iata, r.dest_name, r.dest_city,
       r.dest_lat, r.dest_lon
FROM latest l
LEFT JOIN aircraft a ON a.hex = l.hex
LEFT JOIN routes r   ON r.callsign = l.flight
"""


def to_dict(r, now):
    rx = config.RECEIVER
    has_pos = r["lat"] is not None and r["pos_ts"] and now - r["pos_ts"] <= config.MAX_POS_AGE
    d = {
        "hex": r["hex"], "flight": r["flight"], "squawk": r["squawk"],
        "alt": r["alt"], "gs": r["gs"], "track": r["track"], "vrate": r["vrate"],
        "on_ground": bool(r["on_ground"]), "rssi": r["rssi"], "messages": r["messages"],
        "seen": round(now - r["ts"], 1),
        "pos_age": round(now - r["pos_ts"], 1) if has_pos else None,   # idade da posição (s)
        "lat": r["lat"] if has_pos else None, "lon": r["lon"] if has_pos else None,
        "dist_km": round(geo.haversine_km(rx["lat"], rx["lon"], r["lat"], r["lon"]), 1) if has_pos else None,
        "registration": r["registration"], "icao_type": r["icao_type"], "type_name": r["type_name"],
        "manufacturer": r["manufacturer"], "owner": r["owner"], "country": paises.em_portugues(r["country"]),
        "photo_url": r["photo_url"], "airline": r["airline"],
        "origin": {"icao": r["origin_icao"], "iata": r["origin_iata"], "name": r["origin_name"],
                   "city": r["origin_city"], "lat": r["origin_lat"], "lon": r["origin_lon"]}
        if r["origin_icao"] else None,
        "dest": {"icao": r["dest_icao"], "iata": r["dest_iata"], "name": r["dest_name"],
                 "city": r["dest_city"], "lat": r["dest_lat"], "lon": r["dest_lon"]}
        if r["dest_icao"] else None,
    }
    d["emergency"] = geo.SQUAWK_EMERGENCY.get(r["squawk"] or "")
    return d


def _f(name, cast=float):
    v = request.args.get(name)
    try:
        return cast(v) if v not in (None, "") else None
    except ValueError:
        return None


def _match_airport(ap, code):
    return ap and code in ((ap.get("icao") or "").upper(), (ap.get("iata") or "").upper())


@app.after_request
def cors(resp):
    """Permite que outras apps (ex.: a app móvel em modo web) leiam a API."""
    resp.headers["Access-Control-Allow-Origin"] = "*"
    # as listas grandes vão comprimidas (cerca de 8 vezes mais pequenas)
    if (not resp.direct_passthrough and resp.mimetype == "application/json" and "Content-Encoding" not in resp.headers
            and "gzip" in request.headers.get("Accept-Encoding", "") and (resp.content_length or 0) > 5000):
        resp.set_data(gzip.compress(resp.get_data(), 4))
        resp.headers["Content-Encoding"] = "gzip"
        resp.headers["Vary"] = "Accept-Encoding"
    return resp


@app.get("/api/aircraft")
def api_aircraft():
    now = time.time()
    src = _src()
    if src == "rede":
        enr = collector.enricher if collector else None
        if request.args.get("mundo") == "1":          # mapa afastado: o mundo inteiro
            total, count, res = fontes.mundo_lista(_filtro())
        else:                                         # mapa perto: ao vivo à volta do centro do mapa
            est = fontes.atualizar(enr, _f("lat"), _f("lon"))
            total, res = len(est["lista"]), [dict(a) for a in est["lista"]]
        sel = (request.args.get("sel") or "").lower()
        # o avião escolhido vem sempre, mesmo que tenha saído da zona que se está a ver
        if sel and not any(a["hex"] == sel and a["pos_age"] is not None and a["pos_age"] < 60 for a in res):
            d = fontes.aviao(sel, enr)
            if d:
                res = [a for a in res if a["hex"] != sel] + [dict(d, escolhido=True)]
    else:
        max_age = _f("max_age") or config.MAX_SEEN
        rows = db.get_conn().execute(SELECT + " WHERE l.ts >= ?", (now - max_age,)).fetchall()
        res = [dict(to_dict(r, now), source="prof") for r in rows]
        total = len(rows)

    total_pos = sum(a["lat"] is not None for a in res)     # antes dos filtros (o site explica o mapa vazio)
    keep = _filtro()
    res = [a for a in res if keep(a) or a.get("escolhido")]
    res.sort(key=lambda a: (a["dist_km"] is None, a["dist_km"] or 0))
    espaco_aereo.juntar(res)                               # em que espaços aéreos está cada um
    out = {"now": now, "total": total, "count": len(res), "source": src,
           "receiver": config.RECEIVER, "aircraft": res, "total_pos": total_pos}
    if collector:
        st = collector.stats
        out["coletor"] = {"last_ok": st["last_ok"], "erro": bool(st["last_error"])}
    if src == "rede":
        out["provider"] = fontes.estado()
        if request.args.get("mundo") == "1":
            out["count"], out["total_pos"] = count, total
    return jsonify(out)


@app.get("/api/mundo")
def api_mundo():
    """Todos os aviões do mundo em formato compacto (comprimido). 204 = sem novidades."""
    v = request.args.get("v")
    filtros = any(request.args.get(k) for k in ("q", "dest", "origin", "country", "alt_min", "alt_max",
                                                "radius_km", "hide_ground", "emergency", "espaco"))
    fontes.mundo()
    if v and v == str(fontes._mundo_info["versao"]):
        return "", 204
    resp = make_response(fontes.mundo_pacote(_filtro() if filtros else None))
    resp.headers["Content-Type"] = "application/json"
    resp.headers["Content-Encoding"] = "gzip"
    return resp


def _filtro():
    """Função que diz se um avião passa nos filtros do pedido."""
    q = (request.args.get("q") or "").strip().upper()
    dest = (request.args.get("dest") or "").strip().upper()
    origin = (request.args.get("origin") or "").strip().upper()
    country = (request.args.get("country") or "").strip().lower()
    alt_min, alt_max, radius = _f("alt_min"), _f("alt_max"), _f("radius_km")
    hide_ground = request.args.get("hide_ground") == "1"
    only_pos = request.args.get("only_pos") == "1"
    only_emerg = request.args.get("emergency") == "1"
    espaco = (request.args.get("espaco") or "").strip()
    no_espaco = espaco_aereo.filtro(espaco) if espaco else None

    def keep(a):
        if q and not any(q in (x or "").upper() for x in (a["hex"], a["flight"], a["registration"])):
            return False
        if dest and not _match_airport(a.get("dest"), dest):
            return False
        if origin and not _match_airport(a.get("origin"), origin):
            return False
        if country and country not in (a["country"] or "").lower():
            return False
        if alt_min is not None and (a["alt"] is None or a["alt"] < alt_min):
            return False
        if alt_max is not None and (a["alt"] is None or a["alt"] > alt_max):
            return False
        if radius is not None and (a["dist_km"] is None or a["dist_km"] > radius):
            return False
        if hide_ground and a["on_ground"]:
            return False
        if only_pos and a["lat"] is None:
            return False
        if only_emerg and not a["emergency"]:
            return False
        if no_espaco and not no_espaco(a):
            return False
        return True

    return keep


def _src():
    return "rede" if request.args.get("src") == "rede" else "prof"


@app.get("/api/fontes")
def api_fontes():
    return jsonify({"fontes": fontes.FONTES, "rede": fontes.estado(),
                    "prof": collector.stats if collector else None})


@app.get("/api/aircraft/<hex_code>")
def api_aircraft_detail(hex_code):
    now = time.time()
    if _src() == "rede":
        d = fontes.aviao(hex_code, collector.enricher if collector else None)
        if not d:
            abort(404)
        d = dict(d)
        d["icao_country"] = geo.icao_country(d["hex"])
        d["espacos"] = espaco_aereo.dentro(d)
        if collector and collector.enricher and d["flight"] and not d["origin"]:
            collector.enricher.request_route(d["flight"])
        return jsonify(d)
    r = db.get_conn().execute(SELECT + " WHERE l.hex = ?", (hex_code.lower(),)).fetchone()
    if not r:
        abort(404)
    d = to_dict(r, now)
    d["first_seen"] = r["first_seen"]
    d["icao_country"] = geo.icao_country(r["hex"])
    d["espacos"] = espaco_aereo.dentro(d)
    return jsonify(d)


@app.get("/api/track/<hex_code>")
def api_track(hex_code):
    minutes = _f("minutes") or 60
    if _src() == "rede":
        return jsonify(fontes.rasto(hex_code, minutes))
    rows = db.get_conn().execute(
        "SELECT ts, lat, lon, alt FROM positions WHERE hex=? AND ts>=? ORDER BY ts",
        (hex_code.lower(), time.time() - minutes * 60)).fetchall()
    return jsonify([dict(r) for r in rows])


REPLAY_MAX_S = 25 * 3600      # um dia de cada vez (25 h: o dia da mudança da hora)


@app.get("/api/replay")
def api_replay():
    """Máquina do tempo: as posições gravadas num período, agrupadas por voo.
    Um avião que desaparece mais de 10 minutos conta como outro voo."""
    now = time.time()
    t0, t1 = _f("from"), _f("to")
    if t0 is None:
        t0 = now - (_f("minutes") or 30) * 60
    t1 = min(t1 or now, now)
    t0 = max(t0, t1 - REPLAY_MAX_S)
    # períodos longos: menos pontos por avião (o site desenha o caminho entre eles)
    passo = 0 if t1 - t0 <= 2 * 3600 else 10 if t1 - t0 <= 6 * 3600 else 20
    rows = db.get_conn().execute(
        "SELECT hex, ts, lat, lon, alt, track, flight FROM positions WHERE ts >= ? AND ts <= ? ORDER BY hex, ts",
        (t0, t1))
    out, e, last_ts = [], None, 0
    for r in rows:
        if e is None or r["hex"] != e["hex"] or r["ts"] - last_ts > 600:
            e = {"id": f"{r['hex']}-{len(out)}", "hex": r["hex"], "flight": r["flight"], "pts": []}
            out.append(e)
        last_ts = r["ts"]
        if r["flight"]:
            e["flight"] = r["flight"]
        if not e["pts"] or r["ts"] - e["pts"][-1][0] >= passo:
            e["pts"].append([round(r["ts"], 1), r["lat"], r["lon"], r["alt"], r["track"]])
    return jsonify({"from": t0, "to": t1, "aircraft": out})


_gravacoes = {"t": 0, "lista": []}


@app.get("/api/replay/gravacoes")
def api_replay_gravacoes():
    """Períodos [início, fim] com posições gravadas. Mais de 5 minutos sem nenhuma separa dois períodos."""
    if time.time() - _gravacoes["t"] > 60:
        lista = []
        for (m,) in db.get_conn().execute("SELECT DISTINCT CAST(ts / 60 AS INTEGER) AS m FROM positions ORDER BY m"):
            if lista and m * 60 - lista[-1][1] <= 300:
                lista[-1][1] = m * 60 + 60
            else:
                lista.append([m * 60, m * 60 + 60])
        _gravacoes.update(t=time.time(), lista=lista)
    return jsonify({"dias_guardados": config.RETENTION_DAYS, "periodos": _gravacoes["lista"]})


@app.get("/api/corridors")
def api_corridors():
    """Corredores aéreos observados: trajetos das últimas N horas, simplificados.
    Sobrepostos no mapa, mostram as rotas (aerovias) realmente usadas pelo tráfego."""
    hours = min(_f("hours") or 6, 48)
    since = max(time.time() - hours * 3600, _f("since") or 0)   # "limpar rastos" no site
    rows = db.get_conn().execute(
        "SELECT hex, ts, lat, lon FROM positions WHERE ts >= ? ORDER BY hex, ts", (since,))
    tracks, cur, last_hex, last_ts, kept_ts = [], [], None, 0, 0
    for r in rows:
        new_seg = r["hex"] != last_hex or r["ts"] - last_ts > 180   # outro avião ou falha de receção
        if new_seg:
            if len(cur) >= 2:
                tracks.append(cur)
            cur, kept_ts = [], 0
        if r["ts"] - kept_ts >= 20:                                   # 1 ponto a cada ~20 s chega
            cur.append([round(r["lat"], 4), round(r["lon"], 4)])
            kept_ts = r["ts"]
        last_hex, last_ts = r["hex"], r["ts"]
    if len(cur) >= 2:
        tracks.append(cur)
    return jsonify({"hours": hours, "count": len(tracks), "tracks": tracks})


# ----------------------------------------------------------------------------- APIs externas
# O servidor faz de intermediário (proxy) para as APIs externas: guarda as respostas em
# cache, esconde chaves e evita problemas de CORS no browser e na app.
_ext_cache = {}
_ext_session = None


def _ext_get(url, params=None, ttl=600):
    """GET a uma API externa com cache em memória (ttl em segundos)."""
    global _ext_session
    key = url + "?" + "&".join(f"{k}={v}" for k, v in sorted((params or {}).items()))
    hit = _ext_cache.get(key)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    if _ext_session is None:
        import requests
        _ext_session = requests.Session()
        _ext_session.headers["User-Agent"] = config.USER_AGENT
    r = _ext_session.get(url, params=params, timeout=10)
    r.raise_for_status()
    data = r.json() if r.content else None
    _ext_cache[key] = (time.time(), data)
    if len(_ext_cache) > 2000:                       # não deixar a cache crescer sem fim
        for k in sorted(_ext_cache, key=lambda k: _ext_cache[k][0])[:500]:
            _ext_cache.pop(k, None)
    return data


@app.get("/api/metar")
def api_metar():
    """Meteorologia aeronáutica (METAR + TAF) da NOAA Aviation Weather Center."""
    ids = ",".join(i.strip().upper() for i in (request.args.get("ids") or "LPPR").split(",") if i.strip())[:200]
    out = {}
    try:
        for m in _ext_get("https://aviationweather.gov/api/data/metar", {"ids": ids, "format": "json"}, 600) or []:
            out[m.get("icaoId")] = {
                "icao": m.get("icaoId"), "name": m.get("name"), "raw": m.get("rawOb"),
                "temp": m.get("temp"), "dewp": m.get("dewp"), "wdir": m.get("wdir"), "wspd": m.get("wspd"),
                "wgst": m.get("wgst"), "visib": m.get("visib"), "altim": m.get("altim"),
                "fltCat": m.get("fltCat"), "clouds": m.get("clouds"), "wx": m.get("wxString"),
                "obsTime": m.get("obsTime") or m.get("reportTime"), "lat": m.get("lat"), "lon": m.get("lon"),
            }
    except Exception as e:  # noqa: BLE001
        return jsonify({"error": str(e), "metar": {}}), 502
    if request.args.get("taf") == "1":
        try:
            for t in _ext_get("https://aviationweather.gov/api/data/taf", {"ids": ids, "format": "json"}, 1800) or []:
                if t.get("icaoId") in out:
                    out[t["icaoId"]]["taf"] = t.get("rawTAF")
        except Exception:  # noqa: BLE001
            pass
    return jsonify({"metar": out})


# Níveis de pressão da atmosfera padrão (hPa) e altitude aproximada em pés
_PRESSURE_LEVELS = [(1000, 360), (925, 2500), (850, 4800), (700, 9900), (600, 13800), (500, 18300),
                    (400, 23600), (300, 30100), (250, 34000), (200, 38700)]


@app.get("/api/wind")
def api_wind():
    """Vento à altitude do avião (Open-Meteo, níveis de pressão), para a posição e altitude dadas."""
    lat, lon, alt = _f("lat"), _f("lon"), _f("alt") or 0
    if lat is None or lon is None:
        abort(400)
    level = min(_PRESSURE_LEVELS, key=lambda p: abs(p[1] - alt))[0]
    glat, glon = round(lat * 2) / 2, round(lon * 2) / 2              # grelha de 0,5° para aproveitar a cache
    try:
        d = _ext_get("https://api.open-meteo.com/v1/forecast", {
            "latitude": glat, "longitude": glon, "forecast_days": 1, "timezone": "GMT",
            "wind_speed_unit": "kn",
            "hourly": f"wind_speed_{level}hPa,wind_direction_{level}hPa,temperature_{level}hPa"}, 1800)
        h = d["hourly"]
        now = time.strftime("%Y-%m-%dT%H:00", time.gmtime())
        i = h["time"].index(now) if now in h["time"] else 0
        return jsonify({"level_hpa": level, "speed_kt": h[f"wind_speed_{level}hPa"][i],
                        "dir": h[f"wind_direction_{level}hPa"][i], "temp_c": h[f"temperature_{level}hPa"][i],
                        "time": h["time"][i], "source": "Open-Meteo"})
    except Exception as e:  # noqa: BLE001
        return jsonify({"error": str(e)}), 502


_fotos = {}             # link da foto -> matrícula indicada na página


def _foto_certa(link, reg):
    """A busca é pelo código hex, que passa de avião para avião: confirmar a matrícula.
    O título da página da foto começa por "Aircraft <matrícula> (modelo...)"."""
    def norm(s):
        return "".join(c for c in (s or "").upper() if c.isalnum())
    if not norm(reg):
        return True
    if not (link or "").startswith("https://airport-data.com/"):
        return False
    if link not in _fotos:
        import re
        import requests
        r = requests.get(link, timeout=8, headers={"User-Agent": config.USER_AGENT})
        m = re.search(r"<title>\s*Aircraft\s+(\S+)", r.text[:20000], re.I)
        if len(_fotos) > 2000:
            _fotos.clear()
        _fotos[link] = m.group(1) if m else ""
    return norm(_fotos[link]) == norm(reg)


@app.get("/api/photo/<hex_code>")
def api_photo(hex_code):
    """Fotografia da aeronave (airport-data.com), com o nome do fotógrafo."""
    try:
        d = _ext_get("https://airport-data.com/api/ac_thumb.json", {"m": hex_code.upper(), "n": 1}, 86400) or {}
        items = d.get("data") or []
        if items:
            p = items[0]
            if not _foto_certa(p.get("link"), request.args.get("reg")):
                return jsonify({"image": None})
            return jsonify({"image": p.get("image"), "link": p.get("link"),
                            "photographer": p.get("photographer"), "source": "airport-data.com"})
    except Exception:  # noqa: BLE001
        pass
    return jsonify({"image": None})


@app.get("/api/rainviewer")
def api_rainviewer():
    """Último frame do radar meteorológico (RainViewer) -> modelo de URL dos mosaicos."""
    try:
        d = _ext_get("https://api.rainviewer.com/public/weather-maps.json", None, 300)
        last = d["radar"]["past"][-1]
        return jsonify({"tiles": d["host"] + last["path"] + "/256/{z}/{x}/{y}/2/1_1.png", "time": last["time"]})
    except Exception as e:  # noqa: BLE001
        return jsonify({"error": str(e)}), 502


@app.get("/api/espacos")
def api_espacos():
    """Limites oficiais do espaço aéreo: nome, tipo, classe, chão, teto e contorno."""
    resp = jsonify(espaco_aereo.lista())
    resp.headers["Cache-Control"] = "public, max-age=3600"
    return resp


@app.get("/api/airports")
def api_airports():
    now = time.time()
    rows = db.get_conn().execute(SELECT + " WHERE l.ts >= ?", (now - config.MAX_SEEN,)).fetchall()
    dests, origins = {}, {}
    for r in rows:
        for bag, icao, iata, name in ((dests, r["dest_icao"], r["dest_iata"], r["dest_name"]),
                                      (origins, r["origin_icao"], r["origin_iata"], r["origin_name"])):
            if icao:
                e = bag.setdefault(icao, {"icao": icao, "iata": iata, "name": name, "count": 0})
                e["count"] += 1
    key = lambda e: -e["count"]  # noqa: E731
    return jsonify({"destinations": sorted(dests.values(), key=key),
                    "origins": sorted(origins.values(), key=key)})


@app.get("/api/coverage")
def api_coverage():
    return jsonify(cobertura(int(_f("sector") or 5), _f("hours"), _f("alt_min"), _f("alt_max")))


_coberturas = {}                # pedido -> {"r": resultado, "ts": quando, "a_correr": já está a ser refeito?}


def cobertura(*pedido):
    """Cobertura já calculada, para responder logo. Com mais de um minuto, é refeita em segundo plano."""
    c = _coberturas.get(pedido)

    def refazer():
        try:
            _coberturas[pedido] = {"r": analysis.coverage(*pedido), "ts": time.time(), "a_correr": False}
        except Exception as e:  # noqa: BLE001
            logging.getLogger("cobertura").warning("falhou: %s", e)
            if c:
                c["a_correr"] = False

    if c is None:
        if len(_coberturas) > 40:                          # pedidos muito variados não enchem a memória
            _coberturas.clear()
        r = analysis.coverage(*pedido)
        _coberturas[pedido] = {"r": r, "ts": time.time(), "a_correr": False}
        return r
    if time.time() - c["ts"] > 60 and not c["a_correr"]:
        c["a_correr"] = True
        threading.Thread(target=refazer, daemon=True).start()
    return c["r"]


def preparar_coberturas():
    for setor in (5, 10):                                  # as duas que o site pede
        cobertura(setor, None, None, None)


# ----- ANTENA: alcance verdadeiro e recordes (antena.py)
@app.get("/api/antena")
def api_antena():
    return jsonify(antena.dados())


@app.get("/api/antena/voo/<hex_code>")
def api_antena_voo(hex_code):
    ts = _f("ts")
    v = antena.voo(hex_code.lower(), ts) if ts else None
    return jsonify(v) if v else abort(404)
# ----- fim ANTENA


@app.get("/api/stats")
def api_stats():
    c = db.get_conn()
    day = time.time() - 86400
    one = lambda q, a=(): c.execute(q, a).fetchone()[0]  # noqa: E731
    top = lambda q: [dict(r) for r in c.execute(q, (day,))]  # noqa: E731
    por_pais = collections.Counter()                       # a BD tem países em português e em inglês
    for r in top("SELECT country, COUNT(*) AS n FROM aircraft WHERE last_seen>=? AND country IS NOT NULL GROUP BY country"):
        por_pais[paises.em_portugues(r["country"])] += r["n"]
    return jsonify({
        "aircraft_total": one("SELECT COUNT(*) FROM aircraft"),
        "aircraft_24h": one("SELECT COUNT(*) FROM aircraft WHERE last_seen >= ?", (day,)),
        "positions_total": one("SELECT COUNT(*) FROM positions"),
        "max_range_km": antena.maximo_km(),      # ANTENA: só posições confirmadas
        "top_types": top("""SELECT icao_type AS name, COUNT(*) AS n FROM aircraft
                            WHERE last_seen>=? AND icao_type IS NOT NULL
                            GROUP BY icao_type ORDER BY n DESC LIMIT 10"""),
        "top_countries": [{"name": k, "n": n} for k, n in por_pais.most_common(10)],
        # aviões diferentes por hora (últimas 24 h) e companhias mais vistas (pelo indicativo)
        "hourly": [dict(r) for r in c.execute(
            """SELECT CAST((ts - ?) / 3600 AS INTEGER) AS h, COUNT(DISTINCT hex) AS n
               FROM positions WHERE ts >= ? GROUP BY h ORDER BY h""", (day, day))],
        "top_airlines": top("""SELECT substr(flight, 1, 3) AS name, COUNT(DISTINCT hex) AS n FROM positions
                               WHERE ts >= ? AND flight GLOB '[A-Z][A-Z][A-Z][0-9]*'
                               GROUP BY name ORDER BY n DESC LIMIT 8"""),
        "now": time.time(),
    })


@app.get("/api/status")
def api_status():
    return jsonify({"collector": collector.stats if collector else None,
                    "receiver": config.RECEIVER, "db": config.DB_PATH,
                    "openaip": bool(config.OPENAIP_KEY), "rede": fontes.estado()})


_aip_session = None


@app.get("/tiles/openaip/<int:z>/<int:x>/<int:y>.png")
def tiles_openaip(z, x, y):
    """Proxy para os mosaicos do openAIP: a chave fica no servidor e nunca vai para o browser."""
    global _aip_session
    if not config.OPENAIP_KEY:
        abort(404)
    if _aip_session is None:
        import requests
        _aip_session = requests.Session()
        _aip_session.headers["User-Agent"] = config.USER_AGENT
    r = _aip_session.get(f"https://api.tiles.openaip.net/api/data/openaip/{z}/{x}/{y}.png",
                         params={"apiKey": config.OPENAIP_KEY}, timeout=15)
    resp = make_response(r.content, r.status_code)
    resp.headers["Content-Type"] = r.headers.get("Content-Type", "image/png")
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp


@app.get("/data/aircraft.json")
def proxy_dump1090():
    """Proxy: devolve a informação da BD local no formato original do dump1090."""
    now = time.time()
    rows = db.get_conn().execute("SELECT * FROM latest WHERE ts >= ?", (now - config.MAX_SEEN,))
    out = []
    for r in rows:
        a = {"hex": r["hex"], "seen": round(now - r["ts"], 1)}
        for k_out, k_db in (("flight", "flight"), ("alt_baro", "alt"), ("gs", "gs"), ("track", "track"),
                            ("baro_rate", "vrate"), ("squawk", "squawk"), ("category", "category"),
                            ("rssi", "rssi"), ("messages", "messages")):
            if r[k_db] is not None:
                a[k_out] = r[k_db]
        if r["on_ground"]:
            a["alt_baro"] = "ground"
        if r["lat"] is not None and r["pos_ts"]:
            a.update(lat=r["lat"], lon=r["lon"], seen_pos=round(now - r["pos_ts"], 1))
        out.append(a)
    return jsonify({"now": now, "messages": collector.stats["messages"] if collector else 0,
                    "aircraft": out})


# ----------------------------------------------------------------------------- páginas / PWA
@app.get("/")
def index():
    return render_template("index.html")


# ----------------------------------------------------------------------------- app móvel (React)
# A app em React Native (pasta staer_app) também é compilada para web com
# "npx expo export --platform web". O resultado fica em static/app_movel e é servido
# em /app. No iPhone: Safari -> http://<IP do PC>:5000/app -> Partilhar -> "Adicionar ao ecrã principal".
APP_DIR = os.path.join(app.static_folder, "app_movel")
IOS_HEAD = """
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="default">
  <meta name="apple-mobile-web-app-title" content="STAER Radar">
  <link rel="apple-touch-icon" href="/static/icons/apple-touch-icon.png">
  <link rel="manifest" href="/app/manifest.webmanifest">
"""


@app.get("/app")
@app.get("/app/")
def app_movel():
    path = os.path.join(APP_DIR, "index.html")
    if not os.path.exists(path):
        return ("A app ainda não foi compilada. Na pasta staer_app corre: "
                "npx expo export --platform web --output-dir ../staer_adsb/static/app_movel"), 404
    with open(path, encoding="utf-8") as f:
        html = f.read()
    html = html.replace("</head>", IOS_HEAD + "</head>", 1)
    html = html.replace("shrink-to-fit=no", "viewport-fit=cover")
    resp = make_response(html)
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.get("/app/manifest.webmanifest")
def app_movel_manifest():
    return jsonify({
        "name": "STAER Radar", "short_name": "STAER", "start_url": "/app", "scope": "/app",
        "display": "standalone", "background_color": "#fff0f6", "theme_color": "#ff4fa3", "lang": "pt-PT",
        "icons": [{"src": "/static/icons/icon-192.png", "sizes": "192x192", "type": "image/png"},
                  {"src": "/static/icons/icon-512.png", "sizes": "512x512", "type": "image/png"}],
    })


@app.get("/app/<path:filename>")
def app_movel_files(filename):
    return send_from_directory(APP_DIR, filename)


@app.get("/sw.js")
def service_worker():   # o service worker tem de estar na raiz para controlar toda a app
    resp = send_from_directory(app.static_folder, "sw.js")
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.get("/manifest.webmanifest")
def manifest():
    return send_from_directory(app.static_folder, "manifest.webmanifest",
                               mimetype="application/manifest+json")


def start_keepalive():
    """No Render (plano grátis) o serviço adormece ao fim de 15 min sem visitas.
    Este fio visita o próprio site de 10 em 10 minutos para ficar sempre acordado
    (a app abre logo, pronta a correr). Só liga quando corre no Render."""
    url = os.environ.get("RENDER_EXTERNAL_URL")
    if not url:
        return
    import threading
    import requests

    def loop():
        while True:
            time.sleep(600)
            try:
                requests.get(url.rstrip("/") + "/api/status", timeout=20)
            except Exception as e:  # noqa: BLE001
                logging.getLogger("keepalive").warning("falhou: %s", e)

    threading.Thread(target=loop, daemon=True, name="keepalive").start()


def main():
    global collector
    ap = argparse.ArgumentParser(description="STAER - servidor web Modo S")
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=5000)
    ap.add_argument("--url", default=config.DUMP1090_URL, help="URL do aircraft.json")
    ap.add_argument("--interval", type=float, default=config.POLL_INTERVAL)
    ap.add_argument("--no-collector", action="store_true")
    ap.add_argument("--no-enrich", action="store_true")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s: %(message)s")
    logging.getLogger("werkzeug").setLevel(logging.WARNING)

    db.init_db()
    db.arquivar_fontes_antigas()
    rx = db.get_meta("receiver")      # posição do recetor guardada pelo coletor
    if rx:
        import json
        config.RECEIVER.update(json.loads(rx))
    if not args.no_collector:
        collector = Collector(args.url, args.interval, enrich=not args.no_enrich)
        collector.start()
    threading.Thread(target=preparar_coberturas, daemon=True).start()
    print(f"Mapa em http://127.0.0.1:{args.port}/")
    start_keepalive()
    app.run(host=args.host, port=args.port, threaded=True, use_reloader=False)


if __name__ == "__main__":
    main()
