/* =============================================================================
   STAER Radar – cores das companhias aéreas ("liveries")
   Cada companhia é identificada pelos 3 primeiros caracteres do indicativo de
   chamada (código ICAO da companhia: TAP1234 -> TAP, RYR12AB -> RYR).
   As cores são uma aproximação do esquema de pintura de cada companhia
   (só cores e nome – sem logótipos).
     f = fuselagem   t = cauda (cor principal)   a = cor de destaque
     b = barriga (opcional)   e = motores (opcional, por omissão = a)
   ============================================================================= */
"use strict";

const LIVERIES = (() => {
  const L = {};
  const add = (codes, v) => codes.split(" ").forEach((c) => (L[c] = v));
  // ---- Portugal
  add("TAP", { n: "TAP Air Portugal", f: "#ffffff", t: "#e30613", a: "#00a651", e: "#ffffff" });
  add("RZO SAT", { n: "Azores Airlines / SATA", f: "#ffffff", t: "#00a3a1", a: "#6b3fa0" });
  add("HFY", { n: "Hi Fly", f: "#ffffff", t: "#1d3c6e", a: "#e2001a" });
  add("MMZ", { n: "euroAtlantic", f: "#ffffff", t: "#0b2a5b", a: "#c9a227" });
  add("WHT", { n: "White Airways", f: "#ffffff", t: "#b9c3cc", a: "#1e88c7" });
  add("PGA", { n: "Portugália", f: "#ffffff", t: "#e30613", a: "#00a651" });
  // ---- low cost
  add("RYR RUK MAY", { n: "Ryanair", f: "#ffffff", t: "#073590", a: "#f1c933", b: "#073590", e: "#073590" });
  add("EZY EJU EZS", { n: "easyJet", f: "#ffffff", t: "#ff6600", a: "#ff6600" });
  add("WZZ WMT WUK WAZ", { n: "Wizz Air", f: "#ffffff", t: "#c6007e", a: "#2a1f6e" });
  add("VLG", { n: "Vueling", f: "#ffffff", t: "#ffd200", a: "#4d4d4d", b: "#ffd200" });
  add("TRA TVF", { n: "Transavia", f: "#ffffff", t: "#00d66c", a: "#1b75bb" });
  add("VOE", { n: "Volotea", f: "#ffffff", t: "#df0d6c", a: "#1d1d1b" });
  add("EWG", { n: "Eurowings", f: "#ffffff", t: "#a1185f", a: "#f4a200" });
  add("NOZ NSZ NAX", { n: "Norwegian", f: "#ffffff", t: "#d81939", a: "#003253", b: "#d81939" });
  add("EXS", { n: "Jet2", f: "#ffffff", t: "#e4002b", a: "#ffffff", e: "#e4002b" });
  add("PGT", { n: "Pegasus", f: "#ffffff", t: "#fdc300", a: "#e3001b" });
  add("MAC ABY", { n: "Air Arabia", f: "#ffffff", t: "#e31837", a: "#8c8c8c" });
  add("LDM", { n: "Lauda", f: "#ffffff", t: "#d0021b", a: "#1d1d1b" });
  add("LVL", { n: "Level", f: "#ffffff", t: "#3a3a3a", a: "#e2001a" });
  // ---- Espanha
  add("IBE IBS ANE", { n: "Iberia", f: "#ffffff", t: "#d7192d", a: "#ffcc00", e: "#d7192d" });
  add("AEA", { n: "Air Europa", f: "#ffffff", t: "#1a2b6d", a: "#00a0df", e: "#1a2b6d" });
  add("IBB", { n: "Binter", f: "#ffffff", t: "#0067b1", a: "#9cc41d" });
  add("PUE", { n: "Plus Ultra", f: "#ffffff", t: "#0a3d62", a: "#c4122f" });
  add("WFL", { n: "World2fly", f: "#ffffff", t: "#002d72", a: "#ff6a13" });
  // ---- Europa
  add("DLH", { n: "Lufthansa", f: "#ffffff", t: "#05164d", a: "#ffad00", e: "#05164d" });
  add("BAW SHT", { n: "British Airways", f: "#ffffff", t: "#1b3f8b", a: "#e4002b", b: "#1b3f8b", e: "#c0c8d0" });
  add("KLM", { n: "KLM", f: "#00a1de", t: "#00a1de", a: "#003d7d", b: "#ffffff" });
  add("AFR", { n: "Air France", f: "#ffffff", t: "#002157", a: "#e4002b" });
  add("SWR", { n: "Swiss", f: "#ffffff", t: "#e2001a", a: "#ffffff", e: "#e2001a" });
  add("EDW", { n: "Edelweiss", f: "#ffffff", t: "#c8102e", a: "#ffd100" });
  add("BEL", { n: "Brussels Airlines", f: "#ffffff", t: "#002d72", a: "#e30613" });
  add("AUA", { n: "Austrian", f: "#ffffff", t: "#e30613", a: "#e30613" });
  add("EIN", { n: "Aer Lingus", f: "#ffffff", t: "#006272", a: "#77c043" });
  add("CFG", { n: "Condor", f: "#ffffff", t: "#fdb913", a: "#e5007d" });
  add("TOM TUI JAF TFL", { n: "TUI", f: "#ffffff", t: "#70cbf4", a: "#d40e14" });
  add("SAS", { n: "SAS", f: "#ffffff", t: "#000f5c", a: "#c8c8c8" });
  add("FIN", { n: "Finnair", f: "#ffffff", t: "#0b1560", a: "#0b1560" });
  add("ITY", { n: "ITA Airways", f: "#ffffff", t: "#003a70", a: "#00a8e0" });
  add("LOT", { n: "LOT", f: "#ffffff", t: "#11397e", a: "#11397e" });
  add("AEE", { n: "Aegean", f: "#ffffff", t: "#0f3f81", a: "#7ab6e6" });
  add("THY", { n: "Turkish Airlines", f: "#ffffff", t: "#c8102e", a: "#c8102e" });
  add("VKG", { n: "Sunclass", f: "#ffffff", t: "#004c97", a: "#ffc72c" });
  add("TVS", { n: "Smartwings", f: "#ffffff", t: "#003da5", a: "#ffcd00" });
  add("ELY", { n: "El Al", f: "#ffffff", t: "#002a6a", a: "#7a8ea8" });
  add("RAM", { n: "Royal Air Maroc", f: "#ffffff", t: "#c1272d", a: "#006233" });
  // ---- Médio Oriente / Américas
  add("UAE", { n: "Emirates", f: "#ffffff", t: "#d71921", a: "#00843d" });
  add("QTR", { n: "Qatar Airways", f: "#e8e8ea", t: "#5c0632", a: "#5c0632" });
  add("ETD", { n: "Etihad", f: "#f2e8d5", t: "#bd8b13", a: "#4b4b4b" });
  add("UAL", { n: "United", f: "#ffffff", t: "#002244", a: "#0033a0", b: "#0033a0" });
  add("DAL", { n: "Delta", f: "#ffffff", t: "#003366", a: "#c01933", b: "#003366" });
  add("AAL", { n: "American Airlines", f: "#d0d4d9", t: "#0078d2", a: "#c30019" });
  add("ACA", { n: "Air Canada", f: "#ffffff", t: "#1a1a1a", a: "#f01428", b: "#1a1a1a" });
  add("TSC", { n: "Air Transat", f: "#ffffff", t: "#00a3e0", a: "#f5a623" });
  add("AZU", { n: "Azul", f: "#ffffff", t: "#0033a0", a: "#00a1e4" });
  add("TAM LAN LPE", { n: "LATAM", f: "#ffffff", t: "#1b0088", a: "#e8114b", b: "#1b0088" });
  add("GLO", { n: "Gol", f: "#ffffff", t: "#ff6600", a: "#9e9e9e" });
  add("AVA", { n: "Avianca", f: "#ffffff", t: "#da291c", a: "#da291c" });
  // ---- carga e executiva
  add("FDX", { n: "FedEx", f: "#4d148c", t: "#4d148c", a: "#ff6600", b: "#ffffff", e: "#ffffff" });
  add("UPS", { n: "UPS", f: "#351c15", t: "#351c15", a: "#ffb500" });
  add("DHK BCS DHL", { n: "DHL", f: "#ffcc00", t: "#ffcc00", a: "#d40511" });
  add("CLX", { n: "Cargolux", f: "#ffffff", t: "#1d3f7a", a: "#e2001a" });
  add("NJE", { n: "NetJets", f: "#ffffff", t: "#1b2a41", a: "#8a96a3" });
  return L;
})();

