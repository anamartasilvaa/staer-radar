"""
Fontes de dados de aeronaves.

  "prof"  -> recetor local dump1090 (recolhido pelo collector.py e guardado na BD).
             É a fonte usada para o histórico, replay, corredores e análise de cobertura.
  "rede"  -> redes ADS-B comunitárias. Os dados ficam só em memória (não entram na BD)
             para não "contaminar" a análise de cobertura do recetor local. Há dois níveis:
               * zona()  : aviões ao vivo num raio de 463 km do ponto que se está a ver
                           (adsb.fi; se falhar, adsb.lol ou airplanes.live);
               * mundo() : fotografia do mundo inteiro (OpenSky), lida de poucos em poucos
                           minutos porque o acesso sem conta só dá cerca de 100 leituras por
                           dia. Entre leituras, o site estima as posições (rumo e velocidade).
                           Se o OpenSky falhar, percorre as zonas com mais tráfego (varrimento).
"""
import collections
import gzip
import json
import logging
import threading
import time

import requests

import config
import db
import geo
import paises
from collector import normalize

log = logging.getLogger("fontes")

FONTES = {
    "prof": {"nome": "Recetor local", "descricao": "antena dump1090 (1 recetor)"},
    "rede": {"nome": "Rede ADS-B mundial", "descricao": "adsb.lol / airplanes.live / adsb.fi"},
}

# APIs públicas, gratuitas e sem chave (formato readsb v2). Tenta por esta ordem.
PROVIDERS = [
    ("adsb.fi", "https://opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}/dist/{nm}"),
    ("adsb.lol", "https://api.adsb.lol/v2/lat/{lat}/lon/{lon}/dist/{nm}"),
    ("airplanes.live", "https://api.airplanes.live/v2/point/{lat}/{lon}/{nm}"),
]
HEX_URL = "https://opendata.adsb.fi/api/v2/hex/{hex}"
OPENSKY_URL = "https://opensky-network.org/api/states/all"
RAIO_NM = 250           # máximo permitido pelas APIs (~460 km)
CACHE_S = 4             # cada zona é pedida, no máximo, 1 vez a cada 4 s
INTERVALO_S = 1.2       # as APIs aceitam 1 pedido por segundo: espaço mínimo entre pedidos
MUNDO_S = 300           # mundo: 5 min entre leituras enquanto houver folga no limite diário...
MUNDO_POUPAR_S = 900    # ...e 15 min quando sobra pouco (4 créditos por leitura, 400 por dia)
MUNDO_VALIDO_S = 1500   # um avião que não volta a aparecer é esquecido ao fim deste tempo

# centros das zonas com mais tráfego (varrimento de reserva, se o OpenSky não responder)
VARRIMENTO = [
    (40, -4), (38, -9), (46, 2), (51, 0), (51, 8), (55, -4), (45, 10), (40, 15), (48, 16), (53, 18), (60, 18), (60, 8),
    (44, 24), (38, 24), (39, 32), (32, 35), (28, -15), (33, -7), (30, 31),
    (41, -74), (35, -79), (28, -81), (33, -85), (40, -83), (42, -88), (36, -90), (30, -95), (33, -98), (39, -95),
    (45, -94), (40, -105), (34, -112), (34, -118), (38, -121), (46, -122), (45, -74), (50, -114), (25, -100), (20, -99),
    (20, -87), (18, -67), (5, -74), (-12, -77), (-23, -46), (-16, -48), (-34, -59), (-33, -71),
    (25, 55), (25, 47), (28, 77), (19, 73), (13, 78), (22, 88), (14, 100), (3, 102), (-6, 107), (11, 107), (14, 121),
    (23, 114), (31, 121), (39, 116), (30, 104), (25, 121), (37, 127), (35, 139), (34, 133), (43, 141),
    (-34, 151), (-38, 145), (-27, 153), (-32, 116), (-37, 175), (-26, 28), (-34, 19), (-1, 37), (9, 39), (6, 3),
]

_lock = threading.RLock()         # protege os dados em memória (nunca durante um pedido à internet)
_net = threading.Lock()           # um pedido de cada vez às APIs das zonas
_net_ts = 0.0
_pausa = {}                       # fornecedor -> não voltar a pedir antes deste instante
_VAZIO = {"ts": 0.0, "lista": [], "por_hex": {}, "provider": None, "erro": None}
_zonas = collections.OrderedDict()   # (lat, lon) arredondados -> último resultado
_estado = {"provider": None, "erro": None, "pedidos": 0, "ultimo": None, "aeronaves": 0}
_rastos = {}                      # hex -> deque[(ts, lat, lon, alt)]
_mundo = {}                       # hex -> avião (campos essenciais)
_mundo_info = {"ts": 0.0, "versao": 0, "provider": None, "erro": None, "creditos": None,
               "proximo": 0.0, "usado": 0.0, "a_ler": False}
