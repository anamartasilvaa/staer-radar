"""
Enriquecimento da informação Modo S.

O dump1090 só dá o que vem nas mensagens Modo S / ADS-B (endereço ICAO, callsign,
altitude, posição, velocidade, squawk...). Para completar a informação usamos:

  * Tabela local de blocos ICAO  -> país de registo (sem internet, ver geo.py)
  * dados_vrs.db (Virtual Radar Server, licença CC0) -> rota do voo, e matrícula/tipo/
    operador das aeronaves que o adsbdb não conhece (sem internet, ver gerar_dados_vrs.py)
  * adsbdb.com  (API pública)    -> matrícula, tipo, operador e foto

As rotas do adsbdb não são usadas: os termos não deixam guardá-las sem autorização.

Os resultados são guardados em cache na BD para não repetir pedidos.
"""
import logging
import pathlib
import queue
import re
import sqlite3
import threading
import time

import requests

import config
import db
import paises

log = logging.getLogger("enrich")


def _get_json(session, url):
    r = session.get(url, timeout=10)
    if r.status_code == 404:
        return None
    r.raise_for_status()
    return r.json()


# ----------------------------------------------------------------------------- Virtual Radar Server
_vrs_local = threading.local()


def _vrs(sql, *args):
    """Primeira linha da consulta a dados_vrs.db, ou None (também se o ficheiro não existir)."""
    try:
        if getattr(_vrs_local, "conn", None) is None:
            conn = sqlite3.connect(pathlib.Path(config.VRS_DB).as_uri() + "?mode=ro", uri=True)
            conn.row_factory = sqlite3.Row
            _vrs_local.conn = conn
        return _vrs_local.conn.execute(sql, args).fetchone()
    except sqlite3.Error as e:
        log.warning("dados_vrs.db indisponível (%s): corre gerar_dados_vrs.py", e)
        return None


def _airport(code):
    a = _vrs("SELECT * FROM aeroportos WHERE codigo = ?", code)
    if not a:
        return {"icao": code}
    return {"icao": a["icao"], "iata": a["iata"], "name": a["nome"], "city": a["cidade"],
            "country": a["pais"], "lat": a["lat"], "lon": a["lon"]}


def lookup_route(callsign):
    """Devolve dict com airline, origin{...}, dest{...}."""
    sem_zeros = re.sub(r"^([A-Z]{3})0+(?=\d)", r"\1", callsign)      # TAP0123 -> TAP123
    r = None
    for c in dict.fromkeys((callsign, sem_zeros)):
        r = r or _vrs("SELECT * FROM rotas WHERE indicativo = ?", c)
    if not r:
        return None
    escalas = r["aeroportos"].split("-")
    if escalas[0] == escalas[-1]:        # ida e volta com o mesmo indicativo: não se sabe o sentido
        return None
    cia = _vrs("SELECT nome FROM companhias WHERE codigo = ?", r["companhia"])
    return {"airline": cia["nome"] if cia else None, "origin": _airport(escalas[0]),
            "dest": _airport(escalas[-1]), "source": "vrs"}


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
                "country": paises.em_portugues(a.get("registered_owner_country_name")),
                "photo_url": a.get("url_photo_thumbnail") or a.get("url_photo"),
                "source": "adsbdb",
            }
    except Exception as e:  # noqa: BLE001
        log.debug("adsbdb aircraft %s: %s", hex_code, e)
    # 2) Virtual Radar Server (reserva)
    a = _vrs("SELECT * FROM aeronaves WHERE hex = ?", hex_code.lower())
    if a:
        return {"registration": a["matricula"], "icao_type": a["tipo"], "type_name": a["modelo"],
                "manufacturer": a["fabricante"], "owner": a["operador"], "source": "vrs"}
    return None


# ----------------------------------------------------------------------------- worker
class Enricher(threading.Thread):
    """Thread que procura os dados em segundo plano, com cache e limite de pedidos à internet."""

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
        r = lookup_route(callsign) or {"origin": {}, "dest": {}, "source": "none"}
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
        return False          # os dados estão no disco: não é preciso pausa
