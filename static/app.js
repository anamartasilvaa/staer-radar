/* =============================================================================
   STAER Radar – interface web (Leaflet + OpenStreetMap)
   Partes:  1) utilidades  2) mapa  3) dados ao vivo  4) aviões animados
            5) lista e filtros  6) cartão de detalhe  7) painel  8) caderneta
            9) máquina do tempo  10) modo apresentação  11) arranque
   ============================================================================= */
"use strict";

const REFRESH_MS = 3000;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nf = (n, d = 0) => (n == null ? "–" : Number(n).toLocaleString("pt-PT", { maximumFractionDigits: d }));
const store = {
  get(k, def) { try { const v = localStorage.getItem("staer." + k); return v == null ? def : JSON.parse(v); } catch (e) { return def; } },
  set(k, v) { try { localStorage.setItem("staer." + k, JSON.stringify(v)); } catch (e) {} },
};

const S = {                     // estado global da página
  rx: { lat: 41.178, lon: -8.608 },
  ac: new Map(),                // hex -> último estado recebido
  markers: new Map(),           // hex -> marcador Leaflet
  trails: new Map(),            // hex -> últimas posições (rasto)
  seenSession: new Set(),
  avisados: new Set(),          // emergências já avisadas
  firstLoad: true,
  selected: null, detail: null, trackPts: [],
  replay: null, tour: null,
  lastToast: 0,
  src: "prof",                  // fonte dos dados: "prof" (recetor local) ou "rede" (rede mundial)
};
S.src = (() => { try { const v = JSON.parse(localStorage.getItem("staer.fonte")); return v === "rede" ? "rede" : "prof"; } catch (e) { return "prof"; } })();
const srcQ = () => "src=" + S.src;
// a app do telemóvel abre esta página com ?src=rede#3d (só a vista 3D, sem cabeçalho)
const QS = new URLSearchParams(location.search);
if (QS.get("src") === "rede" || QS.get("src") === "prof") S.src = QS.get("src");
const EMBED3D = location.hash === "#3d";
if (EMBED3D) document.documentElement.classList.add("embed3d");
// cores dos aviões: "vivo" = amarelo bem visível, "liv" = cores da companhia, "alt" = cor pela altitude
let colorMode = store.get("cor", "vivo");

/* ============================================================ 1) utilidades */
// --- cor por altitude: pêssego → rosa → lilás → azul
const ALT_STOPS = [[0, [255, 154, 107]], [10000, [255, 79, 163]], [20000, [209, 92, 255]], [30000, [138, 107, 255]], [40000, [79, 168, 255]]];
function altColor(alt, ground) {
  if (ground) return "#b9a3b0";
  if (alt == null) return "#d7b8c9";
  const a = Math.max(0, Math.min(40000, alt));
  for (let i = 1; i < ALT_STOPS.length; i++) {
    const [a1, c1] = ALT_STOPS[i], [a0, c0] = ALT_STOPS[i - 1];
    if (a <= a1) { const t = (a - a0) / (a1 - a0); return `rgb(${c0.map((v, k) => Math.round(v + (c1[k] - v) * t)).join(",")})`; }
  }
  return "rgb(79,168,255)";
}

// --- geografia
const R_KM = 6371, rad = (d) => d * Math.PI / 180, deg = (r) => r * 180 / Math.PI;
function distKm(a1, o1, a2, o2) {
  const dp = rad(a2 - a1), dl = rad(o2 - o1);
  const h = Math.sin(dp / 2) ** 2 + Math.cos(rad(a1)) * Math.cos(rad(a2)) * Math.sin(dl / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.sqrt(h));
}
function destPoint(lat, lon, brg, km) {
  const d = km / R_KM, b = rad(brg), p1 = rad(lat), l1 = rad(lon);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [deg(p2), deg(l2)];
}

// --- sons (Web Audio, sem ficheiros). Só tocam depois de ligares o som
let audio = null, soundOn = store.get("sound", false);
function beep(notes, type = "sine", vol = 0.06) {
  if (!soundOn) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    let t = audio.currentTime;
    for (const [f, d] of notes) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = type; o.frequency.value = f; o.connect(g); g.connect(audio.destination);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.start(t); o.stop(t + d); t += d * 0.8;
    }
  } catch (e) {}
}
const SFX = {
  pop: () => beep([[880, 0.08], [1320, 0.1]]),
  click: () => beep([[660, 0.05]], "triangle", 0.04),
  badge: () => beep([[523, 0.12], [659, 0.12], [784, 0.12], [1046, 0.25]], "triangle", 0.07),
  alarm: () => beep([[880, 0.25], [660, 0.25], [880, 0.25], [660, 0.25]], "square", 0.05),
};

// --- notificações (toasts)
function toast(html, { icone = "plane", kind = "", onClick = null } = {}) {
  const t = document.createElement("div");
  t.className = "toast " + kind;
  t.innerHTML = `<span class="e">${ic(icone)}</span><div>${html}</div>`;
  if (onClick) t.onclick = onClick;
  $("toasts").appendChild(t);
  setTimeout(() => t.remove(), 4800);
  while ($("toasts").children.length > 4) $("toasts").firstChild.remove();
}

// --- confetti (desenhado num canvas, sem bibliotecas)
const confetti = (() => {
  const cv = $("confetti"), ctx = cv.getContext("2d");
  let parts = [], running = false;
  const COLORS = ["#cf2468", "#ee8fb2", "#ffffff", "#ffc400", "#8fb7d9"];
  function frame() {
    ctx.clearRect(0, 0, cv.width, cv.height);
    parts = parts.filter((p) => p.y < cv.height + 20 && p.life-- > 0);
    for (const p of parts) {
      p.vy += 0.18; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
      ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      ctx.restore();
    }
    if (parts.length) requestAnimationFrame(frame); else { running = false; ctx.clearRect(0, 0, cv.width, cv.height); }
  }
  return function burst(x = innerWidth / 2, y = innerHeight / 3, n = 70) {
    cv.width = innerWidth; cv.height = innerHeight;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 4 + Math.random() * 8;
      parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 5, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
        s: 6 + Math.random() * 7, c: COLORS[i % COLORS.length], life: 220 });
    }
    if (!running) { running = true; requestAnimationFrame(frame); }
  };
})();

