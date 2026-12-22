/* =============================================================================
   STAER Radar – Rede mundial: milhares de aviões desenhados num só <canvas>
   (com um elemento HTML por avião o browser ficava lento).
   - perto (zoom >= 6): aviões ao vivo da zona que se está a ver (S.ac);
   - longe (zoom < 6) e à volta da zona: o mundo inteiro (/api/mundo), lido de poucos
     em poucos minutos; entre leituras a posição é estimada pelo rumo e velocidade.
   Usa variáveis globais do app.js e do liveries.js.
   ============================================================================= */
const ZOOM_PERTO = 6, ZONA_KM = 455;
const mundoLonge = () => S.src === "rede" && map.getZoom() < ZOOM_PERTO;
const W = { ac: new Map(), v: null, chave: null, lido: 0, skew: 0, cv: null, ctx: null, hits: [], centro: null, disp: new Map(), suja: true, ult: 0, dica: null, n: 0 };

function initMundo() {
  const pane = map.createPane("mundo"); pane.style.zIndex = 590; pane.style.pointerEvents = "none";
  W.cv = L.DomUtil.create("canvas", "mundo-cv leaflet-zoom-hide", pane);
  W.ctx = W.cv.getContext("2d");
  map.on("move zoomend resize viewreset", () => { W.suja = true; });
  map.on("mousemove", (e) => {
    if (S.src !== "rede" || S.replay) return;
    const h = mundoEm(e.containerPoint, 2);
    map.getContainer().style.cursor = h ? "pointer" : "";
    if (!h || h.hex === S.selected) { W.dica?.remove(); W.dica = null; return; }
    if (W.dica && W.dica._hex === h.hex) return;
    W.dica?.remove();
    W.dica = L.tooltip({ direction: "top", offset: [0, -12], className: "plane-label" }).setLatLng(map.containerPointToLatLng([h.x, h.y]))
      .setContent(esc(textoAviao(h.a))).addTo(map);
    W.dica._hex = h.hex;
  });
  map.on("movestart mouseout", () => { W.dica?.remove(); W.dica = null; });
}
const textoAviao = (a) => `${a.flight || a.hex.toUpperCase()}${a.alt != null && !a.on_ground ? " · " + nf(Math.round(a.alt / 100) * 100) + " ft" : ""}`;

/* ------------------------------------------------------------ dados do mundo */
async function loadMundo() {
  if (S.src !== "rede" || S.replay || document.hidden) return;
  const p = F.get(); p.delete("only_pos");
  const chave = p.toString();
  if (W.chave === chave && W.v) p.set("v", W.v);
  let d;
  try {
    const r = await fetch("/api/mundo?" + p);
    if (r.status === 204 || !r.ok) return;
    d = await r.json();
  } catch (e) { return; }
  if (S.src !== "rede") return;
  W.chave = chave; W.v = d.versao; W.lido = d.lido; W.skew = Date.now() / 1000 - d.now;
  const novo = new Map();
  for (const [hex, flight, lat, lon, alt, gs, track, gnd, ts, icao_type, category, emergency, vrate, country] of d.aircraft) {
    const a = { hex, flight, lat, lon, alt, gs, track, on_ground: !!gnd, ts, icao_type, category, emergency: emergency ? "emergência" : null, vrate, country };
    a.cls = planeClass(a);
    if (!gnd && gs && track != null) {                        // graus por segundo
      const k = gs * 1.852 / 3600 / 111.2;
      a.vy = k * Math.cos(rad(track)); a.vx = k * Math.sin(rad(track)) / Math.max(0.05, Math.cos(rad(lat)));
    }
    novo.set(hex, a);
  }
  W.ac = novo; W.suja = true;
  if (mundoLonge()) refresh();
}

