/* =============================================================================
   STAER Radar – alcance verdadeiro da antena e quadro de recordes
   Tudo o que aqui se desenha vem de /api/antena (antena.py): posições recebidas e gravadas.
   Cada fatia do mapa tem 5 graus e chega até ao avião mais distante ouvido nessa direção.
   Usa variáveis globais do app.js.
   ============================================================================= */
const AN = { d: null, faixa: -1, camada: null, fatias: [], voo: null, fase: 0, pedido: 0 };
map.createPane("alcance"); map.getPane("alcance").style.zIndex = 450;
map.createPane("alcanceVoo"); map.getPane("alcanceVoo").style.zIndex = 620;

const AN_DIR = ["norte", "nordeste", "leste", "sudeste", "sul", "sudoeste", "oeste", "noroeste"];
const anDir = (g) => AN_DIR[Math.round(g / 45) % 8];
const anMeio = (s) => (s.de + s.ate) / 2;
const anData = (ts, hora = true) => new Date(ts * 1000).toLocaleString("pt-PT", { day: "numeric", month: "long", ...(hora ? { hour: "2-digit", minute: "2-digit" } : {}) });
const anNome = (r) => r.flight || r.registration || r.hex.toUpperCase();
const anModelo = (r) => !r.type_name ? "" : /^\d/.test(r.type_name) && r.manufacturer ? `${r.manufacturer} ${r.type_name}` : r.type_name;
const anKm = (s) => (AN.faixa < 0 ? s.km : s.faixas[AN.faixa]);

const AN_REC = {
  dist: { icone: "telescope", nome: "Mais distante", valor: (r) => `${nf(r.km)} km`, nota: (r) => `a ${anDir(anRumo(r))} da antena` },
  alt: { icone: "mountain", nome: "Mais alto", valor: (r) => `${nf(r.alt)} pés`, nota: (r) => `${nf(r.alt * 0.3048 / 1000, 1)} km de altitude` },
  gs: { icone: "rocket", nome: "Mais rápido", valor: (r) => `${nf(r.gs * 1.852)} km/h`, nota: () => "em relação ao solo, por isso conta com o vento" },
  raro: { icone: "award", nome: "Mais raro", valor: (r) => anModelo(r) || r.icao_type, nota: (r) => `o único deste modelo, com ${r.n === 1 ? "1 posição recebida" : nf(r.n) + " posições recebidas"}` },
};
function anRumo(r) {
  const a = rad(S.rx.lat), b = rad(r.lat), o = rad(r.lon - S.rx.lon);
  return (deg(Math.atan2(Math.sin(o) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(o))) + 360) % 360;
}

/* ------------------------------------------------------------ mapa */
function anArco(de, ate, km) { const p = []; for (let g = de; g <= ate; g += 1) p.push(destPoint(S.rx.lat, S.rx.lon, g, km)); return p; }
const anTexto = (lat, lon, html, cls) => L.marker([lat, lon], { pane: "alcanceVoo", interactive: false, keyboard: false, icon: L.divIcon({ className: "an-txt " + cls, iconSize: null, html: `<span>${html}</span>` }) });

