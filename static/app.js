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
// cores dos aviões: "liv" = cores da companhia, "alt" = cor pela altitude
let colorMode = store.get("colorMode", "liv");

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

// --- bandeiras (nomes em PT, da tabela ICAO local, e em EN, das APIs externas)
const FLAGS = {
  "Portugal": "🇵🇹", "Espanha": "🇪🇸", "Spain": "🇪🇸", "França": "🇫🇷", "France": "🇫🇷", "Alemanha": "🇩🇪", "Germany": "🇩🇪",
  "Reino Unido": "🇬🇧", "United Kingdom": "🇬🇧", "Itália": "🇮🇹", "Italy": "🇮🇹", "Irlanda": "🇮🇪", "Ireland": "🇮🇪",
  "Países Baixos": "🇳🇱", "Netherlands": "🇳🇱", "Suíça": "🇨🇭", "Switzerland": "🇨🇭", "Bélgica": "🇧🇪", "Belgium": "🇧🇪",
  "Áustria": "🇦🇹", "Austria": "🇦🇹", "Dinamarca": "🇩🇰", "Denmark": "🇩🇰", "Suécia": "🇸🇪", "Sweden": "🇸🇪", "Noruega": "🇳🇴",
  "Norway": "🇳🇴", "Finlândia": "🇫🇮", "Finland": "🇫🇮", "Polónia": "🇵🇱", "Poland": "🇵🇱", "Hungria": "🇭🇺", "Hungary": "🇭🇺",
  "Grécia": "🇬🇷", "Greece": "🇬🇷", "Turquia": "🇹🇷", "Turkey": "🇹🇷", "Chéquia": "🇨🇿", "Czech Republic": "🇨🇿", "Marrocos": "🇲🇦",
  "Morocco": "🇲🇦", "Angola": "🇦🇴", "Cabo Verde": "🇨🇻", "Cape Verde": "🇨🇻", "Catar": "🇶🇦", "Qatar": "🇶🇦",
  "Emirados Árabes Unidos": "🇦🇪", "United Arab Emirates": "🇦🇪", "Rússia": "🇷🇺", "Russia": "🇷🇺", "China": "🇨🇳",
  "Estados Unidos": "🇺🇸", "United States": "🇺🇸", "Canadá": "🇨🇦", "Canada": "🇨🇦", "Brasil": "🇧🇷", "Brazil": "🇧🇷",
  "Luxemburgo": "🇱🇺", "Luxembourg": "🇱🇺", "Malta": "🇲🇹",
};
const flag = (c) => FLAGS[c] || "🏳️";

// --- sons (Web Audio, sem ficheiros). Só tocam depois de ligares o som 🔊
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
function toast(html, { emoji = "✨", kind = "", onClick = null } = {}) {
  const t = document.createElement("div");
  t.className = "toast " + kind;
  t.innerHTML = `<span class="e">${emoji}</span><div>${html}</div>`;
  if (onClick) t.onclick = onClick;
  $("toasts").appendChild(t);
  setTimeout(() => t.remove(), 4800);
  while ($("toasts").children.length > 4) $("toasts").firstChild.remove();
}

