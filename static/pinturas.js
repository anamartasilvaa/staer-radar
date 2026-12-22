/* =============================================================================
   STAER Radar – pinturas verdadeiras das companhias, por modelo 3D
   Desenhadas pela comunidade do FlightGear e publicadas com licença GPLv2.
   Origem e autores: static/pinturas/CREDITOS.txt. Os logótipos pertencem às companhias.
   a320n: [motor, ponta de asa curva (1) ou direita (0), textura do motor]
   ============================================================================= */
export const PINTURAS = {
  a320n: {
    TAP: ["leap", 1, "branco-leap"],
    EZY: ["cfm", 0, "EZY-motor"],
    DLH: ["pw", 1, "branco-pw"],
    BAW: ["iae", 0, "BAW-motor"],
    IBE: ["leap", 1, "IBE-motor"],
    IBS: ["cfm", 0, "IBS-motor"],
    SAS: ["leap", 1, "SAS-motor"],
    PGT: ["leap", 1, "PGT-motor"],
    AAL: ["cfm", 0, "AAL-motor"],
    ACA: ["cfm", 0, "ACA-motor"],
    AFR: ["cfm", 0, "AFR-motor"],
    AVA: ["cfm", 0, "AVA-motor"],
    CFG: ["cfm", 1, "CFG-motor"],
    CSA: ["cfm", 0, "CSA-motor"],
    CTN: ["cfm", 0, "CTN-motor"],
    DAL: ["cfm", 0, "DAL-motor"],
    EDW: ["cfm", 0, "branco-cfm"],
    EIN: ["cfm", 0, "EIN-motor"],
    ENT: ["cfm", 0, "branco-cfm"],
    EWG: ["cfm", 0, "EWG-motor"],
    FIN: ["cfm", 0, "branco-cfm"],
    TAM: ["cfm", 0, "branco-cfm"],
    ASL: ["iae", 0, "ASL-motor"],
    THY: ["iae", 0, "branco-iae"],
    WZZ: ["iae", 1, "WZZ-motor"],
    LDA: ["iae", 0, "LDA-motor"],
    SWR: ["pw", 1, "branco-pw"],
    KZR: ["pw", 1, "branco-pw"],
    IGO: ["pw", 1, "IGO-motor"],
    JBU: ["iae", 0, "JBU-motor"],
    NKS: ["pw", 1, "NKS-motor"],
    VOI: ["pw", 1, "VOI-motor"],
    SBI: ["cfm", 0, "SBI-motor"],
    CCA: ["iae", 1, "CCA-motor"],
    CES: ["leap", 1, "branco-leap"],
    ART: ["iae", 0, "branco-iae"],
    ANA: ["pw", 1, "ANA-motor"],
    JST: ["iae", 0, "JST-motor"],
    AUA: ["cfm", 0, "branco-cfm"],
    QTR: ["iae", 0, "QTR-motor"],
  },
  a320: "VLG AEE WHT",
  b738: "RYR KLM THY AAL DAL UAL EXS ASA CMP MSR QFA KAL GIA NOS AJA",
  a333: "TAP AEA KLM SWR DLH THY DAL AAL TSC EDW VIR QTR ETD AFR AZU CPA CSN CCA CES KAL MSR SVA SIA THA GIA HAL FIN MEA DAH HVN",
  b773: "AFR UAE QTR KLM BAW AAL THY SIA ETD SVA EVA JAL ANA",
  b789: "ACA BAW ETD HVN JAL KLM UAL VIR QFA ANZ",
  b744: "DLH KAL CCA GTI ELY SVA",
  a380: "UAE DLH ETD BAW SIA QFA",
  e190: "KLM LOT DLH HOP AEA AZU FIN DLA KZR JBU",
};
// companhias do mesmo grupo que voam com a mesma pintura
export const MESMA = {RUK: "RYR", "MAY": "RYR", "EJU": "EZY", "EZS": "EZY", "WMT": "WZZ", "WUK": "WZZ", "WAZ": "WZZ", "LDM": "LDA", "SHT": "BAW", "CFE": "BAW", "ANE": "IBE", "LAN": "TAM", "LPE": "TAM", "KLC": "KLM", "CLH": "DLH", "EWE": "EWG", "CAI": "PGT"};

/* pintura da companhia "code" para o modelo "name" (null = não há, o modelo é pintado com as cores da companhia) */
export function pintura(name, code) {
  const c = MESMA[code] || code, base = `/static/pinturas/${name}/`;
  if (name === "a320n") { const p = PINTURAS.a320n[c]; return p ? { fus: `${base}${c}.webp`, mot: `${base}${p[2]}.webp`, motor: p[0], curva: !!p[1] } : null; }
  return c && ` ${PINTURAS[name] || ""} `.includes(` ${c} `) ? { fus: `${base}${c}.webp` } : null;
}
