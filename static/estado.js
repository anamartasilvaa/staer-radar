/* =============================================================================
   STAER Radar – estado do site: porque é que (não) aparecem aviões?
   Mostra sempre: a fonte dos dados, se o servidor responde, a hora dos últimos dados
   e os filtros ligados. Com o mapa vazio, diz a causa e o que fazer.
   Usa variáveis globais do app.js e do mundo.js.
   ============================================================================= */
const E = { d: null, falhas: 0, causa: null, desde: 0, html: {} };
const hora = (ts, seg = true) => ts ? new Date(ts * 1000).toLocaleTimeString("pt-PT", seg ? {} : { hour: "2-digit", minute: "2-digit" }) : null;
const nomeLocal = () => "Antena local";
const NO_PC = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);

/* ------------------------------------------------------------ filtros ligados, por palavras */
function filtrosAtivos() {
  const v = (id) => $(id).value.trim(), out = [];
  const tipo = { comercial: "só aviões", small: "só avionetas", heli: "só helicópteros" }[$("fType").value];
  if (tipo) out.push(tipo);
  if (v("fQ")) out.push(`pesquisa “${v("fQ")}”`);
  if (v("fOrig")) out.push("origem " + v("fOrig").toUpperCase());
  if (v("fDest")) out.push("destino " + v("fDest").toUpperCase());
  const a = +$("fAltMin").value, b = +$("fAltMax").value;
  if (a > 0 || b < 45000) out.push(`altitude ${nf(a)} – ${nf(b)} pés`);
  if (+$("fRadius").value) out.push(`até ${$("fRadius").value} km do radar`);
  if (v("fEspaco")) out.push("dentro de " + (window.espacoTexto?.() || "um espaço aéreo"));
  if (v("fCountry")) out.push("país " + v("fCountry"));
  if ($("fGround").checked) out.push("sem aviões no solo");
  if ($("fEmerg").checked) out.push("só emergências");
  return out;
}

/* ------------------------------------------------------------ a fonte está a responder? */
function estadoFonte(d) {
  if (d.source === "rede") {
    const p = d.provider || {}, m = p.mundo || {};
    if (d.longe) return { ts: m.lido, ligar: !m.aeronaves && !m.erro, falhou: !m.aeronaves && !!m.erro };
    // uma falha isolada não conta: só se não chegarem dados há mais de 30 s
    return { ts: p.ultimo, ligar: !p.provider && !p.erro, falhou: !!p.erro && !(p.ultimo && d.now - p.ultimo < 30) };
  }
  const c = d.coletor;
  if (!c) return { ts: null };                       // o coletor corre à parte: não se sabe
  return { ts: c.last_ok, ligar: !c.last_ok && !c.erro, falhou: c.last_ok ? d.now - c.last_ok > 30 : !!c.erro };
}

/* ------------------------------------------------------------ porque é que o mapa está vazio? */
function avioesNoMapa() {
  if (in3D()) return [...S.ac.values()].filter((a) => a.lat != null).length;
  if (S.src === "rede") return Math.max(0, W.n);
  const b = map.getBounds();
  return [...S.ac.values()].filter((a) => a.lat != null && b.contains([a.lat, a.lon])).length;
}
function causaVazio() {
  if (E.falhas >= 2 || (E.falhas && !E.d)) return "servidor";
  const d = E.d;
  if (!d || d.source !== S.src || avioesNoMapa() > 0) return null;
  const f = estadoFonte(d);
  if (!d.total_pos) return f.falhou ? "fonte" : f.ligar ? "ligar" : d.source === "prof" && d.total ? "semposicao" : "zona";
  const passam = d.longe ? d.count : d.aircraft.filter((a) => a.lat != null).length;
  if (!passam) return filtrosAtivos().length ? "filtros" : null;
  return "fora";
}

const ACOES = {
  limpar: ["filter-x", "Limpar filtros", () => $("btnClear").click()],
  rede: ["globe", "Ver a Rede mundial", () => setSrc("rede")],
  local: ["", "", () => setSrc("prof")],
  casa: ["locate-fixed", "Ir para onde há aviões", () => $("btnHome").click()],
  afastar: ["minus", "Afastar o mapa", () => map.setView(...VISTA_MUNDO)],
  tentar: ["refresh-cw", "Tentar agora", () => refresh()],
};
function textoAviso(causa) {
  const d = E.d, ts = d && hora(estadoFonte(d).ts), local = S.src === "prof";
  switch (causa) {
    case "servidor": return ["plug-zap", "O servidor está desligado",
      (NO_PC ? `Para o ligar: abrir o <b>iniciar_staer.bat</b> no PC e deixar a janela preta aberta. Esta página volta a ligar-se sozinha.`
        : "Pode estar a arrancar, o que pode demorar um minuto. Se continuar assim, convém recarregar a página.")
      + (S.ac.size ? ` Os aviões no mapa estão parados${ts ? " desde as " + ts : ""}.` : ""), ["tentar"]];
    case "fonte": return local
      ? ["radio-tower", "A antena não responde", `O servidor está ligado, mas não recebe dados da antena${ts ? " desde as " + ts : ""}. Não é por causa dos filtros. Pode ser da internet ou uma falha passageira.`, ["rede"]]
      : ["globe", "A Rede mundial não responde", "O serviço que dá os aviões falhou agora. Costuma voltar em poucos minutos. Também é possível mudar de fonte.", ["local"]];
    case "ligar": return ["loader", "A ligar à fonte dos aviões…", "Costuma demorar poucos segundos.", []];
    case "filtros": {
      const n = d.total_pos, l = filtrosAtivos();
      return ["filter-x", `${n === 1 ? "Há 1 avião, mas os filtros escondem-no" : `Há ${nf(n)} aviões, mas os filtros escondem-nos todos`}`,
        `${l.length === 1 ? "Filtro ligado" : l.length + " filtros ligados"}: <b>${esc(l.join(" · "))}</b>`, ["limpar"]];
    }
    case "semposicao": return ["map-pin", "Nenhum avião com posição agora",
      `A antena ouve ${nf(d.total)} ${d.total === 1 ? "avião, mas ele não diz" : "aviões, mas nenhum diz"} onde está, por isso não aparece no mapa.`, ["rede"]];
    case "fora": return ["compass", "Não há aviões nesta parte do mapa", local ? "Estão fora da zona visível." : "Arrastar ou afastar o mapa mostra mais.", [local ? "casa" : "afastar"]];
    case "zona": return local
      ? ["moon-star", "Sem aviões ao alcance da antena", "Está tudo a funcionar. É normal, sobretudo de noite.", ["rede"]]
      : ["moon-star", "Sem aviões nesta zona", "Está tudo a funcionar, mas ninguém está a voar aqui agora.", ["afastar"]];
  }
}