_session = requests.Session()
_session.headers["User-Agent"] = config.USER_AGENT


def _pedir(nome, url, espera=6.0):
    """GET respeitando o intervalo mínimo entre pedidos e as pausas pedidas pelas APIs."""
    global _net_ts
    if time.time() < _pausa.get(nome, 0):
        raise RuntimeError("em pausa")
    if not _net.acquire(timeout=espera):
        raise RuntimeError("ocupado")
    try:
        falta = _net_ts + INTERVALO_S - time.time()
        if falta > 0:
            time.sleep(falta)
        _net_ts = time.time()
        r = _session.get(url, timeout=8)
    finally:
        _net.release()
    if r.status_code in (401, 403):           # recusado: não insistir
        _pausa[nome] = time.time() + 600
    elif r.status_code == 429:                # pedidos a mais: esperar o que a API pedir (30 s se não disser)
        esperar = r.headers.get("Retry-After") or ""
        _pausa[nome] = time.time() + (min(max(int(esperar), 5), 600) if esperar.isdigit() else 30)
    r.raise_for_status()
    return r.json()


def _buscar(lat, lon):
    ultimo_erro = None
    for nome, tpl in PROVIDERS:
        try:
            j = _pedir(nome, tpl.format(lat=lat, lon=lon, nm=RAIO_NM))
            return nome, j.get("ac") or j.get("aircraft") or []
        except Exception as e:  # noqa: BLE001
            if ultimo_erro is None or "em pausa" in ultimo_erro:
                ultimo_erro = f"{nome}: {e}"
            if "em pausa" not in str(e):
                log.warning("Fonte %s falhou: %s", nome, e)
    raise RuntimeError(ultimo_erro or "sem fontes")


def _enriquecer(lista):
    """Junta matrícula/tipo/rota que já existam na BD (cache do enriquecimento)."""
    conn = db.get_conn()
    hexes = [a["hex"] for a in lista]
    calls = list({a["flight"] for a in lista if a["flight"]})
    aircraft, routes = {}, {}
    for i in range(0, len(hexes), 500):
        part = hexes[i:i + 500]
        for r in conn.execute(f"SELECT * FROM aircraft WHERE hex IN ({','.join('?' * len(part))})", part):
            aircraft[r["hex"]] = r
    for i in range(0, len(calls), 500):
        part = calls[i:i + 500]
        for r in conn.execute(f"SELECT * FROM routes WHERE callsign IN ({','.join('?' * len(part))})", part):
            routes[r["callsign"]] = r
    return aircraft, routes


def _ap(r, p):
    if not r or not r[p + "_icao"]:
        return None
    return {k: r[f"{p}_{k}"] for k in ("icao", "iata", "name", "city", "lat", "lon")}


def _dist(lat, lon):
    rx = config.RECEIVER
    return round(geo.haversine_km(rx["lat"], rx["lon"], lat, lon), 1)