// --- contador animado (números a "subir")
function countTo(el, to) {
  const from = Number(el.dataset.v || 0); el.dataset.v = to;
  if (from === to) { el.textContent = nf(to); return; }
  const t0 = performance.now(), dur = 700;
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    el.textContent = nf(Math.round(from + (to - from) * e));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ============================================================ 2) mapa */
const map = L.map("map", { zoomControl: true, worldCopyJump: true, minZoom: 2 }).setView([S.rx.lat, S.rx.lon], 8);
const VISTA_MUNDO = [[43, -2], innerWidth < 640 ? 4 : 5];       // por onde começa a Rede mundial
if (S.src === "rede" && !EMBED3D) map.setView(...VISTA_MUNDO, { animate: false });
globalThis.staerMapa = () => map;       // para a vista 3D (view3d.js)
initMundo();
map.zoomControl.setPosition("bottomleft");
map.createPane("base"); map.getPane("base").style.zIndex = 150;
// mapas base. "claro" e "escuro" são discretos de propósito: os aviões é que têm de sobressair
const BASEMAPS = {
  claro: { name: "Claro", url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", attr: "&copy; OpenStreetMap" },
  sat: { name: "Satélite", url: "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg", native: 14, attr: '<a href="https://cloudless.eox.at" target="_blank" rel="noopener">EOxCloudless</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025), CC BY-NC-SA 4.0' },
  escuro: { name: "Escuro", url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", attr: "&copy; OpenStreetMap" },
  relevo: { name: "Relevo", url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", attr: "&copy; OpenStreetMap, SRTM &copy; OpenTopoMap", maxZoom: 17 },
  rosa: { name: "Rosa", url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", attr: "&copy; OpenStreetMap" },
};
let baseKey = null, baseLayer = null;
function setBase(k) {
  const b = BASEMAPS[k] || BASEMAPS.claro;
  baseKey = BASEMAPS[k] ? k : "claro";
  if (baseLayer) map.removeLayer(baseLayer);
  // claro, rosa e escuro são vetoriais (mapabase.js): nítidos em qualquer ecrã. Os outros são imagens de 256 px,
  // que num ecrã com escala (125 %, 150 %…) ficavam esticadas: pede-se o nível de zoom acima
  baseLayer = camadaVetorial(baseKey) || L.tileLayer(b.url, { pane: "base", maxZoom: b.maxZoom || 18, maxNativeZoom: b.native || b.maxZoom || 18, attribution: b.attr,
    detectRetina: baseKey !== "relevo" || devicePixelRatio >= 1.75 });
  baseLayer.addTo(map);
  store.set("mapa", baseKey);
}
setBase(store.get("mapa", store.get("theme", "rosa") === "noite" ? "escuro" : "claro"));
// os aviões encolhem quando se vê o mapa de longe e crescem quando se aproxima
function scalePlanes() { const z = map.getZoom(); $("map").style.setProperty("--pz", z <= 5 ? 0.6 : z <= 6 ? 0.75 : z <= 7 ? 0.88 : z <= 9 ? 1 : 1.2); }
map.on("zoomend", scalePlanes); scalePlanes();

const liveLayer = L.layerGroup().addTo(map);
const trailLayer = L.layerGroup().addTo(map);
const selLayer = L.layerGroup().addTo(map);
let ringsLayer = null, coverageLayer = null;

const rxMarker = L.marker([S.rx.lat, S.rx.lon], {
  icon: L.divIcon({ className: "rx-icon", iconSize: [28, 28], html: `<div>${ic("radio-tower")}</div>` }), zIndexOffset: 1000,
}).bindTooltip("Antena do radar (recetor 1090 MHz)").addTo(map);
const sweep = L.marker([S.rx.lat, S.rx.lon], {
  icon: L.divIcon({ className: "radar-sweep", iconSize: [560, 560], html: "<div></div>" }), interactive: false, zIndexOffset: -1000,
});

const layerOn = store.get("layers", { radar: true, rings: true, labels: false, trails: true });
function setTool(id, on) { $(id).classList.toggle("on", on); }
function applyLayers() {
  setTool("lRadar", layerOn.radar); setTool("lRings", layerOn.rings); setTool("lLabels", layerOn.labels); setTool("lTrails", layerOn.trails);
  // o varrimento e os anéis são da antena local: na Rede mundial não fazem sentido
  if (layerOn.radar && S.src === "prof") sweep.addTo(map); else map.removeLayer(sweep);
  drawRings();
  if (layerOn.trails) trailLayer.addTo(map); else map.removeLayer(trailLayer);
  for (const [hex, m] of S.markers) updateLabel(m, S.ac.get(hex));
  store.set("layers", layerOn);
}
function drawRings() {
  if (ringsLayer) map.removeLayer(ringsLayer);
  ringsLayer = null;
  if (!layerOn.rings || S.src !== "prof") return;
  ringsLayer = L.layerGroup();
  for (const km of [50, 100, 200, 300]) {
    L.circle([S.rx.lat, S.rx.lon], { radius: km * 1000, color: "#cf2468", weight: 1.5, fill: false, opacity: 0.4, dashArray: "2 8", lineCap: "round" })
      .bindTooltip(`${km} km`, { sticky: true }).addTo(ringsLayer);
  }
  ringsLayer.addTo(map);
}
for (const [id, key] of [["lRadar", "radar"], ["lRings", "rings"], ["lLabels", "labels"], ["lTrails", "trails"]]) {
  $(id).onclick = () => { layerOn[key] = !layerOn[key]; SFX.click(); applyLayers(); };
}
function markColor() { document.querySelectorAll("#lpColors button").forEach((b) => b.classList.toggle("on", b.dataset.cor === colorMode)); }
document.querySelectorAll("#lpColors button").forEach((b) => (b.onclick = () => {
  SFX.click(); colorMode = b.dataset.cor; store.set("cor", colorMode); markColor();
  for (const [h, m] of S.markers) { const a = S.ac.get(h); if (a) styleMarker(m, a); }
  W.suja = true; renderList(); markLegend();
}));
markColor();

// --- vista 3D (carregada só quando é pedida)
let V3 = null;                                        // módulo view3d.js, depois de carregado
const in3D = () => !!(V3 && V3.is3dOpen());
function mark3D() { $("btn3dTop").classList.toggle("hidden", in3D()); if (S.selected) renderCard(); }
async function open3D() {
  SFX.click();
  if (S.replay) closeReplay();
  toggleLayersPanel(false);
  try {
    V3 = V3 || await import("/static/view3d.js");
    await V3.open3d();
    cad.unlockManual("v3d");
  } catch (e) {
    console.error(e);
    document.documentElement.classList.remove("embed3d");        // na app, sem 3D fica o mapa 2D
    toast(`Não foi possível abrir o 3D<small>${esc(e.message || e)}</small>`, { icone: "triangle-alert", kind: "danger" });
  }
  mark3D(); refresh();
}
$("btn3dTop").onclick = open3D;
addEventListener("staer3d", () => { mark3D(); W.suja = true; refresh(); });                  // o 3D foi fechado

$("btnHome").onclick = () => { SFX.click(); map.flyTo([S.rx.lat, S.rx.lon], 8, { duration: 1.2 }); };

// --- corredores aéreos observados: os trajetos reais das últimas horas sobrepostos.
//     Onde muitos aviões passam, as linhas acumulam-se e aparecem as aerovias usadas.
const corrRenderer = L.canvas({ padding: 0.3 });
let corrLayer = null, corrHours = 6;
async function drawCorridors(announce = false) {
  if (corrLayer) { map.removeLayer(corrLayer); corrLayer = null; }
  if (!$("lCorr").classList.contains("on")) return;
  let d;
  try { d = await (await fetch(`/api/corridors?hours=${corrHours}&since=${store.get("corrSince", 0)}`)).json(); } catch (e) { return; }
  if (!$("lCorr").classList.contains("on")) return;
  corrLayer = L.layerGroup();
  const op = Math.max(0.12, Math.min(0.55, 25 / Math.max(d.count, 1)));
  for (const t of d.tracks) {
    L.polyline(t, { renderer: corrRenderer, color: "#9b3cff", weight: 2.5, opacity: op, interactive: false, lineCap: "round" }).addTo(corrLayer);
  }
  corrLayer.addTo(map);
  corrLayer.eachLayer((l) => l.bringToBack && l.bringToBack());
  if (announce) toast(`Corredores aéreos: <b>${d.count}</b> trajetos das últimas ${d.hours} h<small>as linhas mais fortes são as rotas mais usadas</small>`, { icone: "route" });
}
// --- limpar rastos: apaga o que está desenhado e recomeça a partir de agora
$("btnClean").onclick = () => {
  SFX.click();
  S.trails.clear();
  trailLayer.clearLayers();
  store.set("corrSince", Date.now() / 1000);
  if (corrLayer) { map.removeLayer(corrLayer); corrLayer = null; }
  if ($("lCorr").classList.contains("on")) setTimeout(drawCorridors, 300);
  toggleLayersPanel(false);
  toast("Rastos limpos<small>os corredores recomeçam a partir de agora · os dados continuam guardados</small>", { icone: "eraser" });
};
$("lCorr").onclick = () => {
  SFX.click();
  $("lCorr").classList.toggle("on");
  store.set("corr", $("lCorr").classList.contains("on"));
  drawCorridors(true);
};
if (store.get("corr", false)) $("lCorr").classList.add("on");
setInterval(() => { if ($("lCorr").classList.contains("on")) drawCorridors(); }, 120000);

// --- espaço aéreo oficial (openAIP): CTR/TMA, zonas restritas, aeroportos, ajudas-rádio.
//     Os mosaicos passam pelo servidor (/tiles/openaip), que guarda a chave: nada a configurar aqui.
let aipLayer = null, aipOk = null;
async function aipAvailable() {
  if (aipOk === null) {
    try { aipOk = !!(await (await fetch("/api/status")).json()).openaip; } catch (e) { aipOk = false; }
  }
  return aipOk;
}
function drawAip() {
  if (aipLayer) { map.removeLayer(aipLayer); aipLayer = null; }
  if (!$("lAip").classList.contains("on")) return;
  aipLayer = L.tileLayer("/tiles/openaip/{z}/{x}/{y}.png",
    { minZoom: 4, maxZoom: 14, opacity: 0.9, attribution: "&copy; openAIP" });
  aipLayer.addTo(map);
}
$("lAip").onclick = async () => {
  SFX.click();
  if (!(await aipAvailable())) {
    toast("Espaço aéreo indisponível<small>falta o ficheiro openaip_key.txt com a chave do openaip.net na pasta do servidor</small>", { icone: "map" });
    return;
  }
  $("lAip").classList.toggle("on");
  store.set("aip", $("lAip").classList.contains("on"));
  drawAip();
};
if (store.get("aip", false)) aipAvailable().then((ok) => { if (ok) { $("lAip").classList.add("on"); drawAip(); } });

// --- botão do mapa base
// --- painel de camadas
function markBase() { document.querySelectorAll("#lpBases button").forEach((b) => b.classList.toggle("on", b.dataset.base === baseKey)); }
document.querySelectorAll("#lpBases button").forEach((b) => (b.onclick = () => { SFX.click(); setBase(b.dataset.base); markBase(); }));
markBase();
function toggleLayersPanel(open) {
  const p = $("layersPanel"), show = open ?? p.classList.contains("hidden");
  p.classList.toggle("hidden", !show); $("btnLayers").classList.toggle("on", show);
}
$("btnLayers").onclick = (e) => { e.stopPropagation(); SFX.click(); toggleLayersPanel(); };
$("lpClose").onclick = () => toggleLayersPanel(false);
map.on("click", () => toggleLayersPanel(false));
$("layersPanel").addEventListener("click", (e) => e.stopPropagation());
L.DomEvent.disableClickPropagation($("layersPanel")); L.DomEvent.disableScrollPropagation($("layersPanel"));
document.addEventListener("keydown", (e) => { if (e.key === "Escape") toggleLayersPanel(false); });

// --- radar de chuva ao vivo (RainViewer, via servidor)
let rainLayer = null;
async function drawRain() {
  if (rainLayer) { map.removeLayer(rainLayer); rainLayer = null; }
  if (!$("lRain").classList.contains("on")) return;
  let d;
  try { d = await (await fetch("/api/rainviewer")).json(); } catch (e) { return; }
  if (!d.tiles || !$("lRain").classList.contains("on")) return;
  rainLayer = L.tileLayer(d.tiles, { opacity: 0.7, maxNativeZoom: 7, maxZoom: 18,
    attribution: 'Weather data by <a href="https://www.rainviewer.com/" target="_blank">RainViewer</a>' }).addTo(map);
}
$("lRain").onclick = () => {
  SFX.click(); $("lRain").classList.toggle("on"); store.set("rain", $("lRain").classList.contains("on")); drawRain();
  if ($("lRain").classList.contains("on")) toast("Radar de chuva ao vivo<small>dados RainViewer · atualiza a cada 5 min</small>", { icone: "cloud-rain" });
};
if (store.get("rain", false)) { $("lRain").classList.add("on"); drawRain(); }
setInterval(() => { if ($("lRain").classList.contains("on")) drawRain(); }, 300000);

// --- linha dia/noite (calculada a partir da posição do Sol, sem API)
let nightLayer = null;
function nightPolygon(date) {
  const jd = date.getTime() / 86400000 + 2440587.5, n = jd - 2451545.0;
  const L0 = (280.46 + 0.9856474 * n) % 360, g = rad((357.528 + 0.9856003 * n) % 360);
  const lambda = rad(L0 + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)), eps = rad(23.439 - 0.0000004 * n);
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));                       // declinação do Sol
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
  const pts = [];
  for (let lon = -180; lon <= 180; lon += 2) {
    const ha = rad(gmst * 15 + lon) - ra;                                        // ângulo horário
    pts.push([deg(Math.atan(-Math.cos(ha) / Math.tan(dec))), lon]);
  }
  const pole = dec > 0 ? -90 : 90;                                               // a noite fica do lado do polo sem Sol
  return [[pole, -180], ...pts, [pole, 180]];
}
function drawNight() {
  if (nightLayer) { map.removeLayer(nightLayer); nightLayer = null; }
  if (!$("lNight").classList.contains("on")) return;
  nightLayer = L.polygon(nightPolygon(new Date()), { color: "#5b2a9c", weight: 1, fillColor: "#2a1230", fillOpacity: 0.28, interactive: false }).addTo(map);
}
$("lNight").onclick = () => { SFX.click(); $("lNight").classList.toggle("on"); store.set("night", $("lNight").classList.contains("on")); drawNight(); };
if (store.get("night", false)) { $("lNight").classList.add("on"); drawNight(); }
setInterval(drawNight, 60000);

/* ============================================================ 3) dados ao vivo */
const F = {
  get() {
    const p = new URLSearchParams();
    const v = (id) => $(id).value.trim();
    if (v("fQ")) p.set("q", v("fQ"));
    if (v("fDest")) p.set("dest", v("fDest"));
    if (v("fOrig")) p.set("origin", v("fOrig"));
    if (v("fCountry")) p.set("country", v("fCountry"));
    const amin = +$("fAltMin").value, amax = +$("fAltMax").value, rad = +$("fRadius").value;
    if (amin > 0) p.set("alt_min", amin);
    if (amax < 45000) p.set("alt_max", amax);
    if (rad > 0) p.set("radius_km", rad);
    if (v("fEspaco")) p.set("espaco", v("fEspaco"));
    if ($("fPos").checked) p.set("only_pos", "1");
    if ($("fGround").checked) p.set("hide_ground", "1");
    if ($("fEmerg").checked) p.set("emergency", "1");
    return p;
  },
  save() {
    const s = {};
    for (const id of ["fDest", "fOrig", "fCountry", "fAltMin", "fAltMax", "fRadius", "fType", "fEspaco"]) s[id] = $(id).value;
    for (const id of ["fPos", "fGround", "fEmerg"]) s[id] = $(id).checked;
    store.set("filters_v2", s);
  },
  load() {
    // "filters_v2": a versão antiga do site guardava os filtros noutro formato
    const s = store.get("filters_v2", null); if (!s) return;
    const RANGES = { fAltMin: [0, 45000], fAltMax: [0, 45000], fRadius: [0, 400] };
    for (const [id, v] of Object.entries(s)) {
      if (!$(id)) continue;
      if (typeof v === "boolean") $(id).checked = v;
      else if (RANGES[id]) { const n = Number(v); if (v !== "" && Number.isFinite(n) && n >= RANGES[id][0] && n <= RANGES[id][1]) $(id).value = n; }
      else {
        if (id === "fEspaco" && v) $(id).add(new Option("A carregar…", v));      // a lista chega depois (espaco.js)
        $(id).value = v;
      }
    }
  },
};

function markFilters() {
  const n = filtrosAtivos().length, extra = n - ($("fType").value ? 1 : 0) - ($("fQ").value.trim() ? 1 : 0);
  $("filterCount").textContent = extra || "";
  $("btnClear").querySelector("span").textContent = n > 1 ? `Limpar os ${n} filtros` : n ? "Limpar o filtro" : "Limpar filtros";
  $("btnClear").classList.toggle("hidden", !n && $("fPos").checked);
}
function typeGroup(a) { const c = planeClass(a); return c === "heli" ? "heli" : c === "small" ? "small" : "comercial"; }
function markTypeChips() { document.querySelectorAll("#fTypeChips button").forEach((b) => b.classList.toggle("on", b.dataset.t === $("fType").value)); }
document.querySelectorAll("#fTypeChips button").forEach((b) => (b.onclick = () => {
  SFX.click(); $("fType").value = b.dataset.t; markTypeChips(); F.save(); refresh(); W.suja = true;
  markFilters();
}));

let pedidoN = 0, aPedir = false;
async function refresh(porTempo = false) {
  if (S.replay) return;
  if (porTempo === true && (aPedir || document.hidden)) return;
  const src = S.src, n = ++pedidoN, p = F.get();
  let longe = false, c = null;
  if (src === "rede") {
    longe = !in3D() && mundoLonge();
    if (longe) p.set("mundo", "1");
    else { c = in3D() ? V3.centro() : map.getCenter().wrap(); p.set("lat", c.lat.toFixed(2)); p.set("lon", c.lng.toFixed(2)); }
    if (S.selected) p.set("sel", S.selected);
  }
  let d; aPedir = true;
  try { d = await (await fetch("/api/aircraft?" + srcQ() + "&" + p, { signal: AbortSignal.timeout(30000) })).json(); }
  catch (e) { if (n === pedidoN) falhouPedido(); return; }
  finally { if (n === pedidoN) aPedir = false; }
  if (src !== S.src || n !== pedidoN) return;      // mudou de fonte ou de zona enquanto o pedido estava a caminho
  W.centro = c && d.aircraft.length ? [Math.round(c.lat * 2) / 2, Math.round(c.lng * 2) / 2] : null;
  d.longe = longe;
  if (d.receiver && (d.receiver.lat !== S.rx.lat || d.receiver.lon !== S.rx.lon)) {
    S.rx = d.receiver; rxMarker.setLatLng([S.rx.lat, S.rx.lon]); sweep.setLatLng([S.rx.lat, S.rx.lon]); drawRings();
    if (S.firstLoad && src === "prof") map.setView([S.rx.lat, S.rx.lon], 8);
  }
  const now = performance.now();
  const fresh = new Map();
  // _t = instante (relógio do browser) em que a posição foi medida: a estimativa entre leituras parte daí
  // filtro por tipo de aeronave (aviões / avionetas / helicópteros)
  const tf = $("fType").value;
  if (tf) {
    d.aircraft = d.aircraft.filter((a) => typeGroup(a) === tf);
    d.count = longe ? [...W.ac.values()].filter((a) => typeGroup(a) === tf).length : d.aircraft.length;
  }
  for (const a of d.aircraft) { a._t = now - Math.min(a.pos_age || 0, 30) * 1000; fresh.set(a.hex, a); }

  // aviões novos e emergências
  const newcomers = [];
  for (const a of d.aircraft) {
    if (!S.seenSession.has(a.hex)) { S.seenSession.add(a.hex); if (!S.firstLoad && src === "prof") newcomers.push(a); }
    const old = S.ac.get(a.hex);
    if (a.emergency && !longe && (!old || !old.emergency) && !S.avisados.has(a.hex)) { S.avisados.add(a.hex); onEmergency(a); }
  }
  S.ac = fresh;
  updateMarkers();
  renderList();
  updateHeader(d);
  cad.observe(d.aircraft);
  if (S.selected) { const a = S.ac.get(S.selected); if (a) { renderCard(); drawPrediction(); loadExtras(S.selected); } }
  if (newcomers.length && Date.now() - S.lastToast > 45000 && !S.tour && !in3D()) {
    S.lastToast = Date.now();
    const a = newcomers[0];
    toast(`Novo no radar: <b>${esc(a.flight || a.hex.toUpperCase())}</b><small>${esc([a.icao_type, a.country].filter(Boolean).join(" · ") || "acabou de entrar no alcance")}${newcomers.length > 1 ? ` · +${newcomers.length - 1}` : ""}</small>`,
      { icone: "plane", onClick: () => select(a.hex, true) });
    SFX.pop();
  }
  S.firstLoad = false;
}

function updateHeader(d) {
  countTo($("stCount"), d.count);
  $("listCount").textContent = `(${d.count} de ${d.total})`;
  markFilters();
  chegaramDados(d);
}

function onEmergency(a) {
  toast(`EMERGÊNCIA · <b>${esc(a.flight || a.hex.toUpperCase())}</b><small>squawk ${esc(a.squawk)} – ${esc(a.emergency)}</small>`,
    { icone: "siren", kind: "danger", onClick: () => select(a.hex, true) });
  SFX.alarm();
}

/* ============================================================ 4) aviões animados */
const PLANE_PATH = "M12 1.8c.8 0 1.3.7 1.3 1.6V9l7.9 4.7v2.1l-7.9-2.5v5.2l2.3 1.8v1.9L12 21.2l-3.6 1v-1.9l2.3-1.8v-5.2l-7.9 2.5v-2.1L10.7 9V3.4c0-.9.5-1.6 1.3-1.6z";
function planeIcon(a) {
  const cls = planeClass(a), sz = CLASS_SIZE[cls];
  return L.divIcon({ className: "plane-icon", iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2],
    html: `<div class="plane">${planeTopSvg(cls)}</div>` });
}
// atualiza o ícone sem o recriar (para a animação de entrada só acontecer uma vez)
function styleMarker(m, a) {
  const el = m.getElement(); if (!el) return;
  const cls = planeClass(a);
  if (m._cls !== cls) {                       // o tipo chegou mais tarde (enriquecimento): muda a forma
    const first = m._cls == null; m._cls = cls;
    if (!first) { m.setIcon(planeIcon(a)); return styleMarker(m, a); }
  }
  const box = el.querySelector(".plane"), svg = el.querySelector("svg");
  // rodar sempre pelo caminho mais curto (evita "piruetas" de 359° para 1°)
  const tr = a.track ?? 0, prev = m._rot ?? tr;
  m._rot = prev + ((((tr - prev) % 360) + 540) % 360 - 180);
  svg.style.transform = `rotate(${m._rot}deg)`;
  paintTop(svg, a, colorMode, a.hex === S.selected);
  m.setZIndexOffset(a.hex === S.selected ? 2000 : 0);
  box.classList.toggle("sel", a.hex === S.selected);
  box.classList.toggle("emerg", !!a.emergency);
}
function updateLabel(m, a) {
  if (!a) return;
  m.unbindTooltip();
  const txt = `${a.flight || a.hex.toUpperCase()}${a.alt != null && !a.on_ground ? " · " + nf(Math.round(a.alt / 100) * 100) + " ft" : ""}`;
  if (layerOn.labels) m.bindTooltip(txt, { permanent: true, direction: "right", offset: [14, 0], className: "plane-label" });
  else m.bindTooltip(txt, { direction: "top", offset: [0, -12], className: "plane-label" });
}

