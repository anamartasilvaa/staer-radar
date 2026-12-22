/* =============================================================================
   STAER Radar – avião em 3D no cartão de detalhes
   Arrastar (rato ou dedo) roda o avião; a roda do rato ou dois dedos aproximam;
   duplo clique volta à posição inicial. Usa os mesmos modelos e pinturas da vista 3D.
   Há um só visor, que é mudado de sítio quando o cartão se redesenha.
   ============================================================================= */
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/RoomEnvironment.js";
import { modelName, loadModel, buildDetailed } from "./modelos3d.js";
import { pintura } from "./pinturas.js";

export const temPintura = (a) => !!pintura(modelName(a), liveryOf(a).code);

let M = null;
const INICIO = { az: 2.35, inc: 0.28, zoom: 1 };

function criar() {
  const el = document.createElement("div"); el.className = "mini-3d";
  el.innerHTML = `<canvas aria-label="Avião em 3D: arrastar para rodar"></canvas><span class="mini-dica">${ic("rotate-3d")} arrastar para rodar</span>`;
  const cv = el.querySelector("canvas");
  const r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
  r.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  const sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(28, 1.7, 0.1, 2000); cam.up.set(0, 0, 1);
  sc.add(new THREE.HemisphereLight("#ffffff", "#8f8796", 0.9));
  const sol = new THREE.DirectionalLight("#fff6e8", 1.7); sol.position.set(-0.5, -0.6, 1); sc.add(sol);
  const luz = new THREE.DirectionalLight("#ffffff", 0.9); sc.add(luz);
  sc.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture; sc.environmentIntensity = 0.55;
  M = { el, cv, r, sc, cam, luz, av: null, chave: null, pedido: null, raio: 1, raf: 0, ult: 0, mexeu: false, ...INICIO, vaz: 0, w: 0, h: 0, dedos: new Map(), pinca: 0 };

  const zoom = (f) => { M.zoom = Math.max(0.7, Math.min(4, M.zoom * f)); };
  const mover = (e) => {
    const p = M.dedos.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (M.dedos.size === 2) {
      const [a, b] = [...M.dedos.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (M.pinca) zoom(d / M.pinca);
      M.pinca = d; return;
    }
    M.az += dx * 0.011; M.vaz = dx * 0.011;
    M.inc = Math.max(-1.45, Math.min(1.45, M.inc + dy * 0.011));
  };
  const largar = (e) => { M.dedos.delete(e.pointerId); M.pinca = 0; if (!M.dedos.size) el.classList.remove("a-rodar"); };
  el.addEventListener("pointerdown", (e) => {
    e.preventDefault(); e.stopPropagation();
    M.dedos.set(e.pointerId, { x: e.clientX, y: e.clientY }); M.pinca = 0; M.vaz = 0; M.mexeu = true;
    el.classList.add("a-rodar", "mexido");
  });
  // ouvir na janela: o cartão redesenha-se de 3 em 3 segundos e não pode interromper o gesto
  addEventListener("pointermove", mover); addEventListener("pointerup", largar); addEventListener("pointercancel", largar);
  el.addEventListener("wheel", (e) => { e.preventDefault(); e.stopPropagation(); M.mexeu = true; zoom(Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  el.addEventListener("dblclick", (e) => { e.stopPropagation(); Object.assign(M, INICIO, { vaz: 0, mexeu: false }); });
}

/* põe o visor dentro de "caixa" com o avião "a" (até o modelo chegar, fica lá o desenho) */
export function mostrar(caixa, a) {
  if (!M) criar();
  const liv = liveryOf(a), nome = modelName(a), chao = !!a.on_ground;
  const chave = [nome, liv.n, liv.f, liv.t, liv.a, liv.e, chao].join("|");
  if (M.hex !== a.hex) { M.hex = a.hex; Object.assign(M, INICIO, { vaz: 0, mexeu: false }); }
  M.pedido = { chave, nome, liv, chao, caixa };
  if (M.chave === chave) encaixar(); else loadModel(nome);
  if (!M.raf) { M.ult = performance.now(); M.raf = requestAnimationFrame(ciclo); }
}
function encaixar() {
  const c = M.pedido.caixa;
  if (c.isConnected && M.el.parentNode !== c) c.replaceChildren(M.el);
}
function montar() {
  const p = M.pedido, av = buildDetailed(p.nome, p.liv, p.chao);
  if (!av) return;                                        // ainda a descarregar
  if (M.av) M.sc.remove(M.av.root);
  const s = new THREE.Box3().setFromObject(av.root).getBoundingSphere(new THREE.Sphere());
  s.center.z *= 0.35;                                    // a deriva puxa o centro para cima: baixa-se, para o avião ficar a meio
  av.root.position.sub(s.center);
  M.av = av; M.raio = s.radius; M.chave = p.chave; M.sc.add(av.root);
  encaixar();
}
function ciclo(t) {
  // parar quando o cartão fecha ou se abre a vista 3D grande
  if (!M.pedido.caixa.isConnected || !M.pedido.caixa.offsetParent) { M.raf = 0; return; }
  M.raf = requestAnimationFrame(ciclo);
  const dt = Math.min(0.1, (t - M.ult) / 1000); M.ult = t;
  if (M.chave !== M.pedido.chave) montar();
  if (!M.av || !M.el.isConnected) return;
  const w = M.el.clientWidth, h = M.el.clientHeight; if (!w || !h) return;
  if (w !== M.w || h !== M.h) { M.w = w; M.h = h; M.r.setSize(w, h, false); M.cam.aspect = w / h; }
  if (!M.dedos.size) {
    if (!M.mexeu) M.az += dt * 0.45;                       // roda devagar até alguém lhe tocar
    else { M.az += M.vaz; M.vaz *= Math.exp(-dt * 4); }
  }
  for (const s of M.av.spins) s.o.rotation[s.axis] += s.speed * dt;
  const d = M.raio * (2.02 - 0.45 * Math.sin(2 * M.az) ** 2) / M.zoom,      // de lado o avião é comprido: a câmara afasta-se
     c = Math.cos(M.inc);
  M.cam.position.set(Math.sin(M.az) * c * d, Math.cos(M.az) * c * d, Math.sin(M.inc) * d);
  M.cam.near = d / 50; M.cam.far = d * 5; M.cam.updateProjectionMatrix();
  M.cam.lookAt(0, 0, 0); M.luz.position.copy(M.cam.position);
  M.r.render(M.sc, M.cam);
}
