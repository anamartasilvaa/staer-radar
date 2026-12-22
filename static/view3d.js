/* =============================================================================
   STAER Radar – vista 3D (MapLibre GL + Three.js)
   - mapa: relevo verdadeiro (AWS Terrarium), prédios em 3D (OpenFreeMap) e céu
   - aviões: modelos .glb detalhados (modelos3d.js) com as cores da companhia, à
     ALTITUDE REAL; os que estão muito longe usam um modelo simples, mais leve
   - só há duas vistas: "Vista geral" (mapa, câmara livre) e "Seguir avião" (a
     câmara anda à volta do avião; arrastar roda, a roda do rato ou os botões aproximam)
   Usa variáveis globais do app.js (S, select, deselect, liveryOf, planeClass,
   altColor, destPoint, esc, SFX, toast, store, cad).
   ============================================================================= */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/BufferGeometryUtils.js";
import { RoomEnvironment } from "three/addons/RoomEnvironment.js";
import { SPEC, modelName, loadModel, buildDetailed, wheelDepth } from "./modelos3d.js";

// imagens do mapa de 256 px: num ecrã com escala (125 %, 150 %…) pede-se um nível acima, para não ficarem esticadas
const MOSAICO = Math.round(256 / Math.min(1.5, Math.max(1, devicePixelRatio || 1)));
const ML_BASE = "/static/vendor/maplibre/";
const FT_M = 0.3048;
const MAX_AVIOES = innerWidth < 640 ? 60 : 140;
let V = null;

/* ------------------------------------------------------------ carregar o MapLibre (só quando é preciso) */
function loadMapLibre() {
  if (window.maplibregl) return Promise.resolve();
  return new Promise((res, rej) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = ML_BASE + "maplibre-gl.css"; document.head.appendChild(css);
    const s = document.createElement("script"); s.src = ML_BASE + "maplibre-gl.js"; s.onload = res; s.onerror = () => rej(new Error("maplibre-gl.js")); document.head.appendChild(s);
  });
}

/* ------------------------------------------------------------ modelos dos aviões
   Peças desenhadas em metros (nariz para -z, cima = +y) e juntas numa só geometria
   com cores por vértice: 1 objeto por avião (rápido mesmo com 200 aviões). */
const GEO = {};
function geos() {
  if (GEO.ok) return GEO;
  const ext = (pts, depth, bevel = 0) => {
    const s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) s.lineTo(p[0], p[1]);
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2 });
    g.translate(0, 0, -depth / 2); return g;
  };
  // fuselagem por revolução: nariz arredondado, corpo cilíndrico e cone de cauda
  const prof = [[0, 20.4], [0.55, 20.2], [1.15, 19.6], [1.6, 18.6], [1.9, 17.2], [2, 15.5], [2, -11], [1.85, -13.5], [1.5, -16], [1.05, -18.2], [0.6, -19.6], [0.15, -20.3]];
  GEO.fus = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 28).rotateX(-Math.PI / 2);
  // barriga (meio cilindro por baixo) e faixa lateral
  GEO.belly = new THREE.CylinderGeometry(2.025, 2.025, 26, 24, 1, true, Math.PI / 2 + 0.55, Math.PI - 1.1).rotateX(Math.PI / 2).translate(0, 0, 1.5);
  GEO.cheat = new THREE.CylinderGeometry(2.03, 2.03, 30, 28, 1, true, 0, Math.PI * 2).rotateX(Math.PI / 2);
  GEO.cheat.translate(0, 0, 0);
  // janelas: duas filas finas escuras + para-brisas
  GEO.windows = new THREE.BoxGeometry(4.06, 0.32, 27).translate(0, 0.55, 0.5);
  GEO.cockpit = new THREE.CylinderGeometry(1.62, 1.62, 1.1, 20, 1, true, -1.1, 2.2).rotateX(Math.PI / 2).rotateZ(Math.PI).translate(0, 0.25, -18.2);
  // asas (meia asa, depois espelhada e com diedro)
  GEO.halfWing = ext([[0, 4.2], [18, -4.2], [18.6, -6.6], [0, -5.8]], 0.55, 0.12).rotateX(-Math.PI / 2);
  GEO.halfWingStraight = ext([[0, 2.6], [16.5, 1.4], [16.8, -1.3], [0, -2.6]], 0.5, 0.1).rotateX(-Math.PI / 2);
  GEO.winglet = ext([[0, 0], [1.5, 2.6], [2.3, 2.6], [1.9, 0]], 0.25).rotateY(-Math.PI / 2);
  GEO.halfStab = ext([[0, -13], [7.6, -17.2], [7.8, -18.7], [0, -17.6]], 0.35, 0.08).rotateX(-Math.PI / 2);
  // deriva (cauda vertical) e faixa colorida
  GEO.fin = ext([[9.6, 1.4], [16.2, 11.8], [19.8, 11.8], [19.6, 1.4]], 0.5, 0.12).rotateY(-Math.PI / 2);
  GEO.finBand = ext([[12.4, 4.6], [13.9, 7.1], [19.7, 7.1], [19.65, 4.6]], 0.82).rotateY(-Math.PI / 2);
  GEO.finTip = ext([[15.6, 10.8], [16.2, 11.8], [19.8, 11.8], [19.78, 10.8]], 0.84).rotateY(-Math.PI / 2);
  // motores: nacela + entrada de ar escura + pilone
  GEO.nacelle = new THREE.CylinderGeometry(1.35, 1.05, 5.6, 22).rotateX(Math.PI / 2);
  GEO.intake = new THREE.CylinderGeometry(1.12, 1.12, 0.25, 22).rotateX(Math.PI / 2).translate(0, 0, -2.8);
  GEO.cone = new THREE.ConeGeometry(0.5, 1.2, 12).rotateX(Math.PI / 2).translate(0, 0, 3.3);
  GEO.pylon = new THREE.BoxGeometry(0.35, 1.2, 3.4);
  GEO.prop = new THREE.CylinderGeometry(3.2, 3.2, 0.12, 24).rotateX(Math.PI / 2);
  // helicóptero
  GEO.heliBody = new THREE.SphereGeometry(3, 20, 14).scale(1, 0.9, 1.6);
  GEO.heliGlass = new THREE.SphereGeometry(3.02, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2.4).scale(1, 0.9, 1.6).rotateX(-Math.PI / 2.3);
  GEO.boom = new THREE.CylinderGeometry(0.45, 0.25, 10, 10).rotateX(Math.PI / 2).translate(0, 0.6, 8.5);
  GEO.rotor = new THREE.CylinderGeometry(9, 9, 0.08, 32);
  GEO.ok = true;
  return GEO;
}

const SCALE = { heavy: 1.5, wide: 1.35, narrow: 1, regional: 0.8, prop: 0.75, small: 0.5, heli: 0.55 };
const MODEL_CACHE = new Map(), TEX_CACHE = new Map();
const WING = "#c5ccd6", STAB = "#e6eaf0", DARK = "#141a26", GLASS = "#0d1626", METAL = "#a9b1bb";

/* ---------- fuselagem: perfil de revolução com nariz arredondado e cauda levantada.
   As coordenadas de textura (UV) são calculadas à mão: u = ao longo do avião (nariz→cauda),
   v = à volta (0 = topo, 0.25 = lado direito, 0.5 = barriga, 0.75 = lado esquerdo). */
