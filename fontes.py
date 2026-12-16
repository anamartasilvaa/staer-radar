"""
Fontes de dados de aeronaves.

  "prof"  -> recetor local dump1090 (recolhido pelo collector.py e guardado na BD).
             É a fonte usada para o histórico, replay, corredores e análise de cobertura.
  "rede"  -> rede ADS-B comunitária mundial (adsb.lol; se falhar, airplanes.live ou adsb.fi).
             Milhares de recetores -> muito mais aviões e alcance. Os dados ficam só em
             memória (não entram na BD) para não "contaminar" a análise de cobertura do
             recetor local.
"""
import collections
import logging
import threading
import time

import requests

import config
import db
import geo
from collector import normalize

log = logging.getLogger("fontes")

FONTES = {
    "prof": {"nome": "Recetor local", "descricao": "antena dump1090 (1 recetor)"},
    "rede": {"nome": "Rede ADS-B mundial", "descricao": "adsb.lol / airplanes.live / adsb.fi"},
}

# APIs públicas, gratuitas e sem chave (formato readsb v2). Tenta por esta ordem.
PROVIDERS = [
    ("adsb.lol", "https://api.adsb.lol/v2/lat/{lat}/lon/{lon}/dist/{nm}"),
    ("airplanes.live", "https://api.airplanes.live/v2/point/{lat}/{lon}/{nm}"),
    ("adsb.fi", "https://opendata.adsb.fi/api/v2/lat/{lat}/lon/{lon}/dist/{nm}"),
]
RAIO_NM = 250           # máximo permitido pelas APIs (~460 km)
CACHE_S = 4             # não pedir mais do que 1 vez a cada 4 s (respeitar os limites)

_lock = threading.Lock()
_estado = {"ts": 0.0, "lista": [], "por_hex": {}, "provider": None, "erro": None, "pedidos": 0}
_rastos = {}            # hex -> deque[(ts, lat, lon, alt)]
_session = requests.Session()
_session.headers["User-Agent"] = config.USER_AGENT


def _buscar():
    rx = config.RECEIVER
    ultimo_erro = None
    for nome, tpl in PROVIDERS:
        url = tpl.format(lat=round(rx["lat"], 4), lon=round(rx["lon"], 4), nm=RAIO_NM)
        try:
            r = _session.get(url, timeout=8)
            r.raise_for_status()
            j = r.json()
            return nome, j.get("ac") or j.get("aircraft") or []
        except Exception as e:  # noqa: BLE001
            ultimo_erro = f"{nome}: {e}"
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


def atualizar(enricher=None):
    """Devolve a lista atual da rede (com cache de CACHE_S segundos)."""
    with _lock:
        now = time.time()
        if now - _estado["ts"] < CACHE_S:
            return _estado
        _estado["ts"] = now
        try:
            provider, raw = _buscar()
        except Exception as e:  # noqa: BLE001
            _estado["erro"] = f"{time.strftime('%H:%M:%S')} {e}"
            return _estado
        _estado["pedidos"] += 1
        rx = config.RECEIVER
        base = []
        extra = {}
        for x in raw:
            a = normalize(x, now)
            if not a or a["seen"] > config.MAX_SEEN:
                continue
            base.append(a)
            extra[a["hex"]] = x
        aircraft, routes = _enriquecer(base)
        lista, por_hex = [], {}
        for a in base:
            x, ac, rt = extra[a["hex"]], aircraft.get(a["hex"]), routes.get(a["flight"])
            has_pos = a["lat"] is not None
            d = {
                "hex": a["hex"], "flight": a["flight"], "squawk": a["squawk"],
                "alt": a["alt"], "gs": a["gs"], "track": a["track"], "vrate": a["vrate"],
                "on_ground": bool(a["on_ground"]), "rssi": a["rssi"], "messages": a["messages"],
                "seen": round(a["seen"], 1), "lat": a["lat"], "lon": a["lon"],
                "pos_age": round(now - a["pos_ts"], 1) if has_pos and a["pos_ts"] else None,
                "dist_km": round(geo.haversine_km(rx["lat"], rx["lon"], a["lat"], a["lon"]), 1) if has_pos else None,
                # a rede já traz matrícula (r), tipo (t), descrição e operador
                "registration": x.get("r") or (ac["registration"] if ac else None),
                "icao_type": x.get("t") or (ac["icao_type"] if ac else None),
                "type_name": x.get("desc") or (ac["type_name"] if ac else None),
                "manufacturer": ac["manufacturer"] if ac else None,
                "owner": x.get("ownOp") or (ac["owner"] if ac else None),
                "country": (ac["country"] if ac and ac["country"] else geo.icao_country(a["hex"])),
                "photo_url": ac["photo_url"] if ac else None,
                "airline": rt["airline"] if rt else None,
                "origin": _ap(rt, "origin"), "dest": _ap(rt, "dest"),
                "source": "rede",
            }
            d["emergency"] = geo.SQUAWK_EMERGENCY.get(a["squawk"] or "") or (
                x.get("emergency") if x.get("emergency") not in (None, "none") else None)
            lista.append(d)
            por_hex[a["hex"]] = d
            if has_pos:
                tr = _rastos.setdefault(a["hex"], collections.deque(maxlen=600))
                p = (a["pos_ts"] or now, a["lat"], a["lon"], a["alt"])
                if not tr or (tr[-1][1], tr[-1][2]) != (p[1], p[2]):
                    tr.append(p)
            # pede a rota (origem/destino) ao adsbdb/hexdb em segundo plano
            if enricher and a["flight"] and not rt:
                enricher.request_route(a["flight"])
        # esquecer rastos de aviões que saíram há mais de 15 min
        for h in [h for h, tr in _rastos.items() if now - tr[-1][0] > 900]:
            del _rastos[h]
        _estado.update(lista=lista, por_hex=por_hex, provider=provider, erro=None)
        return _estado


def rasto(hex_code, minutes=120):
    lim = time.time() - minutes * 60
    tr = _rastos.get(hex_code.lower()) or []
    return [{"ts": t, "lat": la, "lon": lo, "alt": al} for t, la, lo, al in tr if t >= lim]


def estado():
    return {"provider": _estado["provider"], "erro": _estado["erro"],
            "pedidos": _estado["pedidos"], "ultimo": _estado["ts"] or None,
            "aeronaves": len(_estado["lista"]), "raio_nm": RAIO_NM}
