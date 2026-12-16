/* =============================================================================
   STAER Radar – vista 3D do espaço aéreo (Three.js)
   - chão: o mapa base escolhido (mosaico de tiles z8 à volta do radar)
   - aviões: modelos low-poly com as cores da companhia, à altitude real
     (a altitude é exagerada para se ver bem – ajustável)
   - clicar num avião abre o cartão; "Seguir" põe a câmara atrás dele
   Usa variáveis globais do app.js (S, select, deselect, BASEMAPS, baseIdx,
   liveryOf, planeClass, altColor, destPoint, esc, nf, SFX, toast, store).
   ============================================================================= */
import * as THREE from "three";
import { OrbitControls } from "three/addons/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/CSS2DRenderer.js";

const FT_KM = 0.0003048;
// altitude à escala real (1 km de altitude = 1 km no mapa): os aviões mais altos
// voam mesmo por cima dos mais baixos. Para ver bem as diferenças, baixar a câmara.
const ALT_EX = 1;
const TILE_Z = 8, TILE_N = 8;            // 8x8 tiles no zoom 8 ≈ 950 km de lado
let V = null;                            // estado da vista (null = fechada)

/* ------------------------------------------------------------ projeção (Web Mercator local, em km) */
const R_E = 6378.137;
const merc = (lat, lon) => [R_E * lon * Math.PI / 180, R_E * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))];
function makeProj(lat0, lon0) {
  const [X0, Y0] = merc(lat0, lon0), k = Math.cos(lat0 * Math.PI / 180);
  return (lat, lon) => { const [X, Y] = merc(lat, lon); return [(X - X0) * k, -(Y - Y0) * k]; };
}
const tile2lon = (x, z) => x / 2 ** z * 360 - 180;
const tile2lat = (y, z) => { const n = Math.PI - 2 * Math.PI * y / 2 ** z; return 180 / Math.PI * Math.atan(Math.sinh(n)); };

/* ------------------------------------------------------------ modelos dos aviões
   Unidades do modelo: metros. Nariz virado para -z, asa direita para +x, cima = +y. */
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
  GEO.winglet = ext([[0, 0], [1.5, 2.6], [2.3, 2.6], [1.9, 0]], 0.25).rotateY(Math.PI / 2);
  GEO.halfStab = ext([[0, -13], [7.6, -17.2], [7.8, -18.7], [0, -17.6]], 0.35, 0.08).rotateX(-Math.PI / 2);
  // deriva (cauda vertical) e faixa colorida
  GEO.fin = ext([[9.6, 1.4], [16.2, 11.8], [19.8, 11.8], [19.6, 1.4]], 0.5, 0.12).rotateY(Math.PI / 2);
  GEO.finBand = ext([[12.4, 4.6], [13.9, 7.1], [19.7, 7.1], [19.65, 4.6]], 0.82).rotateY(Math.PI / 2);
  GEO.finTip = ext([[15.6, 10.8], [16.2, 11.8], [19.8, 11.8], [19.78, 10.8]], 0.84).rotateY(Math.PI / 2);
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
  GEO.hit = new THREE.SphereGeometry(26, 8, 6);
  GEO.ok = true;
  return GEO;
}
const MATS = new Map();
function mat(col, opts = {}) {
  const key = col + JSON.stringify(opts);
  if (!MATS.has(key)) MATS.set(key, new THREE.MeshStandardMaterial({ color: new THREE.Color(col), roughness: 0.42, metalness: 0.12, ...opts }));
  return MATS.get(key);
}
const GREY = "#d3d9e1", DARK = "#1f2a3c";
const SCALE = { heavy: 1.5, wide: 1.35, narrow: 1, regional: 0.8, prop: 0.75, small: 0.5, heli: 0.55 };