function updateMarkers() {
  const rede = S.src === "rede";              // na Rede mundial os aviões são desenhados em mundo.js
  if (rede) { for (const h of S.trails.keys()) if (!S.ac.has(h)) S.trails.delete(h); W.suja = true; }
  for (const a of S.ac.values()) {
    if (a.lat == null) continue;
    if (rede) { if (map.getZoom() >= ZOOM_PERTO) guardarRasto(a); continue; }
    let m = S.markers.get(a.hex);
    if (!m) {
      m = L.marker([a.lat, a.lon], { icon: planeIcon(a), riseOnHover: true }).addTo(liveLayer);
      m._cls = planeClass(a);
      m.on("click", (e) => { L.DomEvent.stopPropagation(e); stopTour(); select(a.hex); });
      S.markers.set(a.hex, m);
    }
    m._base = [a.lat, a.lon];
    styleMarker(m, a);
    updateLabel(m, a);
    guardarRasto(a);
  }
  for (const [hex, m] of S.markers) {
    const a = S.ac.get(hex);
    if (!a || a.lat == null) {
      const el = m.getElement()?.querySelector(".plane");
      if (el) el.classList.add("bye");
      S.markers.delete(hex); S.trails.delete(hex);
      setTimeout(() => liveLayer.removeLayer(m), 500);
    }
  }
  drawTrails();
}

// rasto: guarda as últimas posições recebidas
function guardarRasto(a) {
  const tr = S.trails.get(a.hex) || [];
  const last = tr[tr.length - 1];
  if (!last || last[0] !== a.lat || last[1] !== a.lon) tr.push([a.lat, a.lon, a.alt]);
  if (tr.length > 14) tr.shift();
  S.trails.set(a.hex, tr);
}

function drawTrails() {
  trailLayer.clearLayers();
  if (!layerOn.trails || S.src === "rede") return;
  for (const [hex, tr] of S.trails) {
    if (tr.length < 2 || hex === S.selected) continue;
    for (let i = 1; i < tr.length; i++) {
      L.polyline([tr[i - 1], tr[i]], { color: altColor(tr[i][2]), weight: 2.5, opacity: 0.15 + 0.55 * (i / tr.length), interactive: false, lineCap: "round" })
        .addTo(trailLayer);
    }
  }
}

// entre leituras, os aviões continuam a mover-se (estimativa pela velocidade e rumo)
let lastAnim = 0;
function animate(t) {
  requestAnimationFrame(animate);
  mundoFrame(t);
  if (S.replay) return replayFrame(t);
  if (t - lastAnim < 30) return;          // ~30 fps
  const step = Math.min(0.25, (t - lastAnim) / 1000);
  lastAnim = t;
  const k = 1 - Math.exp(-step * 2.5);    // suavização: aproxima-se da posição estimada sem saltos
  for (const [hex, m] of S.markers) {
    const a = S.ac.get(hex);
    if (!a || !m._base) continue;
    let tgt = m._base;
    if (!a.on_ground && a.gs && a.track != null) {
      const dt = Math.min((t - a._t) / 1000, 30);
      tgt = destPoint(m._base[0], m._base[1], a.track, (a.gs * 1.852 / 3600) * dt);
    }
    if (!m._disp || distKm(m._disp[0], m._disp[1], tgt[0], tgt[1]) > 8) m._disp = [tgt[0], tgt[1]];
    else { m._disp[0] += (tgt[0] - m._disp[0]) * k; m._disp[1] += (tgt[1] - m._disp[1]) * k; }
    m.setLatLng(m._disp);
  }
}

/* ============================================================ 5) lista e filtros */
const listShown = new Set();
// cor da companhia na silhueta (as que têm a cauda branca ou muito clara usam a cor de destaque)
function corLista(a) { const l = liveryOf(a); return /^#(f[0-9a-f]|e[8-9a-f]){3}$/i.test(l.t) ? l.a : l.t; }
function renderList() {
  const sort = $("sortBy").value;
  const list = [...S.ac.values()];
  const key = { dist: (a) => a.dist_km ?? 1e9, alt: (a) => -(a.alt ?? -1), gs: (a) => -(a.gs ?? -1), flight: (a) => a.flight || "~" + a.hex }[sort];
  list.sort((x, y) => (key(x) > key(y) ? 1 : key(x) < key(y) ? -1 : 0));
  const now = new Set();
  $("acList").innerHTML = list.slice(0, 150).map((a) => {
    now.add(a.hex);
    const isNew = !listShown.has(a.hex);
    const ap = a.dest ? `→ ${a.dest.iata || a.dest.icao}` : "";
    return `<li data-hex="${esc(a.hex)}" class="${isNew ? "new" : ""} ${a.hex === S.selected ? "sel" : ""} ${a.emergency ? "emerg" : ""}">
      <span class="ico" style="--cor:${a.emergency ? "#ffffff" : colorMode === "alt" ? altColor(a.alt, a.on_ground) : corLista(a)};transform:rotate(${a.track ?? 0}deg)">${planeTopSvg(planeClass(a))}</span>
      <div class="main">
        <div class="cs">${esc(a.flight || a.hex.toUpperCase())}<small>${esc(a.icao_type || "")}</small></div>
        <div class="sub">${esc(a.country || "País desconhecido")} ${esc(ap)}</div>
      </div>
      <div class="right"><b>${a.on_ground ? "no solo" : a.alt != null ? nf(a.alt) + " ft" : "–"}</b>${a.dist_km != null ? nf(a.dist_km) + " km" : "só Modo S"}</div>
    </li>`;
  }).join("") || `<li class="vazio"></li>`;
  listShown.clear(); now.forEach((h) => listShown.add(h));
}
$("acList").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-hex]"); if (!li) return;
  stopTour(); SFX.click(); select(li.dataset.hex, true);
});
$("sortBy").onchange = renderList;