def _completar(raw, now, enricher=None):
    """Converte a resposta de uma API na lista de aviões usada pelo site."""
    base, extra = [], {}
    for x in raw:
        a = normalize(x, now)
        if not a or a["seen"] > config.MAX_SEEN:
            continue
        base.append(a)
        extra[a["hex"]] = x
    aircraft, routes = _enriquecer(base)
    lista = []
    for a in base:
        x, ac, rt = extra[a["hex"]], aircraft.get(a["hex"]), routes.get(a["flight"])
        has_pos = a["lat"] is not None
        d = {
            "hex": a["hex"], "flight": a["flight"], "squawk": a["squawk"],
            "alt": a["alt"], "gs": a["gs"], "track": a["track"], "vrate": a["vrate"],
            "on_ground": bool(a["on_ground"]), "rssi": a["rssi"], "messages": a["messages"],
            "seen": round(a["seen"], 1), "lat": a["lat"], "lon": a["lon"],
            "pos_age": round(now - a["pos_ts"], 1) if has_pos and a["pos_ts"] else None,
            "dist_km": _dist(a["lat"], a["lon"]) if has_pos else None,
            "category": a["category"],
            # a rede já traz matrícula (r), tipo (t), descrição e operador
            "registration": x.get("r") or (ac["registration"] if ac else None),
            "icao_type": x.get("t") or (ac["icao_type"] if ac else None),
            "type_name": x.get("desc") or (ac["type_name"] if ac else None),
            "manufacturer": ac["manufacturer"] if ac else None,
            "owner": x.get("ownOp") or (ac["owner"] if ac else None),
            "country": (paises.em_portugues(ac["country"]) if ac and ac["country"] else geo.icao_country(a["hex"]) or (_mundo.get(a["hex"]) or {}).get("country")),
            # a foto da BD só serve se for da mesma matrícula (os códigos hex são reutilizados)
            "photo_url": ac["photo_url"] if ac and (not x.get("r") or x.get("r") == ac["registration"]) else None,
            "airline": rt["airline"] if rt else None,
            "origin": _ap(rt, "origin"), "dest": _ap(rt, "dest"),
            "source": "rede",
        }
        d["emergency"] = geo.SQUAWK_EMERGENCY.get(a["squawk"] or "") or (
            x.get("emergency") if x.get("emergency") not in (None, "none") else None)
        lista.append(d)
        # pede a rota (origem/destino) em segundo plano (ver enrich.py); em zonas muito
        # cheias só se pede a do avião escolhido, para não abusar dessas APIs
        if enricher and a["flight"] and not rt and len(base) <= 80:
            enricher.request_route(a["flight"])
    with _lock:
        for d in lista:
            if d["lat"] is None:
                continue
            p = (now - (d["pos_age"] or 0), d["lat"], d["lon"], d["alt"])
            tr = _rastos.setdefault(d["hex"], collections.deque(maxlen=600))
            if not tr or (tr[-1][1], tr[-1][2]) != (p[1], p[2]):
                tr.append(p)
            _mundo[d["hex"]] = _leve(d, p[0])
        # esquecer rastos de aviões que saíram há mais de 15 min
        for h in [h for h, tr in _rastos.items() if now - tr[-1][0] > 900]:
            del _rastos[h]
    return lista


def _leve(d, ts):
    return {"hex": d["hex"], "flight": d["flight"], "lat": d["lat"], "lon": d["lon"], "alt": d["alt"],
            "gs": d["gs"], "track": d["track"], "vrate": d["vrate"], "on_ground": d["on_ground"],
            "squawk": d["squawk"], "icao_type": d["icao_type"], "category": d["category"],
            "country": d["country"], "registration": d["registration"], "emergency": d["emergency"], "ts": ts}


def atualizar(enricher=None, lat=None, lon=None):
    """Aviões ao vivo à volta de um ponto (por omissão, o recetor), com cache por zona."""
    if lat is None or lon is None:
        lat, lon = config.RECEIVER["lat"], config.RECEIVER["lon"]
    lat = max(-85.0, min(85.0, round(lat * 2) / 2))
    lon = round(((lon + 180) % 360 - 180) * 2) / 2
    chave = (lat, lon)
    with _lock:
        now = time.time()
        z = _zonas.get(chave)
        if z and now - z["ts"] < CACHE_S:
            return z
        z = dict(z or _VAZIO, ts=now)      # quem pedir entretanto recebe o resultado anterior
        _zonas[chave] = z
        _zonas.move_to_end(chave)
        while len(_zonas) > 40:
            _zonas.popitem(last=False)
    try:
        provider, raw = _buscar(lat, lon)
        now = time.time()
        lista = _completar(raw, now, enricher)
        novo = {"ts": now, "lista": lista, "por_hex": {d["hex"]: d for d in lista}, "provider": provider, "erro": None}
    except Exception as e:  # noqa: BLE001
        novo = dict(z, erro=f"{time.strftime('%H:%M:%S')} {e}")
    with _lock:
        _zonas[chave] = novo
        _estado.update(provider=novo["provider"], erro=novo["erro"], aeronaves=len(novo["lista"]))
        if not novo["erro"]:
            _estado.update(pedidos=_estado["pedidos"] + 1, ultimo=novo["ts"])
    return novo


_por_hex = {}           # hex -> (instante, avião) dos pedidos individuais


