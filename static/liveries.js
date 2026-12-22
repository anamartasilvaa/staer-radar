/* =============================================================================
   STAER Radar – cores das companhias aéreas ("liveries")
   Cada companhia é identificada pelos 3 primeiros caracteres do indicativo de
   chamada (código ICAO da companhia: TAP1234 -> TAP, RYR12AB -> RYR).
   As cores são uma aproximação do esquema de pintura de cada companhia. Servem para o
   mapa, a lista, o desenho e os modelos 3D sem pintura verdadeira (ver pinturas.js).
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
  add("LDM LDA", { n: "Lauda", f: "#ffffff", t: "#d0021b", a: "#1d1d1b" });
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
  add("KLM", { n: "KLM", f: "#00a1de", t: "#ffffff", a: "#00a1de", b: "#ffffff", e: "#ffffff" });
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
  add("ITY", { n: "ITA Airways", f: "#1166b5", t: "#1166b5", a: "#ffffff" });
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
  add("FDX", { n: "FedEx", f: "#ffffff", t: "#4d148c", a: "#ff6600", e: "#ffffff" });
  add("UPS", { n: "UPS", f: "#ffffff", t: "#351c15", a: "#ffb500" });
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
    return { code, known: false, n: a.airline || code, f: "#ffffff", t: `hsl(${h}, 68%, 46%)`, a: `hsl(${(h + 150) % 360}, 60%, 45%)` };
  }
  // aviação geral / privados (indicativo = matrícula)
  return { code: null, known: false, n: a.owner || "Aviação geral", f: "#ffffff", t: "#ff4fa3", a: "#b46cff" };
}

// --- tipo de avião (pelo código ICAO do tipo e pela categoria ADS-B)
// códigos ICAO de helicópteros (lista exata: com prefixos, planadores como o AS31 passavam por helicópteros)
const HELIS = new Set(("A002 A109 A119 A129 A139 A149 A169 A189 ALO2 ALO3 AS32 AS3B AS50 AS55 AS65 B06 B06T B105 B150 B212 B214 B222 B230 B407 B412 B427 B429 B430 B47G B47J B505 BK17 BSTP CDUS " +
  "EC20 EC25 EC30 EC35 EC45 EC55 EC75 EH10 EN28 EN48 EXPL EXEJ G2CA GAZL H1 H12T H160 H2 H269 H43A H46 H47 H500 H53 H53S H60 H64 HUCO KA26 KA27 KA32 KA50 KA52 KA62 KMAX LAMA LYNX MD52 MD60 MI2 MI8 MI24 MI26 MI28 MI38 " +
  "NH90 OH1 PUMA R22 R44 R66 RVAL S274 S330 S51 S55P S55T S58P S58T S61 S61R S62 S64 S65 S76 S92 SCOR SUCO TIGR UH1 UH1Y UH12 V500 W3 WASP WZ10").split(" "));
function planeClass(a) {
  const t = (a.icao_type || "").toUpperCase(), c = a.category || "";
  if (HELIS.has(t) || (!t && c === "A7")) return "heli";
  if (/^(A38|B74|A34|A124|AN22|B52)/.test(t)) return "heavy";
  if (/^(A30|A310|A33|A35|B76|B77|B78|MD11|DC10|IL96|A3ST|BLCF|A400|C17|KC)/.test(t)) return "wide";
  if (/^(AT4|AT7|DH8|DHC|SF34|JS4|B190|D328|SB20|C295|CN35)/.test(t)) return "prop";
  if (/^(E1[79]|E29|E75|CRJ|E135|E145|RJ|F70|F100|BCS)/.test(t)) return "regional";
  if (/^(C1|C2|P28|PA|SR2|DA4|DA2|DA6|BE|TB|M20|PC12|C25|C5|C6|LJ|GLF|GL|CL3|CL6|FA|E55|E50|PC24|H25|ULAC|GLID|TBM|P46)/.test(t) || c === "A1" || c === "B1") return "small";
  if (c === "A5") return "wide";      // sem o tipo, "pesado" costuma ser um bimotor de fuselagem larga
  return "narrow";
}
const CLASS_SIZE = { heavy: 50, wide: 46, narrow: 40, regional: 36, prop: 36, small: 31, heli: 35 };
const CLASS_NAME = { heavy: "quadrimotor de longo curso", wide: "fuselagem larga", narrow: "corredor único", regional: "jato regional",
  prop: "turbo-hélice", small: "avioneta / avião executivo", heli: "helicóptero" };

// --- texto legível sobre uma cor
function isDark(col) {
  const m = /^#([0-9a-f]{6})$/i.exec(col || "");
  if (!m) return /hsl\(\d+ \d+% ([0-3]\d)%/.test(col || "");
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 150;
}

/* ---------------------------------------------------------------- vista de cima (mapa)
   Cada ícone é desenhado duas vezes: por baixo (.ol) com um traço grosso escuro, que faz o
   contorno da silhueta toda, e por cima (.ft) com as cores. Classes das peças pintadas:
   .w = asas e estabilizadores   .fu = fuselagem   .en = motores   .tl = cauda */