// --- confetti (desenhado num canvas, sem bibliotecas)
const confetti = (() => {
  const cv = $("confetti"), ctx = cv.getContext("2d");
  let parts = [], running = false;
  const COLORS = ["#ff4fa3", "#ff8cc6", "#b46cff", "#ffb38a", "#ffd6ea", "#7dffc8"];
  function frame() {
    ctx.clearRect(0, 0, cv.width, cv.height);
    parts = parts.filter((p) => p.y < cv.height + 20 && p.life-- > 0);
    for (const p of parts) {
      p.vy += 0.18; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
      if (p.heart) { ctx.font = `${p.s * 2}px serif`; ctx.fillText("💖", -p.s, p.s); } else ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      ctx.restore();
    }
    if (parts.length) requestAnimationFrame(frame); else { running = false; ctx.clearRect(0, 0, cv.width, cv.height); }
  }
  return function burst(x = innerWidth / 2, y = innerHeight / 3, n = 140) {
    cv.width = innerWidth; cv.height = innerHeight;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 4 + Math.random() * 8;
      parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 5, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
        s: 6 + Math.random() * 7, c: COLORS[i % COLORS.length], heart: Math.random() < 0.08, life: 220 });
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
const map = L.map("map", { zoomControl: true, worldCopyJump: true }).setView([S.rx.lat, S.rx.lon], 8);
map.zoomControl.setPosition("bottomleft");
map.createPane("base"); map.getPane("base").style.zIndex = 150;
// mapas base (só o OpenStreetMap leva o filtro rosa)
const BASEMAPS = [
  { name: "Mapa rosa", url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", attr: "&copy; OpenStreetMap", pink: true },
  { name: "Satélite", url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", attr: "&copy; Esri, Maxar, Earthstar Geographics", pink: false },
  { name: "Escuro", url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", attr: "&copy; Esri, HERE, Garmin, OpenStreetMap", pink: false, maxZoom: 16 },
  { name: "Relevo", url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", attr: "&copy; OpenStreetMap, SRTM &copy; OpenTopoMap", pink: false, maxZoom: 17 },
];
let baseIdx = 0, baseLayer = null;
function setBase(i, announce) {
  baseIdx = (i + BASEMAPS.length) % BASEMAPS.length;
  const b = BASEMAPS[baseIdx];
  if (baseLayer) map.removeLayer(baseLayer);
  baseLayer = L.tileLayer(b.url, { pane: "base", maxZoom: b.maxZoom || 18, attribution: b.attr }).addTo(map);
  document.getElementById("mapWrap").classList.toggle("nofilter", !b.pink);
  try { localStorage.setItem("staer.base", String(baseIdx)); } catch (e) {}
  if (announce) {
    document.querySelectorAll(".basemap-name").forEach((e) => e.remove());
    const tag = document.createElement("div"); tag.className = "basemap-name"; tag.textContent = "🖼️ " + b.name;
    document.getElementById("mapWrap").appendChild(tag); setTimeout(() => tag.remove(), 2000);
  }
}
let savedBase = 0; try { savedBase = +localStorage.getItem("staer.base") || 0; } catch (e) {}
setBase(savedBase, false);

const liveLayer = L.layerGroup().addTo(map);
const trailLayer = L.layerGroup().addTo(map);
const selLayer = L.layerGroup().addTo(map);
let ringsLayer = null, coverageLayer = null;

const rxMarker = L.marker([S.rx.lat, S.rx.lon], {
  icon: L.divIcon({ className: "rx-icon", iconSize: [22, 22], html: "<div>📡</div>" }), zIndexOffset: 1000,
}).bindTooltip("Antena do radar (recetor 1090 MHz)").addTo(map);
const sweep = L.marker([S.rx.lat, S.rx.lon], {
  icon: L.divIcon({ className: "radar-sweep", iconSize: [560, 560], html: "<div></div>" }), interactive: false, zIndexOffset: -1000,
});

const layerOn = store.get("layers", { radar: true, rings: true, labels: false, trails: true });
function setTool(id, on) { $(id).classList.toggle("on", on); }
function applyLayers() {
  setTool("lRadar", layerOn.radar); setTool("lRings", layerOn.rings); setTool("lLabels", layerOn.labels); setTool("lTrails", layerOn.trails);
  if (layerOn.radar) sweep.addTo(map); else map.removeLayer(sweep);
  drawRings();
  if (layerOn.trails) trailLayer.addTo(map); else map.removeLayer(trailLayer);
  for (const [hex, m] of S.markers) updateLabel(m, S.ac.get(hex));
  store.set("layers", layerOn);
}
function drawRings() {
  if (ringsLayer) map.removeLayer(ringsLayer);
  ringsLayer = null;
  if (!layerOn.rings) return;
  ringsLayer = L.layerGroup();
  for (const km of [50, 100, 200, 300]) {
    L.circle([S.rx.lat, S.rx.lon], { radius: km * 1000, color: "#ff4fa3", weight: 1.5, fill: false, opacity: 0.45, dashArray: "2 8", lineCap: "round" })
      .bindTooltip(`${km} km`, { sticky: true }).addTo(ringsLayer);
  }
  ringsLayer.addTo(map);
}
for (const [id, key] of [["lRadar", "radar"], ["lRings", "rings"], ["lLabels", "labels"], ["lTrails", "trails"]]) {
  $(id).onclick = () => { layerOn[key] = !layerOn[key]; SFX.click(); applyLayers(); };
}
$("lLivery").onclick = () => {
  SFX.click(); colorMode = colorMode === "liv" ? "alt" : "liv"; store.set("colorMode", colorMode);
  $("lLivery").classList.toggle("on", colorMode === "liv");
  for (const [h, m] of S.markers) { const a = S.ac.get(h); if (a) styleMarker(m, a); }
  renderList();
};
$("lLivery").classList.toggle("on", colorMode === "liv");

// --- vista 3D (carregada só quando é pedida)
async function open3D(follow = false) {
  SFX.click();
  try {
    const m = await import("/static/view3d.js");
    await m.open3d();
    if (follow && S.selected) setTimeout(() => document.querySelector('#view3d [data-act="follow"]')?.click(), 600);
  } catch (e) {
    console.error(e);
    toast(`Não foi possível abrir o 3D<small>${esc(e.message || e)}</small>`, { emoji: "😿", kind: "danger" });
  }
}
$("btn3d").onclick = () => open3D(false);
$("btn3dTop").onclick = () => open3D(false);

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
  if (announce) toast(`Corredores aéreos: <b>${d.count}</b> trajetos das últimas ${d.hours} h<small>as linhas mais fortes são as rotas mais usadas</small>`, { emoji: "🛣️" });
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
  toast("Rastos limpos<small>os corredores recomeçam a partir de agora · os dados continuam guardados</small>", { emoji: "🧹" });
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
    toast("Espaço aéreo indisponível<small>falta o ficheiro openaip_key.txt com a chave do openaip.net na pasta do servidor</small>", { emoji: "🗺️" });
    return;
  }
  $("lAip").classList.toggle("on");
  store.set("aip", $("lAip").classList.contains("on"));
  drawAip();
};
if (store.get("aip", false)) aipAvailable().then((ok) => { if (ok) { $("lAip").classList.add("on"); drawAip(); } });

// --- botão do mapa base
// --- painel de camadas
function markBase() { document.querySelectorAll(".lp-bases button").forEach((b) => b.classList.toggle("on", +b.dataset.base === baseIdx)); }
document.querySelectorAll(".lp-bases button").forEach((b) => (b.onclick = () => { SFX.click(); setBase(+b.dataset.base, true); markBase(); }));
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
  if ($("lRain").classList.contains("on")) toast("Radar de chuva ao vivo<small>dados RainViewer · atualiza a cada 5 min</small>", { emoji: "🌧️" });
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
    if ($("fPos").checked) p.set("only_pos", "1");
    if ($("fGround").checked) p.set("hide_ground", "1");
    if ($("fEmerg").checked) p.set("emergency", "1");
    return p;
  },
  count() {
    let n = 0;
    for (const k of ["dest", "origin", "country", "alt_min", "alt_max", "radius_km", "hide_ground", "emergency"]) if (this.get().has(k)) n++;
    return n;
  },
  save() {
    const s = {};
    for (const id of ["fDest", "fOrig", "fCountry", "fAltMin", "fAltMax", "fRadius"]) s[id] = $(id).value;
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
      else $(id).value = v;
    }
  },
};

