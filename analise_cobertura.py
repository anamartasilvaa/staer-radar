"""
Gera os elementos de cobertura para o RELATÓRIO a partir dos dados recolhidos:

  relatorio/cobertura_polar.png   alcance máximo por azimute vs horizonte rádio
  relatorio/cobertura_mapa.html   mapa (OSM) com as posições recebidas e setores suspeitos
  relatorio/cobertura.csv         tabela por setor
  relatorio/resumo.txt            texto com os setores com possível obstrução

Uso:  python analise_cobertura.py [--hours 24] [--sector 5]
"""
import argparse
import csv
import json
import math
import os

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

import analysis  # noqa: E402
import config  # noqa: E402
import db  # noqa: E402

OUT = os.path.join(config.BASE_DIR, "relatorio")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--hours", type=float, default=None, help="só as últimas N horas")
    ap.add_argument("--sector", type=int, default=5, help="largura do setor (graus)")
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    db.init_db()
    rx = db.get_meta("receiver")
    if rx:
        config.RECEIVER.update(json.loads(rx))

    cov = analysis.coverage(args.sector, args.hours)
    secs = cov["sectors"]

    # ---------- CSV
    with open(os.path.join(OUT, "cobertura.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(secs[0].keys()))
        w.writeheader()
        w.writerows(secs)

    # ---------- gráfico polar
    theta = [math.radians((s["bearing_from"] + s["bearing_to"]) / 2) for s in secs]
    rng = [s["max_km"] for s in secs]
    hor = [s["horizon_km"] or 0 for s in secs]
    fig = plt.figure(figsize=(8, 8))
    ax = fig.add_subplot(projection="polar")
    ax.set_theta_zero_location("N")
    ax.set_theta_direction(-1)
    width = math.radians(args.sector)
    colors = ["#e4572e" if s["suspect"] else "#2e86de" for s in secs]
    ax.bar(theta, rng, width=width, color=colors, alpha=0.75, edgecolor="white", linewidth=0.4,
           label="Alcance máximo observado")
    ax.plot(theta + theta[:1], hor + hor[:1], "--", color="#f0a202", lw=1.5,
            label="Horizonte rádio teórico (k=4/3)")
    ax.set_title(f"Cobertura do recetor 1090 MHz\n({config.RECEIVER['lat']:.4f}, "
                 f"{config.RECEIVER['lon']:.4f}) – setores de {args.sector}°", pad=20)
    ax.legend(loc="lower left", bbox_to_anchor=(-0.1, -0.12), fontsize=9)
    fig.savefig(os.path.join(OUT, "cobertura_polar.png"), dpi=150, bbox_inches="tight")

    # ---------- mapa HTML com as posições recebidas
    pts = db.get_conn().execute(
        "SELECT lat, lon, alt FROM positions ORDER BY RANDOM() LIMIT 20000").fetchall()
    pts_js = json.dumps([[round(p["lat"], 4), round(p["lon"], 4), p["alt"] or 0] for p in pts])
    sus_js = json.dumps([[s["bearing_from"], s["bearing_to"], s["max_km"]] for s in secs if s["suspect"]])
    html = f"""<!doctype html><html><head><meta charset="utf-8"><title>Cobertura</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>html,body,#m{{height:100%;margin:0}}</style></head><body><div id="m"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script><script>
const RX=[{config.RECEIVER['lat']},{config.RECEIVER['lon']}], P={pts_js}, S={sus_js}, MED={cov['median_max_km']};
const m=L.map('m').setView(RX,8);
L.tileLayer('https://{{s}}.tile.openstreetmap.org/{{z}}/{{x}}/{{y}}.png',{{attribution:'&copy; OpenStreetMap'}}).addTo(m);
const col=a=>`hsl(${{20+Math.min(a/40000,1)*260}},90%,55%)`;
P.forEach(p=>L.circleMarker([p[0],p[1]],{{radius:1.5,stroke:false,fillColor:col(p[2]),fillOpacity:.7}}).addTo(m));
function dp(b,km){{const R=6371,d=km/R,br=b*Math.PI/180,p1=RX[0]*Math.PI/180,l1=RX[1]*Math.PI/180;
const p2=Math.asin(Math.sin(p1)*Math.cos(d)+Math.cos(p1)*Math.sin(d)*Math.cos(br));
const l2=l1+Math.atan2(Math.sin(br)*Math.sin(d)*Math.cos(p1),Math.cos(d)-Math.sin(p1)*Math.sin(p2));
return [p2*180/Math.PI,l2*180/Math.PI];}}
S.forEach(s=>{{const w=[RX];for(let b=s[0];b<=s[1];b++)w.push(dp(b,Math.max(MED,50)));
L.polygon(w,{{color:'red',weight:1,fillOpacity:.2}}).bindTooltip('Possível obstrução '+s[0]+'°–'+s[1]+'°').addTo(m);}});
L.circleMarker(RX,{{radius:6,color:'#fff',fillColor:'#3ea6ff',fillOpacity:1}}).bindTooltip('Recetor').addTo(m);
</script></body></html>"""
    with open(os.path.join(OUT, "cobertura_mapa.html"), "w", encoding="utf-8") as f:
        f.write(html)

    # ---------- resumo
    sus = [s for s in secs if s["suspect"]]
    lines = [f"Posições analisadas: {sum(s['n'] for s in secs)}",
             f"Alcance máximo (mediana dos setores): {cov['median_max_km']} km",
             f"Alcance máximo absoluto: {max(rng):.1f} km", "",
             f"Setores com possível obstrução (alcance < 40% do alcance de referência = {cov['ref_max_km']} km):"]
    lines += [f"  {s['bearing_from']:3d}°–{s['bearing_to']:3d}°: alcance {s['max_km']} km, "
              f"horizonte {s['horizon_km']} km, {s['n']} posições" for s in sus] or ["  nenhum"]
    txt = "\n".join(lines)
    with open(os.path.join(OUT, "resumo.txt"), "w", encoding="utf-8") as f:
        f.write(txt + "\n")
    print(txt)
    print(f"\nFicheiros gerados em {OUT}")


if __name__ == "__main__":
    main()
