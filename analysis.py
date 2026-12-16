"""
Análise de cobertura do recetor (para o relatório).

Para cada setor de azimute calcula a distância máxima a que foram recebidas posições
e compara-a com o horizonte rádio teórico para a altitude das aeronaves nesse setor.
Setores com alcance muito inferior ao esperado indicam obstáculos
(edifícios, relevo, estruturas metálicas, etc.) que atenuam ou bloqueiam o sinal 1090 MHz.
"""
import time

import config
import db
import geo


def coverage(sector_deg=5, hours=None, min_alt_ft=None, max_alt_ft=None, min_n=20):
    q = "SELECT dist_km, bearing, alt, rssi FROM positions WHERE dist_km IS NOT NULL"
    args = []
    if hours:
        q += " AND ts >= ?"
        args.append(time.time() - hours * 3600)
    if min_alt_ft is not None:
        q += " AND alt >= ?"
        args.append(min_alt_ft)
    if max_alt_ft is not None:
        q += " AND alt <= ?"
        args.append(max_alt_ft)

    n_sec = int(360 / sector_deg)
    sec = [{"n": 0, "max_km": 0.0, "alt_at_max": None, "max_alt": 0, "rssi_sum": 0.0, "rssi_n": 0}
           for _ in range(n_sec)]
    for r in db.get_conn().execute(q, args):
        s = sec[int(r["bearing"] // sector_deg) % n_sec]
        s["n"] += 1
        if r["dist_km"] > s["max_km"]:
            s["max_km"], s["alt_at_max"] = r["dist_km"], r["alt"]
        if r["alt"] and r["alt"] > s["max_alt"]:
            s["max_alt"] = r["alt"]
        if r["rssi"] is not None:
            s["rssi_sum"] += r["rssi"]
            s["rssi_n"] += 1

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
