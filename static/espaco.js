/* =============================================================================
   STAER Radar – espaço aéreo oficial: filtro, contorno no mapa e linha no cartão do avião.
   Os limites vêm de /api/espacos (openAIP, CC BY-NC 4.0). Quem decide se um avião está
   dentro é o servidor (espaco_aereo.py), pela posição e pela altitude.
   Usa variáveis globais do app.js e do estado.js.
   ============================================================================= */
const EA = { lista: [], id: new Map(), camada: null };
map.createPane("espaco"); map.getPane("espaco").style.zIndex = 350;      // por baixo dos aviões e dos rastos
map.getPane("espaco").style.pointerEvents = "none";

const espacoNome = (e) => (!e.sigla || e.nome.toUpperCase().includes(e.sigla.toUpperCase()) ? e.nome : `${e.nome} (${e.sigla})`);
// nome do filtro ligado; o estado.js usa-o, e pode pedi-lo antes de a lista chegar
function espacoTexto() {
  const v = $("fEspaco").value;
  return v === "controlado" ? "espaço controlado" : EA.id.has(v) ? espacoNome(EA.id.get(v)) : "";
}
const espacoLimites = (e) => `${e.classe ? "classe " + e.classe + ", " : ""}${e.limites}`;

function espacosEscolhidos() {
  const v = $("fEspaco").value;
  if (!v) return [];
  if (v === "controlado") return EA.lista.filter((e) => e.controlado);
  if (v.startsWith("tipo:")) return EA.lista.filter((e) => String(e.cod) === v.slice(5));
  return EA.id.has(v) ? [EA.id.get(v)] : [];
}

function desenharEspacos(aproximar) {
  if (EA.camada) { map.removeLayer(EA.camada); EA.camada = null; }
  const l = espacosEscolhidos();
  $("espacoInfo").textContent = l.length === 1
    ? `${l[0].tipo}, ${espacoLimites(l[0])}${l[0].aprox ? " (limite acima do solo, aproximado)" : ""}${l[0].ocasional ? ". Só está ativo em certos períodos." : ""}`
    : l.length ? `${l.length} espaços desenhados no mapa` : "";
  if (!l.length) return;
  const virar = (anel) => anel.map((p) => [p[1], p[0]]);
  EA.camada = L.layerGroup(l.map((e) => L.polygon(e.pol.map((g) => g.map(virar)), {
    pane: "espaco", interactive: false, color: "#5b2a9c", weight: l.length > 1 ? 1.2 : 2.2, fillColor: "#5b2a9c",
    fillOpacity: l.length > 1 ? 0.05 : 0.1, attribution: '&copy; <a href="https://www.openaip.net" target="_blank" rel="noopener">openAIP</a>' }))).addTo(map);
  if (aproximar && l.length === 1) map.fitBounds(L.latLngBounds(l[0].pol.flatMap((g) => virar(g[0]))), { padding: [30, 30], maxZoom: 11 });
}

function encherEspacos() {
  const sel = $("fEspaco"), cur = sel.value, grupos = new Map();
  for (const e of EA.lista) {
    const k = `${e.pais === "PT" ? "Portugal" : e.pais === "ES" ? "Espanha" : e.pais || "Outros"}: ${e.tipo}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(e);
  }
  const ordem = (k) => (k.startsWith("Portugal") ? "0" : "1") + (grupos.get(k)[0].controlado ? "0" : "1") + k;
  sel.replaceChildren(new Option("Todos", ""), new Option("Qualquer espaço controlado (CTR, TMA, CTA)", "controlado"));
  for (const k of [...grupos.keys()].sort((a, b) => (ordem(a) < ordem(b) ? -1 : 1))) {
    const g = document.createElement("optgroup"); g.label = k;
    for (const e of grupos.get(k).sort((a, b) => a.nome.localeCompare(b.nome, "pt"))) g.append(new Option(`${espacoNome(e)} · ${e.limites}`, e.id));
    sel.append(g);
  }
  sel.value = cur;
  if (sel.value !== cur) { sel.value = ""; onFilterChange(); }          // o espaço guardado já não existe
}

// linha no cartão do avião: do espaço mais pequeno para o maior
function espacoHtml(a) {
  if (!EA.lista.length || a.lat == null) return "";
  const l = (a.espacos || []).map((i) => EA.id.get(i)).filter(Boolean);
  return `<div class="espacos"><small>Espaço aéreo</small>${l.length
    ? l.slice(0, 4).map((e) => `<p><b>${esc(espacoNome(e))}</b> ${esc(espacoLimites(e))}</p>`).join("") + (l.length > 4 ? `<p>e mais ${l.length - 4}</p>` : "")
    : `<p>${a.alt == null && !a.on_ground ? "Sem altitude, não dá para saber" : "Em nenhum dos espaços do openAIP (em cruzeiro é normal)"}</p>`}</div>`;
}

$("fEspaco").onchange = () => { SFX.click(); onFilterChange(); desenharEspacos(true); };
$("btnClear").addEventListener("click", () => desenharEspacos());
(async () => {
  let d;
  try { d = await (await fetch("/api/espacos")).json(); } catch (e) { return; }
  if (!d.espacos?.length) {                                             // sem ficheiro de limites: não mostrar o filtro
    if ($("fEspaco").value) { $("fEspaco").value = ""; onFilterChange(); }
    return;
  }
  EA.lista = d.espacos; d.espacos.forEach((e) => EA.id.set(e.id, e));
  $("espacoData").textContent = d.data ? `openAIP, ${new Date(d.data + "T12:00").toLocaleDateString("pt-PT")}` : "openAIP";
  $("linhaEspaco").classList.remove("hidden");
  encherEspacos(); desenharEspacos(); markFilters();
})();