let FUS = null;
function fuselage() {
  if (FUS) return FUS;
  const prof = [[0, 20.6], [0.38, 20.55], [0.78, 20.33], [1.12, 19.98], [1.42, 19.48], [1.66, 18.82], [1.83, 18.0], [1.94, 17.0], [1.99, 15.8], [2, 14.2],
    [2, 10], [2, 5], [2, 0], [2, -5], [2, -9], [1.97, -10.2], [1.9, -11.5], [1.76, -13], [1.57, -14.5], [1.33, -16], [1.05, -17.4], [0.75, -18.7], [0.45, -19.7], [0.2, -20.35], [0.02, -20.6]];
  const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 64);
  const pos = g.getAttribute("position"), uv = g.getAttribute("uv");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const frac = ((Math.atan2(x, z) / (2 * Math.PI)) + 1) % 1;
    uv.setXY(i, (20.6 - y) / 41.2, 1 - frac);
    // cauda levantada (a barriga sobe mais do que o topo)
    if (y < -9) {
      const t = Math.min(1, (-9 - y) / 11.6), low = 1 - (z / 2 + 1) / 2;
      pos.setZ(i, z + Math.pow(t, 1.25) * (0.35 + 1.5 * low));
    }
    // nariz ligeiramente para baixo
    if (y > 15) { const t = (y - 15) / 5.6; pos.setZ(i, pos.getZ(i) - t * t * 0.35); }
  }
  g.computeVertexNormals();
  g.rotateX(-Math.PI / 2);            // eixo do avião ao longo de z (nariz para -z), cima = +y
  FUS = g;
  return g;
}
// pintura da fuselagem (janelas, portas, cockpit, faixa, barriga e nome da companhia)
function liveryTexture(liv) {
  const key = liv.n + liv.f + liv.t + liv.a + (liv.b || "");
  if (TEX_CACHE.has(key)) return TEX_CACHE.get(key);
  const W = 2048, H = 512, c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d");
  x.fillStyle = liv.f; x.fillRect(0, 0, W, H);
  // sombreado suave de painéis
  x.globalAlpha = 0.05; x.fillStyle = "#000";
  for (let i = 0.06; i < 0.98; i += 0.045) x.fillRect(i * W, 0, 2, H);
  x.globalAlpha = 1;
  if (liv.b) { x.fillStyle = liv.b; x.fillRect(0.02 * W, 0.355 * H, 0.98 * W, 0.29 * H); }
  const mirror = (fn) => { fn(false); fn(true); };          // desenha nos dois lados
  const yy = (y, h, left) => (left ? H - y - h : y);
  if (liv.a.toLowerCase() !== liv.f.toLowerCase()) mirror((L) => { x.fillStyle = liv.a; x.fillRect(0.09 * W, yy(0.262 * H, 0.016 * H, L), 0.9 * W, 0.016 * H); });
  // janelas da cabine
  x.fillStyle = "#1a2236";
  mirror((L) => {
    for (let u = 0.125; u < 0.895; u += 0.0118) {
      if (Math.abs(u - 0.45) < 0.025) continue;            // saídas de emergência sobre as asas
      x.beginPath(); x.roundRect(u * W, yy(0.198 * H, 0.03 * H, L), 0.0062 * W, 0.03 * H, 5); x.fill();
    }
  });
  // portas
  x.strokeStyle = "rgba(0,0,0,.35)"; x.lineWidth = 3;
  mirror((L) => { for (const u of [0.085, 0.43, 0.462, 0.905]) { x.beginPath(); x.roundRect(u * W, yy(0.17 * H, 0.11 * H, L), 0.016 * W, 0.11 * H, 6); x.stroke(); } });
  // janelas do cockpit (lados e para-brisas)
  x.fillStyle = "#0b1020";
  mirror((L) => { x.beginPath(); const y0 = L ? H - 0.24 * H : 0.11 * H; x.moveTo(0.028 * W, y0); x.lineTo(0.07 * W, y0 + (L ? -0.0 : 0)); x.lineTo(0.074 * W, y0 + 0.12 * H); x.lineTo(0.034 * W, y0 + 0.12 * H); x.closePath(); x.fill(); });
  x.fillRect(0.018 * W, 0, 0.03 * W, 0.075 * H); x.fillRect(0.018 * W, H - 0.075 * H, 0.03 * W, 0.075 * H);
  // nome da companhia (em cada lado, virado para quem olha)
  const name = (liv.n || "").toUpperCase(), dark = isDark(liv.f);
  x.fillStyle = dark ? "#ffffff" : (isDark(liv.t) || /hsl/.test(liv.t) ? liv.t : "#33203a");
  x.font = `800 ${Math.round(0.085 * H)}px Bricolage, Figtree, Arial, sans-serif`; x.textAlign = "center"; x.textBaseline = "middle";
  x.save(); x.translate(0.36 * W, 0.128 * H); x.scale(-1, 1); x.fillText(name, 0, 0); x.restore();
  x.save(); x.translate(0.36 * W, H - 0.128 * H); x.scale(1, -1); x.fillText(name, 0, 0); x.restore();
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.3, metalness: 0.08 });
  TEX_CACHE.set(key, mat);
  return mat;
}

// peças que rodam (rotor do helicóptero, hélices): objetos à parte, ligados ao avião
const SPIN_CACHE = new Map();
function spinParts(cls) {
  if (SPIN_CACHE.has(cls)) return SPIN_CACHE.get(cls);
  const sc = SCALE[cls], bake = (geo) => geo.scale(sc, sc, sc).rotateX(Math.PI / 2);
  const blades = (len, w, t) => mergeGeometries([new THREE.BoxGeometry(len, t, w), new THREE.BoxGeometry(w, t, len)]);
  const out = [];
  if (cls === "heli") out.push({ geo: bake(blades(18, 0.55, 0.12).translate(0, 3.35, 0)), axis: "z", speed: 22, color: "#2b2b30" });
  else if (cls === "small" || cls === "prop") {
    const xs = cls === "small" ? [0] : [-6, 6], y = cls === "small" ? 0 : 1.4, z = cls === "small" ? -21.6 : -7.0, r = cls === "small" ? 3.6 : 4.2;
    for (const xx of xs) out.push({ geo: bake(mergeGeometries([new THREE.BoxGeometry(r, 0.35, 0.12), new THREE.BoxGeometry(0.35, r, 0.12)])), pos: [xx, y, z], axis: "y", speed: 35, color: "#2b2b30" });
  }
  SPIN_CACHE.set(cls, out);
  return out;
}

