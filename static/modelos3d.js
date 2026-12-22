/* =============================================================================
   STAER Radar – modelos 3D detalhados dos aviões (.glb) e pintura das companhias
   Modelos: Flightradar24/fr24-3d-models (licença GPLv2), feitos a partir dos aviões
   do FlightGear. Ver static/modelos/CREDITOS.txt.
   Quando há uma pintura verdadeira da companhia para o modelo (pinturas.js), é essa textura
   que se usa. Senão, o modelo em branco é pintado na placa gráfica com as cores da
   companhia (cauda, motores, barriga e nome), conforme a zona do avião.
   Nos modelos: nariz para -z, cima = +y, medidas reais em metros.
   ============================================================================= */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/GLTFLoader.js";
import { mergeGeometries } from "three/addons/BufferGeometryUtils.js";
import { pintura } from "./pinturas.js";

/* L = comprimento, W = envergadura, r/h = raio da fuselagem (lado/altura), top = ponto mais alto da cauda
   eng = motores [x, y, raio, z da frente, z de trás]
   txt = nome da companhia [altura do centro, tamanho das letras, z do centro]
   win = janelas desenhadas [altura, z da frente, z de trás] (só nos modelos que não as trazem) */
export const SPEC = {
  a320: { L: 38.3, W: 33.9, r: 1.98, h: 2.07, top: 8.34, eng: [[6.3, -2.0, 1.6, -7.8, -2.3]], txt: [1.32, 0.85, -8.5] },
  a320n: { L: 37.6, W: 35.8, r: 1.98, h: 2.07, top: 7.85, eng: [[5.65, -2.3, 1.2, -7.5, -2.3]], txt: null },
  b738: { L: 39.4, W: 35.7, r: 1.88, h: 1.98, top: 9.34, eng: [[4.9, -1.6, 1.65, -6.2, -1.2]], txt: [1.22, 0.85, -8.5] },
  a333: { L: 63, W: 59.9, r: 2.96, h: 3.05, top: 11.1, eng: [[8.9, -2.9, 2.05, -9.5, -3.4]], txt: [1.75, 1.35, -15.5] },
  b773: { L: 74.4, W: 60.7, r: 3.11, h: 3.14, top: 12.39, eng: [[9.9, -2.9, 2.35, -10.8, -4]], txt: [1.8, 1.4, -18] },
  b789: { L: 65.9, W: 59.6, r: 2.89, h: 3.16, top: 10.6, eng: [[9.2, -2.5, 2.3, -11.4, -5]], txt: [1.75, 1.35, -16] },
  b744: { L: 70.9, W: 65.4, r: 3.24, h: 3.1, top: 13.07, eng: [[12.9, -3.7, 1.7, -10.1, -5], [20.8, -3.2, 1.7, -2.5, 2.4]], txt: [0.9, 1.5, -10] },
  a380: { L: 72.7, W: 79.8, r: 4.15, h: 4.61, top: 17.49, eng: [[14.6, -3.6, 1.95, -14.2, -8.6], [25.3, -2.6, 1.95, -5.9, -0.4]], txt: [0.2, 1.7, -17] },
  e190: { L: 35.8, W: 28.2, r: 1.48, h: 1.78, top: 7.73, eng: [[4.1, -1.35, 1.35, -6.6, -2.2]], txt: [1.2, 0.7, -8] },
  atr42: { L: 22.8, W: 27.7, r: 1.37, h: 1.32, top: 4.97, eng: [[3.95, 1.2, 0.85, -4.6, 0.6]], txt: [0.9, 0.5, -5.2] },
  citation: { L: 14.5, W: 15.6, r: 0.78, h: 0.84, top: 3.18, eng: [], txt: null },
  pa28: { L: 7.2, W: 10.6, r: 0.5, h: 0.6, top: 1.45, eng: [], txt: null },
  heli: { L: 10.4, W: 2.7, r: 0.72, h: 1.43, top: 2.18, eng: [], txt: null },
};