function buildPlane(a) {
  const g = geos(), liv = liveryOf(a), cls = planeClass(a);
  const grp = new THREE.Group();
  const add = (geo, m, x = 0, y = 0, z = 0, rz = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.z = rz; grp.add(o); return o; };
  const ds = { side: THREE.DoubleSide };
  if (cls === "heli") {
    add(g.heliBody, mat(liv.t));
    add(g.heliGlass, mat(DARK, { roughness: 0.15, metalness: 0.4 }));
    add(g.boom, mat(liv.t));
    const r = add(g.rotor, mat("#333", { transparent: true, opacity: 0.22 }), 0, 3.2, 0); r.name = "rotor";
  } else {
    add(g.fus, mat(liv.f));
    if (liv.b) add(g.belly, mat(liv.b, ds));
    if (liv.a.toLowerCase() !== liv.f.toLowerCase()) {
      const c = add(g.cheat, mat(liv.a, ds)); c.scale.set(1, 0.09, 1); c.position.y = -0.25;   // faixa fina à volta
    }
    add(g.windows, mat(DARK));
    add(g.cockpit, mat(DARK, { roughness: 0.1, metalness: 0.5, ...ds }));
    const straight = cls === "prop" || cls === "small";
    const hw = straight ? g.halfWingStraight : g.halfWing, dih = straight ? 0.02 : 0.07;
    const wy = straight ? 1.2 : -0.9;
    const wR = add(hw, mat(GREY), 0, wy, 0, dih);
    const wL = add(hw, mat(GREY), 0, wy, 0, -dih); wL.scale.x = -1;
    if (!straight) {
      add(g.winglet, mat(liv.t), 18.5, wy + 18.5 * Math.sin(dih) + 0.2, -6.2);
      add(g.winglet, mat(liv.t), -18.5, wy + 18.5 * Math.sin(dih) + 0.2, -6.2);
    }
    const sR = add(g.halfStab, mat(GREY), 0, 0.7, 0, 0.05);
    const sL = add(g.halfStab, mat(GREY), 0, 0.7, 0, -0.05); sL.scale.x = -1;
    add(g.fin, mat(liv.t), 0, 0.6, 0);
    add(g.finBand, mat(liv.a), 0, 0.6, 0);
    add(g.finTip, mat(liv.e || liv.a), 0, 0.6, 0);
    const em = mat(liv.e || liv.a), dark = mat(DARK), metal = mat("#9aa3ad", { metalness: 0.6, roughness: 0.3 });
    const engine = (x, y, z) => { add(g.nacelle, em, x, y, z); add(g.intake, dark, x, y, z); add(g.cone, metal, x, y, z); add(g.pylon, mat(GREY), x, y + 1.2, z + 0.6); };
    const yAt = (x) => wy + Math.abs(x) * Math.sin(dih) - 1.6;
    if (cls === "heavy") { for (const x of [-11.5, -6, 6, 11.5]) engine(x, yAt(x), Math.abs(x) > 8 ? 0.8 : -2); }
    else if (cls === "prop") {
      for (const x of [-6, 6]) { add(g.nacelle, em, x, wy + 0.2, -1.8); add(g.cone, metal, x, wy + 0.2, -6.4).rotation.y = Math.PI;
        const p = add(g.prop, mat("#333", { transparent: true, opacity: 0.28 }), x, wy + 0.2, -5.2); p.name = "prop"; }
    } else if (cls !== "small") { for (const x of [-6.6, 6.6]) engine(x, yAt(x), -2.6); }
  }
  const hit = new THREE.Mesh(g.hit, new THREE.MeshBasicMaterial({ visible: false }));
  hit.userData.hex = a.hex; grp.add(hit);
  grp.userData = { hex: a.hex, key: (liv.code || "") + cls };
  return grp;
}

