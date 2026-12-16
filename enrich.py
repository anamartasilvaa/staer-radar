"""
Enriquecimento da informação Modo S.

O dump1090 só dá o que vem nas mensagens Modo S / ADS-B (endereço ICAO, callsign,
altitude, posição, velocidade, squawk...). Para completar a informação usamos:

  * Tabela local de blocos ICAO  -> país de registo (sem internet, ver geo.py)
  * adsbdb.com  (API pública)    -> matrícula, tipo, operador, foto, rota do voo
  * hexdb.io    (API pública)    -> alternativa/fallback para aeronave e rota

Os resultados são guardados em cache na BD para não repetir pedidos.
"""
import logging
import queue
import threading
import time

import requests

import config
import db

log = logging.getLogger("enrich")


def _get_json(session, url):
    r = session.get(url, timeout=10)
    if r.status_code == 404:
        return None
    r.raise_for_status()
    return r.json()


# ----------------------------------------------------------------------------- aeronave
def lookup_aircraft(session, hex_code):
    """Devolve dict com registration/icao_type/type_name/manufacturer/owner/photo_url."""
    # 1) adsbdb
    try:
        j = _get_json(session, f"{config.ADSBDB_URL}/aircraft/{hex_code}")
        ac = (j or {}).get("response")
        if isinstance(ac, dict) and isinstance(ac.get("aircraft"), dict):
            a = ac["aircraft"]
            return {
                "registration": a.get("registration"),
                "icao_type": a.get("icao_type"),
                "type_name": a.get("type"),
                "manufacturer": a.get("manufacturer"),
                "owner": a.get("registered_owner"),
                "country": a.get("registered_owner_country_name"),
                "photo_url": a.get("url_photo_thumbnail") or a.get("url_photo"),
                "source": "adsbdb",
            }
    except Exception as e:  # noqa: BLE001
        log.debug("adsbdb aircraft %s: %s", hex_code, e)
    # 2) hexdb (fallback)
    try:
        a = _get_json(session, f"{config.HEXDB_URL}/aircraft/{hex_code}")
        if isinstance(a, dict) and a.get("Registration"):
            return {
                "registration": a.get("Registration"),
                "icao_type": a.get("ICAOTypeCode"),
                "type_name": a.get("Type"),
                "manufacturer": a.get("Manufacturer"),
                "owner": a.get("RegisteredOwners"),
                "country": None,
                "photo_url": None,
                "source": "hexdb",
            }
    except Exception as e:  # noqa: BLE001
        log.debug("hexdb aircraft %s: %s", hex_code, e)
    return None


# ----------------------------------------------------------------------------- rota
def _airport_adsbdb(ap):
    if not isinstance(ap, dict):
        return {}
    return {
        "icao": ap.get("icao_code"), "iata": ap.get("iata_code"),
        "name": ap.get("name"), "city": ap.get("municipality"),
        "country": ap.get("country_name"),
        "lat": ap.get("latitude"), "lon": ap.get("longitude"),
    }


def _airport_hexdb(session, icao):
    try:
        a = _get_json(session, f"{config.HEXDB_URL}/airport/icao/{icao}")
        if isinstance(a, dict):
            return {"icao": a.get("icao") or icao, "iata": a.get("iata"),
                    "name": a.get("airport"), "city": a.get("region_name"),
                    "country": a.get("country_code"),
                    "lat": a.get("latitude"), "lon": a.get("longitude")}
    except Exception:  # noqa: BLE001
        pass
    return {"icao": icao}