const gearDown = (a) => !!a.on_ground || (a.alt != null && a.alt < 3500 && (a.vrate || 0) <= 200 && (a.gs || 0) < 220);
function buildModel(a) {
  const liv = liveryOf(a), cls = planeClass(a), gear = gearDown(a) && cls !== "heli";
  const key = (liv.code || liv.t) + cls + (gear ? "G" : "");
  if (MODEL_CACHE.has(key)) return MODEL_CACHE.get(key);
  const g = geos(), parts = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const push = (geo, col, x = 0, y = 0, z = 0, rz = 0, sx = 1) => {
    const p = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of ["uv", "uv1"]) if (p.getAttribute(k)) p.deleteAttribute(k);
    q.setFromEuler(e.set(0, 0, rz));
    p.applyMatrix4(m4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, 1, 1)));
    const cc = new THREE.Color(col), n = p.getAttribute("position").count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = cc.r; arr[i * 3 + 1] = cc.g; arr[i * 3 + 2] = cc.b; }
    p.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    parts.push(p);
  };
  let fus = null, wingTip = 18.6, wy = -0.9;
  if (cls === "heli") {
    push(g.heliBody, liv.t); push(g.heliGlass, GLASS); push(g.boom, liv.t);
    push(new THREE.CylinderGeometry(0.35, 0.35, 1.4, 10).translate(0, 2.6, 0), "#444");
    push(new THREE.BoxGeometry(0.3, 2.2, 0.25).translate(0.5, 1.2, 12.6), liv.a);
    for (const sx of [-1.4, 1.4]) push(new THREE.BoxGeometry(0.18, 0.18, 6).translate(sx, -3, 0), "#333");   // patins
    wingTip = 2.5; wy = 0;
  } else {
    fus = fuselage();
    const straight = cls === "prop" || cls === "small";
    const hw = straight ? g.halfWingStraight : g.halfWing, dih = straight ? 0.02 : 0.07;
    wy = straight ? 1.2 : -0.9; wingTip = straight ? 16.8 : 18.6;
    push(hw, WING, 0, wy, 0, dih); push(hw, WING, 0, wy, 0, -dih, -1);
    // carenagens dos flaps por baixo das asas
    if (!straight) for (const s of [-1, 1]) for (const xx of [4.5, 8.5, 12.5]) push(new THREE.CapsuleGeometry(0.28, 2.6, 4, 8).rotateX(Math.PI / 2).translate(s * xx, wy - 0.4 + xx * Math.sin(dih), 6.4 + xx * 0.04), WING);
    if (!straight) { push(g.winglet, liv.t, 18.45, wy + 18.5 * Math.sin(dih) + 0.25, 4.3); push(g.winglet, liv.t, -18.45, wy + 18.5 * Math.sin(dih) + 0.25, 4.3); }
    push(g.halfStab, STAB, 0, 1.5, 0, 0.05); push(g.halfStab, STAB, 0, 1.5, 0, -0.05, -1);
    push(g.fin, liv.t, 0, 1.2, 0); push(g.finBand, liv.a, 0, 1.2, 0); push(g.finTip, liv.e || liv.a, 0, 1.2, 0);
    const ec = liv.e || liv.a;
    const engine = (xx, y, z) => {
      push(new THREE.CylinderGeometry(1.42, 1.18, 5.4, 32, 1, true).rotateX(Math.PI / 2), ec, xx, y, z);          // nacela
      push(new THREE.TorusGeometry(1.3, 0.14, 10, 32), METAL, xx, y, z - 2.72);                                      // bordo da entrada de ar
      push(new THREE.CircleGeometry(1.2, 32), DARK, xx, y, z - 2.4);                                                 // ventoinha
      push(new THREE.ConeGeometry(0.42, 0.9, 16).rotateX(-Math.PI / 2), METAL, xx, y, z - 2.6);                     // cone central
      push(new THREE.ConeGeometry(0.75, 1.8, 20).rotateX(Math.PI / 2), "#6d747d", xx, y, z + 3.4);                  // escape
      push(g.pylon, WING, xx, y + 1.25, z + 0.8);
    };
    const yAt = (xx) => wy + Math.abs(xx) * Math.sin(dih) - 1.6;
    if (cls === "heavy") for (const xx of [-11.5, -6, 6, 11.5]) engine(xx, yAt(xx), Math.abs(xx) > 8 ? -0.6 : -3);
    else if (cls === "prop") for (const xx of [-6, 6]) { push(g.nacelle, ec, xx, wy + 0.2, -1.8); push(g.cone, METAL, xx, wy + 0.2, -7.6); }
    else if (cls === "small") push(new THREE.ConeGeometry(0.55, 1.3, 14).rotateX(-Math.PI / 2).translate(0, 0, -21), METAL);
    else for (const xx of [-6.6, 6.6]) engine(xx, yAt(xx), -2.6);
    // trem de aterragem (no solo ou a aterrar)
    if (gear) {
      const wheel = (xx, y, z) => { push(new THREE.CylinderGeometry(0.55, 0.55, 0.45, 16).rotateZ(Math.PI / 2), "#151515", xx, y, z); };
      push(new THREE.CylinderGeometry(0.12, 0.12, 2.2, 8), METAL, 0, -2.9, -15.5); wheel(0, -3.9, -15.5);
      for (const s of [-1, 1]) { push(new THREE.CylinderGeometry(0.2, 0.2, 2.4, 8), METAL, s * 3.2, -2.6, 1.2); wheel(s * 3.0, -3.8, 0.7); wheel(s * 3.4, -3.8, 0.7); wheel(s * 3.0, -3.8, 1.9); wheel(s * 3.4, -3.8, 1.9); }
    }
  }
  const sc = SCALE[cls], bake = (geo) => { geo.scale(sc, sc, sc); geo.rotateX(Math.PI / 2); geo.computeBoundingSphere(); return geo; };
  const rest = bake(mergeGeometries(parts, false));
  parts.forEach((p) => p.dispose());
  const out = { rest, fus: fus ? bake(fus.clone()) : null, fusMat: fus ? liveryTexture(liv) : null,
    // pontas das asas e cauda (para as luzes de navegação), já na orientação do mapa
    tips: [[-wingTip * sc, -6.2 * sc, (wy + 1.3) * sc], [wingTip * sc, -6.2 * sc, (wy + 1.3) * sc], [0, -20.8 * sc, 2.2 * sc]],
    engines: cls === "heavy" ? [-11.5, -6, 6, 11.5].map((v) => v * sc) : cls === "heli" || cls === "small" ? [] : [-6.6, 6.6].map((v) => v * sc), key };
  MODEL_CACHE.set(key, out);
  return out;
}