const TOP_FUS = "M16 1.2c1.3 0 2.1 1.7 2.1 4V25.4c0 2.6-.9 5-2.1 5.4-1.2-.4-2.1-2.8-2.1-5.4V5.2c0-2.3.8-4 2.1-4z";
const TOP_STAB = "M14.3 24.2 9.4 27.9v1.9l5.4-1.5zM17.7 24.2l4.9 3.7v1.9l-5.4-1.5z";
const rr = (x, y, w, h) => `<rect class="en" x="${x}" y="${y}" width="${w}" height="${h}" rx="${w / 2}"/>`;
const pair = (x, y, w, h) => rr(x, y, w, h) + rr(32 - x - w, y, w, h);
function topParts(cls) {
  if (cls === "heli") return `<path class="w" d="M15 17h2v12h-2zM12 27.4h8v1.8h-8z"/><ellipse class="fu" cx="16" cy="13" rx="4.3" ry="6.6"/>
    <path class="w" d="M4.2 2.6 16 12.4 27.8 2.6l1.4 1.5L17.6 14l11.6 9.9-1.4 1.5L16 15.6 4.2 25.4l-1.4-1.5L14.4 14 2.8 4.1z"/>`;
  if (cls === "small") return `<path class="w" d="M14.6 10.2 1.8 11.4v3.5l12.8.9zM17.4 10.2l12.8 1.2v3.5l-12.8.9z"/><path class="w" d="M15 24.6l-5 1v2.2l5 .5zM17 24.6l5 1v2.2l-5 .5z"/>
    <path class="fu" d="M16 4c1.4 0 2 1.4 2 3.4l-.5 11-.8 9.6c-.1.9-1.3.9-1.4 0l-.8-9.6-.5-11C14 5.4 14.6 4 16 4z"/><rect class="en" x="11.8" y="3" width="8.4" height="1.2" rx=".6"/>`;
  if (cls === "prop") return `${pair(8, 9.4, 2.2, 6)}<path class="w" d="M14.4 11.6 1.6 12.9v2.5l12.8.5zM17.6 11.6l12.8 1.3v2.5l-12.8.5z"/><path class="w" d="${TOP_STAB}"/><path class="fu" d="${TOP_FUS}"/><path class="tl" d="M15.4 23.4h1.2v6h-1.2z"/>`;
  const eng = cls === "heavy" ? pair(5.4, 15.4, 2, 4.2) + pair(9.4, 12.2, 2, 4.2) : cls === "regional" ? pair(11.5, 20, 2, 4.6) : pair(8.5, 12.6, cls === "wide" ? 2.6 : 2.2, 4.8);
  return `${eng}<path class="w" d="M14.2 11 1.4 20.2v2.4l12.8-4.2zM17.8 11l12.8 9.2v2.4l-12.8-4.2z"/><path class="w" d="${TOP_STAB}"/><path class="fu" d="${TOP_FUS}"/><path class="tl" d="M15.4 23h1.2v6.6h-1.2z"/>`;
}
function planeTopSvg(cls) {
  const p = topParts(cls);
  return `<svg viewBox="-1.5 -1.5 35 35"><g class="ol">${p}</g><g class="ft">${p}</g></svg>`;
}
// cores do ícone: "vivo" (amarelo, o mais visível), "liv" (pintura da companhia) ou "alt" (altitude)
const VIVO = "#ffc400", VIVO_SEL = "#ff1f7d", VIVO_GND = "#9aa3b2";
function paintTop(svg, a, mode, sel) {
  const set = (c, col) => svg.querySelectorAll(".ft " + c).forEach((p) => p.setAttribute("fill", col));
  const all = (col, tail = col) => { set(".w", col); set(".fu", col); set(".en", col); set(".tl", tail); };
  if (a.emergency) return all("#ff1f3d", "#ffffff");
  if (sel) return all(VIVO_SEL);
  if (mode === "alt") return all(altColor(a.alt, a.on_ground));
  if (mode === "liv") { const l = liveryOf(a); set(".w", l.t); set(".fu", l.f); set(".en", l.e || l.a); set(".tl", l.t); return; }
  all(a.on_ground ? VIVO_GND : VIVO);
}

