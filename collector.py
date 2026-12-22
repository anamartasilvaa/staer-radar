"""
Fase 1 - Recolha periódica do aircraft.json do dump1090 e armazenamento em SQLite.

Pode correr sozinho:      python collector.py --url http://.../data/aircraft.json
ou dentro do servidor:    python app.py   (arranca o coletor numa thread)
"""
import argparse
import json
import logging
import time
import threading

import requests

import config
import db
import geo
from enrich import Enricher

log = logging.getLogger("collector")


def fetch_json(url, timeout=10):
    if url.startswith(("http://", "https://")):
        r = requests.get(url, timeout=timeout, headers={"User-Agent": config.USER_AGENT})
        r.raise_for_status()
        return r.json()
    with open(url, encoding="utf-8") as f:   # ficheiro local
        return json.load(f)


def normalize(a, now):
    """Converte uma entrada do aircraft.json (dump1090, dump1090-fa ou readsb)
    para um formato único. Devolve None se não for útil."""
    hex_code = (a.get("hex") or "").strip().lower()
    if not hex_code or hex_code.startswith("~"):    # '~' = endereço não-ICAO (TIS-B)
        return None

    alt = a.get("alt_baro", a.get("altitude"))
    on_ground = alt == "ground"
    if not isinstance(alt, (int, float)):
        alt = 0 if on_ground else None

    seen = float(a.get("seen", 0) or 0)
    seen_pos = a.get("seen_pos")
    lat, lon = a.get("lat"), a.get("lon")
    pos_ts = None
    if lat is not None and lon is not None:
        sp = float(seen_pos) if seen_pos is not None else seen
        if sp <= config.MAX_POS_AGE:
            pos_ts = now - sp
        else:
            lat = lon = None

    return {
        "hex": hex_code,
        "ts": now - seen,
        "seen": seen,
        "flight": (a.get("flight") or "").strip() or None,
        "lat": lat, "lon": lon, "pos_ts": pos_ts,
        "alt": int(alt) if alt is not None else None,
        "gs": a.get("gs", a.get("speed")),
        "track": a.get("track"),
        "vrate": a.get("baro_rate", a.get("vert_rate", a.get("geom_rate"))),
        "squawk": a.get("squawk"),
        "category": a.get("category"),
        "rssi": a.get("rssi"),
        "messages": a.get("messages"),
        "on_ground": 1 if on_ground else 0,
    }