// brilho redondo para as luzes de navegação
let GLOW = null;
function glowTex() {
  if (GLOW) return GLOW;
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const x = c.getContext("2d"), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.25, "rgba(255,255,255,.85)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  GLOW = new THREE.CanvasTexture(c); return GLOW;
}
// rasto de condensação (contrail): faixa que desvanece para trás
let TRAIL = null;
function trailMat() {
  if (TRAIL) return TRAIL;
  const c = document.createElement("canvas"); c.width = 8; c.height = 256;
  const x = c.getContext("2d"), g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(0.03, "rgba(255,255,255,.55)"); g.addColorStop(0.35, "rgba(255,255,255,.3)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, 8, 256);
  const t = new THREE.CanvasTexture(c);
  TRAIL = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  return TRAIL;
}
function makeTrail(engines) {
  const grp = new THREE.Group();
  // tubo que começa fino junto ao motor e vai alargando e desvanecendo para trás
  const geo = new THREE.CylinderGeometry(0.25, 1, 1, 14, 1, true).translate(0, -0.5, 0);
  for (const ex of engines.length ? engines : [0]) {
    const t = new THREE.Mesh(geo, trailMat()); t.userData.ex = ex; grp.add(t);
  }
  return grp;
}

/* ------------------------------------------------------------ estilo do mapa 3D */
const BASES = {
  sat: { name: "Satélite", tiles: ["https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg"], max: 14, attr: '<a href="https://cloudless.eox.at" target="_blank" rel="noopener">EOxCloudless</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025), CC BY-NC-SA 4.0' },
  mapa: { name: "Mapa", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], max: 19, attr: "© OpenStreetMap" },
  relevo: { name: "Relevo", tiles: ["https://a.tile.opentopomap.org/{z}/{x}/{y}.png", "https://b.tile.opentopomap.org/{z}/{x}/{y}.png"], max: 17, attr: "© OpenStreetMap, SRTM © OpenTopoMap" },
};
const HILL = (k) => (k === "sat" ? 0.15 : 0.45), ROOF = (k) => (k === "sat" ? "#e8e1ea" : "#f6d3e4");
function mapStyle(base) {
  const src = {}, lay = [];         // os três mapas estão sempre no estilo; só um está visível
  for (const [k, b] of Object.entries(BASES)) {
    src["base-" + k] = { type: "raster", tiles: b.tiles, tileSize: MOSAICO, maxzoom: b.max, attribution: b.attr };
    lay.push({ id: "base-" + k, type: "raster", source: "base-" + k, layout: { visibility: k === base ? "visible" : "none" } });
  }
  return {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      ...src,
      // modelo digital do terreno (altitudes do solo em metros, codificação "terrarium")
      demhs: { type: "raster-dem", tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"], encoding: "terrarium", tileSize: 256, maxzoom: 14 },
      dem: { type: "raster-dem", tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"], encoding: "terrarium",
        tileSize: 256, maxzoom: 14, attribution: "Relevo: Mapzen / AWS Terrain Tiles" },
      ofm: { type: "vector", url: "https://tiles.openfreemap.org/planet", attribution: "Prédios: © OpenFreeMap, OpenStreetMap" },
      rings: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
    },
    layers: [
      ...lay,
      { id: "hill", type: "hillshade", source: "demhs", paint: { "hillshade-exaggeration": HILL(base), "hillshade-shadow-color": "#3a1f44" } },
      { id: "rings", type: "line", source: "rings", paint: { "line-color": "#cf2468", "line-width": 1.6, "line-dasharray": [3, 3], "line-opacity": 0.85 } },
      { id: "ring-lbl", type: "symbol", source: "rings", filter: ["==", "$type", "Point"],
        layout: { "text-field": ["get", "t"], "text-size": 12, "text-font": ["Noto Sans Bold"] },
        paint: { "text-color": "#cf2468", "text-halo-color": "#fff", "text-halo-width": 1.6 } },
      { id: "buildings", type: "fill-extrusion", source: "ofm", "source-layer": "building", minzoom: 13,
        paint: { "fill-extrusion-color": ROOF(base),
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 8],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0], "fill-extrusion-opacity": 0.92 } },
    ],
    terrain: { source: "dem", exaggeration: 1 },
    sky: {
      "sky-color": "#78a9ff", "horizon-color": "#ffe1ef", "fog-color": "#ffeef6",
      "sky-horizon-blend": 0.55, "horizon-fog-blend": 0.5, "fog-ground-blend": 0.35, "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 12, 0.2],
    },
  };
}
function ringsGeoJSON(rx) {
  const f = [];
  for (const r of [25, 50, 100, 150, 200, 300]) {
    const c = []; for (let i = 0; i <= 120; i++) { const [la, lo] = destPoint(rx.lat, rx.lon, i * 3, r); c.push([lo, la]); }
    f.push({ type: "Feature", geometry: { type: "LineString", coordinates: c }, properties: {} });
    const [la, lo] = destPoint(rx.lat, rx.lon, 135, r);
    f.push({ type: "Feature", geometry: { type: "Point", coordinates: [lo, la] }, properties: { t: r + " km" } });
  }
  return { type: "FeatureCollection", features: f };
}

/* ------------------------------------------------------------ interface */
const TOUCH = matchMedia("(pointer: coarse)").matches;
const HINTS = {
  free: TOUCH ? "1 dedo move · 2 dedos aproximam, rodam e inclinam · tocar num avião para o seguir"
    : "Arrastar para mover · roda do rato para aproximar · botão direito para inclinar · clicar num avião para o seguir",
  follow: TOUCH ? "Arrastar para rodar à volta do avião · 2 dedos para aproximar"
    : "Arrastar para rodar à volta do avião · roda do rato para aproximar · Esc para sair",
};
function ui() {
  const wrap = document.createElement("div");
  wrap.id = "view3d";
  wrap.innerHTML = `
    <div class="v3-map"></div>
    <div class="v3-lbls"></div>
    <button class="btn btn-line v3-exit" title="Voltar ao mapa normal">${ic("x")}Sair do 3D</button>
    <div class="v3-zoom">
      <button data-act="in" title="Aproximar" aria-label="Aproximar">${ic("plus")}</button>
      <button data-act="out" title="Afastar" aria-label="Afastar">${ic("minus")}</button>
    </div>
    <div class="v3-hint"></div>
    <div class="v3-opts hidden">
      <div class="lp-sec">Mapa</div>
      <div class="v3-bases">
        <button data-base="sat">Satélite</button><button data-base="mapa">Mapa</button><button data-base="relevo">Relevo</button>
      </div>
      <label class="sw"><input type="checkbox" data-act="labels"><i></i> Nomes dos voos</label>
      <label class="sw"><input type="checkbox" data-act="spin"><i></i> Rodar sozinho</label>
      <div class="lp-sec">Tamanho dos aviões ao longe</div>
      <input type="range" data-act="size" min="60" max="300" step="10" aria-label="Tamanho dos aviões ao longe">
    </div>
    <div class="v3-bar">
      <button class="v3-btn" data-act="home">${ic("map")}Vista geral</button>
      <button class="v3-btn" data-act="follow">${ic("video")}Seguir avião</button>
      <i class="v3-sep"></i>
      <button class="v3-btn" data-act="opts" aria-expanded="false">${ic("settings-2")}Opções</button>
    </div>
    <div class="v3-loading">A construir o mundo 3D…</div>`;
  $("mapWrap").appendChild(wrap);
  return wrap;
}
const q3 = (s) => V.wrap.querySelector(s);