/* modelo certo para cada avião (pelo código ICAO do tipo; sem tipo, pela classe e pela companhia) */
export function modelName(a) {
  const t = (a.icao_type || "").toUpperCase(), c = planeClass(a);
  if (c === "heli") return "heli";
  if (c === "small") return /^(C25|C5|C6|LJ|GL|CL|FA|E5|PC24|H25)/.test(t) ? "citation" : "pa28";
  if (c === "prop") return "atr42";
  if (c === "regional") return "e190";
  if (c === "heavy") return /^A38/.test(t) ? "a380" : "b744";
  if (c === "wide") return /^B77/.test(t) ? "b773" : /^(B78|A35)/.test(t) ? "b789" : "a333";
  if (/^B[37]/.test(t)) return "b738";
  const m = !t && /^(RYR|RUK|TRA|TVF|NOZ|NSZ|NAX|EXS|TVS|PGT)/.test(a.flight || "") ? "b738" : "a320";
  const cia = airlineCode(a);
  if (m === "a320" && pintura("a320n", cia)) return "a320n";                  // o A320 mais detalhado só existe com pintura
  return !t && !pintura(m, cia) && pintura("b738", cia) ? "b738" : m;         // tipo ainda desconhecido: o que essa companhia tem
}

/* ------------------------------------------------------------ carregar (uma vez por modelo) */
const CACHE = new Map();
export function loadModel(name) {
  if (!CACHE.has(name)) {
    const entry = { ready: null, failed: false };
    CACHE.set(name, entry);
    new GLTFLoader().loadAsync(`/static/modelos/${name}.glb`).then((g) => {
      const out = { body: [], spins: [], tips: null };
      let tip = null;
      g.scene.updateMatrixWorld(true);
      g.scene.traverse((o) => {
        if (!o.isMesh) return;
        let n = o; while (n && !/^(corpo|spin_)/.test(n.name)) n = n.parent;
        const spin = n && /^spin_([xyz])/.exec(n.name);
        if (spin) { out.spins.push({ geo: o.geometry, mat: o.material, pos: n.position.clone(), axis: spin[1], id: n.name }); return; }
        out.body.push({ geo: o.geometry, mat: o.material, peca: n ? n.name.slice(6) : "" });
        const p = o.geometry.getAttribute("position");
        for (let i = 0; i < p.count; i++) if (!tip || p.getX(i) > tip[0]) tip = [p.getX(i), p.getY(i), p.getZ(i)];
      });
      out.tip = tip;
      entry.ready = out;
    }).catch((e) => { entry.failed = true; console.warn("modelo 3D", name, e); });
  }
  return CACHE.get(name).ready;
}