/* ------------------------------------------------------------ chão (mapa) */
async function tileMosaic(z, N, lat0, lon0, proj, y) {
  const n = 2 ** z;
  const cx = Math.floor((lon0 + 180) / 360 * n);
  const cy = Math.floor((1 - Math.log(Math.tan(lat0 * Math.PI / 180) + 1 / Math.cos(lat0 * Math.PI / 180)) / Math.PI) / 2 * n);
  const x0 = cx - N / 2, y0 = cy - N / 2;
  const cv = document.createElement("canvas"); cv.width = cv.height = 256 * N;
  const ctx = cv.getContext("2d");
  const b = BASEMAPS[baseIdx] || BASEMAPS[0];
  const dark = document.documentElement.dataset.theme === "noite";
  ctx.fillStyle = dark ? "#2a1230" : "#ffe3ef"; ctx.fillRect(0, 0, cv.width, cv.height);
  if (b.pink && "filter" in ctx) ctx.filter = dark ? "invert(1) hue-rotate(180deg) brightness(.75) contrast(1.1) sepia(.35) hue-rotate(275deg) saturate(1.6)"
    : "sepia(.25) hue-rotate(290deg) saturate(1.35) brightness(1.04)";
  const jobs = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const url = b.url.replace("{s}", "abc"[(i + j) % 3]).replace("{z}", z).replace("{x}", x0 + i).replace("{y}", y0 + j);
    jobs.push(new Promise((res) => {
      const img = new Image(); img.crossOrigin = "anonymous";
      img.onload = () => { try { ctx.drawImage(img, i * 256, j * 256); } catch (e) {} res(); };
      img.onerror = () => res();
      img.src = url;
    }));
  }
  await Promise.all(jobs);
  // véu claro por cima do mapa: o chão fica suave e os aviões sobressaem
  ctx.filter = "none";
  ctx.fillStyle = dark ? "rgba(28,11,31,.45)" : "rgba(92,58,96,.30)";
  ctx.fillRect(0, 0, cv.width, cv.height);
  if (!V) return null;
  let tex = null;
  try {
    ctx.getImageData(0, 0, 1, 1);
    tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = V.renderer.capabilities.getMaxAnisotropy();      // nítido mesmo visto de lado
  } catch (e) { console.warn("3D: mapa sem CORS, chão liso", e); if (y > 0) return null; }
  const [xa, za] = proj(tile2lat(y0, z), tile2lon(x0, z));
  const [xb, zb] = proj(tile2lat(y0 + N, z), tile2lon(x0 + N, z));
  const geo = new THREE.PlaneGeometry(xb - xa, zb - za).rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial(tex ? { map: tex, polygonOffset: y > 0, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }
    : { color: dark ? "#3a1a40" : "#ffd6e8" }));
  m.position.set((xa + xb) / 2, y, (za + zb) / 2);
  return m;
}
async function buildGround(scene, proj, lat0, lon0) {
  // mapa largo (zoom 8, ~950 km) e, por cima, mais detalhe à volta do radar (zoom 10, ~180 km)
  const wide = await tileMosaic(TILE_Z, TILE_N, lat0, lon0, proj, 0);
  if (!V || !wide) return; scene.add(wide);
  const near = await tileMosaic(10, 6, lat0, lon0, proj, 0.01);
  if (V && near) scene.add(near);
}

/* ------------------------------------------------------------ interface */
function ui() {
  const wrap = document.createElement("div");
  wrap.id = "view3d";
  wrap.innerHTML = `
    <div class="v3-canvas"></div>
    <div class="v3-top">
      <button class="v3-btn v3-exit" title="Voltar ao mapa 2D">✕ Sair do 3D</button>
      <span class="v3-hint">arrasta para rodar · roda do rato / 2 dedos para zoom · clica num avião</span>
    </div>
    <div class="v3-bar">
      <button class="v3-btn" data-act="follow" title="A câmara vai atrás do avião selecionado">🎥 Seguir avião</button>
      <button class="v3-btn" data-act="home" title="Vista geral sobre o radar">📡 Vista geral</button>
      <button class="v3-btn" data-act="spin" title="Rodar automaticamente">🔄 Rodar</button>
      <button class="v3-btn on" data-act="labels" title="Mostrar indicativos">🏷️ Etiquetas</button>
      <label class="v3-sl v3-cam" title="Altura de onde estás a ver (os aviões ficam à sua altitude)">📷 Altura <input type="range" data-act="cam" min="0" max="100" step="0.5"><b></b></label>
      <label class="v3-sl" title="Tamanho dos aviões">✈️ Tamanho <input type="range" data-act="size" min="40" max="250" step="10"><b></b></label>
    </div>
    <div class="v3-loading">🌍 a construir o mundo 3D…</div>`;
  $("mapWrap").appendChild(wrap);
  return wrap;
}