function anDesenhar(animar) {
  if (AN.camada) map.removeLayer(AN.camada);
  const g = AN.camada = L.layerGroup(), d = AN.d, o = { pane: "alcance", interactive: false };
  for (const km of [100, 200, 300]) {
    L.circle([S.rx.lat, S.rx.lon], { ...o, radius: km * 1000, className: "an-anel", fill: false, weight: 1 }).addTo(g);
    anTexto(...destPoint(S.rx.lat, S.rx.lon, 90, km), `${km} km`, "an-km").addTo(g);
  }
  // sombra: do fim do alcance até onde a antena chega nas boas direções
  for (let i = 0; i < d.setores.length; i++) if (d.setores[i].sombra) {
    let j = i; while (j + 1 < d.setores.length && d.setores[j + 1].sombra) j++;
    const l = d.setores.slice(i, j + 1);
    L.polygon([...l.flatMap((s) => anArco(s.de, s.ate, s.km)), ...anArco(l[0].de, l[l.length - 1].ate, d.ref_km).reverse()], { ...o, className: "an-sombra", stroke: false, fillOpacity: 1 }).addTo(g);
    i = j;
  }
  const mancha = L.polygon(d.setores.flatMap((s) => (anKm(s) ? anArco(s.de, s.ate, anKm(s)) : [[S.rx.lat, S.rx.lon]])), { ...o, className: "an-linha", weight: 2, fillOpacity: 1 }).addTo(g);
  AN.fatias = d.setores.map((s, i) => {
    const km = anKm(s);
    if (!km) return null;
    const p = L.polygon([[S.rx.lat, S.rx.lon], ...anArco(s.de, s.ate, km)], { pane: "alcance", className: "an-fatia", stroke: false, fillOpacity: 1 })
      .bindTooltip(() => anDica(s), { sticky: true, className: "an-dica" }).on("click", (e) => { L.DomEvent.stop(e); if (s.recorde) anVoo(s.recorde); }).addTo(g);
    p.atraso = i * 18;
    return p;
  });
  for (const s of d.sombras.slice(0, 2)) {
    const m = (s.de + ((s.ate - s.de + 360) % 360) / 2) % 360;
    anTexto(...destPoint(S.rx.lat, S.rx.lon, m, d.ref_km * 0.62), `<b>Sombra</b>a ${anDir(m)}`, "an-sombra-txt").addTo(g);
  }
  L.marker([S.rx.lat, S.rx.lon], { pane: "alcanceVoo", interactive: false, icon: L.divIcon({ className: "rx-icon", iconSize: [28, 28], html: `<div>${ic("radio-tower")}</div>` }) }).addTo(g);
  for (const r of d.recordes) if (r.tipo !== "raro") {
    L.marker([r.lat, r.lon], { pane: "alcanceVoo", title: AN_REC[r.tipo].nome, icon: L.divIcon({ className: "an-pino", iconSize: [34, 34], html: ic(AN_REC[r.tipo].icone) }) })
      .on("click", (e) => { L.DomEvent.stop(e); anVoo(r); }).addTo(g);
  }
  g.addTo(map);
  if (animar) mancha._path.classList.add("entra");
  if (animar) for (const p of AN.fatias) if (p && p._path) {        // as fatias aparecem à volta, como a varrer
    p._path.style.animationDelay = p.atraso + "ms"; p._path.classList.add("entra");
  }
}
function anDica(s) {
  const r = s.recorde, km = anKm(s);
  return `<b>${nf(km)} km</b> a ${anDir(anMeio(s))} (${s.de}° a ${s.ate}°)<br>${nf(s.avioes)} ${s.avioes === 1 ? "avião ouvido" : "aviões ouvidos"} nesta direção`
    + (r && AN.faixa < 0 ? `<br>O mais longe: ${esc(anNome(r))}${r.alt != null ? `, a ${nf(r.alt)} pés` : ""}, ${anData(r.ts, false)}` : "");
}
function anEnquadrar() {
  const d = AN.d, m = Math.max(...d.setores.map((s) => s.km)), estreito = innerWidth <= 640;
  const b = L.latLngBounds([0, 90, 180, 270].map((g) => destPoint(S.rx.lat, S.rx.lon, g, g === 180 ? d.ref_km : m)));
  map.fitBounds(b, estreito ? { paddingBottomRight: [10, map.getSize().y * 0.5], paddingTopLeft: [10, 60] } : { paddingTopLeft: [380, 60], paddingBottomRight: [90, 24] });
}