function updateRangeLabels() {
  let a = +$("fAltMin").value, b = +$("fAltMax").value;
  if (a > b) { [a, b] = [b, a]; $("fAltMin").value = a; $("fAltMax").value = b; }
  $("altLbl").textContent = `${nf(a)} – ${nf(b)}`;
  const r = +$("fRadius").value;
  $("radLbl").textContent = r ? `até ${r} km` : "sem limite";
}
let deb;
function onFilterChange() {
  updateRangeLabels();
  clearTimeout(deb);
  deb = setTimeout(() => { F.save(); renderDestChips(); refresh(); loadMundo(); }, 250);
}
document.querySelectorAll(".filters input, #fQ").forEach((el) => el.addEventListener("input", onFilterChange));
$("btnClear").onclick = () => {
  for (const id of ["fDest", "fOrig", "fCountry", "fQ", "fEspaco"]) $(id).value = "";
  $("fAltMin").value = 0; $("fAltMax").value = 45000; $("fRadius").value = 0;
  $("fPos").checked = true; $("fGround").checked = false; $("fEmerg").checked = false;
  $("fType").value = ""; markTypeChips();
  SFX.click(); onFilterChange();
};
$("fQ").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const q = $("fQ").value.trim().toUpperCase();
  const hit = [...S.ac.values()].find((a) => [a.flight, a.hex.toUpperCase(), a.registration].some((x) => x && x.toUpperCase() === q))
    || [...S.ac.values()][0];
  if (hit) select(hit.hex, true);
});

let airports = { destinations: [], origins: [] };
async function loadAirports() {
  try { airports = await (await fetch("/api/airports")).json(); } catch (e) { return; }
  const opt = (e) => `<option value="${esc(e.icao)}">${esc(e.iata || "")} ${esc(e.name || "")} (${e.count})</option>`;
  $("destList").innerHTML = airports.destinations.map(opt).join("");
  $("origList").innerHTML = airports.origins.map(opt).join("");
  renderDestChips();
}
function renderDestChips() {
  const cur = $("fDest").value.trim().toUpperCase();
  $("destChips").innerHTML = airports.destinations.slice(0, 8).map((e) =>
    `<button class="chip ${cur === e.icao ? "on" : ""}" data-icao="${esc(e.icao)}">${esc(e.iata || e.icao)} <small>${e.count}</small></button>`).join("");
}
$("destChips").addEventListener("click", (e) => {
  const b = e.target.closest(".chip"); if (!b) return;
  $("fDest").value = $("fDest").value.toUpperCase() === b.dataset.icao ? "" : b.dataset.icao;
  SFX.click(); onFilterChange();
});

/* ============================================================ 6) cartão de detalhe */
const CLERIGOS_M = 75.6;          // Torre dos Clérigos (Porto)
const PORTO_LISBOA_KM = 274;
const C_KM_S = 299792.458;        // velocidade da luz

async function select(hex, fly = false) {
  S.selected = hex;
  if (in3D() && S.ac.get(hex)?.lat != null) V3.follow();     // no 3D, escolher um avião = ir ter com ele
  let d = null, pts = [];
  try {
    [d, pts] = await Promise.all([fetch(`/api/aircraft/${hex}?${srcQ()}`).then((r) => r.ok ? r.json() : S.ac.get(hex)), fetch(`/api/track/${hex}?minutes=120&${srcQ()}`).then((r) => r.json())]);
  } catch (e) { d = S.ac.get(hex); }
  if (S.selected !== hex) return;
  S.detail = d; S.trackPts = pts || [];
  $("card").classList.remove("hidden");
  $("card").style.animation = "none"; void $("card").offsetWidth; $("card").style.animation = "";
  renderCard(); markLegend();
  drawSelected();
  drawPrediction();
  loadExtras(hex);
  for (const [h, m] of S.markers) { const a = S.ac.get(h); if (a) styleMarker(m, a); }
  renderList();
  const a = S.ac.get(hex) || d;
  if (fly && a && a.lat != null) map.flyTo([a.lat, a.lon], Math.max(map.getZoom(), 9), { duration: 1.3 });
  if (innerWidth <= 640) $("side").classList.add("closed");
}

function deselect() {
  S.selected = null; S.detail = null;
  $("card").classList.add("hidden");
  selLayer.clearLayers(); predLayer.clearLayers();
  for (const [h, m] of S.markers) { const a = S.ac.get(h); if (a) styleMarker(m, a); }
  drawTrails(); renderList(); markLegend();
}
// avião em 3D no cartão (mini3d.js); enquanto carrega, ou se não houver 3D, fica o desenho
let Mini = null, semMini = false;
async function mini3D(caixa, a) {
  if (semMini) return;
  try { Mini = Mini || await import("/static/mini3d.js"); if (caixa.isConnected) Mini.mostrar(caixa, a); }
  catch (e) { semMini = true; console.warn("3D no cartão:", e); }
}
// a legenda das altitudes só aparece quando há cores de altitude no mapa
function markLegend() { $("legend").classList.toggle("hidden", !(colorMode === "alt" || S.selected)); }

// --- previsão: onde o avião vai estar daqui a 5 minutos (mesmo rumo e velocidade)
let predLayer = L.layerGroup().addTo(map);
function drawPrediction() {
  predLayer.clearLayers();
  const a = S.selected && S.ac.get(S.selected);
  if (!a || a.lat == null || !a.gs || a.track == null || a.on_ground) return;
  const km = a.gs * 1.852 * (5 / 60);
  const p5 = destPoint(a.lat, a.lon, a.track, km);
  L.polyline([[a.lat, a.lon], p5], { color: "#cf2468", weight: 2.5, dashArray: "2 7", lineCap: "round", interactive: false }).addTo(predLayer);
  L.circleMarker(p5, { radius: 5, color: "#fff", weight: 2, fillColor: "#cf2468", fillOpacity: 1 })
    .bindTooltip(`+5 min · ${nf(km)} km`, { permanent: true, direction: "right", className: "pred-label" }).addTo(predLayer);
}

// --- fotografia da aeronave. Primeiro o Planespotters.net, que dá miniaturas de 420 px (as do airport-data.com têm
//     150 px e, esticadas, viam-se desfocadas). Regras deles: pedir do browser, não guardar a imagem, mostrar o
//     nome de quem a tirou e ligar à página da fotografia. Sem fotografia lá, fica a pequena, no tamanho real.
async function procurarFoto(hex, a, e) {
  const reg = (S.detail && S.detail.registration) || a.registration || "";
  try {
    const r = await (await fetch("https://api.planespotters.net/pub/photos/hex/" + hex.toUpperCase(), { signal: AbortSignal.timeout(8000) })).json();
    const f = (r.photos || [])[0], t = f && (f.thumbnail_large || f.thumbnail);
    if (t && (!reg || f.link.toLowerCase().includes(reg.toLowerCase()))) { e.foto = { src: t.src, w: t.size.width, h: t.size.height, link: f.link, autor: f.photographer }; return; }
  } catch (err) {}
  try { const p = await (await fetch(`/api/photo/${hex}?reg=${encodeURIComponent(reg)}`)).json(); if (p.image) e.photo = p; } catch (err) {}
}

// --- dados das APIs externas para o avião selecionado (guardados para não repetir pedidos)
S.extra = {};
async function loadExtras(hex) {
  const a = S.ac.get(hex) || S.detail; if (!a) return;
  const e = S.extra[hex] = S.extra[hex] || {};
  const jobs = [];
  if (!e.photoAt || Date.now() - e.photoAt > 12 * 3600e3) { e.photoAt = Date.now(); jobs.push(procurarFoto(hex, a, e)); }
  const dest = (S.detail && S.detail.dest) || a.dest;
  if (dest && dest.icao && !e.metar) {
    jobs.push(fetch(`/api/metar?ids=${dest.icao}&taf=1`).then((r) => r.json()).then((m) => { e.metar = m.metar[dest.icao] || null; }).catch(() => {}));
  }
  if (a.lat != null && a.alt != null && !a.on_ground && (!e.windAt || Date.now() - e.windAt > 60000)) {
    e.windAt = Date.now();
    jobs.push(fetch(`/api/wind?lat=${a.lat}&lon=${a.lon}&alt=${a.alt}`).then((r) => r.json()).then((w) => { if (w.speed_kt != null) e.wind = w; }).catch(() => {}));
  }
  await Promise.all(jobs);
  if (S.selected === hex) renderCard();
}

function drawSelected() {
  selLayer.clearLayers();
  const pts = S.trackPts;
  for (let i = 1; i < pts.length; i++) {
    L.polyline([[pts[i - 1].lat, pts[i - 1].lon], [pts[i].lat, pts[i].lon]], { color: altColor(pts[i].alt), weight: 5, opacity: 0.9, lineCap: "round" }).addTo(selLayer);
  }
  const d = S.detail, a = S.ac.get(S.selected) || d;
  if (!d || !a) return;
  const line = [];
  if (d.origin?.lat != null) line.push([d.origin.lat, d.origin.lon]);
  if (a.lat != null) line.push([a.lat, a.lon]);
  if (d.dest?.lat != null) line.push([d.dest.lat, d.dest.lon]);
  if (line.length >= 2) L.polyline(line, { color: "#cf2468", weight: 2, dashArray: "1 8", lineCap: "round", opacity: 0.9 }).addTo(selLayer);
  if (d.dest?.lat != null) L.marker([d.dest.lat, d.dest.lon], { icon: L.divIcon({ className: "pino", html: ic("map-pin"), iconSize: [26, 26], iconAnchor: [13, 25] }) })
    .bindTooltip(`Destino: ${d.dest.name || d.dest.icao}`).addTo(selLayer);
}