/* ------------------------------------------------------------ abrir / fechar */
// centro do mundo 3D: a antena, ou a zona que se estava a ver na Rede mundial (se for longe da antena)
let C0 = null;
function escolherCentro() {
  C0 = { lat: S.rx.lat, lon: S.rx.lon, local: true };
  if (S.src !== "rede") return;
  const mapa2d = globalThis.staerMapa(), a = S.selected && S.ac.get(S.selected), c = mapa2d.getCenter().wrap();
  const p = a && a.lat != null ? { lat: a.lat, lon: a.lon } : mapa2d.getZoom() >= 6 ? { lat: c.lat, lon: c.lng } : null;
  if (p && distKm(p.lat, p.lon, S.rx.lat, S.rx.lon) > 350) C0 = { ...p, local: false };
}
export function centro() { const c = V.map.getCenter(); return { lat: c.lat, lng: ((c.lng + 540) % 360) - 180 }; }
const HOME = () => ({ center: [C0.lon, C0.lat], zoom: innerWidth < 640 ? 7.6 : 8.3, pitch: 60, bearing: -18 });
let opening = false;
export async function open3d() {
  if (V || opening) return;
  opening = true;
  const wrap = ui();
  try { await loadMapLibre(); start(wrap); }
  catch (e) { V = null; wrap.remove(); throw e; }
  finally { opening = false; }
}
function start(wrap) {
  const ml = window.maplibregl;
  escolherCentro();
  const base = BASES[store.get("v3base", "sat")] ? store.get("v3base", "sat") : "sat";
  const map = new ml.Map({
    container: wrap.querySelector(".v3-map"), style: mapStyle(base), ...HOME(), maxPitch: 85,
    centerClampedToGround: false,          // o centro da vista pode estar no ar (à altitude do avião)
    attributionControl: { compact: true, customAttribution: "Aviões 3D: Flightradar24 / FlightGear (GPLv2)" }, canvasContextAttributes: { antialias: true },
  });
  const O = ml.MercatorCoordinate.fromLngLat([C0.lon, C0.lat], 0);     // origem do mundo 3D
  const MS = O.meterInMercatorCoordinateUnits();                            // 1 metro em unidades Mercator
  V = {
    ml, map, wrap, O, MS, base, lat0: C0.lat * Math.PI / 180, planes: new Map(), size: store.get("v3size5", 130),
    showLabels: store.get("v3labels", true), mode: "free", spin: false, raf: 0, last: performance.now(), lastDeclutter: 0,
    M: new THREE.Matrix4(), selTrack: null, selTrackKey: null, orb: null, lost: 0,
  };

  // --- camada personalizada: os aviões desenhados com Three.js dentro do mapa (partilham a profundidade do terreno)
  V.planeLayer = {
    id: "planes", type: "custom", renderingMode: "3d",
    onAdd(m, gl) {
      this.camera = new THREE.Camera();
      this.renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      this.renderer.autoClear = false;
      const sc = new THREE.Scene();
      sc.add(new THREE.HemisphereLight("#ffffff", "#8f8796", 0.9));
      const sun = new THREE.DirectionalLight("#fff6e8", 1.9); sun.position.set(-0.5, -0.6, 1); sc.add(sun);
      V.fill = new THREE.DirectionalLight("#ffffff", 0.9); sc.add(V.fill);      // luz suave do lado da câmara: o avião nunca fica às escuras
      // reflexos suaves na pintura e no metal
      try { const pm = new THREE.PMREMGenerator(this.renderer); sc.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; sc.environmentIntensity = 0.55; this.renderer.resetState(); } catch (e) {}
      V.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.3, side: THREE.DoubleSide });
      V.lineMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75 });
      const ant = new THREE.Mesh(new THREE.ConeGeometry(60, 260, 16).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: "#cf2468" }));
      if (C0.local) { sc.add(ant); V.ant = ant; }         // antena do radar
      V.scene = sc;
    },
    render(gl, args) {
      const m = new THREE.Matrix4().fromArray(args.defaultProjectionData?.mainMatrix || args.modelViewProjectionMatrix);
      V.M.copy(m).multiply(new THREE.Matrix4().makeTranslation(V.O.x, V.O.y, V.O.z).scale(new THREE.Vector3(V.MS, -V.MS, V.MS)));
      this.camera.projectionMatrix = V.M;
      this.renderer.resetState();
      this.renderer.render(V.scene, this.camera);
      placeLabels();
    },
  };
  map.once("style.load", onStyle);
  map.on("idle", () => { if (V && V.ant) V.ant.position.set(0, 0, (map.queryTerrainElevation([S.rx.lon, S.rx.lat]) || 0) + 130); });
  map.on("error", (e) => console.warn("3D mapa:", e?.error?.message || e));
  map.on("click", (e) => {
    closeOpts();
    const hex = pick(e.point.x, e.point.y);
    if (hex && hex !== S.selected) { SFX.pop(); select(hex); }
  });

  // --- botões
  wrap.querySelector(".v3-exit").onclick = close3d;
  const ACTIONS = {
    in: () => zoomBy(-1), out: () => zoomBy(1),
    home: () => goHome(), follow: () => followSomething(),
    opts: () => { const o = q3(".v3-opts"), open = o.classList.toggle("hidden") === false; markOpts(open); },
  };
  wrap.querySelectorAll("button[data-act]").forEach((b) => (b.onclick = () => { SFX.click(); if (b.dataset.act !== "opts") closeOpts(); ACTIONS[b.dataset.act](); }));
  wrap.querySelectorAll("[data-base]").forEach((b) => (b.onclick = () => { SFX.click(); setBase(b.dataset.base); }));
  const lab = q3('[data-act="labels"]'), spin = q3('[data-act="spin"]'), size = q3('[data-act="size"]');
  lab.checked = V.showLabels; lab.onchange = () => { V.showLabels = lab.checked; store.set("v3labels", lab.checked); V.lastDeclutter = 0; };
  spin.onchange = () => { V.spin = spin.checked; if (V.spin) cad.unlockManual("cockpit"); };
  size.value = V.size; size.oninput = () => { V.size = +size.value; store.set("v3size5", V.size); };
  markBase(); markMode(); orbitInput();

  addEventListener("keydown", onKey, true);
  V.ro = new ResizeObserver(() => map.resize()); V.ro.observe(wrap);
  SFX.pop();
  loop();
  if (S.selected) follow();             // já havia um avião escolhido no mapa: vai logo ter com ele
}
function onStyle() {
  if (!V) return;
  if (S.src === "prof") V.map.getSource("rings").setData(ringsGeoJSON(S.rx));
  V.map.addLayer(V.planeLayer);
  q3(".v3-loading")?.remove();
  // os créditos dos mapas começam recolhidos no ⓘ, para não taparem os botões
  V.map.once("idle", () => {
    const at = V && q3(".maplibregl-ctrl-attrib");
    if (at) { at.removeAttribute("open"); at.classList.remove("maplibregl-compact-show"); }
  });
}
export function close3d() {
  if (!V) return;
  cancelAnimationFrame(V.raf); clearTimeout(V.hintT);
  V.ro.disconnect(); V.abort.abort();
  removeEventListener("keydown", onKey, true);
  try { V.map.remove(); } catch (e) {}
  V.wrap.remove();
  V = null;
  SFX.click();
  dispatchEvent(new Event("staer3d"));
}
export const is3dOpen = () => !!V;
// Esc: fecha as opções → volta à vista geral → sai do 3D
function onKey(e) {
  if (e.key !== "Escape" || !V) return;
  e.stopImmediatePropagation();
  if (!q3(".v3-opts").classList.contains("hidden")) closeOpts();
  else if (V.mode === "follow") goHome(); else close3d();
}
function markOpts(open) { const b = q3('[data-act="opts"]'); b.classList.toggle("on", open); b.setAttribute("aria-expanded", open); }
function closeOpts() { q3(".v3-opts").classList.add("hidden"); markOpts(false); }
function markBase() { V.wrap.querySelectorAll("[data-base]").forEach((b) => b.classList.toggle("on", b.dataset.base === V.base)); }
function setBase(k) {
  if (k === V.base) return;
  V.base = k; store.set("v3base", k); markBase();
  for (const b of Object.keys(BASES)) V.map.setLayoutProperty("base-" + b, "visibility", b === k ? "visible" : "none");
  V.map.setPaintProperty("hill", "hillshade-exaggeration", HILL(k));
  V.map.setPaintProperty("buildings", "fill-extrusion-color", ROOF(k));
}