def aviao(hex_code, enricher=None):
    """Um avião em qualquer parte do mundo: zona em memória, pedido individual ou última leitura."""
    h = hex_code.lower()
    now = time.time()
    with _lock:
        for z in reversed(_zonas.values()):
            if now - z["ts"] < 15 and h in z["por_hex"]:
                return z["por_hex"][h]
        velho = _por_hex.get(h)
    if velho and now - velho[0] < 5:
        return velho[1]
    d = None
    try:
        j = _pedir("adsb.fi", HEX_URL.format(hex=h), espera=3)
        lista = _completar(j.get("ac") or j.get("aircraft") or [], time.time(), enricher)
        d = lista[0] if lista and lista[0]["lat"] is not None else None
    except Exception as e:  # noqa: BLE001
        log.warning("Avião %s: %s", h, e)
    if d is None:
        with _lock:
            m = _mundo.get(h)
        d = _completo([m])[0] if m else None
    with _lock:
        if len(_por_hex) > 300:
            _por_hex.clear()
        _por_hex[h] = (now, d)
    return d


# ---------------------------------------------------------------- mundo inteiro
def _ler_opensky():
    r = _session.get(OPENSKY_URL, params={"extended": 1}, timeout=25)
    resto = r.headers.get("X-Rate-Limit-Remaining")
    if resto and resto.isdigit():
        _mundo_info["creditos"] = int(resto)
    if r.status_code == 429:
        esperar = r.headers.get("X-Rate-Limit-Retry-After-Seconds") or ""
        _mundo_info["proximo"] = time.time() + min(int(esperar) if esperar.isdigit() else 3600, 6 * 3600)
    r.raise_for_status()
    cat = {2: "A1", 3: "A2", 4: "A3", 5: "A4", 6: "A5", 7: "A6", 8: "A7", 9: "B1", 12: "B4"}
    novos = {}
    for s in r.json().get("states") or []:
        if s[5] is None or s[6] is None or (len(s) > 17 and s[17] in (14, 16, 17, 18, 19, 20)):
            continue                          # sem posição, drones, veículos e obstáculos
        h = s[0].strip().lower()
        sq = s[14] or None
        alt = s[7] if s[7] is not None else s[13]
        novos[h] = {
            "hex": h, "flight": (s[1] or "").strip() or None, "lat": s[6], "lon": s[5],
            "alt": 0 if s[8] else (round(alt / 0.3048) if alt is not None else None),
            "gs": round(s[9] * 3.6 / 1.852, 1) if s[9] is not None else None, "track": s[10],
            "vrate": round(s[11] / 0.3048 * 60) if s[11] is not None else None, "on_ground": bool(s[8]),
            "squawk": sq, "icao_type": None, "category": cat.get(s[17]) if len(s) > 17 else None,
            "country": geo.icao_country(h) or paises.em_portugues(s[2]), "registration": None,
            "emergency": geo.SQUAWK_EMERGENCY.get(sq or ""), "ts": s[3] or s[4]}
    return novos


def _juntar(novos, provider):
    now = time.time()
    with _lock:
        for h, a in novos.items():
            v = _mundo.get(h)
            if v:
                if v["ts"] > a["ts"]:
                    continue
                for k in ("icao_type", "registration", "category"):
                    a[k] = a[k] or v[k]
            _mundo[h] = a
        for h in [h for h, a in _mundo.items() if now - a["ts"] > MUNDO_VALIDO_S]:
            del _mundo[h]
        _mundo_info.update(ts=now, versao=_mundo_info["versao"] + 1, provider=provider)


def _ciclo_mundo():
    """Corre em segundo plano enquanto alguém estiver a ver a Rede mundial."""
    i = 0
    try:
        while time.time() - _mundo_info["usado"] < 120:
            if time.time() >= _mundo_info["proximo"]:
                try:
                    novos = _ler_opensky()
                    c = _mundo_info["creditos"]
                    # com uma leitura completa, quem já não aparece aterrou ou desligou
                    with _lock:
                        corte = time.time() - 60
                        for h in [h for h, a in _mundo.items() if h not in novos and a["ts"] < corte]:
                            del _mundo[h]
                    _juntar(novos, "OpenSky")
                    _mundo_info["erro"] = None
                    _mundo_info["proximo"] = time.time() + (MUNDO_S if c is None or c > 200 else MUNDO_POUPAR_S)
                except Exception as e:  # noqa: BLE001
                    log.warning("OpenSky falhou: %s", e)
                    _mundo_info["erro"] = f"OpenSky: {e}"
                    _mundo_info["proximo"] = max(_mundo_info["proximo"], time.time() + 900)
            if _mundo_info["erro"]:                     # reserva: uma zona de cada vez
                la, lo = VARRIMENTO[i % len(VARRIMENTO)]
                i += 1
                try:
                    provider, raw = _buscar(la, lo)
                    _completar(raw, time.time())
                    if i % 5 == 0 or i < 5:
                        _juntar({}, provider)
                except Exception:  # noqa: BLE001
                    time.sleep(10)
                time.sleep(1)
            else:
                time.sleep(2)
    finally:
        _mundo_info["a_ler"] = False