function altSpark(pts, cur) {
  const vals = pts.map((p) => p.alt).filter((v) => v != null);
  if (cur != null) vals.push(cur);
  if (vals.length < 2) return "";
  const max = Math.max(...vals, 1000), w = 300, h = 46;
  const xy = vals.map((v, i) => `${(i / (vals.length - 1)) * w},${h - 4 - (v / max) * (h - 8)}`).join(" ");
  return `<svg class="alt-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <defs><linearGradient id="sg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#cf2468" stop-opacity=".45"/><stop offset="1" stop-color="#cf2468" stop-opacity="0"/></linearGradient></defs>
    <polygon points="0,${h} ${xy} ${w},${h}" fill="url(#sg)"/><polyline points="${xy}" fill="none" stroke="#cf2468" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
const compass = (d) => COMPASS[Math.round(((d % 360) + 360) % 360 / 45) % 8];
function photoHtml(a) {
  const x = S.extra[a.hex] || {}, f = x.foto, img = (src, w = "") => `<img class="photo" src="${esc(src)}"${w} alt="Fotografia deste avião" loading="lazy">`;
  if (f) return `<figure class="foto"><a href="${esc(f.link)}" target="_blank" rel="noopener">${img(f.src, ` width="${f.w}" height="${f.h}"`)}</a>
    <figcaption>Fotografia de ${esc(f.autor)} em <a href="${esc(f.link)}" target="_blank" rel="noopener">Planespotters.net</a></figcaption></figure>`;
  const p = x.photo;
  if (!p || !p.photographer) return "";       // sem o nome de quem a tirou, a fotografia não aparece
  return `<figure class="foto mini">${p.link ? `<a href="${esc(p.link)}" target="_blank" rel="noopener">${img(p.image)}</a>` : img(p.image)}
    <figcaption>Fotografia de ${esc(p.photographer)}<br>airport-data.com</figcaption></figure>`;
}
function windHtml(a) {
  const w = S.extra[a.hex] && S.extra[a.hex].wind;
  if (!w || a.track == null || !a.gs) return "";
  // componente do vento ao longo do rumo: positivo = vento de cauda (empurra), negativo = de frente
  const tail = w.speed_kt * Math.cos(rad(((w.dir + 180) % 360) - a.track));
  const tas = a.gs - tail;                                   // velocidade em relação ao ar (estimada)
  const kind = Math.abs(tail) < 5 ? "quase de lado" : tail > 0 ? "de cauda" : "de frente";
  return `<div class="ext"><h4>Vento à altitude do avião</h4>
    <span class="wind-arrow" style="transform:rotate(${(w.dir + 180) % 360}deg)">${ic("arrow-up")}</span>
    <b>${nf(w.speed_kt * 1.852)} km/h</b> de ${compass(w.dir)} (${nf(w.dir)}°) a ${w.level_hpa} hPa · ${nf(w.temp_c)} °C<br>
    Vento ${kind}: ${tail >= 0 ? "+" : ""}${nf(tail * 1.852)} km/h · velocidade no ar ≈ <b>${nf(tas * 1.852)} km/h</b>
    <div class="src">Fonte: Open-Meteo (modelo meteorológico) · ${esc(w.time)} UTC</div></div>`;
}
function metarHtml(a) {
  const m = S.extra[a.hex] && S.extra[a.hex].metar;
  if (!m) return "";
  const wind = m.wspd == null ? "–" : m.wspd === 0 ? "calmo" : `${m.wdir === "VRB" ? "variável" : compass(+m.wdir)} ${nf(m.wspd * 1.852)} km/h${m.wgst ? ` (rajadas ${nf(m.wgst * 1.852)})` : ""}`;
  return `<div class="ext"><h4>Tempo no destino · ${esc(m.icao)} ${m.fltCat ? `<span class="cat ${esc(m.fltCat)}">${esc(m.fltCat)}</span>` : ""}</h4>
    ${m.temp != null ? nf(m.temp) + " °C" : "–"} · vento ${wind} · visibilidade ${m.visib != null ? esc(m.visib) : "–"}
    <div class="raw">${esc(m.raw || "")}</div>
    ${m.taf ? `<div class="raw">${esc(m.taf)}</div>` : ""}
    <div class="src">Fonte: NOAA Aviation Weather Center</div></div>`;
}
// há uma pintura verdadeira para este avião? (pinturas.js; sabe-se depois de o 3D carregar)
const pinturaVerdadeira = (a) => !!(Mini && Mini.temPintura(a));
function renderCard() {
  const d = S.detail || {}, live = S.ac.get(S.selected) || {};
  const a = { ...d, ...live, origin: live.origin || d.origin, dest: live.dest || d.dest };
  if (!a.hex) return;
  const code = (ap) => (ap ? esc(ap.iata || ap.icao) : "?");
  // progresso da viagem (distância percorrida / total)
  let prog = null, eta = null;
  if (a.lat != null && a.origin?.lat != null && a.dest?.lat != null) {
    const done = distKm(a.origin.lat, a.origin.lon, a.lat, a.lon), left = distKm(a.lat, a.lon, a.dest.lat, a.dest.lon);
    prog = Math.max(0.02, Math.min(0.98, done / (done + left)));
    if (a.gs > 50) eta = left / (a.gs * 1.852) * 60;
  }
  const kmh = a.gs != null ? a.gs * 1.852 : null;
  const altM = a.alt != null ? a.alt * 0.3048 : null;
  const phase = a.on_ground ? ["circle-parking", "No solo"] : a.vrate > 300 ? ["plane-takeoff", "A subir"] : a.vrate < -300 ? ["plane-landing", "A descer"] : ["plane", "Em cruzeiro"];
  const fun = [];
  if (altM && !a.on_ground) fun.push(`Está a <b>${nf(altM)} m</b> de altura, ou seja <b>${nf(altM / CLERIGOS_M)}</b> Torres dos Clérigos empilhadas.`);
  if (kmh) fun.push(`A <b>${nf(kmh)} km/h</b> fazia Porto → Lisboa em <b>${nf(PORTO_LISBOA_KM / kmh * 60)} min</b>.`);
  if (a.dist_km != null && S.src === "prof") fun.push(`O sinal 1090 MHz demorou <b>${nf(a.dist_km / C_KM_S * 1e6, 0)} µs</b> a chegar à nossa antena (${nf(a.dist_km, 1)} km).`);
  if (eta != null) fun.push(`Chega a <b>${esc(a.dest.city || a.dest.name || code(a.dest))}</b> daqui a ~<b>${nf(eta)} min</b> (${new Date(Date.now() + eta * 60000).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })}).`);

  const liv = liveryOf(a), real = pinturaVerdadeira(a);
  $("card").innerHTML = `
    <div class="hero">
      <button class="close x" title="Fechar" aria-label="Fechar">${ic("x")}</button>
      <h2>${esc(a.flight || a.hex.toUpperCase())}</h2>
      <p>${esc(a.airline || a.owner || a.country || "Companhia desconhecida")}</p>
      <span class="fase">${ic(phase[0])}${phase[1]}</span>
      <span class="de-onde">${S.src === "rede" ? ic("globe") + "Dados da Rede mundial" : ic("radio-tower") + "Ouvido pela Antena local"}</span>
    </div>
    ${a.origin || a.dest ? `
    <div class="route">
      <div class="ap"><b>${code(a.origin)}</b><small>${esc(a.origin?.city || "")}</small></div>
      <div class="track"><i style="width:${(prog ?? 0.5) * 100}%"></i><span style="left:${(prog ?? 0.5) * 100}%">${ic("plane")}</span></div>
      <div class="ap"><b>${code(a.dest)}</b><small>${esc(a.dest?.city || "")}</small></div>
    </div>` : ""}
    <div class="livery" title="${real ? "Pintura feita pela comunidade do FlightGear" : "Cores da companhia, aproximadas"}. Arrastar para rodar">
      <div class="mini-caixa">${planeSideSvg(a)}</div>
      <div class="livery-cap"><span><b>${esc(liv.n)}</b><br>${esc(CLASS_NAME[planeClass(a)])}</span>${S.selected && a.lat != null && !in3D() ? `<button class="mini3d" title="Ver este avião a voar no mapa 3D">${ic("box")}Ver a voar em 3D</button>` : ""}</div>
    </div>
    <div class="body">
      ${a.emergency ? `<div class="emerg-banner">${ic("siren")}Squawk ${esc(a.squawk)} · ${esc(a.emergency)}</div>` : ""}
      <div class="facts">
        <div class="fact"><small>Altitude</small><b>${a.on_ground ? "solo" : a.alt != null ? nf(a.alt) + " ft" : "–"}</b></div>
        <div class="fact"><small>Velocidade</small><b>${kmh ? nf(kmh) + " km/h" : "–"}</b></div>
        <div class="fact"><small>Rumo</small><b>${a.track != null ? nf(a.track) + "°" : "–"}</b></div>
        <div class="fact"><small>Subida ou descida</small><b>${a.vrate != null ? nf(a.vrate) + " ft/min" : "–"}</b></div>
      </div>
      ${espacoHtml(a)}
      ${photoHtml(a)}
      <details class="card-more" ${S.cardMore ? "open" : ""}><summary>Mais detalhes</summary>
      ${altSpark(S.trackPts, a.alt)}
      ${fun.length ? `<div class="fun">${fun.map((f) => `<p>${f}</p>`).join("")}</div>` : ""}
      ${windHtml(a)}
      ${metarHtml(a)}
      <dl>
        <dt>Endereço ICAO</dt><dd>${esc(a.hex.toUpperCase())}</dd>
        <dt>Matrícula</dt><dd>${esc(a.registration || "–")}</dd>
        <dt>Tipo</dt><dd>${esc([a.icao_type, a.type_name].filter(Boolean).join(" · ") || "–")}</dd>
        <dt>Squawk</dt><dd>${esc(a.squawk || "–")}</dd>
        <dt>Receção</dt><dd>${a.lat != null ? "ADS-B (com posição)" : "só Modo S"}</dd>
        <dt>Sinal (RSSI)</dt><dd>${a.rssi != null ? nf(a.rssi, 1) + " dBFS" : "–"}</dd>
        <dt>Mensagens</dt><dd>${nf(a.messages)}</dd>
      </dl>
      </details>
    </div>`;
  $("card").querySelector(".close").onclick = () => { SFX.click(); stopTour(); deselect(); };
  // a animação do desenho só corre quando se abre o cartão (não a cada atualização)
  if (S._cardHex !== a.hex) { S._cardHex = a.hex; $("card").querySelector("svg.side")?.classList.add("anim"); }
  if (!in3D()) mini3D($("card").querySelector(".mini-caixa"), a);
  const m3 = $("card").querySelector(".mini3d");
  if (m3) m3.onclick = () => open3D();
  const more = $("card").querySelector(".card-more");
  more.ontoggle = () => { S.cardMore = more.open; };
}
map.on("click", (e) => {
  if (S.src === "rede" && !S.replay && escolherNoMundo(e.containerPoint)) return stopTour();
  if (S.selected && !S.tour) deselect();
});

/* ============================================================ 7) painel */
const METEO_AIRPORTS = ["LPPR", "LPPT", "LPFR", "LPMA", "LPPD", "LEVX", "LEST", "LEMD", "LEBL", "EGLL", "LFPG"];
async function loadMeteo() {
  let d;
  try { d = await (await fetch(`/api/metar?ids=${METEO_AIRPORTS.join(",")}`)).json(); } catch (e) { return; }
  const ms = METEO_AIRPORTS.map((i) => d.metar[i]).filter(Boolean);
  $("meteo").innerHTML = ms.map((m) => `<div class="m" data-lat="${m.lat}" data-lon="${m.lon}" title="${esc(m.raw || "")}">
      <b>${esc(m.icao)}</b>${m.fltCat ? `<span class="cat ${esc(m.fltCat)}">${esc(m.fltCat)}</span>` : ""}
      <span class="w">${m.temp != null ? nf(m.temp) + "°C" : ""} · ${m.wspd ? `${m.wdir === "VRB" ? "VRB" : compass(+m.wdir)} ${nf(m.wspd * 1.852)} km/h` : "calmo"}</span>
    </div>`).join("") || `<p class="muted">Sem dados meteorológicos.</p>`;
}
$("meteo").addEventListener("click", (e) => {
  const m = e.target.closest(".m"); if (!m || !m.dataset.lat) return;
  if (in3D()) V3.lookAt(+m.dataset.lat, +m.dataset.lon);
  else map.flyTo([+m.dataset.lat, +m.dataset.lon], 10, { duration: 1.2 });
});
/* ---------- gráficos do Painel (SVG desenhado à mão, nas cores do tema) */
function barsHtml(rows, label) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return rows.map((r) => `<div class="b"><span>${label(r)}</span><div><i style="width:${(r.n / max) * 100}%"></i></div><em>${r.n}</em></div>`).join("")
    || `<p class="muted">Ainda sem dados. O radar precisa de algum tempo a recolher.</p>`;
}
function drawCharts(st) {
  // aviões diferentes por hora
  const hours = Array.from({ length: 24 }, (_, h) => (st.hourly || []).find((r) => r.h === h)?.n || 0);
  const hmax = Math.max(1, ...hours), W = 320, H = 150, L = 26, B = 22, bw = (W - L - 4) / 24;
  const t0 = (st.now || Date.now() / 1000) - 86400;
  let svg = "";
  for (let i = 0; i <= 4; i++) { const y = H - B - (H - B - 10) * i / 4; svg += `<line x1="${L}" x2="${W}" y1="${y}" y2="${y}" class="grid"/><text x="${L - 4}" y="${y + 3}" class="ax" text-anchor="end">${Math.round(hmax * i / 4)}</text>`; }
  hours.forEach((n, i) => {
    const h = (H - B - 10) * n / hmax, x = L + 2 + i * bw;
    svg += `<rect x="${x.toFixed(1)}" y="${(H - B - h).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="url(#gHour)"><title>${n} aviões</title></rect>`;
    if (i % 4 === 0) svg += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 6}" class="ax" text-anchor="middle">${new Date((t0 + i * 3600) * 1000).getHours()}h</text>`;
  });
  $("chHourly").innerHTML = `<defs><linearGradient id="gHour" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#cf2468"/><stop offset="1" stop-color="#ee8fb2"/></linearGradient></defs>${svg}`;
  // companhias e tipos
  $("chAirlines").innerHTML = barsHtml(st.top_airlines || [], (r) => { const l = liveryOf({ flight: r.name + "1" }); return `<i class="dot" style="background:${corLista({ flight: r.name + "1" })}"></i>${esc(l.known ? l.n : r.name)}`; });
  $("chTypes").innerHTML = barsHtml((st.top_types || []).slice(0, 8), (r) => esc(r.name));
  drawScatter();
  drawPolar();
}
function drawScatter() {
  const W = 320, H = 190, L = 34, B = 26, air = [...S.ac.values()].filter((a) => !a.on_ground && a.alt != null && a.gs != null);
  const xmax = 1000, ymax = 45000;
  let svg = "";
  for (let i = 0; i <= 3; i++) { const y = H - B - (H - B - 8) * i / 3; svg += `<line x1="${L}" x2="${W}" y1="${y}" y2="${y}" class="grid"/><text x="${L - 4}" y="${y + 3}" class="ax" text-anchor="end">${i * 15}k</text>`; }
  for (let i = 0; i <= 4; i++) { const x = L + (W - L - 6) * i / 4; svg += `<text x="${x}" y="${H - 8}" class="ax" text-anchor="middle">${i * 250}</text>`; }
  svg += `<text x="${W - 4}" y="${H - B - 4}" class="ax" text-anchor="end">km/h</text><text x="${L + 2}" y="10" class="ax">ft</text>`;
  for (const a of air) {
    const x = L + (W - L - 6) * Math.min(1, a.gs * 1.852 / xmax), y = H - B - (H - B - 8) * Math.min(1, a.alt / ymax);
    svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${a.hex === S.selected ? 6 : 4}" fill="${colorMode === "alt" ? altColor(a.alt) : corLista(a)}" stroke="#fff" stroke-width="1.2" data-hex="${a.hex}"><title>${esc(a.flight || a.hex)} · ${nf(a.alt)} ft · ${nf(a.gs * 1.852)} km/h</title></circle>`;
  }
  $("chScatter").innerHTML = svg || "";
}
async function drawPolar() {
  let d; try { d = await (await fetch("/api/coverage?sector=10")).json(); } catch (e) { return; }
  const R = 140, C = 160, max = Math.max(50, ...d.sectors.map((s) => s.max_km));
  let svg = "";
  for (let i = 1; i <= 4; i++) svg += `<circle cx="${C}" cy="${C}" r="${R * i / 4}" class="grid" fill="none"/><text x="${C + 3}" y="${C - R * i / 4 + 11}" class="ax">${Math.round(max * i / 4)} km</text>`;
  ["N", "E", "S", "O"].forEach((t, i) => { const a = i * Math.PI / 2; svg += `<text x="${C + Math.sin(a) * (R + 10)}" y="${C - Math.cos(a) * (R + 10) + 4}" class="ax" text-anchor="middle" font-weight="800">${t}</text>`; });
  const pts = d.sectors.map((s) => { const a = ((s.bearing_from + s.bearing_to) / 2) * Math.PI / 180, r = R * s.max_km / max; return [C + Math.sin(a) * r, C - Math.cos(a) * r, s]; });
  svg += `<polygon points="${pts.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ")}" fill="rgba(207,36,104,.22)" stroke="#cf2468" stroke-width="2"/>`;
  pts.forEach(([x, y, s]) => { if (s.suspect) svg += `<circle cx="${x}" cy="${y}" r="5" fill="#ff2e4d"><title>Possível obstrução: ${s.bearing_from}°–${s.bearing_to}° (${s.max_km} km)</title></circle>`; });
  svg += `<circle cx="${C}" cy="${C}" r="4" fill="#cf2468"/>`;
  $("chPolar").innerHTML = svg;
}