/* ------------------------------------------------------------ painel */
function anPainel() {
  const d = AN.d, v = d.setores.filter((s) => s.n >= 20), max = v.reduce((a, b) => (b.km > a.km ? b : a)), min = v.reduce((a, b) => (b.km < a.km ? b : a));
  const oito = AN_DIR.map((nome, i) => {
    const l = d.setores.filter((s) => Math.round(anMeio(s) / 45) % 8 === i);
    return { nome, km: Math.max(...l.map(anKm)) };
  });
  const teto = Math.max(1, ...oito.map((o) => o.km));
  $("antena").innerHTML = `<div class="lp-head"><b>Até onde ouve a antena</b><button class="x" data-an="fechar" title="Fechar" aria-label="Fechar">${ic("x")}</button></div>
    <div class="an-hero"><p><b>${nf(max.km)} km</b>a ${anDir(anMeio(max))}</p><p class="mau"><b>${nf(min.km)} km</b>a ${anDir(anMeio(min))}</p></div>
    <p class="an-frase">Na direção mais fraca ouviu ${nf(min.avioes)} aviões, mas nenhum para lá dos ${nf(min.km)} km. É provável que haja um obstáculo desse lado.</p>
    <h3>Recordes da antena</h3>
    <div class="records an-recs">${d.recordes.map((r) => { const t = AN_REC[r.tipo]; return `<button class="rec" data-rec="${r.tipo}"><span class="e">${ic(t.icone)}</span>
      <span class="t"><small>${t.nome}</small><b>${esc(t.valor(r))}</b><small>${esc(anNome(r))}, ${anData(r.ts, false)}</small></span>${ic("chevron-down")}</button>`; }).join("")}</div>
    <details class="sec an-raros"><summary>Modelos vistos uma só vez (${d.raros.length})</summary><div>${d.raros.map((r, i) =>
      `<button data-raro="${i}"><b>${esc(anModelo(r) || r.icao_type)}</b><small>${anData(r.ts, false)}</small></button>`).join("")}</div></details>
    <h3>Alcance por altitude do avião</h3>
    <div class="type-chips an-faixas" aria-label="Altitude dos aviões">${[["-1", "Todos"], ["0", "Até 10 000 pés"], ["1", "10 000 a 25 000"], ["2", "Acima de 25 000"]].map(([k, t]) =>
      `<button data-faixa="${k}" class="${+k === AN.faixa ? "on" : ""}" aria-pressed="${+k === AN.faixa}">${t}</button>`).join("")}</div>
    <div class="bars an-dirs">${oito.map((o) => `<div class="b"><span>${o.nome[0].toUpperCase() + o.nome.slice(1)}</span><div><i style="width:${o.km / teto * 100}%"></i></div><em>${nf(o.km)} km</em></div>`).join("")}</div>
    <p class="muted an-nota">Feito com ${nf(d.posicoes)} posições de ${nf(d.avioes)} aviões, recebidas de ${anData(d.desde, false)} a ${anData(d.ate, false)}. Só conta o que foi confirmado por outra posição do mesmo avião. A sombra marca as direções com menos de 40% do alcance das melhores. As distâncias partem das coordenadas configuradas para a antena.</p>`;
}
function anVooHtml(r, v) {
  const t = r.tipo && AN_REC[r.tipo], linhas = [["Matrícula", r.registration], ["Modelo", anModelo(r)], ["Quando", anData(r.ts)],
    ["Distância", r.km != null && r.tipo !== "dist" ? nf(r.km) + " km da antena" : null], ["Altitude", r.alt != null && r.tipo !== "alt" ? nf(r.alt) + " pés" : null],
    ["Velocidade", r.gs != null && r.tipo !== "gs" ? nf(r.gs * 1.852) + " km/h" : null],
    ["Ouvido durante", v ? (v.ate - v.de < 90 ? nf(v.ate - v.de) + " segundos" : nf((v.ate - v.de) / 60) + " minutos") : null]];
  return `<div class="lp-head"><button class="btn-volta" data-an="voltar">${ic("chevron-down")}Voltar ao alcance</button><button class="x" data-an="fechar" title="Fechar" aria-label="Fechar">${ic("x")}</button></div>
    <div class="an-voo"><small>${t ? t.nome : r.n != null ? "Modelo visto uma só vez" : "O mais longe nesta direção"}</small><h2>${esc(t ? t.valor(r) : r.n != null ? anModelo(r) || r.icao_type : nf(r.km) + " km")}</h2>
    <p>${esc(anNome(r))}${t ? ", " + esc(t.nota(r)) : ""}</p></div>
    <dl>${linhas.filter((l) => l[1]).map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join("")}</dl>
    ${v && v.gravado ? `<button class="btn btn-main" data-an="gravacao">${ic("history")}Ver a gravação deste voo</button>` : v ? `<p class="muted an-nota">O caminho no mapa é o que a antena gravou nesse dia.</p>` : `<p class="muted an-nota">Já não há caminho gravado deste voo.</p>`}`;
}

/* ------------------------------------------------------------ um voo */
async function anVoo(r) {
  SFX.click();
  const n = ++AN.pedido;
  let v = null;
  try { const q = await fetch(`/api/antena/voo/${r.hex}?ts=${r.ts}`); if (q.ok) v = await q.json(); } catch (e) {}
  if (n !== AN.pedido || !AN.d) return;
  if (AN.voo) map.removeLayer(AN.voo.camada);
  const g = L.layerGroup(), pts = v ? v.pts.map((p) => [p[1], p[2]]) : r.lat != null ? [[r.lat, r.lon]] : [];
  if (pts.length > 1) for (const c of ["an-rasto-fundo", "an-rasto"]) L.polyline(pts, { pane: "alcanceVoo", className: c, interactive: false }).addTo(g);
  const alvo = r.lat != null ? [r.lat, r.lon] : pts[0];
  if (alvo) {
    L.circleMarker(alvo, { pane: "alcanceVoo", radius: 7, className: "an-ponto", interactive: false }).addTo(g);
    if (r.tipo === "dist" || (!r.tipo && r.n == null)) L.polyline([[S.rx.lat, S.rx.lon], alvo], { pane: "alcance", className: "an-raio", interactive: false }).addTo(g);
  }
  g.addTo(map); AN.voo = { r, v, camada: g };
  $("antena").innerHTML = anVooHtml(r, v); $("antena").scrollTop = 0;
}
function anVoltar() { AN.pedido++; if (AN.voo) map.removeLayer(AN.voo.camada); AN.voo = null; anPainel(); }
async function anGravacao() {
  const { r, v } = AN.voo;
  anFechar();
  try { await lerGravacoes(); } catch (e) {}
  $("rpMin").value = "d" + diaDe(v.de);
  if (!$("rpMin").value) $("rpMin").value = "30";
  await openReplay();
  const R = S.replay; if (!R || v.de < R.data.from - 60 || v.de > R.data.to) return;
  R.t = Math.max(v.de, r.ts - 60); $("rpSpeed").value = "10";
  if (v.ate - v.de < 300) { R.t = r.ts; R.playing = false; rpBotao("play"); }     // voo muito curto: fica parado no momento certo
  map.fitBounds(L.latLngBounds(v.pts.map((p) => [p[1], p[2]])), { padding: [70, 70], maxZoom: 8 });
  const a = R.data.aircraft.find((x) => x.hex === r.hex && x.pts[x.pts.length - 1][0] >= v.de - 1 && x.pts[0][0] <= v.ate + 1);
  if (a) setTimeout(() => R.markers.get(a.id)?.openTooltip(), 400);
}