def _acordar_mundo():
    _mundo_info["usado"] = time.time()
    with _lock:
        if _mundo_info["a_ler"]:
            return
        _mundo_info["a_ler"] = True
    threading.Thread(target=_ciclo_mundo, daemon=True, name="mundo").start()


def mundo():
    """Todos os aviões conhecidos no mundo (campos essenciais)."""
    _acordar_mundo()
    lim = time.time() + 12
    while not _mundo_info["versao"] and time.time() < lim:     # primeira leitura: esperar um pouco
        time.sleep(0.2)
    with _lock:
        return list(_mundo.values())


def _completo(leves):
    """Junta aos aviões do mundo o que a BD souber deles (companhia, modelo, rota)."""
    now = time.time()
    aircraft, routes = _enriquecer(leves)
    out = []
    for a in leves:
        ac, rt = aircraft.get(a["hex"]), routes.get(a["flight"])
        d = {k: v for k, v in a.items() if k != "ts"}
        d.update(
            seen=round(now - a["ts"], 1), pos_age=round(now - a["ts"], 1), rssi=None, messages=None,
            dist_km=_dist(a["lat"], a["lon"]),
            registration=a["registration"] or (ac["registration"] if ac else None),
            icao_type=a["icao_type"] or (ac["icao_type"] if ac else None),
            type_name=ac["type_name"] if ac else None, manufacturer=ac["manufacturer"] if ac else None,
            owner=ac["owner"] if ac else None, photo_url=ac["photo_url"] if ac else None,
            airline=rt["airline"] if rt else None, origin=_ap(rt, "origin"), dest=_ap(rt, "dest"), source="rede")
        out.append(d)
    return out


def mundo_lista(filtro, limite=300):
    """Aviões do mundo que passam no filtro: (total, os mais próximos do recetor)."""
    todos = [dict(a, dist_km=_dist(a["lat"], a["lon"])) for a in mundo()]
    passam = [a for a in todos if filtro(a)]
    passam.sort(key=lambda a: a["dist_km"])
    return len(todos), len(passam), _completo(passam[:limite])


_pacote = {"versao": None, "dados": b""}


def mundo_pacote(filtro=None):
    """Resposta compacta e comprimida para desenhar o mundo no mapa (uma lista por avião)."""
    todos = mundo()
    v = _mundo_info["versao"]
    if filtro is None and _pacote["versao"] == v:
        return _pacote["dados"]
    if filtro:
        todos = [a for a in todos if filtro(dict(a, dist_km=_dist(a["lat"], a["lon"])))]
    linhas = [[a["hex"], a["flight"], round(a["lat"], 4), round(a["lon"], 4), a["alt"],
               round(a["gs"]) if a["gs"] is not None else None, round(a["track"]) if a["track"] is not None else None,
               1 if a["on_ground"] else 0, round(a["ts"]), a["icao_type"], a["category"],
               1 if a["emergency"] else 0, a["vrate"], a["country"]] for a in todos]
    dados = gzip.compress(json.dumps(
        {"versao": v, "now": time.time(), "lido": _mundo_info["ts"], "provider": _mundo_info["provider"],
         "aircraft": linhas}, separators=(",", ":")).encode(), 5)
    if filtro is None:
        _pacote.update(versao=v, dados=dados)
    return dados


def rasto(hex_code, minutes=120):
    lim = time.time() - minutes * 60
    with _lock:
        tr = list(_rastos.get(hex_code.lower()) or [])
    return [{"ts": t, "lat": la, "lon": lo, "alt": al} for t, la, lo, al in tr if t >= lim]


def estado():
    return dict(_estado, raio_nm=RAIO_NM, mundo={
        "aeronaves": len(_mundo), "provider": _mundo_info["provider"], "lido": _mundo_info["ts"] or None,
        "versao": _mundo_info["versao"], "erro": _mundo_info["erro"]})