async function refresh() {
  if (S.replay) return;
  let d; const src = S.src;
  try { d = await (await fetch("/api/aircraft?" + srcQ() + "&" + F.get())).json(); }
  catch (e) { $("stTime").textContent = "sem ligação 😿"; document.querySelector(".pulse-dot").classList.add("off"); return; }
  if (src !== S.src) return;            // mudou de fonte enquanto o pedido estava a caminho
  document.querySelector(".pulse-dot").classList.remove("off");
  if (d.receiver && (d.receiver.lat !== S.rx.lat || d.receiver.lon !== S.rx.lon)) {
    S.rx = d.receiver; rxMarker.setLatLng([S.rx.lat, S.rx.lon]); sweep.setLatLng([S.rx.lat, S.rx.lon]); drawRings();
    if (S.firstLoad) map.setView([S.rx.lat, S.rx.lon], 8);
  }
  const now = performance.now();
  const fresh = new Map();
  // _t = instante (relógio do browser) em que a posição foi medida: a estimativa entre leituras parte daí
  for (const a of d.aircraft) { a._t = now - Math.min(a.pos_age || 0, 30) * 1000; fresh.set(a.hex, a); }

  // aviões novos e emergências
  const newcomers = [];
  for (const a of d.aircraft) {
    if (!S.seenSession.has(a.hex)) { S.seenSession.add(a.hex); if (!S.firstLoad) newcomers.push(a); }
    const old = S.ac.get(a.hex);
    if (a.emergency && (!old || !old.emergency)) onEmergency(a);
  }
  S.ac = fresh;
  updateMarkers();
  renderList();
  updateHeader(d);
  cad.observe(d.aircraft);
  if (S.selected) { const a = S.ac.get(S.selected); if (a) { renderCard(); drawPrediction(); loadExtras(S.selected); } }
  if (newcomers.length && Date.now() - S.lastToast > 6000 && !S.tour) {
    S.lastToast = Date.now();
    const a = newcomers[0];
    toast(`Novo no radar: <b>${esc(a.flight || a.hex.toUpperCase())}</b><small>${esc([a.icao_type, a.country].filter(Boolean).join(" · ") || "acabou de entrar no alcance")}${newcomers.length > 1 ? ` · +${newcomers.length - 1}` : ""}</small>`,
      { emoji: "✨", onClick: () => select(a.hex, true) });
    SFX.pop();
  }
  S.firstLoad = false;
}

function updateHeader(d) {
  const p = d.provider;
  $("srcInfo").textContent = d.source === "rede"
    ? (p && p.provider ? `🌍 ${p.provider} · raio ${Math.round(p.raio_nm * 1.852)} km` : (p && p.erro ? "⚠️ rede indisponível – usa o Local" : "🌍 a ligar à rede…"))
    : "";
  countTo($("stCount"), d.count);
  countTo($("stPos"), d.aircraft.filter((a) => a.lat != null).length);
  $("stTime").textContent = "🕒 " + new Date(d.now * 1000).toLocaleTimeString("pt-PT");
  $("listCount").textContent = `(${d.count} de ${d.total})`;
  const n = F.count(); $("filterCount").textContent = n ? n : "";
}