/* ------------------------------------------------------------ as duas vistas: geral e seguir */
const HANDLERS = ["dragPan", "scrollZoom", "dragRotate", "touchZoomRotate", "touchPitch", "doubleClickZoom", "keyboard", "boxZoom"];
function markMode() {
  q3('[data-act="home"]').classList.toggle("on", V.mode === "free");
  q3('[data-act="follow"]').classList.toggle("on", V.mode === "follow");
  V.wrap.classList.toggle("following", V.mode === "follow");
  const h = q3(".v3-hint"); h.textContent = HINTS[V.mode]; h.classList.remove("gone");
  clearTimeout(V.hintT); V.hintT = setTimeout(() => h.classList.add("gone"), 8000);
}
function setMode(mode) {
  if (V.mode === mode) return;
  V.mode = mode;
  for (const h of HANDLERS) V.map[h][mode === "free" ? "enable" : "disable"]();
  V.map.getCanvasContainer().style.touchAction = "none";
  markMode();
}
export function goHome() {
  if (!V) return;
  setMode("free"); V.orb = null;
  if (S.selected) deselect();
  V.map.stop();
  V.map.easeTo({ ...HOME(), elevation: 0, padding: SEM_MARGEM, duration: 1500 });
}
// segue o avião escolhido; se não houver nenhum, escolhe o que está mais perto do centro do ecrã
function followSomething() {
  if (S.selected && V.planes.has(S.selected)) { follow(); return; }
  const W = V.wrap.clientWidth / 2, H = V.wrap.clientHeight / 2; let best = null, bd = 1e12;
  for (const [hex, p] of V.planes) {
    const d = Math.hypot(p.sx - W, p.sy - H) + (p.a.on_ground ? 1e5 : 0);
    if (d < bd) { bd = d; best = hex; }
  }
  if (best) select(best);
  else toast("Não há aviões para seguir agora<small>há mais na Rede mundial</small>", { icone: "moon-star" });
}
// chamado pelo app.js sempre que se escolhe um avião (na lista, no mapa 3D ou no Tour)
export function follow() {
  if (!V || !S.selected) return;
  closeOpts(); V.map.stop(); setMode("follow"); V.orb = null; V.lost = performance.now();
  cad.unlockManual("chase");
}
export function lookAt(lat, lon) {
  if (!V) return;
  goHome(); V.map.stop();
  V.map.flyTo({ center: [lon, lat], zoom: 11, pitch: 60, elevation: 0, padding: SEM_MARGEM, duration: 1800 });
}
function zoomBy(dir) {
  if (V.mode === "follow") { if (V.orb) V.orb.tDist = clampDist(V.orb.tDist * (dir > 0 ? 1.6 : 1 / 1.6)); }
  else V.map.easeTo({ zoom: V.map.getZoom() - dir, duration: 350 });
}
const planeLen = (p) => (p.hi ? SPEC[p.hiName].L : 41.2 * (SCALE[planeClass(p.a)] || 1));
const clampDist = (d) => Math.max((V.orb?.len || 40) * 0.9, Math.min(40000, d));
// dedo/rato no modo "seguir": arrastar roda à volta do avião; roda do rato ou dois dedos aproximam
function orbitInput() {
  const el = V.map.getCanvasContainer(), pts = new Map(); let pinch = 0;
  el.addEventListener("pointerdown", (e) => { if (V?.mode === "follow") { pts.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; closeOpts(); } });
  addEventListener("pointermove", V.onMove = (e) => {
    const p = pts.get(e.pointerId); if (!p || !V?.orb) return;
    const dx = e.clientX - p[0], dy = e.clientY - p[1]; p[0] = e.clientX; p[1] = e.clientY;
    if (pts.size === 1) { V.orb.tAz -= dx * 0.35; V.orb.tEl = Math.max(-25, Math.min(85, V.orb.tEl + dy * 0.3)); }
    else if (pts.size === 2) {
      const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) V.orb.tDist = clampDist(V.orb.tDist * pinch / Math.max(d, 1));
      pinch = d;
    }
  }, { signal: (V.abort = new AbortController()).signal });
  const up = (e) => { pts.delete(e.pointerId); pinch = 0; };
  addEventListener("pointerup", up, { signal: V.abort.signal }); addEventListener("pointercancel", up, { signal: V.abort.signal });
  el.addEventListener("wheel", (e) => {
    if (V?.mode !== "follow" || !V.orb) return;
    e.preventDefault();
    V.orb.tDist = clampDist(V.orb.tDist * Math.exp(Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode === 1 ? 33 : 1))) * 0.0022));
  }, { passive: false });
}
const SEM_MARGEM = { left: 0, top: 0, right: 0, bottom: 0 };
// espaço tapado pelo cartão do avião (à esquerda no computador, em cima no telemóvel): o avião fica no meio do que sobra
function margemCartao() {
  const c = document.querySelector(".card:not(.hidden)"), W = V.wrap.clientWidth, H = V.wrap.clientHeight;
  if (!c) return SEM_MARGEM;
  return innerWidth > 640 ? { ...SEM_MARGEM, left: Math.min(c.offsetLeft + c.offsetWidth, W * 0.55) } : { ...SEM_MARGEM, top: Math.min(c.offsetTop + c.offsetHeight, H * 0.5), bottom: 80 };
}
// posição da câmara à volta do avião: az = ângulo em relação à frente, el = altura, dist = distância (m)
function orbitCamera(p, dt) {
  const h = p.d.h * 180 / Math.PI, len = planeLen(p);
  if (!V.orb) {
    // começa onde a câmara está agora e desliza até ficar atrás do avião
    const c = camLocal(), dx = c.x - p.pos[0], dy = c.y - p.pos[1], dz = c.z - p.pos[2], flat = Math.hypot(dx, dy);
    let az = Math.atan2(dx, dy) * 180 / Math.PI - h; const tAz = 215;
    az = tAz + ((((az - tAz) % 360) + 540) % 360 - 180);
    V.orb = { len, az, el: Math.atan2(dz, flat) * 180 / Math.PI, dist: Math.max(len, Math.hypot(flat, dz)), tAz, tEl: 14, tDist: len * 1.9 * Math.min(2.4, Math.max(1, 1.15 * V.wrap.clientHeight / (V.wrap.clientWidth - margemCartao().left))) };
    V.margem = { ...V.map.getPadding() };
  }
  const o = V.orb, k = 1 - Math.exp(-dt * 3.2); o.len = len;
  if (V.spin) o.tAz += dt * 9;
  o.az += (o.tAz - o.az) * k; o.el += (o.tEl - o.el) * k; o.dist *= Math.pow(o.tDist / o.dist, k);
  const er = o.el * Math.PI / 180, [la, lo] = destPoint(p.lat, p.lon, h + o.az, o.dist * Math.cos(er) / 1000);
  const ground = V.map.queryTerrainElevation([lo, la]) || 0, alt = Math.max(p.altM + o.dist * Math.sin(er), ground + 4);
  const m = margemCartao();
  for (const l in m) V.margem[l] += (m[l] - V.margem[l]) * k;
  V.map.jumpTo({ ...V.map.calculateCameraOptionsFromTo(new V.ml.LngLat(lo, la), alt, new V.ml.LngLat(p.lon, p.lat), p.altM), padding: V.margem });
}