async function loadPanel() {
  loadMeteo();
  const list = [...S.ac.values()];
  const withPos = list.filter((a) => a.lat != null);
  countTo(document.querySelector('[data-count="kNow"]'), list.length);
  countTo(document.querySelector('[data-count="kAdsb"]'), withPos.length);
  countTo(document.querySelector('[data-count="kModeS"]'), list.length - withPos.length);

  const air = list.filter((a) => !a.on_ground && a.alt != null);
  const best = (arr, f) => arr.reduce((m, a) => (f(a) != null && (!m || f(a) > f(m)) ? a : m), null);
  const recs = [
    ["mountain", "Mais alto", best(air, (a) => a.alt), (a) => nf(a.alt) + " ft"],
    ["rocket", "Mais rápido", best(list.filter((a) => a.gs != null), (a) => a.gs), (a) => nf(a.gs * 1.852) + " km/h"],
    ["telescope", "Mais longe do radar", best(withPos, (a) => a.dist_km), (a) => nf(a.dist_km, 1) + " km"],
    ["arrow-down-right", "Mais baixo no ar", best(air, (a) => -a.alt), (a) => nf(a.alt) + " ft"],
  ];
  $("records").innerHTML = recs.map(([e, t, a, v]) => a ? `<div class="rec" data-hex="${esc(a.hex)}"><span class="e">${ic(e)}</span>
    <div class="t"><small>${t}</small><b>${esc(a.flight || a.hex.toUpperCase())}</b></div><span class="v">${v(a)}</span></div>` : "").join("");

  const bins = Array.from({ length: 9 }, (_, i) => ({ l: i * 5 + "k", n: 0, c: altColor(i * 5000 + 2500) }));
  air.forEach((a) => bins[Math.max(0, Math.min(8, Math.floor(a.alt / 5000)))].n++);
  const max = Math.max(1, ...bins.map((b) => b.n));
  const hist = $("hist");
  if (!hist.children.length) hist.innerHTML = bins.map((b) => `<div class="col"><span class="n"></span><div class="bar" style="background:${b.c};height:0"></div><span class="l">${b.l}</span></div>`).join("");
  [...hist.children].forEach((col, i) => {
    col.querySelector(".n").textContent = bins[i].n || "";
    requestAnimationFrame(() => { col.querySelector(".bar").style.height = `${(bins[i].n / max) * 85}%`; });
  });

  try {
    const st = await (await fetch("/api/stats")).json();
    countTo(document.querySelector('[data-count="k24"]'), st.aircraft_24h);
    const cmax = Math.max(1, ...st.top_countries.map((c) => c.n));
    $("countries").innerHTML = st.top_countries.slice(0, 8).map((c) => `<div class="b"><span>${esc(c.name)}</span><div><i style="width:${(c.n / cmax) * 100}%"></i></div><em>${c.n}</em></div>`).join("");
    drawCharts(st);
    $("rangeTxt").innerHTML = `Alcance máximo registado: <b>${nf(st.max_range_km, 1)} km</b> · ${nf(st.positions_total)} posições guardadas na base de dados.`;
    // recorde pessoal de alcance → confetti
    const rec = store.get("maxRange", 0);
    if (st.max_range_km > rec + 1) {
      store.set("maxRange", st.max_range_km);
      if (rec > 0) { confetti(); SFX.badge(); toast(`Novo recorde de alcance!<small>${nf(st.max_range_km, 1)} km (antes ${nf(rec, 1)} km)</small>`, { icone: "trophy", kind: "badge-t" }); }
    }
  } catch (e) {}
}
$("records").addEventListener("click", (e) => { const r = e.target.closest(".rec"); if (r) select(r.dataset.hex, true); });

let pedidoCobertura = 0;
async function drawCoverage() {
  const pedido = ++pedidoCobertura;
  if (!$("lCoverage").checked) { if (coverageLayer) map.removeLayer(coverageLayer); coverageLayer = null; return; }
  let cov;
  try { cov = await (await fetch("/api/coverage?sector=5")).json(); } catch (e) { return; }
  if (pedido !== pedidoCobertura) return;          // entretanto a camada foi desligada ou pedida outra vez
  if (coverageLayer) map.removeLayer(coverageLayer);
  coverageLayer = L.layerGroup();
  const poly = [], horiz = [];
  for (const s of cov.sectors) {
    if (!s.n) continue;
    const mid = (s.bearing_from + s.bearing_to) / 2;
    poly.push(destPoint(S.rx.lat, S.rx.lon, mid, s.max_km));
    if (s.horizon_km) horiz.push(destPoint(S.rx.lat, S.rx.lon, mid, s.horizon_km));
    if (s.suspect) {
      const wedge = [[S.rx.lat, S.rx.lon]];
      for (let b = s.bearing_from; b <= s.bearing_to; b++) wedge.push(destPoint(S.rx.lat, S.rx.lon, b, Math.max(cov.ref_max_km || cov.median_max_km, 50)));
      L.polygon(wedge, { color: "#ff2e4d", weight: 0, fillOpacity: 0.22 })
        .bindTooltip(`Possível obstrução ${s.bearing_from}°–${s.bearing_to}°<br>alcance ${s.max_km} km`).addTo(coverageLayer);
    }
  }
  if (poly.length > 2) L.polygon(poly, { color: "#b46cff", weight: 2, fillColor: "#ff8cc6", fillOpacity: 0.12 }).bindTooltip("Alcance máximo observado").addTo(coverageLayer);
  if (horiz.length > 3) L.polygon(horiz, { color: "#ffb38a", weight: 1.5, dashArray: "4 6", fill: false }).bindTooltip("Horizonte rádio teórico").addTo(coverageLayer);
  coverageLayer.addTo(map);
}
$("lCoverage").onchange = () => { SFX.click(); drawCoverage(); };