/* ------------------------------------------------------------ mostrar */
function pintar(id, html, cls) {                    // só mexe na página quando muda alguma coisa
  if (E.html[id] !== html) { E.html[id] = html; $(id).innerHTML = html; }
  if (cls != null) $(id).className = cls;
}
function mostrarEstado() {
  const d = E.d && E.d.source === S.src ? E.d : null, off = E.falhas > 0, f = d ? estadoFonte(d) : {};

  // servidor (cabeçalho)
  document.querySelectorAll(".pulse-dot").forEach((p) => p.classList.toggle("off", off));
  pintar("stServer", off ? "Servidor desligado" : E.d ? "Servidor ligado" : "A ligar…");
  $("stTime").classList.toggle("off", off);

  // fonte (botões por cima do mapa)
  const b = document.querySelector('#srcSwitch [data-src="prof"]'), nome = ic("radio-tower") + `<span>${nomeLocal()}</span>`;
  if (E.html.fonte !== nome) {
    E.html.fonte = nome; b.innerHTML = nome;
    b.title = "Dados do recetor local (antena dump1090)";
    markSrc();
  }

  // fonte + hora dos últimos dados
  const ts = hora(f.ts, !(d && d.longe));
  let sinal, txt;
  if (S.replay) sinal = ic("history"), txt = `A ver uma gravação · ${nomeLocal()}`;
  else if (off) sinal = ic("plug-zap"), txt = `Servidor desligado${ts ? " · últimos dados às " + ts : ""}`;
  else if (!d) sinal = ic("loader"), txt = "A ligar…";
  else if (f.falhou) sinal = ic("triangle-alert"), txt = `${S.src === "rede" ? "Rede mundial" : nomeLocal()} sem resposta${ts ? " · últimos dados às " + ts : ""}`;
  else if (f.ligar) sinal = ic("loader"), txt = "A ligar à fonte dos aviões…";
  else if (d.longe) sinal = ic("globe"), txt = `${nf(d.provider.mundo.aeronaves)} aviões no mundo · ${innerWidth < 640 ? "" : "posições estimadas · "}lido às ${ts}`;
  else sinal = `<i class="vivo"></i>`, txt = `${S.src === "rede" ? "Rede mundial ao vivo" : "Antena local"}${ts ? " · atualizado às " + ts : ""}`;
  pintar("srcInfo", `${sinal}<span>${esc(txt)}</span>`, "src-info" + (!S.replay && (off || f.falhou) ? " mau" : ""));

  // causa do mapa vazio: algumas só contam se durarem (enquanto os dados chegam, o mapa está vazio por instantes)
  let c = S.replay ? null : causaVazio();
  if (c !== E.causa) { E.causa = c; E.desde = Date.now(); }
  if (["fora", "zona", "ligar", "semposicao"].includes(c) && Date.now() - E.desde < 2500) c = null;
  const filtros = filtrosAtivos();
  if (c) {
    const [icone, tit, corpo, acoes] = textoAviso(c);
    pintar("aviso", `<span class="ic">${ic(icone)}</span><div><b class="tit">${tit}</b><p>${corpo}</p>${acoes.map((a) =>
      `<button data-acao="${a}">${ic(ACOES[a][0] || "radio-tower")}${ACOES[a][1] || "Ver a Antena local"}</button>`).join("")}</div>`, "aviso " + c);
  } else pintar("aviso", "", "aviso hidden");


  // barra dos filtros ligados (se o aviso já fala deles, não se repete)
  if (filtros.length && c !== "filtros" && !S.replay) {
    pintar("filterBar", `<span class="tx"><b>${filtros.length === 1 ? "1 filtro ligado" : filtros.length + " filtros ligados"}</b> ${esc(filtros.join(" · "))}</span><button data-acao="limpar">${ic("filter-x")}Limpar</button>`, "filter-bar");
  } else pintar("filterBar", "", "filter-bar hidden");
  pintar("stDe", filtros.length && d ? `de ${nf(d.total_pos)}` : "");

  // lista vazia: a mesma explicação
  const li = document.querySelector("#acList .vazio");
  if (li) { const t = c ? textoAviso(c)[1] : off || !d ? "A ligar…" : "Nenhum avião para mostrar"; if (li.textContent !== t) li.textContent = t; }
}

function initEstado() {
  $("avisos").addEventListener("click", (e) => { const b = e.target.closest("[data-acao]"); if (b) ACOES[b.dataset.acao][2](); });
  L.DomEvent.disableClickPropagation($("avisos"));
  setInterval(mostrarEstado, 1000);
  mostrarEstado();
}
function chegaramDados(d) { E.d = d; E.falhas = 0; mostrarEstado(); }
function falhouPedido() { E.falhas++; mostrarEstado(); }
