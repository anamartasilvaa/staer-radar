"""Base de dados local (SQLite) para a informação Modo S."""
import sqlite3
import threading

import config

SCHEMA = """
-- Dados estáticos de cada aeronave (endereço ICAO 24 bits = 'hex')
CREATE TABLE IF NOT EXISTS aircraft (
    hex           TEXT PRIMARY KEY,
    registration  TEXT,
    icao_type     TEXT,
    type_name     TEXT,
    manufacturer  TEXT,
    owner         TEXT,
    country       TEXT,
    photo_url     TEXT,
    first_seen    REAL,
    last_seen     REAL,
    enriched_at   REAL,
    enrich_source TEXT
);

-- Último estado conhecido de cada aeronave (vista "ao vivo")
CREATE TABLE IF NOT EXISTS latest (
    hex       TEXT PRIMARY KEY,
    ts        REAL,          -- instante da última mensagem
    flight    TEXT,          -- callsign
    lat REAL, lon REAL,
    pos_ts    REAL,          -- instante da última posição
    alt       INTEGER,       -- altitude barométrica (ft)
    gs        REAL,          -- velocidade no solo (kt)
    track     REAL,          -- rumo (graus)
    vrate     INTEGER,       -- razão de subida/descida (ft/min)
    squawk    TEXT,
    category  TEXT,
    rssi      REAL,          -- potência do sinal recebido (dBFS)
    messages  INTEGER,
    on_ground INTEGER
);

-- Histórico de posições (trajetos e análise de cobertura)
CREATE TABLE IF NOT EXISTS positions (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    hex     TEXT, ts REAL,
    lat REAL, lon REAL, alt INTEGER, gs REAL, track REAL,
    flight  TEXT, rssi REAL,
    dist_km REAL, bearing REAL
);
CREATE INDEX IF NOT EXISTS idx_pos_hex_ts ON positions(hex, ts);
CREATE INDEX IF NOT EXISTS idx_pos_ts ON positions(ts);

-- Rotas por callsign (origem/destino) obtidas de APIs externas
CREATE TABLE IF NOT EXISTS routes (
    callsign TEXT PRIMARY KEY,
    airline TEXT,
    origin_icao TEXT, origin_iata TEXT, origin_name TEXT, origin_city TEXT,
    origin_country TEXT, origin_lat REAL, origin_lon REAL,
    dest_icao TEXT, dest_iata TEXT, dest_name TEXT, dest_city TEXT,
    dest_country TEXT, dest_lat REAL, dest_lon REAL,
    fetched_at REAL, source TEXT
);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
"""

_local = threading.local()


def get_conn():
    """Uma ligação por thread (o coletor, o enriquecedor e o Flask correm em paralelo)."""
    conn = getattr(_local, "conn", None)
    if conn is None:
        conn = sqlite3.connect(config.DB_PATH, timeout=30)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        _local.conn = conn
    return conn


def init_db():
    conn = get_conn()
    conn.executescript(SCHEMA)
    conn.commit()


def set_meta(key, value):
    conn = get_conn()
    conn.execute("INSERT OR REPLACE INTO meta(key, value) VALUES(?, ?)", (key, str(value)))
    conn.commit()


def get_meta(key, default=None):
    r = get_conn().execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return r["value"] if r else default