/* ============================================================ 8) caderneta de conquistas */
const cad = (() => {
  const st = Object.assign({ seen: {}, countries: {}, airlines: {}, pt: {}, got: {}, wide: {}, lowcost: {} }, store.get("cad", {}));
  // países guardados em inglês por versões anteriores: juntam-se ao nome em português, para não contarem duas vezes
  try {
    const en = new Intl.DisplayNames("en", { type: "region" }), pt = new Intl.DisplayNames("pt-PT", { type: "region" });
    const nomes = { "Czech Republic": pt.of("CZ"), Turkey: pt.of("TR") };
    for (let i = 0; i < 676; i++) { const k = String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26); if (en.of(k) !== k) nomes[en.of(k)] = pt.of(k); }
    for (const [k, v] of Object.entries(st.countries)) if (nomes[k] && nomes[k] !== k) { st.countries[nomes[k]] = (st.countries[nomes[k]] || 0) + v; delete st.countries[k]; }
  } catch (e) { /* browser sem estes nomes: fica como estava */ }
  const n = (o) => Object.keys(o).length;
  const BADGES = [
    { id: "first", em: "eye", name: "Primeiro avistamento", desc: "Ver o primeiro avião", goal: 1, val: () => n(st.seen) },
    { id: "clouds", em: "cloud", name: "Acima das nuvens", desc: "Um avião a 40 000 ft ou mais", test: (a) => a.alt >= 40000 && !a.on_ground },
    { id: "low", em: "plane-landing", name: "Voo rasante", desc: "Um avião no ar abaixo de 3 000 ft", test: (a) => a.alt != null && a.alt <= 3000 && !a.on_ground && a.lat != null },
    { id: "fast", em: "rocket", name: "Foguete", desc: "Velocidade acima de 950 km/h", test: (a) => a.gs >= 513 },
    { id: "far", em: "telescope", name: "Olho de lince", desc: "Receber um avião a mais de 300 km", test: (a) => a.dist_km >= 300 },
    { id: "close", em: "crosshair", name: "Mesmo por cima", desc: "Um avião a menos de 10 km do radar", test: (a) => a.dist_km != null && a.dist_km <= 10 },
    { id: "elevator", em: "arrow-up", name: "Elevador", desc: "A subir a mais de 3 000 ft/min", test: (a) => a.vrate >= 3000 },
    { id: "nations", em: "earth", name: "Volta ao mundo", desc: "Aviões de 10 países", goal: 10, val: () => n(st.countries) },
    { id: "airlines", em: "languages", name: "Poliglota", desc: "8 companhias diferentes", goal: 8, val: () => n(st.airlines) },
    { id: "collector", em: "library", name: "Colecionador", desc: "100 aviões diferentes", goal: 100, val: () => n(st.seen) },
    { id: "portugal", em: "flag", name: "Made in Portugal", desc: "5 aviões registados em Portugal", goal: 5, val: () => n(st.pt) },
    { id: "emerg", em: "siren", name: "Sangue frio", desc: "Assistir a uma emergência (7500/7600/7700)", test: (a) => !!a.emergency },
    { id: "owl", em: "moon-star", name: "Coruja", desc: "Observar aviões entre a meia-noite e as 5h", test: () => new Date().getHours() < 5 },
    { id: "tour", em: "clapperboard", name: "Claquete", desc: "Usar o modo apresentação", manual: true },
    { id: "replay", em: "hourglass", name: "Viagem no tempo", desc: "Usar a máquina do tempo", manual: true },
    // --- tipos de avião
    { id: "giant", em: "plane", name: "Gigante dos céus", desc: "Um quadrimotor (A380, 747, A340…)", test: (a) => planeClass(a) === "heavy" },
    { id: "wide", em: "columns-2", name: "Corredor duplo", desc: "5 aviões de fuselagem larga", goal: 5, val: () => n(st.wide) },
    { id: "heli", em: "helicopter", name: "Hélices no ar", desc: "Um helicóptero", test: (a) => planeClass(a) === "heli" },
    { id: "prop", em: "fan", name: "Turbo-hélice", desc: "Um avião de hélices (ATR, Dash 8…)", test: (a) => planeClass(a) === "prop" },
    { id: "small", em: "bird", name: "Asa pequena", desc: "Um avião ligeiro ou executivo", test: (a) => planeClass(a) === "small" },
    // --- companhias e rotas
    { id: "tap", em: "landmark", name: "Bandeira nacional", desc: "Um avião da TAP", test: (a) => airlineCode(a) === "TAP" },
    { id: "lowcost", em: "wallet", name: "Trio low cost", desc: "Ryanair, easyJet e Wizz Air", goal: 3, val: () => n(st.lowcost) },
    { id: "porto", em: "map-pin", name: "Destino Porto", desc: "Um voo com destino ao Porto", test: (a) => ["LPPR", "OPO"].includes(a.dest?.icao) || a.dest?.iata === "OPO" },
    { id: "lisboa", em: "castle", name: "Rumo a Lisboa", desc: "Um voo com destino a Lisboa", test: (a) => a.dest?.icao === "LPPT" || a.dest?.iata === "LIS" },
    { id: "islands", em: "tree-palm", name: "Ilhas", desc: "Um voo de/para a Madeira ou os Açores", test: (a) => [a.origin, a.dest].some((p) => p && /^(FNC|PXO|PDL|TER|HOR|SMA|FLW|PIX|GRW|CVU|SJZ)$/.test(p.iata || "")) },
    { id: "intercont", em: "globe", name: "Intercontinental", desc: "Um voo de/para fora da Europa", test: (a) => [a.origin, a.dest].some((p) => p && p.lat != null && (p.lat < 30 || p.lon < -32 || p.lon > 45)) },
    // --- voo
    { id: "dive", em: "arrow-down-right", name: "Descida rápida", desc: "A descer a mais de 3 000 ft/min", test: (a) => a.vrate <= -3000 },
    { id: "slow", em: "snail", name: "Câmara lenta", desc: "No ar abaixo de 250 km/h", test: (a) => !a.on_ground && a.gs != null && a.gs < 135 && a.alt > 1000 },
    { id: "space", em: "satellite", name: "Quase no espaço", desc: "Um avião acima de 45 000 ft", test: (a) => a.alt >= 45000 && !a.on_ground },
    { id: "ground", em: "circle-parking", name: "Pé no chão", desc: "Um avião no solo", test: (a) => !!a.on_ground },
    { id: "rush", em: "traffic-cone", name: "Hora de ponta", desc: "50 aviões ao mesmo tempo", test: () => S.ac.size >= 50 },
    { id: "early", em: "sunrise", name: "Primeiros raios", desc: "Observar aviões entre as 5h e as 7h", test: () => { const h = new Date().getHours(); return h >= 5 && h < 7; } },
    // --- coleção
    { id: "nations20", em: "building-2", name: "Embaixada", desc: "Aviões de 20 países", goal: 20, val: () => n(st.countries) },
    { id: "airlines20", em: "palette", name: "Arco-íris", desc: "20 companhias diferentes", goal: 20, val: () => n(st.airlines) },
    { id: "museum", em: "award", name: "Museu do ar", desc: "500 aviões diferentes", goal: 500, val: () => n(st.seen) },
    // --- funcionalidades
    { id: "world", em: "map", name: "Mundo inteiro", desc: "Usar a Rede mundial", manual: true },
    { id: "v3d", em: "box", name: "Terceira dimensão", desc: "Abrir a vista 3D", manual: true },
    { id: "chase", em: "video", name: "Perseguição", desc: "Seguir um avião em 3D", manual: true },
    { id: "cockpit", em: "rotate-3d", name: "Carrossel", desc: "Pôr a vista 3D a rodar sozinha", manual: true },
  ];
  function celebrate(list) {
    if (!list.length) return;
    if (list.length === 1) {
      const b = list[0];
      toast(`Autocolante desbloqueado: <b>${b.name}</b><small>${b.desc}</small>`, { icone: b.em, kind: "badge-t", onClick: () => openTab("caderneta") });
    } else {
      toast(`<b>${list.length} autocolantes</b> desbloqueados!<small>${list.map((b) => b.name).join(", ")}</small>`, { icone: "award", kind: "badge-t", onClick: () => openTab("caderneta") });
    }
    SFX.badge();
  }
  function unlock(b, quiet = false) {
    if (st.got[b.id]) return false;
    st.got[b.id] = Date.now(); store.set("cad", st);
    if (!quiet) { celebrate([b]); render(b.id); }
    return true;
  }
  function observe(list) {
    for (const a of list) {
      st.seen[a.hex] = 1;
      if (a.country) st.countries[a.country] = (st.countries[a.country] || 0) + 1;
      if (a.flight && /^[A-Z]{3}\d/.test(a.flight)) st.airlines[a.flight.slice(0, 3)] = 1;
      if (a.country === "Portugal") st.pt[a.hex] = 1;
      const cl = planeClass(a); if (cl === "wide" || cl === "heavy") st.wide[a.hex] = 1;
      const ac = airlineCode(a); if (ac && /^(RYR|RUK|MAY|EZY|EJU|EZS|WZZ|WMT|WUK)$/.test(ac)) st.lowcost[ac.startsWith("RY") || ac === "RUK" || ac === "MAY" ? "ryr" : ac.startsWith("W") ? "wzz" : "ezy"] = 1;
    }
    store.set("cad", st);
    const fresh = BADGES.filter((b) => !st.got[b.id] && !b.manual && (b.goal ? b.val() >= b.goal : list.some((a) => b.test(a))));
    fresh.forEach((b) => unlock(b, true));
    celebrate(fresh);            // vários de uma vez → uma só notificação
    render(fresh.length === 1 ? fresh[0].id : null);
  }
  function render(fresh) {
    const got = BADGES.filter((b) => st.got[b.id]).length;
    $("badgeCount").textContent = got;
    const pct = Math.round((got / BADGES.length) * 100);
    $("cadPct").textContent = pct + "%"; $("cadRing").style.setProperty("--p", pct + "%");
    $("badges").innerHTML = BADGES.map((b, i) => {
      const ok = !!st.got[b.id];
      const prog = b.goal && !ok ? `<div class="prog"><i style="width:${Math.min(100, (b.val() / b.goal) * 100)}%"></i></div><small>${Math.min(b.val(), b.goal)}/${b.goal}</small>` : "";
      return `<div class="badge ${ok ? "got" : ""} ${fresh === b.id ? "new" : ""}" title="${esc(b.desc)}"><span class="em" style="--inc:${(i * 37) % 17 - 8}deg">${ic(b.em)}</span><b>${b.name}</b><small>${b.desc}</small>${prog}</div>`;
    }).join("");
    const cs = Object.entries(st.countries).sort((x, y) => y[1] - x[1]);
    $("ctyCount").textContent = `(${cs.length})`;
    $("ctyCloud").innerHTML = cs.map(([c]) => `<span>${esc(c)}</span>`).join("") || `<span class="muted">ainda nenhum</span>`;
  }
  $("btnResetCad").onclick = () => {
    if (!confirm("Apagar a caderneta e começar de novo?")) return;
    for (const k of Object.keys(st)) st[k] = {};
    store.set("cad", st); render();
  };
  return { observe, render, unlockManual: (id) => { const b = BADGES.find((x) => x.id === id); if (b) unlock(b); } };
})();

/* ============================================================ 9) máquina do tempo */
const replayLayer = L.layerGroup();
const rpBotao = (nome) => { $("rpPlay").innerHTML = ic(nome); $("rpPlay").title = nome === "pause" ? "Pausa" : nome === "play" ? "Continuar" : "Ver outra vez"; };
const RP_VELOCIDADE = (seg) => (seg <= 3600 ? "30" : seg <= 6 * 3600 ? "120" : "300");
const diaDe = (t) => new Date(t * 1000).setHours(0, 0, 0, 0) / 1000;             // meia-noite local
const diaSeguinte = (d) => { const x = new Date(d * 1000); x.setDate(x.getDate() + 1); return x / 1000; };
const dataCurta = (t, o = { day: "numeric", month: "short" }) => new Date(t * 1000).toLocaleDateString("pt-PT", o);

/** Preenche a lista "Dias gravados" e devolve os períodos com aviões gravados. */
async function lerGravacoes() {
  const g = await (await fetch("/api/replay/gravacoes")).json();
  const dias = new Map();                                                        // meia-noite -> segundos gravados
  for (const [a, b] of g.periodos)
    for (let d = diaDe(a); d < b; d = diaSeguinte(d)) dias.set(d, (dias.get(d) || 0) + Math.min(b, diaSeguinte(d)) - Math.max(a, d));
  const antes = $("rpMin").value;
  $("rpDias").innerHTML = [...dias].reverse().map(([d, seg]) => {
    const h = seg / 3600;
    return `<option value="d${d}">${dataCurta(d, { weekday: "short", day: "numeric", month: "short" })} · ${h < 1 ? Math.max(1, Math.round(seg / 60)) + " min" : nf(Math.round(h)) + " h"}</option>`;
  }).join("");
  $("rpMin").value = antes;
  if (!$("rpMin").value) $("rpMin").value = "30";
  $("rpDesde").textContent = g.periodos.length
    ? `Gravado desde ${dataCurta(g.periodos[0][0])}, só com o servidor ligado (guarda ${g.dias_guardados} dias)` : "";
  return g.periodos;
}
async function lerReplay() {
  const v = $("rpMin").value, d = +v.slice(1);
  return (await fetch("/api/replay?" + (v[0] === "d" ? `from=${d}&to=${diaSeguinte(d)}` : `minutes=${v}`))).json();
}
async function openReplay() {
  if (in3D()) V3.close3d();                           // o histórico vê-se no mapa normal
  stopTour(); deselect();
  let data, periodos;
  try {
    periodos = await lerGravacoes();
    data = await lerReplay();
    const ultimo = $("rpDias").querySelector("option");
    if (!data.aircraft.length && ultimo) {            // nada neste período: mostra o último dia gravado
      toast("Sem aviões gravados nesse período. A mostrar o último dia gravado.", { icone: "history" });
      $("rpMin").value = ultimo.value;
      data = await lerReplay();
    }
  } catch (e) { toast("Não foi possível carregar o histórico", { icone: "triangle-alert" }); return; }
  if (!data.aircraft.length) { toast("Ainda não há histórico gravado", { icone: "history" }); return; }
  let ini = Infinity, fim = 0;                        // começa e acaba onde há dados
  for (const a of data.aircraft) { ini = Math.min(ini, a.pts[0][0]); fim = Math.max(fim, a.pts[a.pts.length - 1][0]); }
  data.from = ini; data.to = Math.max(fim, ini + 1);
  data.periodos = periodos;
  $("rpSpeed").value = RP_VELOCIDADE(data.to - data.from);
  S.replay = { data, t: data.from, playing: true, last: performance.now(), markers: new Map() };
  map.removeLayer(liveLayer); map.removeLayer(trailLayer); selLayer.clearLayers();
  replayLayer.clearLayers(); replayLayer.addTo(map);
  document.body.classList.add("replaying");
  $("replayBar").classList.remove("hidden"); $("btnReplay").classList.add("on");
  rpBotao("pause");
  cad.unlockManual("replay");
}
/** Rede mundial: abre o replay do adsb.lol na mesma zona e na mesma hora (UTC).
 *  O adsb.lol publica cada meia hora só depois de ela acabar. */