/* ------------------------------------------------------------ ícones (desenhados uma vez e reutilizados) */
const SPRITES = new Map(), SPRITE_PX = 112;
function sprite(a, cls, sel) {
  let cor;
  if (a.emergency) cor = "!"; else if (sel) cor = "*";
  else if (colorMode === "alt") cor = a.on_ground ? "g" : a.alt == null ? "?" : Math.round(a.alt / 2000);
  else if (colorMode === "liv") { const l = liveryOf(a); cor = l.t + l.f + (l.e || l.a); }
  else cor = a.on_ground ? "g" : "v";
  const k = cls + "|" + colorMode + "|" + cor;
  let s = SPRITES.get(k);
  if (!s) {
    s = { img: null }; SPRITES.set(k, s);
    const div = document.createElement("div"); div.innerHTML = planeTopSvg(cls);
    const svg = div.firstElementChild;
    paintTop(svg, colorMode === "alt" && a.alt != null ? { ...a, alt: Math.round(a.alt / 2000) * 2000 } : a, colorMode, sel);
    svg.querySelectorAll(".ol *").forEach((e) => { for (const [n, v] of [["fill", "#1c1626"], ["stroke", "#1c1626"], ["stroke-width", "2.4"], ["stroke-linejoin", "round"]]) e.setAttribute(n, v); });
    svg.setAttribute("width", SPRITE_PX); svg.setAttribute("height", SPRITE_PX);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas"); c.width = c.height = SPRITE_PX;
      c.getContext("2d").drawImage(img, 0, 0, SPRITE_PX, SPRITE_PX); s.img = c; W.suja = true;
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
  }
  return s.img;
}