function onEmergency(a) {
  toast(`EMERGÊNCIA · <b>${esc(a.flight || a.hex.toUpperCase())}</b><small>squawk ${esc(a.squawk)} – ${esc(a.emergency)}</small>`,
    { emoji: "🚨", kind: "danger", onClick: () => select(a.hex, true) });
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
  paintTop(svg, a, colorMode);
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
  for (const a of S.ac.values()) {
    if (a.lat == null) continue;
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
    // rasto: guarda as últimas posições recebidas
    const tr = S.trails.get(a.hex) || [];
    const last = tr[tr.length - 1];
    if (!last || last[0] !== a.lat || last[1] !== a.lon) tr.push([a.lat, a.lon, a.alt]);
    if (tr.length > 14) tr.shift();
    S.trails.set(a.hex, tr);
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

function drawTrails() {
  trailLayer.clearLayers();
  if (!layerOn.trails) return;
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
      <span class="ico" style="background:${a.emergency ? "var(--danger)" : colorMode === "liv" ? liveryOf(a).t : altColor(a.alt, a.on_ground)}"><span style="display:inline-block;transform:rotate(${(a.track ?? 45) - 45}deg)">✈</span></span>
      <div class="main">
        <div class="cs">${esc(a.flight || a.hex.toUpperCase())}<small>${esc(a.icao_type || "")}</small></div>
        <div class="sub">${flag(a.country)} ${esc(a.country || "?")} ${esc(ap)}</div>
      </div>
      <div class="right"><b>${a.on_ground ? "no solo" : a.alt != null ? nf(a.alt) + " ft" : "–"}</b>${a.dist_km != null ? nf(a.dist_km) + " km" : "só Modo S"}</div>
    </li>`;
  }).join("") || `<li style="justify-content:center;color:var(--muted)">Nenhum avião com estes filtros 🙈</li>`;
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
  deb = setTimeout(() => { F.save(); renderDestChips(); refresh(); }, 250);
}
document.querySelectorAll(".filters input, #fQ").forEach((el) => el.addEventListener("input", onFilterChange));
$("btnClear").onclick = () => {
  for (const id of ["fDest", "fOrig", "fCountry", "fQ"]) $(id).value = "";
  $("fAltMin").value = 0; $("fAltMax").value = 45000; $("fRadius").value = 0;
  $("fPos").checked = true; $("fGround").checked = false; $("fEmerg").checked = false;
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
    `<button class="chip ${cur === e.icao ? "on" : ""}" data-icao="${esc(e.icao)}">✈ ${esc(e.iata || e.icao)} <small>${e.count}</small></button>`).join("");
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
  let d = null, pts = [];
  try {
    [d, pts] = await Promise.all([fetch(`/api/aircraft/${hex}?${srcQ()}`).then((r) => r.ok ? r.json() : S.ac.get(hex)), fetch(`/api/track/${hex}?minutes=120&${srcQ()}`).then((r) => r.json())]);
  } catch (e) { d = S.ac.get(hex); }
  if (S.selected !== hex) return;
  S.detail = d; S.trackPts = pts || [];
  $("card").classList.remove("hidden");
  $("card").style.animation = "none"; void $("card").offsetWidth; $("card").style.animation = "";
  renderCard();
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
  drawTrails(); renderList();
}

// --- previsão: onde o avião vai estar daqui a 5 minutos (mesmo rumo e velocidade)
let predLayer = L.layerGroup().addTo(map);
function drawPrediction() {
  predLayer.clearLayers();
  const a = S.selected && S.ac.get(S.selected);
  if (!a || a.lat == null || !a.gs || a.track == null || a.on_ground) return;
  const km = a.gs * 1.852 * (5 / 60);
  const p5 = destPoint(a.lat, a.lon, a.track, km);
  L.polyline([[a.lat, a.lon], p5], { color: "#ff4fa3", weight: 2.5, dashArray: "2 7", lineCap: "round", interactive: false }).addTo(predLayer);
  L.circleMarker(p5, { radius: 5, color: "#fff", weight: 2, fillColor: "#ff4fa3", fillOpacity: 1 })
    .bindTooltip(`+5 min · ${nf(km)} km`, { permanent: true, direction: "right", className: "pred-label" }).addTo(predLayer);
}

// --- dados das APIs externas para o avião selecionado (guardados para não repetir pedidos)
S.extra = {};
async function loadExtras(hex) {
  const a = S.ac.get(hex) || S.detail; if (!a) return;
  const e = S.extra[hex] = S.extra[hex] || {};
  const jobs = [];
  if (!e.photoTried && !(S.detail && S.detail.photo_url)) {
    e.photoTried = true;
    jobs.push(fetch(`/api/photo/${hex}`).then((r) => r.json()).then((p) => { if (p.image) e.photo = p; }).catch(() => {}));
  }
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
  if (line.length >= 2) L.polyline(line, { color: "#ff4fa3", weight: 2, dashArray: "1 8", lineCap: "round", opacity: 0.9 }).addTo(selLayer);
  if (d.dest?.lat != null) L.marker([d.dest.lat, d.dest.lon], { icon: L.divIcon({ className: "", html: "📍", iconSize: [20, 20] }) })
    .bindTooltip(`Destino: ${d.dest.name || d.dest.icao}`).addTo(selLayer);
}

function altSpark(pts, cur) {
  const vals = pts.map((p) => p.alt).filter((v) => v != null);
  if (cur != null) vals.push(cur);
  if (vals.length < 2) return "";
  const max = Math.max(...vals, 1000), w = 300, h = 46;
  const xy = vals.map((v, i) => `${(i / (vals.length - 1)) * w},${h - 4 - (v / max) * (h - 8)}`).join(" ");
  return `<svg class="alt-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <defs><linearGradient id="sg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ff4fa3" stop-opacity=".45"/><stop offset="1" stop-color="#ff4fa3" stop-opacity="0"/></linearGradient></defs>
    <polygon points="0,${h} ${xy} ${w},${h}" fill="url(#sg)"/><polyline points="${xy}" fill="none" stroke="#ff4fa3" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
const compass = (d) => COMPASS[Math.round(((d % 360) + 360) % 360 / 45) % 8];
function photoHtml(a) {
  if (a.photo_url) return `<img class="photo" src="${esc(a.photo_url)}" alt="Fotografia da aeronave" loading="lazy">`;
  const p = S.extra[a.hex] && S.extra[a.hex].photo;
  if (!p) return "";
  return `<a href="${esc(p.link)}" target="_blank" rel="noopener"><img class="photo" src="${esc(p.image)}" alt="Fotografia da aeronave" loading="lazy"></a>
    <div class="photo-credit">📸 ${esc(p.photographer || "")} · airport-data.com</div>`;
}
function windHtml(a) {
  const w = S.extra[a.hex] && S.extra[a.hex].wind;
  if (!w || a.track == null || !a.gs) return "";
  // componente do vento ao longo do rumo: positivo = vento de cauda (empurra), negativo = de frente
  const tail = w.speed_kt * Math.cos(rad(((w.dir + 180) % 360) - a.track));
  const tas = a.gs - tail;                                   // velocidade em relação ao ar (estimada)
  const kind = Math.abs(tail) < 5 ? "quase de lado" : tail > 0 ? "de cauda 🚀" : "de frente 🐢";
  return `<div class="ext"><h4>💨 Vento à altitude do avião</h4>
    <span class="wind-arrow" style="transform:rotate(${(w.dir + 180) % 360}deg)">⬆</span>
    <b>${nf(w.speed_kt * 1.852)} km/h</b> de ${compass(w.dir)} (${nf(w.dir)}°) a ${w.level_hpa} hPa · ${nf(w.temp_c)} °C<br>
    Vento ${kind}: ${tail >= 0 ? "+" : ""}${nf(tail * 1.852)} km/h · velocidade no ar ≈ <b>${nf(tas * 1.852)} km/h</b>
    <div class="src">Fonte: Open-Meteo (modelo meteorológico) · ${esc(w.time)} UTC</div></div>`;
}
function metarHtml(a) {
  const m = S.extra[a.hex] && S.extra[a.hex].metar;
  if (!m) return "";
  const wind = m.wspd == null ? "–" : m.wspd === 0 ? "calmo" : `${m.wdir === "VRB" ? "variável" : compass(+m.wdir)} ${nf(m.wspd * 1.852)} km/h${m.wgst ? ` (rajadas ${nf(m.wgst * 1.852)})` : ""}`;
  return `<div class="ext"><h4>🌦️ Tempo no destino · ${esc(m.icao)} ${m.fltCat ? `<span class="cat ${esc(m.fltCat)}">${esc(m.fltCat)}</span>` : ""}</h4>
    🌡️ ${m.temp != null ? nf(m.temp) + " °C" : "–"} · 💨 ${wind} · 👁️ ${m.visib != null ? esc(m.visib) : "–"}
    <div class="raw">${esc(m.raw || "")}</div>
    ${m.taf ? `<div class="raw">${esc(m.taf)}</div>` : ""}
    <div class="src">Fonte: NOAA Aviation Weather Center</div></div>`;
}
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
  const phase = a.on_ground ? "🛞 no solo" : a.vrate > 300 ? "🛫 a subir" : a.vrate < -300 ? "🛬 a descer" : "😎 em cruzeiro";
  const fun = [];
  if (altM && !a.on_ground) fun.push(`🗼 Está a <b>${nf(altM)} m</b> de altura, ou seja <b>${nf(altM / CLERIGOS_M)}</b> Torres dos Clérigos empilhadas!`);
  if (kmh) fun.push(`⚡ A <b>${nf(kmh)} km/h</b> fazia Porto → Lisboa em <b>${nf(PORTO_LISBOA_KM / kmh * 60)} min</b>.`);
  if (a.dist_km != null) fun.push(`📶 O sinal 1090 MHz demorou <b>${nf(a.dist_km / C_KM_S * 1e6, 0)} µs</b> a chegar à nossa antena (${nf(a.dist_km, 1)} km).`);
  if (eta != null) fun.push(`⏱️ Chega a <b>${esc(a.dest.city || a.dest.name || code(a.dest))}</b> daqui a ~<b>${nf(eta)} min</b> (${new Date(Date.now() + eta * 60000).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })}).`);

  $("card").innerHTML = `
    <div class="hero">
      <button class="close" title="Fechar">✕</button>
      <h2>${esc(a.flight || a.hex.toUpperCase())}</h2>
      <p>${flag(a.country)} ${esc(a.airline || a.owner || a.country || "Companhia desconhecida")} · ${phase}</p>
    </div>
    <div class="livery" title="Desenho com as cores da companhia (aproximadas)">
      ${planeSideSvg(a)}
      <div class="livery-cap"><b>${esc(liveryOf(a).n)}</b> · ${esc(CLASS_NAME[planeClass(a)])}${S.selected && !document.getElementById("view3d") ? ` <button class="mini3d" title="Ver em 3D">🧊 ver em 3D</button>` : ""}</div>
    </div>
    ${photoHtml(a)}
    <div class="body">
      ${a.emergency ? `<div class="emerg-banner">🚨 SQUAWK ${esc(a.squawk)} · ${esc(a.emergency)}</div>` : ""}
      ${a.origin || a.dest ? `
      <div class="route">
        <div class="ap"><b>${code(a.origin)}</b><small>${esc(a.origin?.city || "")}</small></div>
        <div class="track"><i style="width:${(prog ?? 0.5) * 100}%"></i><span style="left:${(prog ?? 0.5) * 100}%">✈</span></div>
        <div class="ap"><b>${code(a.dest)}</b><small>${esc(a.dest?.city || "")}</small></div>
      </div>` : ""}
      <div class="facts">
        <div class="fact"><small>ALTITUDE</small><b>${a.on_ground ? "solo" : a.alt != null ? nf(a.alt) + " ft" : "–"}</b></div>
        <div class="fact"><small>VELOCIDADE</small><b>${kmh ? nf(kmh) + " km/h" : "–"}</b></div>
        <div class="fact"><small>RUMO</small><b>${a.track != null ? nf(a.track) + "°" : "–"}</b></div>
        <div class="fact"><small>VERTICAL</small><b>${a.vrate != null ? nf(a.vrate) + " ft/min" : "–"}</b></div>
      </div>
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
    </div>`;
  $("card").querySelector(".close").onclick = () => { SFX.click(); stopTour(); deselect(); };
  // a animação do desenho só corre quando se abre o cartão (não a cada atualização)
  if (S._cardHex !== a.hex) { S._cardHex = a.hex; $("card").querySelector("svg.side")?.classList.add("anim"); }
  const m3 = $("card").querySelector(".mini3d");
  if (m3) m3.onclick = () => open3D(true);
}
map.on("click", () => { if (S.selected && !S.tour) deselect(); });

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
  map.flyTo([+m.dataset.lat, +m.dataset.lon], 10, { duration: 1.2 });
});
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
    ["🏔️", "Mais alto", best(air, (a) => a.alt), (a) => nf(a.alt) + " ft"],
    ["🚀", "Mais rápido", best(list.filter((a) => a.gs != null), (a) => a.gs), (a) => nf(a.gs * 1.852) + " km/h"],
    ["🔭", "Mais longe do radar", best(withPos, (a) => a.dist_km), (a) => nf(a.dist_km, 1) + " km"],
    ["🐢", "Mais baixo no ar", best(air, (a) => -a.alt), (a) => nf(a.alt) + " ft"],
  ];
  $("records").innerHTML = recs.map(([e, t, a, v]) => a ? `<div class="rec" data-hex="${esc(a.hex)}"><span class="e">${e}</span>
    <div class="t"><small>${t}</small><b>${esc(a.flight || a.hex.toUpperCase())}</b></div><span class="v">${v(a)}</span></div>` : "").join("");

  const bins = Array.from({ length: 9 }, (_, i) => ({ l: i * 5 + "k", n: 0, c: altColor(i * 5000 + 2500) }));
  air.forEach((a) => bins[Math.min(8, Math.floor(a.alt / 5000))].n++);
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
    $("countries").innerHTML = st.top_countries.slice(0, 8).map((c) => `<div class="b"><span>${flag(c.name)} ${esc(c.name)}</span><div><i style="width:${(c.n / cmax) * 100}%"></i></div><em>${c.n}</em></div>`).join("");
    $("rangeTxt").innerHTML = `Alcance máximo registado: <b>${nf(st.max_range_km, 1)} km</b> · ${nf(st.positions_total)} posições guardadas na base de dados.`;
    // recorde pessoal de alcance → confetti!
    const rec = store.get("maxRange", 0);
    if (st.max_range_km > rec + 1) {
      store.set("maxRange", st.max_range_km);
      if (rec > 0) { confetti(); SFX.badge(); toast(`Novo recorde de alcance!<small>${nf(st.max_range_km, 1)} km (antes ${nf(rec, 1)} km)</small>`, { emoji: "🏆", kind: "badge-t" }); }
    }
  } catch (e) {}
}
$("records").addEventListener("click", (e) => { const r = e.target.closest(".rec"); if (r) select(r.dataset.hex, true); });