def lookup_route(session, callsign):
    """Devolve dict com airline, origin{...}, dest{...}."""
    try:
        j = _get_json(session, f"{config.ADSBDB_URL}/callsign/{callsign}")
        fr = ((j or {}).get("response") or {})
        fr = fr.get("flightroute") if isinstance(fr, dict) else None
        if isinstance(fr, dict):
            return {
                "airline": (fr.get("airline") or {}).get("name"),
                "origin": _airport_adsbdb(fr.get("origin")),
                "dest": _airport_adsbdb(fr.get("destination")),
                "source": "adsbdb",
            }
    except Exception as e:  # noqa: BLE001
        log.debug("adsbdb route %s: %s", callsign, e)
    try:
        j = _get_json(session, f"{config.HEXDB_URL}/route/icao/{callsign}")
        route = (j or {}).get("route") if isinstance(j, dict) else None
        if route and "-" in route:
            parts = route.split("-")
            return {"airline": None,
                    "origin": _airport_hexdb(session, parts[0]),
                    "dest": _airport_hexdb(session, parts[-1]),
                    "source": "hexdb"}
    except Exception as e:  # noqa: BLE001
        log.debug("hexdb route %s: %s", callsign, e)
    return None


# ----------------------------------------------------------------------------- worker
class Enricher(threading.Thread):
    """Thread que consulta as APIs externas em segundo plano, com cache e limitação."""

    def __init__(self):
        super().__init__(daemon=True, name="enricher")
        self.q = queue.Queue()
        self.pending = set()
        self.done = {}
        self.session = requests.Session()
        self.session.headers["User-Agent"] = config.USER_AGENT

    def _want(self, key, ttl):
        t = self.done.get(key)
        if key in self.pending or (t and time.time() - t < ttl):
            return
        self.pending.add(key)
        self.q.put(key)

    def request_aircraft(self, hex_code):
        self._want(("ac", hex_code), config.AIRCRAFT_TTL)

    def request_route(self, callsign):
        self._want(("rt", callsign), config.ROUTE_TTL)

    def run(self):
        db.init_db()
        while True:
            key = self.q.get()
            called_api = False
            try:
                if key[0] == "ac":
                    called_api = self._do_aircraft(key[1])
                else:
                    called_api = self._do_route(key[1])
            except Exception as e:  # noqa: BLE001
                log.warning("enriquecimento %s falhou: %s", key, e)
            finally:
                self.pending.discard(key)
                self.done[key] = time.time()
            if called_api:
                time.sleep(config.ENRICH_DELAY)

    def _do_aircraft(self, hex_code):
        conn = db.get_conn()
        row = conn.execute("SELECT enriched_at FROM aircraft WHERE hex=?", (hex_code,)).fetchone()
        if row and row["enriched_at"] and time.time() - row["enriched_at"] < config.AIRCRAFT_TTL:
            return False
        info = lookup_aircraft(self.session, hex_code) or {}
        conn.execute(
            """UPDATE aircraft SET registration=COALESCE(?, registration),
                   icao_type=COALESCE(?, icao_type), type_name=COALESCE(?, type_name),
                   manufacturer=COALESCE(?, manufacturer), owner=COALESCE(?, owner),
                   country=COALESCE(?, country), photo_url=COALESCE(?, photo_url),
                   enriched_at=?, enrich_source=?
               WHERE hex=?""",
            (info.get("registration"), info.get("icao_type"), info.get("type_name"),
             info.get("manufacturer"), info.get("owner"), info.get("country"),
             info.get("photo_url"), time.time(), info.get("source", "none"), hex_code))
        conn.commit()
        return True

    def _do_route(self, callsign):
        conn = db.get_conn()
        row = conn.execute("SELECT fetched_at FROM routes WHERE callsign=?", (callsign,)).fetchone()
        if row and time.time() - row["fetched_at"] < config.ROUTE_TTL:
            return False
        r = lookup_route(self.session, callsign) or {"origin": {}, "dest": {}, "source": "none"}
        o, d = r.get("origin") or {}, r.get("dest") or {}
        conn.execute(
            """INSERT OR REPLACE INTO routes VALUES
               (?,?, ?,?,?,?,?,?,?, ?,?,?,?,?,?,?, ?,?)""",
            (callsign, r.get("airline"),
             o.get("icao"), o.get("iata"), o.get("name"), o.get("city"), o.get("country"),
             o.get("lat"), o.get("lon"),
             d.get("icao"), d.get("iata"), d.get("name"), d.get("city"), d.get("country"),
             d.get("lat"), d.get("lon"),
             time.time(), r.get("source")))
        conn.commit()
        return True