/* ------------------------------------------------------------ abrir e fechar */
async function anAbrir() {
  if (AN.d) return anFechar();
  const n = ++AN.pedido;
  $("btnAntena").classList.add("on");
  let d;
  try { d = await (await fetch("/api/antena")).json(); } catch (e) {}
  if (n !== AN.pedido) return;
  if (!d || !d.recordes?.length) {
    $("btnAntena").classList.remove("on");
    return toast(d ? "A antena ainda não gravou posições suficientes" : "Não foi possível ler o alcance da antena", { icone: "radar" });
  }
  if (in3D()) V3.close3d();
  if (S.replay) closeReplay();
  stopTour(); deselect(); toggleLayersPanel(false);
  if (S.src !== "prof") setSrc("prof", false);
  AN.lista = false;                                 // ecrã apertado: a lista fecha-se para o alcance ter espaço
  if (!$("side").classList.contains("closed") && map.getSize().x < 900) {
    anLista(false); AN.lista = innerWidth > 640;
  }
  AN.d = d; AN.faixa = -1; AN.antes = [map.getCenter(), map.getZoom()];
  document.body.classList.add("antena-on"); $("antena").classList.remove("hidden");
  map.options.zoomSnap = 0.25;                      // o alcance ocupa o mapa todo
  anEnquadrar(); anPainel(); anDesenhar(true);
}
function anLista(aberta) {                           // sem animação: o mapa tem de saber logo o tamanho certo
  const l = $("side");
  l.style.transition = "none"; l.classList.toggle("closed", !aberta); void l.offsetWidth;
  map.invalidateSize({ pan: false, animate: false }); l.style.transition = "";
}
function anFechar(repor = true) {
  AN.pedido++; $("btnAntena").classList.remove("on");
  if (!AN.d) return;
  if (AN.voo) map.removeLayer(AN.voo.camada);
  map.removeLayer(AN.camada); AN.d = AN.voo = AN.camada = null;
  document.body.classList.remove("antena-on"); $("antena").classList.add("hidden");
  map.options.zoomSnap = 1;
  if (AN.lista) anLista(true);
  if (repor) map.setView(...AN.antes, { animate: false });
}

$("btnAntena").onclick = () => { SFX.click(); anAbrir(); };
$("btnAntenaPainel").onclick = () => { SFX.click(); if (!AN.d) anAbrir(); };
$("antena").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.rec) return anVoo(AN.d.recordes.find((r) => r.tipo === b.dataset.rec));
  if (b.dataset.raro) return anVoo(AN.d.raros[+b.dataset.raro]);
  SFX.click();
  if (b.dataset.faixa) { const y = $("antena").scrollTop; AN.faixa = +b.dataset.faixa; anPainel(); anDesenhar(false); $("antena").scrollTop = y; return; }
  ({ fechar: () => anFechar(), voltar: anVoltar, gravacao: anGravacao })[b.dataset.an]?.();
});
L.DomEvent.disableClickPropagation($("antena")); L.DomEvent.disableScrollPropagation($("antena"));
// o que abre outra vista sai do alcance primeiro
for (const id of ["btn3dTop", "btnReplay", "btnTour", "btnHome"]) $(id).addEventListener("click", () => anFechar(), true);
$("srcSwitch").addEventListener("click", () => anFechar(false), true);
$("acList").addEventListener("click", () => anFechar(false), true);
$("records").addEventListener("click", () => anFechar(false), true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && AN.d) AN.voo ? anVoltar() : anFechar(); });