/* ------------------------------------------------------------ desenho */
function mundoFrame(t) {
  if (S.src !== "rede" || S.replay) { if (W.cv && W.n >= 0) { W.n = -1; W.cv.style.display = "none"; W.hits = []; } return; }
  const perto = map.getZoom() >= ZOOM_PERTO;
  if (!W.suja && t - W.ult < (perto ? (W.n > 600 ? 120 : 60) : 1000)) return;
  if (document.hidden || in3D()) return;
  if (W.n > 2500 && t - W.ult < 160) return;        // com milhares de aviões, não redesenhar a cada passo do arrasto
  W.suja = false;
  const dt = Math.min(0.5, (t - W.ult) / 1000); W.ult = t;
  desenharMundo(t, dt, perto);
}
function desenharMundo(t, dt, perto) {
  const cv = W.cv, ctx = W.ctx, size = map.getSize(), dpr = Math.min(2, devicePixelRatio || 1), z = map.getZoom();
  if (cv.width !== Math.round(size.x * dpr) || cv.height !== Math.round(size.y * dpr)) {
    cv.width = Math.round(size.x * dpr); cv.height = Math.round(size.y * dpr); cv.style.width = size.x + "px"; cv.style.height = size.y + "px";
  }
  cv.style.display = "";
  L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([0, 0]));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, size.x, size.y);
  const mundoPx = 256 * 2 ** z, o = map.getPixelBounds().min, hits = [];
  const px = (lon) => (lon + 180) / 360 * mundoPx - o.x;
  const py = (lat) => { const s = Math.sin(rad(Math.max(-85, Math.min(85, lat)))); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * mundoPx - o.y; };
  const pz = z < 3 ? 0.22 : z < 4 ? 0.28 : z < 5 ? 0.35 : z < 6 ? 0.45 : z < 7 ? 0.6 : z < 8 ? 0.75 : z < 10 ? 0.95 : 1.2;
  const k = 1 - Math.exp(-dt * 2.5);
  let escolhido = null;

  const aviao = (a, x, y, cls, sel) => {
    const img = sprite(a, cls, sel), s = CLASS_SIZE[cls] * (sel ? Math.max(pz, 0.8) : pz);
    if (!img) return;
    const r = rad(a.track ?? 0), c = Math.cos(r) * dpr, n = Math.sin(r) * dpr;
    ctx.setTransform(c, n, -n, c, x * dpr, y * dpr);
    ctx.drawImage(img, -s / 2, -s / 2, s, s);
    if (!sel) hits.push({ x, y, hex: a.hex, a, r: s / 2 });
  };
  const por = (a, lat, lon, cls) => {
    const y = py(lat); if (y < -30 || y > size.y + 30) return;
    let x = px(lon); x -= Math.floor((x + 30) / mundoPx) * mundoPx;        // o mapa repete-se para os lados
    for (; x < size.x + 30; x += mundoPx) {
      if (a.hex === S.selected) { escolhido = { a, x, y, cls }; hits.push({ x, y, hex: a.hex, a, r: 14 }); continue; }
      aviao(a, x, y, cls, false);
    }
  };

  // rastos curtos dos aviões ao vivo
  if (perto && layerOn.trails) {
    ctx.lineCap = "round"; ctx.lineWidth = 2.5; ctx.globalAlpha = 0.5;
    for (const [hex, tr] of S.trails) {
      if (tr.length < 2 || hex === S.selected) continue;
      const x0 = px(tr[0][1]), y0 = py(tr[0][0]); if (x0 < -200 || x0 > size.x + 200 || y0 < -200 || y0 > size.y + 200) continue;
      ctx.strokeStyle = altColor(tr[tr.length - 1][2]); ctx.beginPath(); ctx.moveTo(x0, y0);
      for (let i = 1; i < tr.length; i++) ctx.lineTo(px(tr[i][1]), py(tr[i][0]));
      const d = W.disp.get(hex); if (d) ctx.lineTo(px(d[1]), py(d[0]));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // o mundo (posições estimadas)
  const agora = Date.now() / 1000 - W.skew, tf = $("fType").value, c = perto && W.centro;
  for (const a of W.ac.values()) {
    const vivo = S.ac.get(a.hex);
    if (vivo && vivo.lat != null && (perto || a.hex === S.selected)) continue;
    if (tf && typeGroup(a) !== tf) continue;
    let { lat, lon } = a;
    if (a.vx !== undefined) {
      // perto do chão e a descer, não se prolonga: deve estar quase a aterrar
      const s = Math.max(0, Math.min(agora - a.ts, a.alt != null && a.alt < 8000 && (a.vrate || 0) < 0 ? 150 : 1500));
      lat += a.vy * s; lon += a.vx * s;
    }
    if (c && Math.abs(lat - c[0]) < 4.2 && distKm(lat, lon, c[0], c[1]) < ZONA_KM) continue;   // aqui valem os dados ao vivo
    por(a, lat, lon, a.cls);
  }
  // os aviões ao vivo, com movimento suave entre leituras
  for (const a of S.ac.values()) {
    if (a.lat == null || (!perto && a.hex !== S.selected)) continue;
    let alvo = [a.lat, a.lon];
    if (!a.on_ground && a.gs && a.track != null) alvo = destPoint(a.lat, a.lon, a.track, (a.gs * 1.852 / 3600) * Math.min((t - a._t) / 1000, 60));
    let d = W.disp.get(a.hex);
    if (!d || distKm(d[0], d[1], alvo[0], alvo[1]) > 8) W.disp.set(a.hex, d = [alvo[0], alvo[1]]);
    else { d[0] += (alvo[0] - d[0]) * k; d[1] += (alvo[1] - d[1]) * k; }
    por(a, d[0], d[1], planeClass(a));
  }
  if (W.disp.size > S.ac.size + 200) for (const h of W.disp.keys()) if (!S.ac.has(h)) W.disp.delete(h);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (layerOn.labels && z >= 7) {
    ctx.font = "600 11px Figtree, sans-serif"; ctx.textBaseline = "middle"; ctx.lineWidth = 3; ctx.lineJoin = "round";
    const noite = document.documentElement.dataset.theme !== "rosa";
    ctx.strokeStyle = noite ? "#1c1626" : "#fff"; ctx.fillStyle = noite ? "#fff" : "#4a1838";
    for (const h of hits) { const s = h.a.flight || h.hex.toUpperCase(); ctx.strokeText(s, h.x + h.r + 2, h.y); ctx.fillText(s, h.x + h.r + 2, h.y); }
  }
  if (escolhido) {
    const e = escolhido;
    ctx.beginPath(); ctx.arc(e.x, e.y, 27, 0, 7); ctx.strokeStyle = "#cf2468"; ctx.lineWidth = 3; ctx.stroke();
    aviao(e.a, e.x, e.y, e.cls, true);
  }
  W.hits = hits; W.n = hits.length;
}

/* ------------------------------------------------------------ escolher um avião com o rato ou o dedo */
function mundoEm(p, folga) {
  let best = null, bd = 1e9;
  for (const h of W.hits) {
    const d = Math.hypot(h.x - p.x, h.y - p.y);
    if (d < h.r + folga && d < bd) { bd = d; best = h; }
  }
  return best;
}
function escolherNoMundo(p) {
  const h = mundoEm(p, matchMedia("(pointer: coarse)").matches ? 12 : 4);
  if (!h) return false;
  if (!S.ac.has(h.hex)) {
    const a = h.a, ll = map.containerPointToLatLng([h.x, h.y]).wrap();
    S.ac.set(h.hex, { ...a, lat: ll.lat, lon: ll.lng, _t: performance.now(), dist_km: distKm(S.rx.lat, S.rx.lon, ll.lat, ll.lng) });
  }
  SFX.pop(); select(h.hex);
  return true;
}