/* ---------------------------------------------------------------- vista de perfil (cartão) */
function planeSideSvg(a) {
  const liv = liveryOf(a), cls = planeClass(a);
  if (cls === "heli") return `<svg class="side" viewBox="0 0 300 112" role="img" aria-label="Desenho de um helicóptero">
    <ellipse cx="170" cy="106" rx="90" ry="4" fill="#4a1838" opacity=".12"/>
    <path d="M128 46 22 40l-2 6 112 18z" fill="${liv.f}" stroke="rgba(40,20,40,.35)"/><path d="M30 42 14 16h12l20 26zM20 46l-6 16h8l12-14z" fill="${liv.t}" stroke="rgba(40,20,40,.35)"/>
    <circle cx="20" cy="38" r="13" fill="none" stroke="#555" stroke-width="2" opacity=".5"/>
    <path d="M122 44c6-12 22-16 50-16 34 0 62 18 70 38 3 10-8 18-28 18h-62c-18 0-32-12-34-24z" fill="${liv.f}" stroke="rgba(40,20,40,.35)"/>
    <path d="M124 60c20 5 90 6 118 6-1 4-2 6-5 8H136c-6-4-10-9-12-14z" fill="${liv.a}"/>
    <path d="M196 34c20 4 36 16 42 29h-34c-5 0-8-3-8-8zM160 36h28v20h-28z" fill="#2b3a55" opacity=".85"/>
    <path d="M168 18h10v12h-10z" fill="#555"/><path d="M60 17h226" stroke="#555" stroke-width="4" stroke-linecap="round"/>
    <path d="M150 84v12M210 84v12M130 97h108c6 0 8-3 9-6" fill="none" stroke="#555" stroke-width="3.5" stroke-linecap="round"/></svg>`;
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
    <text x="165" y="70" text-anchor="middle" font-family="Bricolage, Figtree, sans-serif" font-weight="700" font-size="11" fill="${textCol}" letter-spacing="1">${esc(name)}</text>
    ${cls === "heli" ? "" : `<path d="M116 70h70l-34 32h-14z" fill="#c9d0d8" stroke="rgba(0,0,0,.22)"/>`}
    ${engines}
    ${cls === "heli" ? `<path d="M60 22h220" stroke="#555" stroke-width="3" stroke-linecap="round"/><path d="M168 22v18" stroke="#555" stroke-width="4"/>` : ""}
  </svg>`;
}