async function drawCoverage() {
  if (coverageLayer) { map.removeLayer(coverageLayer); coverageLayer = null; }
  if (!$("lCoverage").checked) return;
  let cov;
  try { cov = await (await fetch("/api/coverage?sector=5")).json(); } catch (e) { return; }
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
        .bindTooltip(`🚧 Possível obstrução ${s.bearing_from}°–${s.bearing_to}°<br>alcance ${s.max_km} km`).addTo(coverageLayer);
    }
  }
  if (poly.length > 2) L.polygon(poly, { color: "#b46cff", weight: 2, fillColor: "#ff8cc6", fillOpacity: 0.12 }).bindTooltip("Alcance máximo observado").addTo(coverageLayer);
  if (horiz.length > 3) L.polygon(horiz, { color: "#ffb38a", weight: 1.5, dashArray: "4 6", fill: false }).bindTooltip("Horizonte rádio teórico").addTo(coverageLayer);
  coverageLayer.addTo(map);
}
$("lCoverage").onchange = () => { SFX.click(); drawCoverage(); };

/* ============================================================ 8) caderneta de conquistas */
const cad = (() => {
  const st = store.get("cad", { seen: {}, countries: {}, airlines: {}, pt: {}, got: {} });
  const n = (o) => Object.keys(o).length;
  const BADGES = [
    { id: "first", em: "👀", name: "Primeiro avistamento", desc: "Vê o teu primeiro avião", goal: 1, val: () => n(st.seen) },
    { id: "clouds", em: "☁️", name: "Acima das nuvens", desc: "Um avião a 40 000 ft ou mais", test: (a) => a.alt >= 40000 && !a.on_ground },
    { id: "low", em: "🪂", name: "Voo rasante", desc: "Um avião no ar abaixo de 3 000 ft", test: (a) => a.alt != null && a.alt <= 3000 && !a.on_ground && a.lat != null },
    { id: "fast", em: "🚀", name: "Foguete", desc: "Velocidade acima de 950 km/h", test: (a) => a.gs >= 513 },
    { id: "far", em: "🔭", name: "Olho de lince", desc: "Receber um avião a mais de 300 km", test: (a) => a.dist_km >= 300 },
    { id: "close", em: "📍", name: "Mesmo por cima", desc: "Um avião a menos de 10 km do radar", test: (a) => a.dist_km != null && a.dist_km <= 10 },
    { id: "elevator", em: "🛗", name: "Elevador", desc: "A subir a mais de 3 000 ft/min", test: (a) => a.vrate >= 3000 },
    { id: "nations", em: "🌍", name: "Volta ao mundo", desc: "Aviões de 10 países", goal: 10, val: () => n(st.countries) },
    { id: "airlines", em: "🗣️", name: "Poliglota", desc: "8 companhias diferentes", goal: 8, val: () => n(st.airlines) },
    { id: "collector", em: "📚", name: "Colecionador", desc: "100 aviões diferentes", goal: 100, val: () => n(st.seen) },
    { id: "portugal", em: "🇵🇹", name: "Made in Portugal", desc: "5 aviões registados em Portugal", goal: 5, val: () => n(st.pt) },
    { id: "emerg", em: "🚨", name: "Sangue frio", desc: "Assistir a uma emergência (7500/7600/7700)", test: (a) => !!a.emergency },
    { id: "owl", em: "🦉", name: "Coruja", desc: "Observar aviões entre a meia-noite e as 5h", test: () => new Date().getHours() < 5 },
    { id: "tour", em: "🎬", name: "Realizadora", desc: "Usar o modo apresentação", manual: true },
    { id: "replay", em: "⏳", name: "Viajante do tempo", desc: "Usar a máquina do tempo", manual: true },
  ];
  function celebrate(list) {
    if (!list.length) return;
    if (list.length === 1) {
      const b = list[0];
      toast(`Autocolante desbloqueado: <b>${b.name}</b><small>${b.desc}</small>`, { emoji: b.em, kind: "badge-t", onClick: () => openTab("caderneta") });
    } else {
      toast(`Desbloqueaste <b>${list.length} autocolantes</b>!<small>${list.map((b) => b.em).join(" ")}</small>`, { emoji: "🏅", kind: "badge-t", onClick: () => openTab("caderneta") });
    }
    confetti(innerWidth / 2, innerHeight / 2.5, 120); SFX.badge();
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
    $("badges").innerHTML = BADGES.map((b) => {
      const ok = !!st.got[b.id];
      const prog = b.goal && !ok ? `<div class="prog"><i style="width:${Math.min(100, (b.val() / b.goal) * 100)}%"></i></div><small>${Math.min(b.val(), b.goal)}/${b.goal}</small>` : "";
      return `<div class="badge ${ok ? "got" : ""} ${fresh === b.id ? "new" : ""}" title="${esc(b.desc)}"><span class="em">${b.em}</span><b>${b.name}</b><small>${b.desc}</small>${prog}</div>`;
    }).join("");
    const cs = Object.entries(st.countries).sort((x, y) => y[1] - x[1]);
    $("ctyCount").textContent = `(${cs.length})`;
    $("ctyCloud").innerHTML = cs.map(([c]) => `<span>${flag(c)} ${esc(c)}</span>`).join("") || `<span class="muted">ainda nenhum</span>`;
  }
  $("btnResetCad").onclick = () => {
    if (!confirm("Apagar a caderneta e começar de novo?")) return;
    for (const k of Object.keys(st)) st[k] = {};
    store.set("cad", st); render();
  };
  return { observe, render, unlockManual: (id) => unlock(BADGES.find((b) => b.id === id)) };
})();

