"""
Análise de cobertura do recetor (para o relatório).

Para cada setor de azimute calcula a distância máxima a que foram recebidas posições
e compara-a com o horizonte rádio teórico para a altitude das aeronaves nesse setor.
Setores com alcance muito inferior ao esperado indicam obstáculos
(edifícios, relevo, estruturas metálicas, etc.) que atenuam ou bloqueiam o sinal 1090 MHz.
"""
import time

import antena
import config
import db
import geo


def coverage(sector_deg=5, hours=None, min_alt_ft=None, max_alt_ft=None, min_n=20):
    # as contas por setor são feitas pelo SQLite: ler as posições uma a uma em Python demorava vários segundos
    n_sec = int(360 / sector_deg)
    q = " FROM positions WHERE dist_km IS NOT NULL"
    # só posições confirmadas por outra do mesmo avião (antena.py): uma isolada pode ser um erro de descodificação
    so_confirmadas, args = antena.filtro_sql()
    q += so_confirmadas
    if hours:
        q += " AND ts >= ?"
        args.append(time.time() - hours * 3600)
    if min_alt_ft is not None:
        q += " AND alt >= ?"
        args.append(min_alt_ft)
    if max_alt_ft is not None:
        q += " AND alt <= ?"
        args.append(max_alt_ft)

    sec = [{"n": 0, "max_km": 0.0, "alt_at_max": None, "max_alt": 0, "rssi_sum": 0.0, "rssi_n": 0}
           for _ in range(n_sec)]
    setor = f"CAST(bearing / {float(sector_deg)} AS INTEGER) % {n_sec} AS i"
    conn = db.get_conn()
    for r in conn.execute(f"SELECT {setor}, COUNT(*) AS n, MAX(alt) AS alt, SUM(rssi) AS rs, COUNT(rssi) AS rn{q} GROUP BY i", args):
        sec[r["i"]].update(n=r["n"], max_alt=max(r["alt"] or 0, 0), rssi_sum=r["rs"] or 0.0, rssi_n=r["rn"])
    # com um só MAX(), o SQLite devolve a altitude da linha que tem a distância máxima
    for r in conn.execute(f"SELECT {setor}, MAX(dist_km) AS d, alt{q} GROUP BY i", args):
        sec[r["i"]].update(max_km=r["d"], alt_at_max=r["alt"])

    h_rx = config.RECEIVER.get("alt_m", 30)
    valid = sorted(s["max_km"] for s in sec if s["n"] >= min_n)
    median = valid[len(valid) // 2] if valid else 0
    ref = valid[int(len(valid) * 0.75)] if valid else 0   # percentil 75 = alcance "típico bom"
    out = []
    for i, s in enumerate(sec):
        horizon = geo.radio_horizon_km(h_rx, geo.ft_to_m(s["max_alt"])) if s["max_alt"] else None
        ratio = s["max_km"] / horizon if horizon else None
        # Critério de possível obstrução: o setor tem amostra suficiente mas o seu alcance
        # é inferior a 40% do alcance típico dos melhores setores (percentil 75).
        # (com poucos dados o critério dá falsos positivos -> recolher várias horas)
        suspect = bool(s["n"] >= min_n and ref and s["max_km"] < 0.4 * ref)
        out.append({
            "bearing_from": i * sector_deg, "bearing_to": (i + 1) * sector_deg,
            "n": s["n"], "max_km": round(s["max_km"], 1), "alt_at_max_ft": s["alt_at_max"],
            "max_alt_ft": s["max_alt"],
            "horizon_km": round(horizon, 1) if horizon else None,
            "ratio": round(ratio, 2) if ratio is not None else None,
            "rssi_avg": round(s["rssi_sum"] / s["rssi_n"], 1) if s["rssi_n"] else None,
            "suspect": suspect,
        })
    return {"receiver": config.RECEIVER, "sector_deg": sector_deg,
            "median_max_km": round(median, 1),
            "ref_max_km": round(ref, 1), "sectors": out}