// --- companhia a partir do voo (indicativo) ou, em último caso, do texto "airline"
function airlineCode(a) {
  const m = /^([A-Z]{3})\d/.exec(a.flight || "");
  return m ? m[1] : null;
}
const _hue = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
function liveryOf(a) {
  const code = airlineCode(a);
  if (code && LIVERIES[code]) return { code, known: true, ...LIVERIES[code] };
  if (code) {   // companhia sem cores conhecidas: cor gerada a partir do código (sempre a mesma)
    const h = _hue(code);
    return { code, known: false, n: a.airline || code, f: "#ffffff", t: `hsl(${h} 68% 46%)`, a: `hsl(${(h + 150) % 360} 60% 45%)` };
  }
  // aviação geral / privados (indicativo = matrícula)
  return { code: null, known: false, n: a.owner || "Aviação geral", f: "#ffffff", t: "#ff4fa3", a: "#b46cff" };
}

// --- tipo de avião (pelo código ICAO do tipo e pela categoria ADS-B)
function planeClass(a) {
  const t = (a.icao_type || "").toUpperCase(), c = a.category || "";
  if (c === "A7" || /^(EC\d|H1\d|H6\d|AS3|AS5|A1[0-9]{2}$|A13|A16|B06|B407|R22|R44|S76|AW1|EH10|NH90)/.test(t)) return "heli";
  if (/^(A38|B74|A34|A124|AN22|B52)/.test(t)) return "heavy";
  if (/^(A30|A310|A33|A35|B76|B77|B78|MD11|DC10|IL96|A3ST|BLCF|A400|C17|KC)/.test(t)) return "wide";
  if (/^(AT4|AT7|DH8|DHC|SF34|JS4|B190|D328|SB20|C295|CN35)/.test(t)) return "prop";
  if (/^(E1[79]|E29|E75|CRJ|E135|E145|RJ|F70|F100|BCS)/.test(t)) return "regional";
  if (/^(C1|C2|P28|PA|SR2|DA4|DA2|DA6|BE|TB|M20|PC12|C25|C5|C6|LJ|GLF|GL|CL3|CL6|FA|E55|E50|PC24|H25|ULAC|GLID|TBM|P46)/.test(t) || c === "A1" || c === "B1") return "small";
  if (c === "A5") return "heavy";
  return "narrow";
}
const CLASS_SIZE = { heavy: 38, wide: 34, narrow: 30, regional: 27, prop: 27, small: 23, heli: 26 };
const CLASS_NAME = { heavy: "quadrimotor de longo curso", wide: "fuselagem larga", narrow: "corredor único", regional: "jato regional",
  prop: "turbo-hélice", small: "avião ligeiro / executivo", heli: "helicóptero" };