class Collector(threading.Thread):
    def __init__(self, url=None, interval=None, enrich=None):
        super().__init__(daemon=True, name="collector")
        self.url = url or config.DUMP1090_URL
        self.interval = interval or config.POLL_INTERVAL
        enrich = config.ENRICH if enrich is None else enrich
        self.enricher = Enricher() if enrich else None
        self._halt = threading.Event()
        self._last_pos = {}
        self._last_cleanup = 0
        self.stats = {"url": self.url, "polls": 0, "errors": 0, "last_ok": None,
                      "last_error": None, "aircraft": 0, "with_pos": 0, "messages": 0}

    # ------------------------------------------------------------------ receiver
    def load_receiver(self):
        url = config.RECEIVER_URL or self.url.rsplit("/", 1)[0] + "/receiver.json"
        try:
            r = fetch_json(url, timeout=5)
            if r.get("lat") is not None and r.get("lon") is not None:
                config.RECEIVER["lat"] = float(r["lat"])
                config.RECEIVER["lon"] = float(r["lon"])
                log.info("Posição do recetor lida de receiver.json: %s", config.RECEIVER)
        except Exception as e:  # noqa: BLE001
            log.info("receiver.json indisponível (%s); a usar posição do config.py", e)
        db.set_meta("receiver", json.dumps(config.RECEIVER))

    # ------------------------------------------------------------------ ciclo
    def run(self):
        db.init_db()
        self.load_receiver()
        if self.enricher:
            self.enricher.start()
        log.info("Coletor a ler %s a cada %.1fs", self.url, self.interval)
        while not self._halt.is_set():
            t0 = time.time()
            try:
                self.poll()
            except Exception as e:  # noqa: BLE001
                self.stats["errors"] += 1
                self.stats["last_error"] = f"{time.strftime('%H:%M:%S')} {e}"
                log.warning("Erro a recolher dados: %s", e)
            self._halt.wait(max(0.0, self.interval - (time.time() - t0)))

    def stop(self):
        self._halt.set()

    def poll(self):
        data = fetch_json(self.url)
        if data.get("simulador"):
            raise ValueError("a fonte é um simulador: só são aceites aviões verdadeiros")
        now = time.time()
        conn = db.get_conn()
        rx = config.RECEIVER
        n = n_pos = 0
        for raw in data.get("aircraft", []):
            a = normalize(raw, now)
            if not a or a["seen"] > config.MAX_SEEN:
                continue
            n += 1
            conn.execute(
                """INSERT INTO latest(hex,ts,flight,lat,lon,pos_ts,alt,gs,track,vrate,
                                      squawk,category,rssi,messages,on_ground)
                   VALUES(:hex,:ts,:flight,:lat,:lon,:pos_ts,:alt,:gs,:track,:vrate,
                          :squawk,:category,:rssi,:messages,:on_ground)
                   ON CONFLICT(hex) DO UPDATE SET
                     ts=excluded.ts,
                     flight=COALESCE(excluded.flight, latest.flight),
                     lat=COALESCE(excluded.lat, latest.lat),
                     lon=COALESCE(excluded.lon, latest.lon),
                     pos_ts=COALESCE(excluded.pos_ts, latest.pos_ts),
                     alt=COALESCE(excluded.alt, latest.alt),
                     gs=COALESCE(excluded.gs, latest.gs),
                     track=COALESCE(excluded.track, latest.track),
                     vrate=COALESCE(excluded.vrate, latest.vrate),
                     squawk=COALESCE(excluded.squawk, latest.squawk),
                     category=COALESCE(excluded.category, latest.category),
                     rssi=COALESCE(excluded.rssi, latest.rssi),
                     messages=COALESCE(excluded.messages, latest.messages),
                     on_ground=excluded.on_ground""", a)
            conn.execute(
                """INSERT INTO aircraft(hex, country, first_seen, last_seen) VALUES(?,?,?,?)
                   ON CONFLICT(hex) DO UPDATE SET last_seen=excluded.last_seen""",
                (a["hex"], geo.icao_country(a["hex"]), now, now))

            # histórico de posições (só quando a posição muda)
            if a["lat"] is not None:
                n_pos += 1
                key = (round(a["lat"], 4), round(a["lon"], 4), a["alt"])
                if self._last_pos.get(a["hex"]) != key:
                    self._last_pos[a["hex"]] = key
                    conn.execute(
                        """INSERT INTO positions(hex,ts,lat,lon,alt,gs,track,flight,rssi,dist_km,bearing)
                           VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                        (a["hex"], a["pos_ts"], a["lat"], a["lon"], a["alt"], a["gs"], a["track"],
                         a["flight"], a["rssi"],
                         geo.haversine_km(rx["lat"], rx["lon"], a["lat"], a["lon"]),
                         geo.bearing_deg(rx["lat"], rx["lon"], a["lat"], a["lon"])))

            if self.enricher:
                self.enricher.request_aircraft(a["hex"])
                if a["flight"]:
                    self.enricher.request_route(a["flight"])
        conn.commit()

        self.stats.update(polls=self.stats["polls"] + 1, last_ok=now, aircraft=n,
                          with_pos=n_pos, messages=data.get("messages", 0))
        if now - self._last_cleanup > 600:
            self.cleanup(now)

    def cleanup(self, now):
        conn = db.get_conn()
        conn.execute("DELETE FROM positions WHERE ts < ?", (now - config.RETENTION_DAYS * 86400,))
        conn.execute("DELETE FROM latest WHERE ts < ?", (now - 3600,))
        conn.commit()
        self._last_cleanup = now


def main():
    ap = argparse.ArgumentParser(description="Coletor dump1090 -> SQLite")
    ap.add_argument("--url", default=config.DUMP1090_URL)
    ap.add_argument("--interval", type=float, default=config.POLL_INTERVAL)
    ap.add_argument("--no-enrich", action="store_true")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s: %(message)s")
    c = Collector(args.url, args.interval, enrich=not args.no_enrich)
    c.start()
    try:
        while True:
            time.sleep(10)
            log.info("aeronaves=%d com posição=%d polls=%d erros=%d",
                     c.stats["aircraft"], c.stats["with_pos"], c.stats["polls"], c.stats["errors"])
    except KeyboardInterrupt:
        c.stop()


if __name__ == "__main__":
    main()