/* ------------------------------------------------------------ abrir / fechar */
export async function open3d() {
  if (V) return;
  const wrap = ui();
  const host = wrap.querySelector(".v3-canvas");
  const w = host.clientWidth || innerWidth, h = host.clientHeight || innerHeight;
  const dark = document.documentElement.dataset.theme === "noite";
  const sky = new THREE.Color(dark ? "#1c0b1f" : "#ffe9f3");

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(w, h);
  host.appendChild(renderer.domElement);
  const labels = new CSS2DRenderer();
  labels.setSize(w, h);
  labels.domElement.className = "v3-labels";
  host.appendChild(labels.domElement);

  const scene = new THREE.Scene();
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, 700, 1700);
  scene.add(new THREE.HemisphereLight("#ffffff", dark ? "#3b1a44" : "#ffc6df", 1.9));
  const sun = new THREE.DirectionalLight("#ffffff", 1.6); sun.position.set(-300, 500, 200); scene.add(sun);

  const camera = new THREE.PerspectiveCamera(50, w / h, 0.3, 6000);
  camera.position.set(0, 60, 80);
  const controls = new OrbitControls(camera, labels.domElement);
  controls.target.set(0, 3, 0);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.maxPolarAngle = 1.5;   // quase até à horizontal (ao nível dos aviões)
  controls.minDistance = 0.15; controls.maxDistance = 1600;
  controls.autoRotateSpeed = 0.6;

  const proj = makeProj(S.rx.lat, S.rx.lon);
  V = {
    wrap, renderer, labels, scene, camera, controls, proj,
    planes: new Map(),             // hex -> {grp, label, drop, shadow, trail}
    altEx: ALT_EX, size: store.get("v3size3", 100),
    showLabels: true, follow: false, raf: 0, last: performance.now(),
    selRing: null, selTrack: null, selTrackHex: null, sweep: null,
  };

  // --- radar: antena, anéis de distância e varrimento
  const pink = new THREE.Color("#ff4fa3");
  const ant = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.4, 16), new THREE.MeshLambertMaterial({ color: pink }));
  ant.position.y = 0.7; scene.add(ant);
  for (const r of [50, 100, 150, 200, 300, 400]) {
    const pts = []; for (let i = 0; i <= 128; i++) { const t = i / 128 * Math.PI * 2; pts.push(new THREE.Vector3(Math.sin(t) * r, 0.3, -Math.cos(t) * r)); }
    const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineDashedMaterial({ color: pink, dashSize: 6, gapSize: 5, transparent: true, opacity: 0.55 }));
    ln.computeLineDistances(); scene.add(ln);
    const tag = document.createElement("div"); tag.className = "v3-ring"; tag.textContent = r + " km";
    const o = new CSS2DObject(tag); o.position.set(Math.sin(2.4) * r, 0.5, -Math.cos(2.4) * r); scene.add(o);
  }
  V.sweep = new THREE.Mesh(new THREE.CircleGeometry(300, 32, 0, Math.PI / 7).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: pink, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
  V.sweep.position.y = 0.6; scene.add(V.sweep);
  // régua de altitude junto à antena (FL100…FL400)

  // anel do avião selecionado
  V.selRing = new THREE.Mesh(new THREE.TorusGeometry(1, 0.035, 8, 48).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: pink }));
  V.selRing.visible = false; scene.add(V.selRing);

  // --- controlos
  const q = (s) => wrap.querySelector(s);
  q(".v3-exit").onclick = close3d;
  const sizeIn = q('[data-act="size"]');
  sizeIn.value = V.size;
  const showVals = () => { sizeIn.nextElementSibling.textContent = V.size + "%"; };
  showVals();
  // altura da câmara: escala logarítmica de 60 m a 120 km (na mesma escala dos aviões)
  const camIn = q('[data-act="cam"]');
  const H_MIN = 5, H_MAX = 150;
  V.camIn = camIn;
  V.t2h = (t) => H_MIN * (H_MAX / H_MIN) ** (t / 100);
  V.h2t = (h) => 100 * Math.log(Math.max(H_MIN, Math.min(H_MAX, h)) / H_MIN) / Math.log(H_MAX / H_MIN);
  camIn.addEventListener("pointerdown", () => (V.camDrag = true));
  addEventListener("pointerup", () => (V.camDrag = false));
  camIn.oninput = () => {
    V.anim = null;
    const y = V.t2h(+camIn.value) * ALT_EX, c = V.camera.position, t = V.controls.target;
    c.y = y;
    const hx = c.x - t.x, hz = c.z - t.z, hd = Math.hypot(hx, hz) || 1;
    if (y < 25) {
      // câmara baixa: olha em frente, à altura dos aviões (vê-se quem voa por cima de quem)
      t.y = y * 0.85;
      const want = 30;
      c.x = t.x + hx / hd * want; c.z = t.z + hz / hd * want;
    } else {
      t.y = Math.min(t.y, 3);
      const maxHd = (y - t.y) * Math.tan(1.18);
      if (hd > maxHd) { c.x = t.x + hx / hd * maxHd; c.z = t.z + hz / hd * maxHd; }
    }
  };
  sizeIn.oninput = () => { V.size = +sizeIn.value; store.set("v3size3", V.size); showVals(); };
  wrap.querySelectorAll(".v3-bar button").forEach((b) => (b.onclick = () => {
    SFX.click();
    const act = b.dataset.act;
    if (act === "labels") { V.showLabels = !V.showLabels; b.classList.toggle("on", V.showLabels); }
    if (act === "spin") { controls.autoRotate = !controls.autoRotate; b.classList.toggle("on", controls.autoRotate); }
    if (act === "home") { setFollow(false); flyCam(new THREE.Vector3(0, 60, 80), new THREE.Vector3(0, 3, 0)); }
    if (act === "follow") {
      if (!S.selected || !V.planes.has(S.selected)) { toast("Escolhe primeiro um avião<small>clica num avião no 3D ou na lista</small>", { emoji: "🎥" }); return; }
      setFollow(!V.follow, true);
    }
  }));

  // --- clicar num avião (sem arrastar)
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let down = null;
  labels.domElement.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
  labels.domElement.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const r = labels.domElement.getBoundingClientRect();
    ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects([...V.planes.values()].map((p) => p.hit), false);
    if (hits.length) { SFX.pop(); select(hits[0].object.userData.hex); }
    else if (S.selected) { setFollow(false); deselect(); }
  });

  V.ro = new ResizeObserver(() => {
    const W = host.clientWidth, H = host.clientHeight; if (!W || !H) return;
    renderer.setSize(W, H); labels.setSize(W, H); camera.aspect = W / H; camera.updateProjectionMatrix();
  });
  V.ro.observe(host);
  addEventListener("keydown", onKey);

  SFX.whoosh ? SFX.whoosh() : SFX.pop();
  loop();
  await buildGround(scene, proj, S.rx.lat, S.rx.lon);
  if (V) q(".v3-loading").remove();
}

