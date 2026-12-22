"""
Alcance verdadeiro da antena e quadro de recordes, só com posições recebidas e gravadas.

O que aqui sai é medido: para cada direção (setores de 5 graus) guarda a posição mais distante
que a antena recebeu, e os recordes de distância, altitude, velocidade e raridade.

Uma posição só conta se o mesmo avião tiver outra perto no tempo (até 2 minutos) e a uma distância
que um avião consegue voar nesse intervalo. Assim um erro isolado de descodificação não faz recorde.

O ponto de partida é antena_base.json, gerado da base de dados da antena com:
    python antena.py
Depois disso, cada servidor junta as posições que ele próprio vai gravando. O resultado fica na tabela
meta, por isso os recordes não se perdem quando as posições antigas são apagadas (RETENTION_DAYS).
"""
import json
import math
import os
import sqlite3
import threading
import time

import config
import db
import geo

GRAUS = 5
N = 360 // GRAUS
FAIXAS = (10000, 25000)          # pés: baixos | médios | altos
VIZINHO_S = 120                  # a posição que confirma tem de estar a menos de 2 minutos
KM_S = 0.36                      # 1300 km/h, acima de qualquer avião comercial
MIN_POS = 20                     # posições necessárias para tirar conclusões de um setor
SOMBRA = 0.4                     # sombra = menos de 40 % do alcance dos melhores setores (como em analysis.py)
ESPERA = 75                      # s: o coletor pode gravar posições com até 60 s de atraso
PARAGEM_S = 600                  # 10 minutos sem sinal separam dois voos (como no replay)
BASE = os.path.join(config.BASE_DIR, "antena_base.json")
MEDIDAS = {"dist": "dist_km", "alt": "alt", "gs": "gs"}

_lock = threading.Lock()
_cache = {"t": 0, "dados": None, "estado": None, "base": None}


# ------------------------------------------------------------------ estado
def _novo():
    return {"base": 0, "rx": [config.RECEIVER["lat"], config.RECEIVER["lon"]], "desde": None, "ate": 0, "n": 0,
            "isoladas": [], "setores": [{"km": 0, "n": 0, "f": [0, 0, 0], "r": None} for _ in range(N)],
            "rec": {}, "vistos": {}}


def _ler_base():
    if _cache["base"] is None:
        try:
            with open(BASE, encoding="utf-8") as f:
                b = json.load(f)
            rx = b["estado"]["rx"]
            if geo.haversine_km(rx[0], rx[1], config.RECEIVER["lat"], config.RECEIVER["lon"]) > 1:
                b = {}                        # medido noutro sítio: não serve para esta antena
        except (OSError, ValueError, KeyError):
            b = {}
        _cache["base"] = b
    return _cache["base"]


def _carregar():
    base = _ler_base().get("estado")
    try:
        guardado = json.loads(db.get_meta("antena") or "null")
    except ValueError:
        guardado = None
    rx = [config.RECEIVER["lat"], config.RECEIVER["lon"]]
    if guardado and "isoladas" in guardado and guardado["rx"] == rx and guardado["base"] == (base["ate"] if base else 0):
        return guardado
    if not base:
        return _novo()
    e = json.loads(json.dumps(base))          # cópia
    e["base"] = base["ate"]
    return e


# ------------------------------------------------------------------ cálculo
def _confirma(a, b):
    """b (posição vizinha do mesmo avião) confirma a posição a?"""
    dt = abs(a["ts"] - b["ts"])
    return dt <= VIZINHO_S and geo.haversine_km(a["lat"], a["lon"], b["lat"], b["lon"]) <= max(dt, 2) * KM_S + 1


def _confirma_valor(k, a, b):
    if k == "dist":
        return True
    dt, c = abs(a["ts"] - b["ts"]), MEDIDAS[k]
    if b[c] is None:
        return False
    return abs(a[c] - b[c]) <= (max(500, dt * 100) if k == "alt" else max(10, dt * 5))


