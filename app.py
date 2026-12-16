"""
Fase 2 - Servidor web (Flask) com API REST e mapa interativo.

    python app.py                              # coletor + servidor em http://0.0.0.0:5000
    python app.py --url http://.../aircraft.json
    python app.py --no-collector               # só o servidor (coletor a correr à parte)

API:
    GET /api/aircraft            aeronaves atuais (com filtros, ver abaixo)
                                 ?src=prof (recetor do professor, por omissão) | src=rede (rede ADS-B mundial)
    GET /api/fontes              fontes de dados disponíveis e o seu estado
    GET /api/aircraft/<hex>      detalhe de uma aeronave
    GET /api/track/<hex>         trajeto (histórico de posições)
    GET /api/airports            aeroportos de origem/destino conhecidos agora
    GET /api/coverage            análise de cobertura (alcance por azimute)
    GET /api/stats               estatísticas globais
    GET /api/status              estado do coletor
    GET /data/aircraft.json      proxy no formato dump1090 (dados da BD local)

Filtros de /api/aircraft (query string):
    q=texto         hex, callsign ou matrícula
    dest=LPPR       destino (ICAO ou IATA)     origin=LIS   origem (ICAO ou IATA)
    alt_min, alt_max (ft)   radius_km (distância ao recetor)   country=Portugal
    hide_ground=1   only_pos=1   emergency=1   max_age=60 (s)
"""
import argparse
import os
import logging
import time

from flask import Flask, abort, jsonify, make_response, render_template, request, send_from_directory

import analysis
import config
import db
import fontes
import geo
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
        "manufacturer": r["manufacturer"], "owner": r["owner"], "country": r["country"],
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
    return resp


@app.get("/api/aircraft")
def api_aircraft():
    now = time.time()
    src = _src()
    if src == "rede":
        est = fontes.atualizar(collector.enricher if collector else None)
        res = [dict(a) for a in est["lista"]]
        total = len(res)
    else:
        max_age = _f("max_age") or config.MAX_SEEN
        rows = db.get_conn().execute(SELECT + " WHERE l.ts >= ?", (now - max_age,)).fetchall()
        res = [dict(to_dict(r, now), source="prof") for r in rows]
        total = len(rows)

    q = (request.args.get("q") or "").strip().upper()
    dest = (request.args.get("dest") or "").strip().upper()
    origin = (request.args.get("origin") or "").strip().upper()
    country = (request.args.get("country") or "").strip().lower()
    alt_min, alt_max, radius = _f("alt_min"), _f("alt_max"), _f("radius_km")
    hide_ground = request.args.get("hide_ground") == "1"
    only_pos = request.args.get("only_pos") == "1"
    only_emerg = request.args.get("emergency") == "1"

    def keep(a):
        if q and not any(q in (x or "").upper() for x in (a["hex"], a["flight"], a["registration"])):
            return False
        if dest and not _match_airport(a["dest"], dest):
            return False
        if origin and not _match_airport(a["origin"], origin):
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
        return True

    res = [a for a in res if keep(a)]
    res.sort(key=lambda a: (a["dist_km"] is None, a["dist_km"] or 0))
    out = {"now": now, "total": total, "count": len(res), "source": src,
           "receiver": config.RECEIVER, "aircraft": res}
    if src == "rede":
        out["provider"] = fontes.estado()
    return jsonify(out)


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
        d = fontes._estado["por_hex"].get(hex_code.lower())
        if not d:
            abort(404)
        d = dict(d)
        d["icao_country"] = geo.icao_country(d["hex"])
        return jsonify(d)
    r = db.get_conn().execute(SELECT + " WHERE l.hex = ?", (hex_code.lower(),)).fetchone()
    if not r:
        abort(404)
    d = to_dict(r, now)
    d["first_seen"] = r["first_seen"]
    d["icao_country"] = geo.icao_country(r["hex"])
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


@app.get("/api/replay")
def api_replay():
    """Máquina do tempo: todas as posições dos últimos N minutos, agrupadas por aeronave."""
    minutes = min(_f("minutes") or 30, 180)
    t0 = time.time() - minutes * 60
    rows = db.get_conn().execute(
        "SELECT hex, ts, lat, lon, alt, track, flight FROM positions WHERE ts >= ? ORDER BY hex, ts",
        (t0,)).fetchall()
    out = {}
    for r in rows:
        e = out.setdefault(r["hex"], {"hex": r["hex"], "flight": r["flight"], "pts": []})
        if r["flight"]:
            e["flight"] = r["flight"]
        e["pts"].append([round(r["ts"], 1), r["lat"], r["lon"], r["alt"], r["track"]])
    return jsonify({"from": t0, "to": time.time(), "aircraft": list(out.values())})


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


@app.get("/api/photo/<hex_code>")
def api_photo(hex_code):
    """Fotografia da aeronave (airport-data.com), com o nome do fotógrafo."""
    try:
        d = _ext_get("https://airport-data.com/api/ac_thumb.json", {"m": hex_code.upper(), "n": 1}, 86400) or {}
        items = d.get("data") or []
        if items:
            p = items[0]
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
    return jsonify(analysis.coverage(sector_deg=int(_f("sector") or 5), hours=_f("hours"),
                                     min_alt_ft=_f("alt_min"), max_alt_ft=_f("alt_max")))


@app.get("/api/stats")
def api_stats():
    c = db.get_conn()
    day = time.time() - 86400
    one = lambda q, a=(): c.execute(q, a).fetchone()[0]  # noqa: E731
    top = lambda q: [dict(r) for r in c.execute(q, (day,))]  # noqa: E731
    return jsonify({
        "aircraft_total": one("SELECT COUNT(*) FROM aircraft"),
        "aircraft_24h": one("SELECT COUNT(*) FROM aircraft WHERE last_seen >= ?", (day,)),
        "positions_total": one("SELECT COUNT(*) FROM positions"),
        "max_range_km": round(one("SELECT COALESCE(MAX(dist_km),0) FROM positions"), 1),
        "top_types": top("""SELECT icao_type AS name, COUNT(*) AS n FROM aircraft
                            WHERE last_seen>=? AND icao_type IS NOT NULL
                            GROUP BY icao_type ORDER BY n DESC LIMIT 10"""),
        "top_countries": top("""SELECT country AS name, COUNT(*) AS n FROM aircraft
                                WHERE last_seen>=? AND country IS NOT NULL
                                GROUP BY country ORDER BY n DESC LIMIT 10"""),
    })


@app.get("/api/export/db")
def export_db():
    """Descarrega uma cópia da base de dados (para correr a análise de cobertura no PC)."""
    import sqlite3
    import tempfile
    from flask import send_file
    tmp = os.path.join(tempfile.gettempdir(), "staer_export.db")
    if os.path.exists(tmp):
        os.remove(tmp)
    src = sqlite3.connect(config.DB_PATH)
    dst = sqlite3.connect(tmp)
    src.backup(dst)                      # cópia consistente mesmo com o coletor a escrever
    dst.close(); src.close()
    return send_file(tmp, as_attachment=True, download_name="staer_real.db")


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
    rx = db.get_meta("receiver")      # posição do recetor guardada pelo coletor
    if rx:
        import json
        config.RECEIVER.update(json.loads(rx))
    if not args.no_collector:
        collector = Collector(args.url, args.interval, enrich=not args.no_enrich)
        collector.start()
    print(f"Mapa em http://127.0.0.1:{args.port}/")
    start_keepalive()
    app.run(host=args.host, port=args.port, threaded=True, use_reloader=False)


if __name__ == "__main__":
    main()