export function close3d() {
  if (!V) return;
  cancelAnimationFrame(V.raf);
  V.ro.disconnect();
  removeEventListener("keydown", onKey);
  V.controls.dispose();
  V.scene.traverse((o) => { if (o.geometry && !Object.values(GEO).includes(o.geometry)) o.geometry.dispose(); if (o.material?.map) o.material.map.dispose(); });
  V.renderer.dispose();
  V.wrap.remove();
  V = null;
  SFX.click();
}
export const is3dOpen = () => !!V;

function onKey(e) { if (e.key === "Escape" && V && !S.selected) close3d(); }

/* ------------------------------------------------------------ câmara */
function flyCam(pos, target, ms = 1200) {
  const p0 = V.camera.position.clone(), t0 = V.controls.target.clone(), start = performance.now();
  V.anim = (now) => {
    const k = Math.min(1, (now - start) / ms), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    V.camera.position.lerpVectors(p0, pos, e); V.controls.target.lerpVectors(t0, target, e);
    if (k >= 1) V.anim = null;
  };
}
function setFollow(on, announce) {
  V.follow = on;
  V.wrap.querySelector('[data-act="follow"]').classList.toggle("on", on);
  if (on) {
    const p = V.planes.get(S.selected); if (!p) return;
    const pos = p.grp.position, h = (p.a.track || 0) * Math.PI / 180;
    const back = 0.62;
    flyCam(new THREE.Vector3(pos.x - Math.sin(h) * back, pos.y + 0.17, pos.z + Math.cos(h) * back), pos.clone(), 1500);
    V.controls.autoRotate = false; V.wrap.querySelector('[data-act="spin"]').classList.remove("on");
    if (announce) toast(`A seguir <b>${esc(p.a.flight || p.a.hex.toUpperCase())}</b><small>arrasta para rodar à volta do avião</small>`, { emoji: "🎥" });
  }
}