/* ------------------------------------------------------------ aviões: posição, tamanho, linhas */
function planeState(a, now) {
  let lat = a.lat, lon = a.lon, alt = a.on_ground ? 0 : (a.alt ?? 0);
  if (!a.on_ground && a.gs && a.track != null && a._t) {
    const dt = Math.min((now - a._t) / 1000, 30);
    [lat, lon] = destPoint(lat, lon, a.track, (a.gs * 1.852 / 3600) * dt);
    if (a.vrate) alt = Math.max(0, alt + a.vrate * dt / 60);
  }
  return [lat, lon, alt];
}
function local(lon, lat, altM) {
  const mc = V.ml.MercatorCoordinate.fromLngLat([lon, lat], 0);
  // na projeção de Mercator, 1 metro de altura "vale" mais à medida que a latitude sobe:
  // corrige a altitude para a latitude do avião (sem isto, a 8 km o avião ficava ~65 m fora do sítio)
  const k = Math.cos(V.lat0) / Math.cos(lat * Math.PI / 180);
  return [(mc.x - V.O.x) / V.MS, -(mc.y - V.O.y) / V.MS, altM * k];
}
function camLocal() {
  // posição da câmara do mapa (longitude, latitude e altitude em metros)
  try {
    const t = V.map.transform, ll = t.getCameraLngLat(), alt = t.getCameraAltitude();
    const [x, y] = local(ll.lng, ll.lat, 0);
    return new THREE.Vector3(x, y, alt);
  } catch (e) { return new THREE.Vector3(0, 0, 1e5); }
}

function sync() {
  const seen = new Set();
  let lista = [...S.ac.values()].filter((a) => a.lat != null);
  if (lista.length > MAX_AVIOES) {           // zonas cheias da Rede mundial: só os mais próximos do centro
    const c = V.map.getCenter(), k = Math.cos(c.lat * Math.PI / 180), d = (a) => a.hex === S.selected ? -1 : (a.lat - c.lat) ** 2 + ((a.lon - c.lng) * k) ** 2;
    lista = lista.map((a) => [d(a), a]).sort((x, y) => x[0] - y[0]).slice(0, MAX_AVIOES).map((x) => x[1]);
  }
  for (const a of lista) {
    seen.add(a.hex);
    let p = V.planes.get(a.hex);
    const key = (liveryOf(a).code || "") + planeClass(a) + (gearDown(a) && planeClass(a) !== "heli" ? "G" : "");
    if (p && p.key !== key) { removePlane(a.hex); p = null; }
    if (!p) {
      const md = buildModel(a);
      const mesh = new THREE.Group(), lo = new THREE.Group();     // lo = modelo simples (visto ao longe)
      mesh.rotation.order = "ZXY"; mesh.add(lo);
      lo.add(new THREE.Mesh(md.rest, V.mat));
      if (md.fus) lo.add(new THREE.Mesh(md.fus, md.fusMat));
      const lights = addLights(lo, md.tips);
      const trail = makeTrail(md.engines); trail.visible = false; V.scene.add(trail);
      const spins = [];
      for (const sp of spinParts(planeClass(a))) {
        const holder = new THREE.Object3D();
        if (sp.pos) { const sc = SCALE[planeClass(a)]; holder.position.set(sp.pos[0] * sc, -sp.pos[2] * sc, sp.pos[1] * sc); }
        const m = new THREE.Mesh(sp.geo, new THREE.MeshStandardMaterial({ color: sp.color, transparent: true, opacity: 0.85 }));
        holder.add(m); lo.add(holder); spins.push({ o: holder, axis: sp.axis, speed: sp.speed });
      }
      const lg = new THREE.BufferGeometry();
      lg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
      lg.setAttribute("color", new THREE.BufferAttribute(new Float32Array(6), 3));
      const drop = new THREE.Line(lg, V.lineMat);
      V.scene.add(mesh, drop);
      const lab = document.createElement("div"); lab.className = "v3-label"; lab.innerHTML = '<span class="t"></span>';
      lab.onclick = (e) => { e.stopPropagation(); if (a.hex !== S.selected) { SFX.pop(); select(a.hex); } };
      V.wrap.querySelector(".v3-lbls").appendChild(lab);
      p = { a, key, mesh, lo, hi: null, loSpins: spins, loLights: lights, loEng: md.engines, drop, lab, spins, lights, trail, txt: "", ground: 0, groundAt: 0, sx: -1e4, sy: -1e4, vis: false, ph: Math.random() * 1000 };
      V.planes.set(a.hex, p); V.lastDetail = 0;
    }
    p.a = a;
  }
  for (const hex of [...V.planes.keys()]) if (!seen.has(hex)) removePlane(hex);
}
function removePlane(hex) {
  const p = V.planes.get(hex); if (!p) return;
  V.scene.remove(p.mesh, p.drop, p.trail); p.drop.geometry.dispose(); p.lab.remove();
  V.planes.delete(hex);
}

// luzes de navegação: vermelha (esquerda), verde (direita), branca (cauda) + flashes nas pontas das asas
function addLights(group, tips) {
  const lights = [], glow = (color, size, t) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.position.set(...t); s.scale.setScalar(size); group.add(s); return s;
  };
  tips.forEach((t, i) => { glow(["#ff2a2a", "#2aff5a", "#ffffff"][i], 1.4, t); if (i < 2) lights.push(glow("#ffffff", 2.4, t)); });
  return lights;
}
// troca entre o modelo detalhado (avião escolhido e os mais próximos) e o simples (os outros)
const HI_MAX = TOUCH ? 12 : 36;
function updateDetail(now) {
  if (now - (V.lastDetail || 0) < 400) return; V.lastDetail = now;
  const near = [...V.planes.entries()].sort((A, B) => (B[0] === S.selected) - (A[0] === S.selected) || A[1].dist - B[1].dist);
  near.forEach(([hex, p], i) => {
    const want = i < HI_MAX, name = modelName(p.a);
    if (want && (!p.hi || p.hiName !== name)) {
      const b = buildDetailed(name, liveryOf(p.a), gearDown(p.a));
      if (b) {
        if (p.hi) p.mesh.remove(p.hi.root);
        p.hi = b; p.hiName = name; b.lights = addLights(b.root, b.tips); p.mesh.add(b.root);
      }
    } else if (!want && p.hi) { p.mesh.remove(p.hi.root); p.hi = null; }
    const on = !!p.hi; p.lo.visible = !on;
    p.spins = on ? p.hi.spins : p.loSpins; p.lights = on ? p.hi.lights : p.loLights;
    const eng = (on ? p.hi.engines : p.loEng).join();
    if (eng !== p.engKey) {                              // o rasto sai dos motores do modelo que está à vista
      p.engKey = eng; V.scene.remove(p.trail); p.trail = makeTrail(on ? p.hi.engines : p.loEng); p.trail.visible = false; V.scene.add(p.trail);
    }
  });
}

