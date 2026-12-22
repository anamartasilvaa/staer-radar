"""
Prepara static/ceu_antena.json, usado pela vista do céu (static/ceu.js). Só usa dados reais:

  horizonte  altura do relevo em cada direção, vista da antena, com o modelo digital do terreno
             Terrain Tiles (AWS Open Data), o mesmo da vista 3D;
  sombra     em cada direção, até que altura no céu a antena ouviu aviões em cruzeiro (acima de
             25 000 pés), com as posições gravadas na base de dados. Conta o 3.º avião mais baixo de
             cada setor de 5 graus e, depois, a mediana com os dois setores vizinhos, para que
             meia dúzia de aviões não decida sozinha.

    python gerar_ceu.py                 (precisa de: pip install requests pillow)
"""
import datetime
import json
import math
import os
import sqlite3

import config

RAIO_KM = 6371 * 4 / 3          # raio da Terra com a refração normal das ondas de rádio (k = 4/3)
CRUZEIRO_FT = 25000
SETOR = 5
SAIDA = os.path.join(config.BASE_DIR, "static", "ceu_antena.json")
TERRENO = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"


def altura_graus(alt_m, dist_km, antena_m):
    """Ângulo acima do horizonte, com a curvatura da Terra descontada."""
    desce = dist_km ** 2 / (2 * RAIO_KM) * 1000
    return math.degrees(math.atan2(alt_m - antena_m - desce, dist_km * 1000))


# ----------------------------------------------------------------------------- relevo
_mosaicos = {}


def _solo(lat, lon, z):
    import io
    import requests
    from PIL import Image
    n = 2 ** z * 256
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    k = (z, int(x // 256), int(y // 256))
    if k not in _mosaicos:
        r = requests.get(TERRENO.format(z=k[0], x=k[1], y=k[2]), timeout=30)
        r.raise_for_status()
        _mosaicos[k] = Image.open(io.BytesIO(r.content)).convert("RGB").load()
    r, g, b = _mosaicos[k][int(x % 256), int(y % 256)]
    return max(r * 256 + g + b / 256 - 32768, 0)          # no mar conta a superfície da água


def horizonte(lat, lon, acima_solo_m):
    solo = _solo(lat, lon, 12)
    out = []
    for az in range(360):
        melhor, d = -9.0, 0.15
        while d < 130:
            z = 12 if d < 15 else 10 if d < 60 else 9
            la = lat + d / 111.19 * math.cos(math.radians(az))
            lo = lon + d / 111.19 * math.sin(math.radians(az)) / math.cos(math.radians(lat))
            melhor = max(melhor, altura_graus(_solo(la, lo, z), d, solo + acima_solo_m))
            d *= 1.015
        out.append(round(melhor, 2))
    return round(solo), out


# ----------------------------------------------------------------------------- sombra da antena
def _dist(a, b):
    x = math.radians(b[1] - a[1]) * math.cos(math.radians((a[0] + b[0]) / 2))
    return 6371 * math.hypot(x, math.radians(b[0] - a[0]))


def _seguidas(a, b):
    """Duas posições do mesmo avião, a menos de 120 s e a uma distância possível em voo."""
    dt = abs(a[1] - b[1])
    return a[0] == b[0] and dt < 120 and _dist(a[2:4], b[2:4]) <= 0.36 * dt + 1


def _mediana3(v, i):
    perto = sorted(x for x in (v[i - 1], v[i], v[(i + 1) % len(v)]) if x is not None)
    return round(perto[len(perto) // 2], 1) if perto else None


def sombra(caminho_db, antena_m):
    c = sqlite3.connect(f"file:{caminho_db}?mode=ro", uri=True)
    p = c.execute("SELECT hex, ts, lat, lon, alt, dist_km, bearing FROM positions "
                  "WHERE alt > 0 AND dist_km IS NOT NULL ORDER BY hex, ts").fetchall()
    n_set = 360 // SETOR
    minimos = [{} for _ in range(n_set)]
    maximo = [0.0] * n_set
    usadas = 0
    for i, a in enumerate(p):
        if a[4] < CRUZEIRO_FT or a[5] < 3:
            continue
        if not (i and _seguidas(p[i - 1], a)) and not (i + 1 < len(p) and _seguidas(a, p[i + 1])):
            continue                                       # posição isolada: provável erro de descodificação
        s = int(a[6] // SETOR) % n_set
        g = altura_graus(a[4] * 0.3048, a[5], antena_m)
        minimos[s][a[0]] = min(g, minimos[s].get(a[0], 90))
        maximo[s] = max(maximo[s], a[5])
        usadas += 1
    graus = [sorted(m.values())[2] if len(m) >= 3 else None for m in minimos]
    dia = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).date().isoformat()  # noqa: E731
    ts = [a[1] for a in p]
    return {"setor": SETOR, "cruzeiro_ft": CRUZEIRO_FT, "de": dia(min(ts)), "ate": dia(max(ts)), "posicoes": usadas,
            "avioes": len({h for m in minimos for h in m}),
            "graus": [_mediana3(graus, i) for i in range(n_set)],
            "n_avioes": [len(m) for m in minimos], "max_km": [round(k) for k in maximo]}


if __name__ == "__main__":
    import db
    rx = dict(config.RECEIVER)
    guardado = db.get_meta("receiver")
    if guardado:
        rx.update(json.loads(guardado))
    solo, perfil = horizonte(rx["lat"], rx["lon"], rx["alt_m"])
    dados = {"lat": rx["lat"], "lon": rx["lon"], "solo_m": solo, "acima_solo_m": rx["alt_m"], "horizonte": perfil,
             "sombra": sombra(config.DB_PATH, solo + rx["alt_m"])}
    with open(SAIDA, "w", encoding="utf-8") as f:
        json.dump(dados, f, separators=(",", ":"))
    print(f"Gravado em {SAIDA}")