// --- texto legível sobre uma cor
function isDark(col) {
  const m = /^#([0-9a-f]{6})$/i.exec(col || "");
  if (!m) return /hsl\(\d+ \d+% ([0-3]\d)%/.test(col || "");
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 150;
}

/* ---------------------------------------------------------------- vista de cima (mapa)
   Peças com classes para se poderem pintar sem recriar o ícone:
   .w = asas e estabilizadores   .fu = fuselagem   .en = motores   .tl = cauda vista de cima */
function planeTopSvg(cls) {
  if (cls === "heli") {
    return `<svg viewBox="0 0 24 24">
      <path class="w" d="M11.3 13h1.4v8.2h-1.4z"/><path class="w" d="M9.4 20.2h5.2v1.3H9.4z"/>
      <ellipse class="fu" cx="12" cy="9.5" rx="3.2" ry="4.6" stroke-width=".8"/>
      <circle class="en" cx="12" cy="9" r="9.6" fill="none" stroke-width="1" opacity=".55"/>
      <path class="tl" d="M2.6 8.4 21.4 9.6M12 0v18" stroke-width="1.1" fill="none"/></svg>`;
  }
  const four = cls === "heavy", prop = cls === "prop", small = cls === "small";
  const wings = small
    ? "M11 9.2 2.4 10.4v2l8.6-.2zM13 9.2l8.6 1.2v2l-8.6-.2z"
    : prop
      ? "M10.9 9.4 2 10.6v2.1l8.9-.7zM13.1 9.4l8.9 1.2v2.1l-8.9-.7z"
      : "M10.8 9 2.2 14.1v1.9l8.6-2.7zM13.2 9l8.6 5.1v1.9l-8.6-2.7z";
  const stab = "M10.9 18.3 7.7 20.5v1.4l3.2-.9zM13.1 18.3l3.2 2.2v1.4l-3.2-.9z";
  const eng = small ? "" : prop
    ? `<rect class="en" x="5.3" y="8.6" width="1.6" height="3.6" rx=".7"/><rect class="en" x="17.1" y="8.6" width="1.6" height="3.6" rx=".7"/>`
    : four
      ? `<rect class="en" x="5" y="12.3" width="1.4" height="3" rx=".6"/><rect class="en" x="7.9" y="10.8" width="1.4" height="3" rx=".6"/>
         <rect class="en" x="14.7" y="10.8" width="1.4" height="3" rx=".6"/><rect class="en" x="17.6" y="12.3" width="1.4" height="3" rx=".6"/>`
      : `<rect class="en" x="7" y="11.2" width="1.5" height="3.2" rx=".7"/><rect class="en" x="15.5" y="11.2" width="1.5" height="3.2" rx=".7"/>`;
  return `<svg viewBox="0 0 24 24">
    <path class="w" d="${wings}"/><path class="w" d="${stab}"/>${eng}
    <path class="fu" d="M12 1.2c.9 0 1.45.8 1.45 1.9V20.3c0 1-.6 1.7-1.45 1.7s-1.45-.7-1.45-1.7V3.1c0-1.1.55-1.9 1.45-1.9z" stroke-width=".55"/>
    <path class="tl" d="M11.55 16.2h.9v5.4h-.9z"/></svg>`;
}
// pinta o ícone: modo "companhia" (cores da pintura) ou "altitude" (cor pela altitude)
function paintTop(svg, a, mode) {
  const emerg = !!a.emergency;
  const liv = liveryOf(a), alt = altColor(a.alt, a.on_ground);
  // peças com fill="none" (rotor e pás do helicóptero) são pintadas no contorno
  const set = (sel, col, stroke) => svg.querySelectorAll(sel).forEach((p) => {
    if (p.getAttribute("fill") === "none") p.setAttribute("stroke", col);
    else { p.setAttribute("fill", col); if (stroke) p.setAttribute("stroke", stroke); }
  });
  if (emerg) { set(".w", "#ff2e4d"); set(".fu", "#ff2e4d", "#fff"); set(".en", "#ffffff"); set(".tl", "#ffffff"); return; }
  if (mode === "alt") { set(".w", alt); set(".fu", alt, "#fff"); set(".en", alt); set(".tl", "#ffffff"); return; }
  set(".w", liv.t); set(".fu", liv.f, "rgba(40,20,40,.45)"); set(".en", liv.e || liv.a); set(".tl", liv.t);
}

/* ---------------------------------------------------------------- vista de perfil (cartão) */
function planeSideSvg(a) {
  const liv = liveryOf(a), cls = planeClass(a);
  const id = "lv" + Math.random().toString(36).slice(2, 8);
  const body = "M55 40H240c26 0 46 10 52 20-6 12-24 20-48 20H78C56 80 38 66 18 48c8-6 22-8 37-8z";
  const fin = "M20 48 4 4h28l38 36z";
  const textCol = isDark(liv.f) ? "#ffffff" : (isDark(liv.t) || /hsl/.test(liv.t) ? liv.t : "#4a1838");
  const name = (liv.n || "").toUpperCase().slice(0, 22);
  let win = "";
  for (let x = 86; x <= 234; x += 7) win += `<circle cx="${x}" cy="53" r="2.1"/>`;
  const engines = cls === "small" || cls === "heli" ? "" : cls === "prop"
    ? `<rect x="138" y="58" width="36" height="13" rx="6" fill="${liv.e || liv.a}" stroke="rgba(0,0,0,.25)"/><ellipse cx="176" cy="64" rx="2" ry="15" fill="#555" opacity=".6"/>`
    : `${cls === "heavy" ? `<rect x="112" y="80" width="40" height="15" rx="7.5" fill="${liv.e || liv.a}" stroke="rgba(0,0,0,.25)"/>` : ""}
       <rect x="138" y="84" width="${cls === "wide" || cls === "heavy" ? 48 : 42}" height="${cls === "wide" || cls === "heavy" ? 18 : 15}" rx="8" fill="${liv.e || liv.a}" stroke="rgba(0,0,0,.25)"/>
       <rect x="138" y="86" width="5" height="${cls === "wide" || cls === "heavy" ? 14 : 11}" rx="2" fill="#2b2b33" opacity=".75"/>`;
  return `<svg class="side" viewBox="0 0 300 112" role="img" aria-label="Desenho do avião com as cores de ${esc(liv.n)}">
    <defs><clipPath id="${id}b"><path d="${body}"/></clipPath><clipPath id="${id}f"><path d="${fin}"/></clipPath>
      <linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".12"/></linearGradient></defs>
    <ellipse cx="150" cy="106" rx="120" ry="4" fill="#4a1838" opacity=".12"/>
    <path d="M34 47 6 54l4 4 38-4z" fill="#c9d0d8" stroke="rgba(0,0,0,.2)"/>
    <path d="${body}" fill="${liv.f}" stroke="rgba(40,20,40,.35)"/>
    <g clip-path="url(#${id}b)">
      ${liv.b ? `<rect x="0" y="70" width="300" height="20" fill="${liv.b}"/>` : ""}
      <rect x="0" y="61" width="300" height="3" fill="${liv.a}" opacity="${liv.a.toLowerCase() === liv.f.toLowerCase() ? 0 : 1}"/>
      <path d="M0 0h70L20 60H0z" fill="${liv.t}"/>
      <path d="${body}" fill="url(#${id}g)"/>
    </g>
    <path d="${fin}" fill="${liv.t}" stroke="rgba(40,20,40,.35)"/>
    <g clip-path="url(#${id}f)"><path d="M0 26 80 14v7L0 33z" fill="${liv.a}"/></g>
    <g fill="#2b3a55" opacity=".8">${win}</g>
    <path d="M262 50 281 55l-2 4-19-2z" fill="#2b3a55"/>
    <text x="165" y="70" text-anchor="middle" font-family="Fredoka, Nunito, sans-serif" font-weight="700" font-size="11" fill="${textCol}" letter-spacing="1">${esc(name)}</text>
    ${cls === "heli" ? "" : `<path d="M116 70h70l-34 32h-14z" fill="#c9d0d8" stroke="rgba(0,0,0,.22)"/>`}
    ${engines}
    ${cls === "heli" ? `<path d="M60 22h220" stroke="#555" stroke-width="3" stroke-linecap="round"/><path d="M168 22v18" stroke="#555" stroke-width="4"/>` : ""}
  </svg>`;
}