const _c = new THREE.Color();
function loop() {
  V.raf = requestAnimationFrame(loop);
  if (!V.scene) return;
  const now = performance.now(), dt = Math.min(0.25, (now - V.last) / 1000); V.last = now;
  sync();
  const cam = camLocal(), kk = 1 - Math.exp(-dt * 2.5);
  for (const [hex, p] of V.planes) {
    const a = p.a, [lat, lon, altFt] = planeState(a, now);
    // altitude do solo por baixo do avião; atualiza de vez em quando
    if (now - p.groundAt > 2000) { p.groundAt = now; p.ground = V.map.queryTerrainElevation([lon, lat]) || 0; }
    // no solo, o avião pousa no terreno (as rodas tocam no chão) em vez de ficar enterrado
    const altM = Math.max(a.on_ground ? 0 : altFt * FT_M, p.ground + (p.hi ? wheelDepth(p.hiName) : 4 * (SCALE[planeClass(a)] || 1)));
    // suavização (sem saltos entre leituras)
    const th = (a.track || 0) * Math.PI / 180;
    if (!p.d || Math.abs(p.d.lat - lat) > 0.1 || Math.abs(p.d.lon - lon) > 0.1) p.d = { lat, lon, alt: altM, h: th };
    else {
      p.d.lat += (lat - p.d.lat) * kk; p.d.lon += (lon - p.d.lon) * kk; p.d.alt += (altM - p.d.alt) * kk;
      p.d.h += ((((th - p.d.h) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI) * kk;
    }
    p.lat = p.d.lat; p.lon = p.d.lon; p.altM = p.d.alt;
    const [x, y, z] = local(p.lon, p.lat, p.altM);
    // tamanho: real quando perto; ao longe é ampliado para se ver (controlo "Tamanho")
    const d = Math.hypot(cam.x - x, cam.y - y, cam.z - z);
    const s = Math.max(1, d * 0.0008 * V.size / 100 * 41.2 * (SCALE[planeClass(a)] || 1) / planeLen({ a, hi: p.hi, hiName: p.hiName }));
    p.s = s;
    p.mesh.position.set(x, y, z);
    p.mesh.scale.setScalar(s);
    const pitch = a.on_ground ? 0 : Math.max(-0.18, Math.min(0.22, (a.vrate || 0) / 7000));
    p.mesh.rotation.set(pitch, 0, -p.d.h);
    for (const sp of p.spins) sp.o.rotation[sp.axis] += dt * sp.speed;
    // strobes a piscar (2 flashes rápidos a cada 1,2 s)
    const ph = ((now + p.ph) % 1200) / 1200, on = ph < 0.05 || (ph > 0.12 && ph < 0.17);
    for (const l of p.lights) l.visible = on;
    // rasto de condensação acima de 26 000 ft
    // (na vista geral só o avião selecionado tem rasto — senão fica tudo uma mancha branca)
    const ct = !a.on_ground && altFt > 26000 && (hex === S.selected || V.mode !== "free" || s < 4);
    p.trail.visible = ct;
    if (ct) {
      p.trail.position.set(x, y, z); p.trail.rotation.set(0, 0, -p.d.h);
      p.trail.scale.set(1, 2600 * Math.min(3, Math.max(1, s / 6)), 1);
      const w = 5 * Math.max(1, Math.min(s, 6));
      for (const c of p.trail.children) { c.position.x = c.userData.ex * s; c.position.z = -1.6 * s; c.scale.x = c.scale.z = w; }
    }
    // linha até ao chão, com a cor da altitude
    const pos = p.drop.geometry.getAttribute("position"), col = p.drop.geometry.getAttribute("color");
    pos.setXYZ(0, x, y, z); pos.setXYZ(1, x, y, p.ground); pos.needsUpdate = true;
    _c.set(a.emergency ? "#ff2e4d" : altColor(a.alt, a.on_ground));
    col.setXYZ(0, _c.r, _c.g, _c.b); col.setXYZ(1, _c.r, _c.g, _c.b); col.needsUpdate = true;
    p.drop.visible = !a.on_ground && hex !== (V.mode === "follow" ? S.selected : null);
    p.pos = [x, y, z + 18 * s];
    p.dist = d;
  }
  updateDetail(now);
  drawSelTrack();
  const tgt = S.selected && V.planes.get(S.selected)?.pos;
  V.fill.position.set(cam.x - (tgt ? tgt[0] : 0), cam.y - (tgt ? tgt[1] : 0), Math.max(50, cam.z - (tgt ? tgt[2] : 0))).normalize();
  // câmara automática
  const sp = S.selected && V.planes.get(S.selected);
  if (V.mode === "follow") {
    if (sp && sp.pos) { V.lost = now; try { orbitCamera(sp, dt); } catch (e) { console.warn("câmara 3D", e); } }
    else if (!S.selected || now - V.lost > 4000) {         // cartão fechado, ou o avião saiu do alcance
      if (S.selected) toast("O avião saiu do alcance do radar", { icone: "radio-tower" });
      goHome();
    }
  } else if (V.spin && !V.map.isMoving()) V.map.setBearing(V.map.getBearing() + dt * 4);
  V.map.triggerRepaint();
}

/* ------------------------------------------------------------ etiquetas (HTML por cima do mapa) */
const _v4 = new THREE.Vector4();
function placeLabels() {
  const el = V.wrap.querySelector(".v3-lbls"), W = el.clientWidth, H = el.clientHeight;
  for (const [hex, p] of V.planes) {
    if (!p.pos) continue;
    _v4.set(p.pos[0], p.pos[1], p.pos[2], 1).applyMatrix4(V.M);
    if (_v4.w <= 0) { p.sx = p.sy = -1e4; continue; }
    p.sx = (_v4.x / _v4.w + 1) / 2 * W; p.sy = (1 - _v4.y / _v4.w) / 2 * H;
    const a = p.a, sel = hex === S.selected;
    const txt = `${a.flight || hex.toUpperCase()}${a.alt != null && !a.on_ground ? (a.alt < 0 ? ` · ${Math.round(a.alt)} ft` : " · FL" + String(Math.round(a.alt / 100)).padStart(3, "0")) : ""}`;
    if (txt !== p.txt) { p.lab.firstChild.textContent = txt; p.txt = txt; p.lab.firstChild.style.borderColor = liveryOf(a).t; }
    p.lab.classList.toggle("sel", sel); p.lab.classList.toggle("emerg", !!a.emergency);
    p.lab.style.transform = `translate(${p.sx.toFixed(1)}px, ${p.sy.toFixed(1)}px)`;
  }
  const now = performance.now();
  if (now - V.lastDeclutter > 180) { V.lastDeclutter = now; declutter(W, H); }
}
function declutter(W, H) {
  const list = [...V.planes.entries()].sort((A, B) => (B[0] === S.selected) - (A[0] === S.selected) || A[1].dist - B[1].dist);
  const placed = [];
  for (const [hex, p] of list) {
    const sel = hex === S.selected;
    let show = (V.showLabels || sel) && p.sx > -50 && p.sx < W + 50 && p.sy > -20 && p.sy < H + 40 && !(V.mode === "follow" && sel);
    if (show && !sel) {
      const w = (p.txt || "").length * 6.2 + 14, r = [p.sx - w / 2, p.sy - 40, p.sx + w / 2, p.sy - 20];
      if (placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) show = false; else placed.push(r);
    }
    p.lab.style.display = show ? "" : "none";
  }
}
function pick(x, y) {
  let best = null, bd = 30;
  for (const [hex, p] of V.planes) { const d = Math.hypot(p.sx - x, p.sy - y); if (d < bd) { bd = d; best = hex; } }
  return best;
}

/* ------------------------------------------------------------ trajeto do avião selecionado */
function drawSelTrack() {
  const pts = S.trackPts || [];
  const key = S.selected + ":" + pts.length;
  if (V.selTrackKey === key) return;
  V.selTrackKey = key;
  if (V.selTrack) { V.scene.remove(V.selTrack); V.selTrack.geometry.dispose(); V.selTrack = null; }
  if (!S.selected || pts.length < 2) return;
  const v = pts.filter((p) => p.lat != null).map((p) => new THREE.Vector3(...local(p.lon, p.lat, (p.alt || 0) * FT_M)));
  V.selTrack = new THREE.Line(new THREE.BufferGeometry().setFromPoints(v), new THREE.LineBasicMaterial({ color: "#cf2468" }));
  V.scene.add(V.selTrack);
}