/* ------------------------------------------------------------ ciclo de animação */
const _v = new THREE.Vector3();
function planeState(a, now) {
  // posição estimada entre leituras (rumo e velocidade), como no mapa 2D
  let lat = a.lat, lon = a.lon, alt = a.on_ground ? 0 : (a.alt ?? 0);
  if (!a.on_ground && a.gs && a.track != null && a._t) {
    const dt = Math.min((now - a._t) / 1000, 30);
    [lat, lon] = destPoint(lat, lon, a.track, (a.gs * 1.852 / 3600) * dt);
    if (a.vrate) alt = Math.max(0, alt + a.vrate * dt / 60);
  }
  return [lat, lon, alt];
}

function sync(now) {
  const seen = new Set();
  for (const a of S.ac.values()) {
    if (a.lat == null) continue;
    seen.add(a.hex);
    let p = V.planes.get(a.hex);
    const key = (liveryOf(a).code || "") + planeClass(a);
    if (p && p.grp.userData.key !== key) { removePlane(a.hex); p = null; }
    if (!p) {
      const grp = buildPlane(a);
      const hit = grp.children[grp.children.length - 1];
      const lab = document.createElement("div"); lab.className = "v3-label"; lab.innerHTML = '<span class="t"></span>';
      lab.onclick = (e) => { e.stopPropagation(); SFX.pop(); select(a.hex); };
      const label = new CSS2DObject(lab);
      const drop = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
        new THREE.LineBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.45 }));
      const shadow = new THREE.Mesh(new THREE.RingGeometry(0.55, 1, 24).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: "#ff4fa3", transparent: true, opacity: 0.7, depthWrite: false }));
      V.scene.add(grp, label, drop, shadow);
      p = { grp, hit, label, drop, shadow, a, txt: "" };
      V.planes.set(a.hex, p);
    }
    p.a = a;
  }
  for (const hex of [...V.planes.keys()]) if (!seen.has(hex)) removePlane(hex);
}
function removePlane(hex) {
  const p = V.planes.get(hex); if (!p) return;
  V.scene.remove(p.grp, p.label, p.drop, p.shadow); p.shadow.material.dispose();
  p.label.element.remove(); p.drop.geometry.dispose(); p.shadow.geometry.dispose();
  V.planes.delete(hex);
}