/* ------------------------------------------------------------ nome da companhia (textura) */
const NAMES = new Map();
function nameTexture(txt, color) {
  const key = txt + color;
  if (NAMES.has(key)) return NAMES.get(key);
  const c = document.createElement("canvas"); c.width = 1024; c.height = 128;
  const x = c.getContext("2d"), font = (px) => `800 ${px}px Bricolage, Figtree, Arial, sans-serif`;
  let px = 108; x.font = font(px);
  while (x.measureText(txt).width > 1000 && px > 40) x.font = font(px -= 4);
  x.textAlign = "center"; x.textBaseline = "middle"; x.fillStyle = color; x.fillText(txt, 512, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  NAMES.set(key, t); return t;
}

/* ------------------------------------------------------------ pintura por zonas */
const MATS = new Map();
export function paintedMaterial(src, name, liv) {
  const key = [name, src.uuid, liv.f, liv.t, liv.a, liv.b, liv.e, liv.n].join("|");
  if (MATS.has(key)) return MATS.get(key);
  const s = SPEC[name], col = (c) => new THREE.Color(c);
  const m = new THREE.MeshStandardMaterial({ map: src.map, vertexColors: true, roughness: 0.38, metalness: 0.05, side: THREE.DoubleSide });
  const ink = isDark(liv.f) ? "#ffffff" : (isDark(liv.t) || /hsl/.test(liv.t)) ? liv.t : "#33203a";
  const eng = []; for (const e of s.eng) eng.push(new THREE.Vector4(e[0], e[1], e[2], 0)); while (eng.length < 2) eng.push(new THREE.Vector4(0, 0, 0, 0));
  const engZ = s.eng.map((e) => new THREE.Vector2(e[3], e[4])); while (engZ.length < 2) engZ.push(new THREE.Vector2(0, 0));
  const u = {
    cF: { value: col(liv.f) }, cT: { value: col(liv.t) }, cA: { value: col(liv.a) }, cE: { value: col(liv.e || liv.f) }, cB: { value: col(liv.b || liv.f) },
    uBody: { value: new THREE.Vector4(s.r, s.h, s.top, s.L) }, uTip: { value: s.W / 2 }, uEng: { value: eng }, uEngZ: { value: engZ },
    uBelly: { value: liv.b ? 1 : 0 }, uTxt: { value: s.txt && liv.n && liv.code ? new THREE.Vector4(s.txt[0], s.txt[1], s.txt[2], 1) : new THREE.Vector4(0, 1, 0, 0) },
    tName: { value: nameTexture((liv.n || " ").split(" / ")[0], ink) },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vPl; varying vec3 vNl;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPl = position; vNl = normal;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
      varying vec3 vPl; varying vec3 vNl;
      uniform vec3 cF, cT, cA, cE, cB; uniform vec4 uBody, uTxt; uniform vec4 uEng[2]; uniform vec2 uEngZ[2];
      uniform float uTip, uBelly; uniform sampler2D tName;`)
      .replace("#include <color_fragment>", `#include <color_fragment>
      {
        vec3 P = vPl; float ax = abs(P.x), R = uBody.x, H = uBody.y; vec3 T = vec3(1.0);
        if (P.y > H * 1.04 && ax < R * 0.42 && P.z > uBody.w * 0.16) {                 // cauda
          float q = (P.y - H) / (uBody.z - H) - (P.z / uBody.w - 0.42) * 1.2;
          T = (q > 0.34 && q < 0.50) ? cA : cT;
        } else if (ax > uTip * 0.972 && P.y > 0.0) T = cT;                              // pontas das asas
        else if (ax < R * 1.05 && P.y < H * 1.3) {                                     // fuselagem
          T = (uBelly > 0.5 && P.y < -H * 0.38) ? cB : cF;
        }
        for (int i = 0; i < 2; i++) {                                                   // motores
          if (uEng[i].z > 0.0 && P.z > uEngZ[i].x && P.z < uEngZ[i].y && length(vec2(ax - uEng[i].x, P.y - uEng[i].y)) < uEng[i].z) T = cE;
        }
        diffuseColor.rgb *= T;
        if (uTxt.w > 0.5 && ax > R * 0.3 && ax < R * 1.06) {                            // nome da companhia nos dois lados
          float len = uTxt.y * 8.0, side = P.x > 0.0 ? -1.0 : 1.0;
          vec2 uvn = vec2((P.z - uTxt.z) * side / len + 0.5, (P.y - uTxt.x) / uTxt.y + 0.5);
          if (uvn.x > 0.0 && uvn.x < 1.0 && uvn.y > 0.0 && uvn.y < 1.0) { vec4 n = texture2D(tName, uvn); diffuseColor.rgb = mix(diffuseColor.rgb, n.rgb, n.a); }
        }
      }`);
  };
  m.customProgramCacheKey = () => "staer-pintura";
  MATS.set(key, m);
  return m;
}

/* ------------------------------------------------------------ pintura verdadeira (textura da companhia) */
const FOTOS = new Map(), loader = new THREE.TextureLoader();
function textura(url) {
  if (!FOTOS.has(url)) {
    const e = { t: null, falhou: false }; FOTOS.set(url, e);
    loader.load(url, (t) => { t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = t.wrapT = THREE.RepeatWrapping; e.t = t; }, undefined, () => { e.falhou = true; });
  }
  return FOTOS.get(url);
}
// nos modelos com várias texturas, a pintura entra só na da fuselagem; as outras (asas, rodas) ficam como estão
const ALVO = { a320: /./, b738: /./, b773: /./, a333: /blank/i, b789: /BOE/i, b744: /BOE/i, a380: /WWDD/i, e190: /blank/i };
const REAIS = new Map();
function realMaterial(src, tex) {
  const key = src.uuid + (tex ? tex.uuid : "");
  if (!REAIS.has(key)) REAIS.set(key, new THREE.MeshStandardMaterial({ color: "#e6e8ec", map: tex || src.map, vertexColors: !!src.vertexColors, roughness: 0.36, metalness: 0.05, side: THREE.DoubleSide }));
  return REAIS.get(key);
}

/* ------------------------------------------------------------ trem de aterragem simples */
const GEARS = new Map();
const gearMat = new THREE.MeshStandardMaterial({ color: "#2a2c31", roughness: 0.7, metalness: 0.2 });
// altura das rodas em relação ao eixo da fuselagem (para pousar o avião no chão e não dentro dele)
export function wheelDepth(name) {
  const s = SPEC[name];
  if (name === "pa28") return 1.27;
  if (name === "heli") return 1.8;
  return Math.max(s.h * 1.45, ...s.eng.map((e) => e[2] - e[1] + 0.5));
}
function gearGeometry(name) {
  if (GEARS.has(name)) return GEARS.get(name);
  const s = SPEC[name], d = wheelDepth(name), w = Math.max(0.35, s.L * 0.013), parts = [];
  const leg = (x, z, n) => {
    parts.push(new THREE.CylinderGeometry(w * 0.28, w * 0.28, d - s.h * 0.5, 8).translate(x, -(d + s.h * 0.5) / 2 + w * 0.4, z));
    for (const dx of [-0.6, 0.6]) for (let i = 0; i < n; i++) parts.push(new THREE.CylinderGeometry(w, w, w * 0.7, 14).rotateZ(Math.PI / 2).translate(x + dx * w, -d + w, z + (i - (n - 1) / 2) * w * 2.2));
  };
  leg(0, -s.L * 0.37, 1);
  for (const sx of [-1, 1]) leg(sx * s.r * 1.45, s.L * 0.045, s.L > 50 ? 2 : 1);
  const g = mergeGeometries(parts); GEARS.set(name, g); return g;
}

/* ------------------------------------------------------------ montar um avião */
export function buildDetailed(name, liv, gear) {
  const md = loadModel(name); if (!md) return null;
  const pt = pintura(name, liv.code), fus = pt && textura(pt.fus), mot = pt && pt.mot && textura(pt.mot);
  if ((fus && !fus.t && !fus.falhou) || (mot && !mot.t && !mot.falhou)) return null;      // a pintura ainda está a chegar
  const root = new THREE.Group(), inner = new THREE.Group();
  inner.rotation.x = Math.PI / 2;                       // do referencial do modelo (cima = y) para o do mapa (cima = z)
  root.add(inner);
  for (const b of md.body) {
    if (name === "a320n") {                             // só o motor e a ponta de asa do avião verdadeiro
      if (/^(sharklet|fence)$/.test(b.peca) && (b.peca === "sharklet") !== pt.curva) continue;
      if (/^(cfm|iae|leap|pw)$/.test(b.peca) && b.peca !== pt.motor) continue;
      inner.add(new THREE.Mesh(b.geo, b.peca === "vidro" ? b.mat : realMaterial(b.mat, b.mat.name === "motor" ? mot.t : fus.t)));
    } else if (fus && fus.t) inner.add(new THREE.Mesh(b.geo, realMaterial(b.mat, b.mat.map && ALVO[name].test(b.mat.map.name) ? fus.t : null)));
    else inner.add(new THREE.Mesh(b.geo, paintedMaterial(b.mat, name, liv)));
  }
  const spins = new Map();
  for (const s of md.spins) {
    let h = spins.get(s.id);
    if (!h) { h = new THREE.Group(); h.position.copy(s.pos); inner.add(h); spins.set(s.id, h); h.userData.axis = s.axis; }
    h.add(new THREE.Mesh(s.geo, s.mat));
  }
  if (gear && name !== "pa28" && name !== "heli") inner.add(new THREE.Mesh(gearGeometry(name), gearMat));
  const t = md.tip, S = SPEC[name];
  return { root, spins: [...spins.values()].map((o) => ({ o, axis: o.userData.axis, speed: name === "heli" ? 22 : 35 })),
    tips: name === "heli" ? [] : [[-t[0], -t[2], t[1]], [t[0], -t[2], t[1]], [0, -S.L / 2, S.h * 0.5]],
    engines: name === "citation" || name === "pa28" || name === "heli" ? [] : S.eng.flatMap((e) => [-e[0], e[0]]) };
}