def _juntar(e, linhas, de, ate):
    """Junta ao estado as posições com de < ts <= ate (linhas ordenadas por avião e hora)."""
    for i, r in enumerate(linhas):
        if not de < r["ts"] <= ate:
            continue
        viz = [v for v in (linhas[i - 1] if i else None, linhas[i + 1] if i + 1 < len(linhas) else None)
               if v is not None and v["hex"] == r["hex"] and _confirma(r, v)]
        if not viz:
            e["isoladas"].append([r["hex"], r["ts"]])
            continue
        e["n"] += 1
        e["desde"] = min(e["desde"] or r["ts"], r["ts"])
        s = int(r["bearing"] // GRAUS) % N
        st = e["setores"][s]
        st["n"] += 1
        ponto = None
        if r["dist_km"] > st["km"]:
            ponto = {"hex": r["hex"], "ts": r["ts"], "lat": r["lat"], "lon": r["lon"], "alt": r["alt"],
                     "gs": r["gs"], "km": round(r["dist_km"], 1)}
            st["km"], st["r"] = r["dist_km"], ponto
        if r["alt"] is not None:
            f = sum(r["alt"] >= x for x in FAIXAS)
            st["f"][f] = max(st["f"][f], r["dist_km"])
        for k, c in MEDIDAS.items():
            if r[c] is not None and r[c] > e["rec"].get(k, {"v": 0})["v"] and any(_confirma_valor(k, r, v) for v in viz):
                e["rec"][k] = {"v": r[c], "hex": r["hex"], "ts": r["ts"], "lat": r["lat"], "lon": r["lon"],
                               "alt": r["alt"], "gs": r["gs"], "km": round(r["dist_km"], 1)}
        v = e["vistos"].setdefault(r["hex"], [0, r["ts"], r["ts"], "0"])     # n, primeira, última, setores (bits)
        v[0] += 1
        v[1], v[2] = min(v[1], r["ts"]), max(v[2], r["ts"])
        v[3] = format(int(v[3], 16) | 1 << s, "x")
    e["ate"] = max(e["ate"], ate)


def _atualizar():
    e = _cache["estado"] or _carregar()
    ate = time.time() - ESPERA
    linhas = db.get_conn().execute(
        """SELECT hex, ts, lat, lon, alt, gs, dist_km, bearing FROM positions
           WHERE ts > ? AND dist_km IS NOT NULL ORDER BY hex, ts""", (e["ate"] - VIZINHO_S,)).fetchall()
    ate = min(ate, max((r["ts"] for r in linhas), default=e["ate"]))      # nunca à frente do que está gravado
    antes = e["n"]
    _juntar(e, linhas, e["ate"], ate)
    if e["n"] != antes or _cache["estado"] is None:
        try:
            db.set_meta("antena", json.dumps(e, separators=(",", ":")))
        except sqlite3.OperationalError:      # base de dados ocupada: fica em memória e grava-se na próxima
            db.get_conn().rollback()
    _cache["estado"] = e
    return e


# ------------------------------------------------------------------ dados de cada avião
def _tipos(e):
    """hex -> modelo, para os aviões que a antena viu (base + o que este servidor já sabe)."""
    t = dict(_ler_base().get("tipos", {}))
    t.update((r["hex"], r["icao_type"]) for r in
             db.get_conn().execute("SELECT hex, icao_type FROM aircraft WHERE icao_type IS NOT NULL"))
    return {h: x for h, x in t.items() if h in e["vistos"]}


def _aviao(hex_code):
    """Matrícula e modelo (o dono não: pode ser uma pessoa)."""
    d = dict(_ler_base().get("avioes", {}).get(hex_code, {}))
    r = db.get_conn().execute("SELECT registration, icao_type, type_name, manufacturer FROM aircraft WHERE hex=?",
                              (hex_code,)).fetchone()
    if r:
        d.update((k, r[k]) for k in r.keys() if r[k] is not None)
    return d


def voo(hex_code, ts):
    """O voo gravado que passa pelo instante ts: indicativo e caminho [ts, lat, lon, alt]."""
    p = db.get_conn().execute(
        "SELECT ts, lat, lon, alt, flight FROM positions WHERE hex=? AND ts BETWEEN ? AND ? ORDER BY ts",
        (hex_code, ts - 6 * 3600, ts + 6 * 3600)).fetchall()
    if not any(abs(x["ts"] - ts) < 1 for x in p):          # já não está nesta base de dados
        g = _ler_base().get("voos", {}).get(f"{hex_code}-{int(ts)}")
        return dict(g, gravado=False) if g else None
    c = min(range(len(p)), key=lambda i: abs(p[i]["ts"] - ts))
    a = b = c
    while a and p[a]["ts"] - p[a - 1]["ts"] <= PARAGEM_S:
        a -= 1
    while b + 1 < len(p) and p[b + 1]["ts"] - p[b]["ts"] <= PARAGEM_S:
        b += 1
    seg = p[a:b + 1]
    passo = max(1, math.ceil(len(seg) / 70))
    pts = [x for i, x in enumerate(seg) if i % passo == 0 or i == len(seg) - 1 or i == c - a]
    return {"hex": hex_code, "flight": next((x["flight"] for x in reversed(seg) if x["flight"]), None),
            "de": seg[0]["ts"], "ate": seg[-1]["ts"], "gravado": True,
            "pts": [[round(x["ts"]), round(x["lat"], 4), round(x["lon"], 4), x["alt"]] for x in pts]}


def _com_nome(d):
    g = voo(d["hex"], d["ts"]) or {}
    return dict(d, flight=g.get("flight"), **_aviao(d["hex"]))


# ------------------------------------------------------------------ resultado para o site
def _sombras(setores):
    """Junta os setores em sombra seguidos (tolera um setor bom pelo meio): [de, até, menor alcance, direção]."""
    mau = [s["sombra"] for s in setores]
    for i in range(N):
        if not mau[i] and mau[i - 1] and setores[(i + 1) % N]["sombra"]:
            mau[i] = True
    if all(mau) or not any(mau):
        return []
    out, ini = [], next(i for i in range(N) if mau[i] and not mau[i - 1])
    i = 0
    while i < N:
        if not mau[(ini + i) % N]:
            i += 1
            continue
        j = i
        while j < N and mau[(ini + j) % N]:
            j += 1
        arco = [setores[(ini + k) % N] for k in range(i, j)]
        pior = min(arco, key=lambda s: s["km"])
        out.append({"de": arco[0]["de"], "ate": arco[-1]["ate"], "pior_km": pior["km"],
                    "pior_dir": pior["de"] + GRAUS / 2, "graus": len(arco) * GRAUS})
        i = j
    return sorted(out, key=lambda a: -a["graus"])


def dados():
    with _lock:
        if _cache["dados"] and time.time() - _cache["t"] < 60:
            return _cache["dados"]
        e = _atualizar()
        contagem = [0] * N
        for v in e["vistos"].values():
            m = int(v[3], 16)
            for i in range(N):
                contagem[i] += m >> i & 1
        bons = sorted(s["km"] for s in e["setores"] if s["n"] >= MIN_POS)
        ref = bons[int(len(bons) * 0.75)] if bons else 0
        setores = [{"de": i * GRAUS, "ate": (i + 1) * GRAUS, "km": round(s["km"], 1), "n": s["n"], "avioes": contagem[i],
                    "faixas": [round(x, 1) for x in s["f"]], "recorde": _com_nome(s["r"]) if s["r"] else None,
                    "sombra": bool(s["n"] >= MIN_POS and s["km"] < SOMBRA * ref)} for i, s in enumerate(e["setores"])]

        tipos, por_tipo = _tipos(e), {}
        for h, t in tipos.items():
            por_tipo.setdefault(t, []).append(h)
        raros = []
        for t, hs in por_tipo.items():
            if len(hs) == 1:
                n, t0, t1, _ = e["vistos"][hs[0]]
                raros.append({"hex": hs[0], "ts": t0, "n": n, "ultima": t1, **_aviao(hs[0])})
        raros.sort(key=lambda r: (r["n"], r["ts"]))            # o que a antena apanhou menos vezes vem primeiro
        recordes = [dict(_com_nome(e["rec"][k]), tipo=k) for k in MEDIDAS if k in e["rec"]]
        if raros:
            recordes.append(dict(_com_nome(raros[0]), tipo="raro"))
        out = {"receptor": config.RECEIVER, "setor": GRAUS, "faixas_ft": FAIXAS, "desde": e["desde"], "ate": e["ate"],
               "posicoes": e["n"], "excluidas": len(e["isoladas"]), "avioes": len(e["vistos"]), "com_modelo": len(tipos),
               "ref_km": round(ref, 1), "setores": setores, "sombras": _sombras(setores),
               "recordes": recordes, "raros": raros}
        _cache.update(t=time.time(), dados=out)
        return out


def maximo_km():
    r = next((r for r in dados()["recordes"] if r["tipo"] == "dist"), None)
    return r["km"] if r else 0


def filtro_sql():
    """Para analysis.coverage(): condição SQL que deixa só as posições aceites, com as mesmas regras do mapa do alcance."""
    dados()
    e, conn = _cache["estado"], db.get_conn()
    conn.execute("CREATE TEMP TABLE IF NOT EXISTS isoladas (hex TEXT, ts REAL, PRIMARY KEY (hex, ts)) WITHOUT ROWID")
    conn.executemany("INSERT OR IGNORE INTO temp.isoladas VALUES (?, ?)", e["isoladas"])
    conn.commit()
    return (" AND ts <= ? AND NOT EXISTS (SELECT 1 FROM temp.isoladas i WHERE i.hex = positions.hex AND i.ts = positions.ts)",
            [e["ate"]])


def gerar():
    """Escreve antena_base.json com o que a base de dados desta antena já provou."""
    _cache.update(dados=None)
    d = dados()
    e = _cache["estado"]
    pontos = [r for r in d["recordes"]] + d["raros"] + [s["recorde"] for s in d["setores"] if s["recorde"]]
    voos = {}
    for p in pontos:
        g = voo(p["hex"], p["ts"])
        if g:
            g.pop("gravado")
            voos[f"{p['hex']}-{int(p['ts'])}"] = g
    base = {"gerado_de": os.path.basename(config.DB_PATH), "estado": dict(e, base=0), "tipos": _tipos(e),
            "avioes": {p["hex"]: _aviao(p["hex"]) for p in pontos}, "voos": voos}
    with open(BASE, "w", encoding="utf-8") as f:
        json.dump(base, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{BASE}: {d['posicoes']} posições de {d['avioes']} aviões, {len(voos)} voos")


if __name__ == "__main__":
    db.init_db()
    gerar()