function loop() {
  V.raf = requestAnimationFrame(loop);
  const now = performance.now(), dt = (now - V.last) / 1000; V.last = now;
  sync(now);
  // tamanho: cresce com a distância à câmara (vê-se sempre), mas menos do que a distância
  // (ao aproximar, o avião fica maior no ecrã e vêem-se os detalhes)
  const k = V.size * 2.1e-5, camPos = V.camera.position;
  const camDist = camPos.distanceTo(V.controls.target);
  let selPos = null, selS = 0;
  for (const [hex, p] of V.planes) {
    const a = p.a, [lat, lon, alt] = planeState(a, now), cls = planeClass(a);
    const [tx, tz] = V.proj(lat, lon), ty = alt * FT_KM * V.altEx + (a.on_ground ? 0.05 : 0);
    // suavização: o avião desliza até à posição estimada em vez de saltar a cada leitura
    const th = (a.track || 0) * Math.PI / 180, kk = 1 - Math.exp(-Math.min(dt, 0.25) * 2.5);
    const D = p.disp;
    if (!D || Math.hypot(tx - D.x, tz - D.z) > 8) p.disp = { x: tx, y: ty, z: tz, h: th };
    else {
      D.x += (tx - D.x) * kk; D.y += (ty - D.y) * kk; D.z += (tz - D.z) * kk;
      D.h += ((((th - D.h) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI) * kk;
    }
    const { x, y, z } = p.disp;
    const g = p.grp;
    g.position.set(x, y, z);
    const d = Math.max(0.3, camPos.distanceTo(g.position));
    const s = (V.follow && hex === S.selected ? 0.004 : Math.max(0.0011, k * d ** 0.85)) * SCALE[cls];   // a seguir: tamanho fixo, grande    // metros -> km (0.001 = tamanho real)
    g.scale.setScalar(s);
    g.rotation.set(0, 0, 0);
    g.rotateY(-p.disp.h);
    if (a.vrate && !a.on_ground) g.rotateX(Math.max(-0.2, Math.min(0.2, a.vrate / 6000)));
    const rotor = g.getObjectByName("rotor"); if (rotor) rotor.rotation.y += dt * 20;
    g.children.forEach((c) => { if (c.name === "prop") c.rotation.z += dt * 25; });
    // linha até ao chão e sombra
    const pos = p.drop.geometry.attributes.position;
    pos.setXYZ(0, x, y, z); pos.setXYZ(1, x, 0.2, z); pos.needsUpdate = true;
    p.drop.material.color.set(a.emergency ? "#ff2e4d" : altColor(a.alt, a.on_ground));
    p.shadow.position.set(x, 0.03, z); p.shadow.scale.setScalar(s * 9);
    p.shadow.material.color.set(a.emergency ? "#ff2e4d" : altColor(a.alt, a.on_ground));
    p.s = s; p.d = d;
    // etiqueta (o texto fica acima do avião, ver CSS)
    const sel = hex === S.selected;
    p.label.position.set(x, y + s * 6, z);
    const txt = `${a.flight || hex.toUpperCase()}${a.alt != null && !a.on_ground ? " · FL" + String(Math.round(a.alt / 100)).padStart(3, "0") : ""}`;
    if (txt !== p.txt) { p.label.element.firstChild.textContent = txt; p.txt = txt; }
    p.label.element.classList.toggle("sel", sel);
    p.label.element.classList.toggle("emerg", !!a.emergency);
    p.label.element.firstChild.style.borderColor = liveryOf(a).t;
    if (sel) { selPos = g.position; selS = s; }
  }
  if (now - (V.lastDeclutter || 0) > 150) { V.lastDeclutter = now; declutter(); }
  const s = selS;
  // avião selecionado: anel + trajeto completo
  if (selPos) {
    V.selRing.visible = !V.follow; V.selRing.position.copy(selPos);
    V.selRing.scale.setScalar(s * 21 * (1 + 0.12 * Math.sin(now / 250)));
    drawSelTrack();
  } else { V.selRing.visible = false; if (V.selTrack) { V.scene.remove(V.selTrack); V.selTrack = null; V.selTrackHex = null; } }
  if (V.follow && !selPos) setFollow(false);
  // câmara
  if (V.anim) V.anim(now);
  else if (V.follow && selPos) {
    _v.subVectors(selPos, V.controls.target);
    V.camera.position.add(_v); V.controls.target.copy(selPos);
  }
  V.sweep.rotation.y -= dt * 1.2;
  V.scene.fog.near = camDist * 1.3; V.scene.fog.far = camDist * 4.5 + 40;
  if (V.camera.position.y < 0.25) V.camera.position.y = 0.25;
  if (V.camIn) {
    const h = Math.max(0, V.camera.position.y) / ALT_EX;          // altura real equivalente (km)
    if (!V.camDrag) V.camIn.value = V.h2t(h);
    const txt = h < 1 ? Math.round(h * 1000 / 10) * 10 + " m" : h < 20 ? nf(h, 1) + " km · FL" + String(Math.round(h / 0.0003048 / 100)).padStart(3, "0") : nf(h) + " km";
    if (V.camTxt !== txt) { V.camIn.nextElementSibling.textContent = txt; V.camTxt = txt; }
  }
  V.controls.update();
  V.renderer.render(V.scene, V.camera);
  V.labels.render(V.scene, V.camera);
  V.wrap.classList.toggle("far", camDist > 900);
}

// mostra só as etiquetas que não se sobrepõem (as dos aviões mais perto da câmara primeiro)
const _p = new THREE.Vector3();
function declutter() {
  const W = V.labels.domElement.clientWidth, H = V.labels.domElement.clientHeight;
  const list = [...V.planes.entries()].sort((A, B) => (B[0] === S.selected) - (A[0] === S.selected) || A[1].d - B[1].d);
  const placed = [];
  for (const [hex, p] of list) {
    const sel = hex === S.selected;
    if (!V.showLabels && !sel) { p.label.visible = false; continue; }
    _p.copy(p.label.position).project(V.camera);
    if (_p.z > 1 || (!sel && p.d > V.camera.position.distanceTo(V.controls.target) * 2.6)) { p.label.visible = false; continue; }
    const cx = (_p.x + 1) / 2 * W, cy = (1 - _p.y) / 2 * H;
    const w = (p.txt || "").length * 6.2 + 14, h = 18;
    const r = [cx - w / 2, cy - 22 - h, cx + w / 2, cy - 22];
    const hit = placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
    p.label.visible = sel || !hit;
    if (p.label.visible) placed.push(r);
  }
}

function drawSelTrack() {
  const pts = S.trackPts || [];
  const key = S.selected + ":" + pts.length + ":" + V.altEx;
  if (V.selTrackHex === key) return;
  V.selTrackHex = key;
  if (V.selTrack) { V.scene.remove(V.selTrack); V.selTrack.geometry.dispose(); V.selTrack = null; }
  if (pts.length < 2) return;
  const v = pts.filter((p) => p.lat != null).map((p) => { const [x, z] = V.proj(p.lat, p.lon); return new THREE.Vector3(x, (p.alt || 0) * FT_KM * V.altEx, z); });
  V.selTrack = new THREE.Line(new THREE.BufferGeometry().setFromPoints(v), new THREE.LineBasicMaterial({ color: "#ff4fa3" }));
  V.scene.add(V.selTrack);
}