/* ============================================================ 9) máquina do tempo */
const replayLayer = L.layerGroup();
async function openReplay() {
  stopTour(); deselect();
  let data;
  try { data = await (await fetch(`/api/replay?minutes=${$("rpMin").value}`)).json(); } catch (e) { toast("Não foi possível carregar o histórico", { emoji: "😿" }); return; }
  if (!data.aircraft.length) { toast("Ainda não há histórico gravado", { emoji: "🕳️" }); return; }
  data.from = Math.max(data.from, Math.min(...data.aircraft.map((a) => a.pts[0][0])));   // começa onde há dados
  S.replay = { data, t: data.from, playing: true, last: performance.now(), markers: new Map() };
  map.removeLayer(liveLayer); map.removeLayer(trailLayer); selLayer.clearLayers();
  replayLayer.clearLayers(); replayLayer.addTo(map);
  document.body.classList.add("replaying");
  $("replayBar").classList.remove("hidden"); $("btnReplay").classList.add("on");
  $("rpPlay").textContent = "⏸";
  cad.unlockManual("replay");
}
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
  if (t <= p[0] || p === q || q[0] - p[0] > 90) return p;
  const k = (t - p[0]) / (q[0] - p[0]);
  return [t, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k, p[3], q[4] ?? p[4]];
}
function replayFrame(now) {
  const R = S.replay;
  const dt = (now - R.last) / 1000; R.last = now;
  if (R.playing) {
    R.t += dt * +$("rpSpeed").value;
    if (R.t >= R.data.to) { R.t = R.data.to; R.playing = false; $("rpPlay").textContent = "↺"; }
  }
  $("rpSlider").value = Math.round(((R.t - R.data.from) / (R.data.to - R.data.from)) * 1000);
  $("rpTime").textContent = new Date(R.t * 1000).toLocaleTimeString("pt-PT");
  for (const ac of R.data.aircraft) {
    const p = posAt(ac.pts, R.t);
    let m = R.markers.get(ac.hex);
    if (!p) { if (m) { replayLayer.removeLayer(m); R.markers.delete(ac.hex); } continue; }
    if (!m) {
      m = L.marker([p[1], p[2]], { icon: planeIcon(), interactive: true }).bindTooltip(ac.flight || ac.hex.toUpperCase(), { className: "plane-label" }).addTo(replayLayer);
      R.markers.set(ac.hex, m);
    } else m.setLatLng([p[1], p[2]]);
    styleMarker(m, { hex: ac.hex, track: p[4], alt: p[3] });
  }
}
$("btnReplay").onclick = () => { SFX.click(); S.replay ? closeReplay() : openReplay(); };
$("rpClose").onclick = closeReplay;
$("rpPlay").onclick = () => {
  const R = S.replay; if (!R) return;
  if (!R.playing && R.t >= R.data.to) R.t = R.data.from;
  R.playing = !R.playing; R.last = performance.now();
  $("rpPlay").textContent = R.playing ? "⏸" : "▶";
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

function setTheme(t) {
  document.documentElement.dataset.theme = t;
  $("btnTheme").textContent = t === "rosa" ? "🌙" : "🌸";
  document.querySelector('meta[name="theme-color"]').content = t === "rosa" ? "#ff4fa3" : "#6b1a5a";
  store.set("theme", t);
}
$("btnTheme").onclick = () => { SFX.click(); setTheme(document.documentElement.dataset.theme === "rosa" ? "noite" : "rosa"); };
function setSound(on) { soundOn = on; store.set("sound", on); $("btnSound").textContent = on ? "🔊" : "🔈"; }
$("btnSound").onclick = () => { setSound(!soundOn); SFX.pop(); };

document.addEventListener("keydown", (e) => {
  if (e.key === "/" && document.activeElement.tagName !== "INPUT") { e.preventDefault(); $("fQ").focus(); }
  if (e.key === "Escape") { stopTour(); if (S.replay) closeReplay(); else deselect(); }
});

/* ---------- fonte dos dados (botão 📡 Local / 🌍 Rede mundial) ---------- */
function markSrc() {
  const btns = [...document.querySelectorAll("#srcSwitch button")], knob = document.querySelector("#srcSwitch .src-knob");
  for (const b of btns) b.classList.toggle("on", b.dataset.src === S.src);
  const on = btns.find((b) => b.dataset.src === S.src);
  if (on) { knob.style.left = on.offsetLeft + "px"; knob.style.width = on.offsetWidth + "px"; }
}
function setSrc(src, announce = true) {
  if (src === S.src) return;
  if (S.replay) closeReplay();
  stopTour();
  S.src = src; store.set("fonte", src);
  deselect();
  liveLayer.clearLayers(); S.markers.clear(); S.ac.clear();
  S.trails.clear(); trailLayer.clearLayers();
  S.firstLoad = true;                 // não mostrar "novo no radar" para todos de uma vez
  markSrc(); renderList();
  $("srcInfo").textContent = src === "rede" ? "🌍 a ligar à rede…" : "";
  refresh();
  if (announce) {
    SFX.pop();
    toast(src === "rede"
      ? "Rede ADS-B mundial<small>milhares de recetores (adsb.lol) · muito mais aviões e alcance</small>"
      : "Recetor local<small>antena dump1090 · usada no histórico e na cobertura</small>",
    { emoji: src === "rede" ? "🌍" : "📡" });
  }
}
document.querySelectorAll("#srcSwitch button").forEach((b) => (b.onclick = () => setSrc(b.dataset.src)));
L.DomEvent.disableClickPropagation($("srcSwitch"));
addEventListener("resize", markSrc);
document.fonts && document.fonts.ready.then(markSrc);

setTheme(store.get("theme", "rosa"));
markSrc();
setSound(soundOn);
F.load(); updateRangeLabels();
if (innerWidth <= 640) $("side").classList.add("closed");
applyLayers();
drawCorridors();
cad.render();
refresh();
loadAirports();
requestAnimationFrame(animate);
if (EMBED3D) setTimeout(() => open3D(false), 400);
setInterval(refresh, REFRESH_MS);
setInterval(loadAirports, 30000);
setInterval(() => { if (document.querySelector('[data-page="painel"].on')) loadPanel(); }, 10000);
setInterval(() => { if ($("lCoverage").checked) drawCoverage(); }, 60000);

// PWA (Fase 3)
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