$("rpMundo").onclick = () => {
  const c = map.getCenter(), t = Math.min(S.replay ? S.replay.t : Infinity, Date.now() / 1000 - 3600);
  const quando = new Date(t * 1000).toISOString().slice(0, 16).replace("T", "-");
  $("rpMundo").href = `https://adsb.lol/?replay=${quando}&lat=${c.lat.toFixed(3)}&lon=${c.lng.toFixed(3)}&zoom=${Math.round(map.getZoom())}`;
  if (S.replay) { S.replay.playing = false; rpBotao("play"); }
};
function closeReplay() {
  if (!S.replay) return;
  S.replay = null;
  map.removeLayer(replayLayer); liveLayer.addTo(map); if (layerOn.trails) trailLayer.addTo(map);
  document.body.classList.remove("replaying");
  $("replayBar").classList.add("hidden"); $("btnReplay").classList.remove("on");
  refresh();
}
function posAt(pts, t) {
  if (t < pts[0][0] - 5 || t > pts[pts.length - 1][0] + 20) return null;
  let lo = 0, hi = pts.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid][0] <= t) lo = mid; else hi = mid; }
  const p = pts[lo], q = pts[hi];
  if (t > p[0] + 60 && q[0] - p[0] > 90) return null;      // sem sinal: não deixa o avião parado no mapa
  if (t <= p[0] || p === q || q[0] - p[0] > 90) return p;
  const k = (t - p[0]) / (q[0] - p[0]);
  return [t, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k, p[3], q[4] ?? p[4]];
}
function replayFrame(now) {
  const R = S.replay;
  const dt = (now - R.last) / 1000; R.last = now;
  if (R.playing) {
    R.t += dt * +$("rpSpeed").value;
    if (!R.data.periodos.some(([a, b]) => R.t >= a && R.t <= b)) {                // salta as horas sem gravação
      const prox = R.data.periodos.find(([a]) => a > R.t);
      if (prox && prox[0] < R.data.to) R.t = prox[0];
    }
    if (R.t >= R.data.to) { R.t = R.data.to; R.playing = false; rpBotao("rotate-ccw"); }
  }
  $("rpSlider").value = Math.round(((R.t - R.data.from) / (R.data.to - R.data.from)) * 1000);
  $("rpTime").textContent = `${diaDe(R.t) === diaDe(Date.now() / 1000) ? "" : dataCurta(R.t) + " · "}${new Date(R.t * 1000).toLocaleTimeString("pt-PT")}`;
  for (const ac of R.data.aircraft) {
    const p = posAt(ac.pts, R.t);
    let m = R.markers.get(ac.id);
    if (!p) { if (m) { replayLayer.removeLayer(m); R.markers.delete(ac.id); } continue; }
    if (!m) {
      m = L.marker([p[1], p[2]], { icon: planeIcon(ac), interactive: true }).bindTooltip(ac.flight || ac.hex.toUpperCase(), { className: "plane-label" }).addTo(replayLayer);
      R.markers.set(ac.id, m);
    } else m.setLatLng([p[1], p[2]]);
    styleMarker(m, { ...ac, track: p[4], alt: p[3] });
  }
}
$("btnReplay").onclick = () => { SFX.click(); S.replay ? closeReplay() : openReplay(); };
$("rpClose").onclick = closeReplay;
$("rpPlay").onclick = () => {
  const R = S.replay; if (!R) return;
  if (!R.playing && R.t >= R.data.to) R.t = R.data.from;
  R.playing = !R.playing; R.last = performance.now();
  rpBotao(R.playing ? "pause" : "play");
};
$("rpSlider").oninput = () => {
  const R = S.replay; if (!R) return;
  R.t = R.data.from + ($("rpSlider").value / 1000) * (R.data.to - R.data.from);
};
$("rpMin").onchange = () => { if (S.replay) { closeReplay(); openReplay(); } };

/* ============================================================ 10) modo apresentação */
function startTour() {
  if (S.replay) closeReplay();
  S.tour = { i: 0 };
  $("btnTour").classList.add("on"); $("tourBadge").classList.remove("hidden");
  cad.unlockManual("tour");
  tourStep();
}
function tourStep() {
  if (!S.tour) return;
  const list = [...S.ac.values()].filter((a) => a.lat != null).sort((x, y) => (y.emergency ? 1 : 0) - (x.emergency ? 1 : 0) || (y.alt || 0) - (x.alt || 0));
  if (!list.length) { S.tour.timer = setTimeout(tourStep, 3000); return; }
  const a = list[S.tour.i++ % list.length];
  $("tourName").textContent = a.flight || a.hex.toUpperCase();
  select(a.hex);
  map.flyTo([a.lat, a.lon], 9, { duration: 2 });
  S.tour.timer = setTimeout(tourStep, 8000);
}
function stopTour() {
  if (!S.tour) return;
  clearTimeout(S.tour.timer); S.tour = null;
  $("btnTour").classList.remove("on"); $("tourBadge").classList.add("hidden");
}
$("btnTour").onclick = () => { SFX.click(); S.tour ? stopTour() : startTour(); };
$("tourStop").onclick = stopTour;

/* ============================================================ 11) arranque */
function openTab(name) {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  document.querySelectorAll(".tab-page").forEach((p) => p.classList.toggle("on", p.dataset.page === name));
  $("side").classList.remove("closed");
  if (name === "painel") loadPanel();
  if (name === "caderneta") cad.render();
}
document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => { SFX.click(); openTab(b.dataset.tab); }));
$("toggleSide").onclick = () => { $("side").classList.toggle("closed"); setTimeout(() => map.invalidateSize(), 400); };

const menuItem = (icone, tx) => `${ic(icone)}<span class="tx">${tx}</span>`;
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  $("btnTheme").innerHTML = t === "rosa" ? menuItem("moon", "Tema escuro") : menuItem("sun", "Tema claro");
  document.querySelector('meta[name="theme-color"]').content = t === "rosa" ? "#f38fb4" : "#3a1a3e";
  store.set("theme", t);
}
$("btnTheme").onclick = () => {
  SFX.click();
  const dark = document.documentElement.dataset.theme === "rosa";
  setTheme(dark ? "noite" : "rosa");
  if (baseKey === (dark ? "claro" : "escuro")) { setBase(dark ? "escuro" : "claro"); markBase(); }   // o mapa acompanha o tema
};
function setSound(on) { soundOn = on; store.set("sound", on); $("btnSound").innerHTML = on ? menuItem("volume-2", "Som: ligado") : menuItem("volume-x", "Som: desligado"); }
$("btnSound").onclick = () => { setSound(!soundOn); SFX.pop(); };

// menu "Mais"
function toggleMore(open) {
  const show = open ?? $("moreMenu").classList.contains("hidden");
  $("moreMenu").classList.toggle("hidden", !show); $("btnMore").classList.toggle("on", show); $("btnMore").setAttribute("aria-expanded", show);
}
$("btnMore").onclick = (e) => { e.stopPropagation(); SFX.click(); toggleMore(); };
document.addEventListener("pointerdown", (e) => { if (!e.target.closest("#moreMenu, #btnMore")) toggleMore(false); });
$("btnCreditos").onclick = () => { SFX.click(); toggleMore(false); $("creditos").showModal(); };
$("creditos").addEventListener("click", (e) => { if (e.target === $("creditos") || e.target.closest(".x")) $("creditos").close(); });
for (const id of ["btnTour", "btnReplay"]) $(id).addEventListener("click", () => toggleMore(false));

document.addEventListener("keydown", (e) => {
  if (e.key === "/" && document.activeElement.tagName !== "INPUT") { e.preventDefault(); $("fQ").focus(); }
  if (e.key === "Escape") { stopTour(); if (S.replay) closeReplay(); else deselect(); }
});

/* ---------- fonte dos dados (Antena local / Rede mundial) ---------- */
function markSrc() {
  const btns = [...document.querySelectorAll("#srcSwitch button")], knob = document.querySelector("#srcSwitch .src-knob");
  for (const b of btns) b.classList.toggle("on", b.dataset.src === S.src);
  const on = btns.find((b) => b.dataset.src === S.src);
  if (on) { knob.style.left = on.offsetLeft + "px"; knob.style.width = on.offsetWidth + "px"; }
}
function creditos() { map.attributionControl[S.src === "rede" ? "addAttribution" : "removeAttribution"]("Aviões: OpenSky Network, adsb.fi"); }
function setSrc(src, announce = true) {
  if (src === S.src) return;
  if (S.replay) closeReplay();
  stopTour();
  S.src = src; store.set("fonte", src);
  if (src === "rede") cad.unlockManual("world");
  deselect();
  liveLayer.clearLayers(); S.markers.clear(); S.ac.clear(); W.centro = null; W.disp.clear(); W.suja = true;
  map.getContainer().style.cursor = "";
  document.body.classList.toggle("src-rede", src === "rede"); applyLayers(); creditos();
  if (src === "rede") map.setView(...VISTA_MUNDO, { animate: false }); else map.setView([S.rx.lat, S.rx.lon], 8, { animate: false });
  S.trails.clear(); trailLayer.clearLayers();
  S.firstLoad = true;                 // não mostrar "novo no radar" para todos de uma vez
  markSrc(); renderList();
  mostrarEstado();
  refresh(); loadMundo();
  if (announce) {
    SFX.pop();
    toast(src === "rede"
      ? "Aviões do mundo inteiro<small>aproximar o mapa mostra-os ao vivo</small>"
      : "Antena local<small>usada no histórico e na cobertura</small>",
    { icone: src === "rede" ? "globe" : "radio-tower" });
  }
}
document.querySelectorAll("#srcSwitch button").forEach((b) => (b.onclick = () => setSrc(b.dataset.src)));
L.DomEvent.disableClickPropagation($("srcSwitch"));
addEventListener("resize", markSrc);
document.fonts && document.fonts.ready.then(markSrc);

setTheme(store.get("theme", "rosa"));
markSrc(); markLegend();
setSound(soundOn);
F.load(); updateRangeLabels(); markTypeChips(); markFilters();
initEstado();
if (innerWidth <= 640) $("side").classList.add("closed");
applyLayers();
drawCorridors();
cad.render();
document.body.classList.toggle("src-rede", S.src === "rede"); creditos();
refresh(); loadMundo();
loadAirports();
requestAnimationFrame(animate);
if (EMBED3D) setTimeout(open3D, 400);
setInterval(() => refresh(true), REFRESH_MS);
setInterval(loadMundo, 60000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { refresh(); loadMundo(); } });
// Rede mundial: ao mudar de zona, pedir logo os aviões daí
let debMapa;
map.on("moveend", () => { if (S.src !== "rede" || S.replay || in3D()) return; clearTimeout(debMapa); debMapa = setTimeout(refresh, 350); });
setInterval(loadAirports, 30000);
setInterval(() => { if (document.querySelector('[data-page="painel"].on')) loadPanel(); }, 10000);
setInterval(() => { if ($("lCoverage").checked) drawCoverage(); }, 60000);

// PWA (Fase 3)
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
