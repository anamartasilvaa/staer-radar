/* =============================================================================
   STAER Radar – vista do céu: olhar para cima a partir da antena, ou do sítio onde estás.
   Cada avião aparece na direção (azimute) e na altura acima do horizonte (elevação) verdadeiras.

   Na vista da antena juntam-se duas fontes reais: a antena local e a rede mundial. Os aviões que
   a rede conhece e a antena não ouve ficam a cinzento. Só os mais importantes têm nome; os outros
   mostram-no ao passar o rato ou ao tocar. O relevo e a zona sem receção vêm de
   static/ceu_antena.json (gerar_ceu.py, com as posições gravadas pela antena).

   A localização de quem vê é pedida ao browser só quando se carrega no botão. Não é guardada; ao
   servidor vai arredondada a 0,1 graus (cerca de 10 km), para pedir os aviões dessa zona.
   Usa variáveis globais do app.js, do liveries.js e do mundo.js.
   ============================================================================= */
(() => {
  const LER_MS = 5000, REDE_MS = 10000, ALCANCE_KM = 250, POR_CIMA = 60;       // POR_CIMA: graus a partir dos quais é "por cima de ti"
  const K_RADIO = 4 / 3, K_LUZ = 7 / 6;                       // refração normal: ondas de rádio e luz
  const PONTOS = ["norte", "nordeste", "leste", "sudeste", "sul", "sudoeste", "oeste", "noroeste"];
  const C = { modo: "antena", ac: new Map(), antena: null, eu: null, sel: null, rasto: [], perdas: [], az: 90, el: 0, fov: 85, sobre: null, mexeu: false,
    aberto: false, suja: true, fundo: null, hits: [], n: 0, falhas: 0, antenaOk: true, redeOk: true, pronta: false };
  const grau = (g) => nf(Math.max(0, Math.round(g))) + "°";
  const ponto = (az) => PONTOS[Math.round((((az % 360) + 360) % 360) / 45) % 8];
  // a altura no céu dita por palavras
  const altura = (el) => (el < 5 ? "mesmo junto ao horizonte" : el < 20 ? "baixo no céu" : el < 45 ? "a meia altura" : el < POR_CIMA ? "alto no céu" : "quase por cima da cabeça");
  const nome = (a) => a.flight || a.registration || a.hex.toUpperCase();

  /* ------------------------------------------------------------ geometria */
  function azimute(la1, lo1, la2, lo2) {
    const p1 = rad(la1), p2 = rad(la2), dl = rad(lo2 - lo1);
    return (deg(Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl))) + 360) % 360;
  }
  const alturaGraus = (alt, km, obs) => deg(Math.atan2(alt - obs.alt - km * km / (2 * R_KM * obs.k) * 1000, km * 1000));
  // onde está um ponto (lat, lon, altitude em metros) no céu de quem observa
  function noCeu(lat, lon, alt, obs) {
    const km = Math.max(0.01, distKm(obs.lat, obs.lon, lat, lon));
    return { km, az: azimute(obs.lat, obs.lon, lat, lon), el: alturaGraus(alt, km, obs), reta: Math.hypot(km, (alt - obs.alt) / 1000) };
  }
  // entre leituras o avião segue o rumo e a velocidade que transmitiu, como no mapa (15 s no máximo)
  function posicao(a, t = performance.now()) {
    const s = Math.min(15, Math.max(0, (t - a._t) / 1000));
    if (!(a.gs > 30) || a.track == null) return { lat: a.lat, lon: a.lon, alt: a.alt * 0.3048 };
    const [lat, lon] = destPoint(a.lat, a.lon, a.track, a.gs * 1.852 / 3600 * s);
    return { lat, lon, alt: (a.alt + (a.vrate || 0) / 60 * s) * 0.3048 };
  }
  const obs = () => (C.modo === "eu" ? C.eu : C.antena);
  const relevoEm = (o, az) => (o.relevo ? o.relevo[Math.round(((az % 360) + 360) % 360 / 360 * o.relevo.length) % o.relevo.length] : 0);
  function sombraEm(az) {
    const s = C.modo === "antena" && C.antena?.sombra;
    return s ? s.graus[Math.floor((((az % 360) + 360) % 360) / s.setor) % s.graus.length] : null;
  }
  // posição do Sol (a mesma aproximação da camada dia/noite)
  function sol(o) {
    const n = Date.now() / 86400000 + 2440587.5 - 2451545, g = rad((357.528 + 0.9856003 * n) % 360);
    const l = rad((280.46 + 0.9856474 * n) % 360 + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)), eps = rad(23.439);
    const dec = Math.asin(Math.sin(eps) * Math.sin(l)), ra = Math.atan2(Math.cos(eps) * Math.sin(l), Math.cos(l));
    const h = rad(((18.697374558 + 24.06570982441908 * n) % 24) * 15 + o.lon) - ra, f = rad(o.lat);
    const el = Math.asin(Math.sin(f) * Math.sin(dec) + Math.cos(f) * Math.cos(dec) * Math.cos(h));
    const az = Math.atan2(-Math.cos(dec) * Math.sin(h), Math.sin(dec) * Math.cos(f) - Math.cos(dec) * Math.cos(h) * Math.sin(f));
    return { az: (deg(az) + 360) % 360, el: deg(el) };
  }

  /* ------------------------------------------------------------ projeção (estereográfica: serve para o horizonte e para o céu todo) */
  let cv, g, W0 = 0, H0 = 0, P = null;
  // a olhar em frente, o horizonte é uma linha direita em baixo; a olhar para cima, o centro da vista vai para o meio
  const centroY = () => H0 / 2 + (H0 / 2 - Math.max(125, H0 * 0.22)) * Math.max(0, 1 - Math.max(0, C.el) / 40);
  const vet = (az, el) => { const a = rad(az), e = rad(el), c = Math.cos(e); return [Math.sin(a) * c, Math.cos(a) * c, Math.sin(e)]; };
  function camara() {
    const a = rad(C.az), e = rad(C.el);
    P = { y: centroY(), c: vet(C.az, C.el), r: [Math.cos(a), -Math.sin(a), 0], u: [-Math.sin(a) * Math.sin(e), -Math.cos(a) * Math.sin(e), Math.cos(e)],
      s: Math.min(W0, H0) / 2 / (2 * Math.tan(rad(C.fov) / 4)) };
  }
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function proj(az, el) {
    const v = vet(az, el), f = dot(v, P.c);
    if (f < -0.75) return null;
    const k = 2 / (1 + f) * P.s;
    return [W0 / 2 + k * dot(v, P.r), P.y - k * dot(v, P.u)];
  }
  function inversa(x, y) {
    const a = (x - W0 / 2) / (2 * P.s), b = (P.y - y) / (2 * P.s), q = a * a + b * b, d = 1 + q;
    const v = [0, 1, 2].map((i) => (2 * a * P.r[i] + 2 * b * P.u[i] + (1 - q) * P.c[i]) / d);
    return { az: (deg(Math.atan2(v[0], v[1])) + 360) % 360, el: deg(Math.asin(Math.max(-1, Math.min(1, v[2])))) };
  }

  /* ------------------------------------------------------------ céu e chão */
  const CORES = [            // altura do Sol -> cor no zénite, a meio e junto ao horizonte
    [-18, [9, 13, 38], [20, 24, 58], [38, 36, 76]], [-6, [24, 34, 84], [82, 68, 128], [226, 136, 142]],
    [2, [62, 112, 178], [156, 176, 212], [252, 206, 180]], [14, [44, 116, 196], [118, 180, 230], [214, 235, 248]]];
  const mistura = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  function coresCeu(h) {
    if (h <= CORES[0][0]) return CORES[0].slice(1);
    for (let i = 1; i < CORES.length; i++) if (h <= CORES[i][0]) {
      const t = (h - CORES[i - 1][0]) / (CORES[i][0] - CORES[i - 1][0]);
      return [1, 2, 3].map((k) => mistura(CORES[i - 1][k], CORES[i][k], t));
    }
    return CORES[CORES.length - 1].slice(1);
  }
  const chao = (h) => mistura([22, 26, 34], [84, 108, 78], Math.max(0, Math.min(1, (h + 8) / 20)));
  function pintarFundo(h) {                                  // em ponto pequeno e esticado: o céu é um degradê
    const w = Math.ceil(W0 / 6), hh = Math.ceil(H0 / 6), im = new ImageData(w, hh), [z, m, b] = coresCeu(h), ch = chao(h);
    C.fundo = C.fundo || document.createElement("canvas");
    C.fundo.width = w; C.fundo.height = hh;
    for (let y = 0, i = 0; y < hh; y++) for (let x = 0; x < w; x++, i += 4) {
      const e = inversa(x * 6 + 3, y * 6 + 3).el;
      const c = e < -3 ? ch : e < 25 ? mistura(b, m, Math.max(0, e) / 25) : mistura(m, z, (e - 25) / 65);
      im.data[i] = c[0]; im.data[i + 1] = c[1]; im.data[i + 2] = c[2]; im.data[i + 3] = 255;
    }
    C.fundo.getContext("2d").putImageData(im, 0, 0);
  }
  // faixa à volta do horizonte, entre duas alturas dadas em função do azimute
  function faixa(baixo, cima, cor) {
    g.beginPath();
    for (let a = 0; a < 360; a++) {
      const c0 = cima(a), c1 = cima(a + 1);
      if (c0 == null || c1 == null) continue;
      const q = [proj(a, baixo(a)), proj(a, c0), proj(a + 1, c1), proj(a + 1, baixo(a + 1))];
      if (q.some((p) => !p)) continue;
      g.moveTo(...q[0]); g.lineTo(...q[1]); g.lineTo(...q[2]); g.lineTo(...q[3]); g.closePath();
    }
    g.fillStyle = cor; g.fill();
  }
  function curva(f, passo = 1, de = 0, ate = 360) {
    g.beginPath();
    let antes = null;
    for (let a = de; a <= ate; a += passo) {
      const p = f(a), q = p && proj(p[0], p[1]);
      if (q && antes && Math.hypot(q[0] - antes[0], q[1] - antes[1]) < W0 + H0) g.lineTo(...q); else if (q) g.moveTo(...q);
      antes = q;
    }
    g.stroke();
  }
  function texto(t, x, y, { tam = 12, peso = 600, cor = "#fff", alinhar = "center", fundo = "rgba(30,14,28,.62)" } = {}) {
    g.font = `${peso} ${tam}px Figtree, system-ui, sans-serif`; g.textAlign = alinhar; g.textBaseline = "middle";
    const w = g.measureText(t).width + 10, x0 = alinhar === "center" ? x - w / 2 : x - 5;
    if (fundo) { g.fillStyle = fundo; g.beginPath(); g.roundRect(x0, y - tam * 0.75, w, tam * 1.5, 4); g.fill(); }
    g.fillStyle = cor; g.fillText(t, x, y + 0.5);
    return [x0, y - tam * 0.75, w, tam * 1.5];
  }

  /* ------------------------------------------------------------ aviões */
  const AMARELO = "#ffc400", CINZA = "#e3e6ee", ROSA = "#cf2468", tintas = new Map();
  function pintar(img, cor) {                                // a mesma silhueta, numa cor só
    let m = tintas.get(img); if (!m) tintas.set(img, m = {});
    if (!m[cor]) {
      const c = m[cor] = document.createElement("canvas"); c.width = img.width; c.height = img.height;
      const x = c.getContext("2d"); x.drawImage(img, 0, 0); x.globalCompositeOperation = "source-atop"; x.fillStyle = cor; x.fillRect(0, 0, c.width, c.height);
    }
    return m[cor];
  }
  // aviões a mostrar, com a posição no céu calculada para este instante
  function visiveis(t = performance.now()) {
    const o = obs(); if (!o) return [];
    const out = [];
    for (const a of C.ac.values()) {
      const p = posicao(a, t), c = noCeu(p.lat, p.lon, p.alt, o);
      if (c.km > ALCANCE_KM || c.el < -3) continue;
      // atrás dos montes não se vê: só fica se a antena o ouvir mesmo assim, ou se foi escolhido
      const tapado = c.el < relevoEm(o, c.az);
      if (tapado && !(C.modo === "antena" && a.ouvido === 2) && a.hex !== C.sel) continue;
      out.push({ a, p, ...c, tapado });
    }
    return out.sort((x, y) => x.reta - y.reta);
  }
  // o avião de que a vista fala: o escolhido ou, na vista de quem vê, o que está por cima ou mais perto
  function principal(l) {
    const s = C.sel && l.find((v) => v.a.hex === C.sel);
    if (s || C.modo !== "eu") return s || null;
    return porCima(l) || l.find((v) => !v.tapado) || null;
  }
  const porCima = (l) => l.filter((v) => v.el >= POR_CIMA).sort((a, b) => b.el - a.el)[0];
  function desenharAvioes(lista, t, caixas) {
    C.hits = [];
    const pr = principal(lista), prontos = [], cabe = (b) => caixas.every((c) => b[0] > c[0] + c[2] || c[0] > b[0] + b[2] || b[1] > c[1] + c[3] || c[1] > b[1] + b[3]);
    // com nome ficam só alguns: os mais perto e, na vista da antena, também os mais perto que ela não ouve
    const naVista = lista.filter((v) => { const q = proj(v.az, v.el); return q && q[0] > 0 && q[0] < W0 && q[1] > 0 && q[1] < H0; });
    const n = W0 < 640 ? 1 : 2, comNome = new Set(C.modo === "eu" ? naVista.slice(0, n + 1)
      : [...naVista.filter((v) => v.a.ouvido !== 0).slice(0, n), ...naVista.filter((v) => v.a.ouvido === 0).slice(0, n)]);
    for (const v of lista) {
      const q = proj(v.az, v.el);
      if (!q || q[0] < -40 || q[1] < -40 || q[0] > W0 + 40 || q[1] > H0 + 40) continue;
      const cls = planeClass(v.a), meu = v === pr, mudo = C.modo === "antena" && v.a.ouvido === 0;
      const base = sprite(v.a, cls, false);
      if (!base) { C.suja = true; continue; }
      const img = pintar(base, meu ? ROSA : mudo ? CINZA : AMARELO);
      // para onde aponta o nariz: projetar um ponto um pouco à frente
      let ang = 0;
      if (v.a.track != null) {
        const [la, lo] = destPoint(v.p.lat, v.p.lon, v.a.track, Math.max(0.3, v.km * 0.02)), f = noCeu(la, lo, v.p.alt, obs()), q2 = proj(f.az, f.el);
        if (q2) ang = Math.atan2(q2[1] - q[1], q2[0] - q[0]) + Math.PI / 2;
      }
      const nomeado = meu || comNome.has(v) || v.a.hex === C.sobre;
      const s = Math.max(meu ? 40 : nomeado ? 30 : 20, Math.min(W0 < 640 ? 46 : 64, CLASS_SIZE[cls] * 1.15 * Math.sqrt(16 / Math.max(3, v.reta))));
      prontos.push({ v, q, img, ang, s, meu, mudo, nomeado });
      if (nomeado) caixas.push([q[0] - s / 2.6, q[1] - s / 2.6, s / 1.3, s / 1.3]);
    }
    for (const d of [...prontos].reverse().sort((a, b) => a.meu - b.meu)) {       // os mais perto por cima
      if (d.meu) { g.beginPath(); g.arc(...d.q, d.s / 2 + 9, 0, 7); g.fillStyle = "rgba(255,255,255,.55)"; g.fill(); g.lineWidth = 3; g.strokeStyle = ROSA; g.stroke(); }
      g.save(); g.translate(...d.q); g.rotate(d.ang); g.shadowColor = "rgba(20,14,40,.9)"; g.shadowBlur = d.meu ? 0 : 3;
      g.drawImage(d.img, -d.s / 2, -d.s / 2, d.s, d.s); g.restore();
      C.hits.push([d.q[0], d.q[1], Math.max(20, d.s / 2 + 4), d.v.a.hex]);
    }
    for (const d of prontos.filter((x) => x.nomeado).sort((x, y) => y.meu - x.meu || (y.v.a.hex === C.sobre) - (x.v.a.hex === C.sobre))) {
      const t1 = `${nome(d.v.a)}, a ${nf(d.v.reta)} km`, tam = d.meu ? 14 : 12;
      g.font = `600 ${tam}px Figtree, system-ui, sans-serif`;
      const w = g.measureText(t1).width + 10, x = Math.max(w / 2 + 6, Math.min(W0 - w / 2 - 6, d.q[0])), y0 = d.q[1] - d.s / 2 - (d.meu ? 24 : 12);
      if (d.q[0] < 0 || d.q[0] > W0) continue;
      let y = y0, k = 0;
      while (k < 5 && !cabe([x - w / 2, y - 11, w, 22])) y = y0 - 24 * ++k;       // sobe até haver espaço, com um traço até ao avião
      if (k === 5) { if (!d.meu && d.v.a.hex !== C.sobre) continue; y = y0; k = 0; }
      if (k) { g.beginPath(); g.moveTo(x, y + 8); g.lineTo(d.q[0], d.q[1] - d.s / 2); g.lineWidth = 1.5; g.strokeStyle = "rgba(30,14,28,.6)"; g.stroke(); }
      caixas.push(texto(t1, x, y, d.meu ? { tam, fundo: ROSA } : d.mudo ? { tam, cor: "#2c2836", fundo: "rgba(236,238,244,.92)" } : { tam, fundo: "rgba(30,14,28,.78)" }));
    }
    seta(pr);
  }
  // se o avião de que se fala ficou fora da vista, um botão na borda diz para que lado está
  let setaAntes = "";
  function seta(v) {
    const b = $("ceu").querySelector(".ceu-seta"), q = v && proj(v.az, v.el), fora = v && (!q || q[0] < 0 || q[0] > W0 || q[1] < 0 || q[1] > H0);
    const cima = fora && q && q[0] > 0 && q[0] < W0;
    const lado = !fora ? "" : cima ? "cima" : ((v.az - C.az + 540) % 360) - 180 < 0 ? "esq" : "dir", h = fora ? lado + v.a.hex : "";
    if (h === setaAntes) return;
    setaAntes = h; b.className = "ceu-seta " + (lado || "hidden");
    if (fora) { b.dataset.ver = v.a.hex; b.textContent = cima ? `${nome(v.a)} está mais ${q[1] < 0 ? "acima" : "abaixo"}` : lado === "esq" ? `‹ ${nome(v.a)} está para este lado` : `${nome(v.a)} está para este lado ›`; }
  }
  function desenharRasto() {                                 // o caminho que a fonte gravou do avião escolhido
    const o = obs(); if (!C.sel || !C.rasto.length) return;
    g.lineWidth = 2.5; g.strokeStyle = "#ffc400"; g.lineJoin = "round"; g.beginPath();
    let antes = null, ult = null;
    for (const p of C.rasto) {
      if (p.alt == null) continue;
      const c = noCeu(p.lat, p.lon, p.alt * 0.3048, o), q = c.el > -3 ? proj(c.az, c.el) : null;
      if (q && antes && p.ts - antes < 120) g.lineTo(...q); else if (q) g.moveTo(...q);
      antes = q ? p.ts : null; if (q) ult = { p, q, c };
    }
    g.stroke();
    const a = C.ac.get(C.sel);
    if (C.modo === "antena" && ult && a?.ouvido === 0) {      // o sítio do céu onde a antena o perdeu
      g.strokeStyle = "#fff"; g.lineWidth = 5; const [x, y] = ult.q, m = () => { g.beginPath(); g.moveTo(x - 7, y - 7); g.lineTo(x + 7, y + 7); g.moveTo(x + 7, y - 7); g.lineTo(x - 7, y + 7); g.stroke(); };
      m(); g.strokeStyle = "#c3172f"; g.lineWidth = 3; m();
      texto(`último sinal às ${hora(ult.p.ts, false)}`, x, y - 18, { fundo: "#c3172f" });
    }
  }

  /* ------------------------------------------------------------ desenhar tudo */
  let assinatura = "";
  function quadro(t) {
    if (!C.aberto) return;
    requestAnimationFrame(quadro);
    const o = obs(); if (!o || document.hidden || !W0) return;
    if (!C.suja && t - C.ultimo < 200) return;               // parado: 5 imagens por segundo chegam
    C.suja = false; C.ultimo = t;
    camara();
    const s = sol(o), ass = [C.az, C.el, C.fov, W0, H0, Math.round(s.el * 2)].join();
    if (ass !== assinatura) { assinatura = ass; pintarFundo(s.el); }
    const dpr = cv.width / W0;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.imageSmoothingEnabled = true;
    g.drawImage(C.fundo, 0, 0, C.fundo.width * 6, C.fundo.height * 6);
    const noite = s.el < -4;

    if (s.el > -1) {                                         // o Sol, no sítio certo
      const q = proj(s.az, s.el);
      if (q) { const r = g.createRadialGradient(...q, 4, ...q, 70); r.addColorStop(0, "rgba(255,246,214,.95)"); r.addColorStop(0.16, "rgba(255,240,190,.55)"); r.addColorStop(1, "rgba(255,240,190,0)"); g.fillStyle = r; g.fillRect(q[0] - 70, q[1] - 70, 140, 140); }
    }
    // zona do céu onde a antena quase nunca ouve aviões em cruzeiro
    if (C.modo === "antena" && o.sombra) {
      // os valores são por setor; entre os centros de dois setores vizinhos a linha é direita, sem degraus
      const m = o.sombra.setor, cima = (a) => {
        const i = Math.floor((a - m / 2) / m) * m + m / 2, v = sombraEm(i), w = sombraEm(i + m);
        return v == null || w == null ? null : Math.max(v + (w - v) * (a - i) / m, relevoEm(o, a));
      };
      faixa((a) => relevoEm(o, a) - 0.4, (a) => cima(Math.min(a, 359.9)), "rgba(226,44,118,.36)");
      g.strokeStyle = "#ffd3e2"; g.lineWidth = 2; g.setLineDash([7, 5]); curva((a) => { const v = cima(a % 360); return v == null ? null : [a, v]; }, 1); g.setLineDash([]);
    }
    const ch = chao(s.el).map(Math.round);
    faixa(() => -14, (a) => relevoEm(o, a), `rgb(${ch})`);
    g.strokeStyle = noite ? "rgba(255,255,255,.35)" : "rgba(30,44,30,.65)"; g.lineWidth = 1.5; curva((a) => [a, relevoEm(o, a)]);

    const caixas = [], tudo = C.el > 75 && C.fov > 150;
    if (C.modo === "antena" && o.sombra && !tudo) {           // a zona explica-se a si própria, onde a frase couber dentro dela
      const linhas = W0 < 640 ? ["Aqui a antena quase nunca", "ouve aviões em cruzeiro"] : ["Aqui a antena quase nunca ouve aviões em cruzeiro"];
      const tam = W0 < 640 ? 12 : 14, x = W0 / 2, meia = W0 < 640 ? 85 : 180, chaoY = proj(C.az, 0)?.[1];
      const topo = Math.max(...[-1, -0.5, 0, 0.5, 1].map((k) => { const az = inversa(x + meia * k, chaoY ?? 0).az, q = proj(az, sombraEm(az) ?? 0); return q ? q[1] : 1e9; }));
      if (chaoY && topo + 18 + linhas.length * 18 < chaoY - 24) linhas.forEach((l, k) => caixas.push(texto(l, x, Math.max(topo + 20, 150) + k * 18, { tam, peso: 700, fundo: null, cor: "#fff" })));
    }
    if (tudo) { const q = proj(0, 90); if (q) { g.fillStyle = "#fff"; g.beginPath(); g.arc(...q, 3, 0, 7); g.fill(); caixas.push(texto("por cima da cabeça", q[0], q[1] + 16, { fundo: null })); } }
    const lista = visiveis(t);
    desenharRasto();
    desenharAvioes(lista, t, caixas);
    legenda(tudo);
    PONTOS.forEach((p, i) => {
      const q = proj(i * 45, -4.5);
      if (q && q[0] > -30 && q[0] < W0 + 30) texto(p[0].toUpperCase() + p.slice(1), q[0], q[1], { tam: i % 2 ? 13 : 16, peso: i % 2 ? 500 : 700, fundo: `rgba(${ch},.8)` });
    });
  }

  // a frase em cima do céu: o que é esta imagem, para onde se está a olhar e o que são as cores
  let legendaAntes = "";
  function legenda(tudo) {
    const eu = C.modo === "eu", cor = (c, t) => `<span><i style="background:${c}"></i>${t}</span>`;
    const h = (tudo ? "<b>O céu todo, como se vê deitado de costas no chão</b><p>O centro é por cima da cabeça. A borda é o horizonte.</p>"
      : `<b>${eu ? (C.bussola ? "Estás virado para " : "Vista para ") : "Vista da antena para "}${ponto(C.az)}</b><p>${eu ? "O avião com o círculo é o que está " + (C.titulo || "mais perto de ti") + ". " : ""}<span${eu ? ' class="ceu-longe"' : ""}>Quanto mais longe está um avião, mais perto do chão parece.</span></p>`)
      + (eu ? "" : `<p class="ceu-cores">${cor(AMARELO, "a antena ouve")}${cor(CINZA, "está no ar, mas a antena não ouve")}</p>`);
    const bt = $("ceu").querySelector(".ceu-segue"), t = !eu || !temBussola() ? "" : C.bussola ? "Parar de rodar com o telemóvel" : "Rodar com o telemóvel";
    if (bt.textContent !== t) { bt.textContent = t; bt.classList.toggle("hidden", !t); }
    if (h !== legendaAntes) { legendaAntes = h; $("ceu").querySelector(".ceu-frase").innerHTML = h; }
  }

  /* ------------------------------------------------------------ dados */
  async function ler() {
    if (!C.aberto || document.hidden) return;
    const o = obs(), modo = C.modo, n = ++C.n; if (!o) return;
    const pedir = (u) => fetch(u, { signal: AbortSignal.timeout(20000) }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
    // a localização vai arredondada; o servidor pede a zona inteira (460 km), por isso não faz diferença
    // a rede mundial tem limites de pedidos: só se volta a perguntar ao fim de REDE_MS; entretanto serve a última resposta
    const zona = o.lat.toFixed(1) + o.lon.toFixed(1), nova = !C.rede || C.rede.zona !== zona || performance.now() - C.rede.t > REDE_MS - 500;
    const [local, rede] = await Promise.allSettled([pedir("/api/aircraft?src=prof"), !nova ? C.rede.r : pedir(`/api/aircraft?src=rede&lat=${o.lat.toFixed(1)}&lon=${o.lon.toFixed(1)}`)]);
    if (n !== C.n || !C.aberto || modo !== C.modo) return;
    if (nova) C.rede = rede.value ? { r: rede.value, t: performance.now(), zona } : null;
    C.falhas = local.value || rede.value ? 0 : C.falhas + 1;
    const l = local.value, r = rede.value, t = performance.now();
    C.antenaOk = !!l && (!l.coletor || (l.coletor.last_ok && l.now - l.coletor.last_ok < 30));
    C.redeOk = !!r && !!r.provider?.ultimo && r.now - r.provider.ultimo < 45;
    if (l && modo === "antena" && (l.receiver.lat !== o.lat || l.receiver.lon !== o.lon)) { await prepararAntena(l.receiver); C.suja = true; }
    const novos = new Map(), ouvidos = new Map();
    if (C.antenaOk) for (const a of l.aircraft) ouvidos.set(a.hex, a.lat != null ? 2 : 1);
    const serve = (a) => a.lat != null && !a.on_ground && a.alt > 0 && (a.pos_age ?? 0) < 30;
    const juntar = (a, fonte) => { a._t = (fonte === "rede" ? C.rede.t : t) - Math.min(a.pos_age || 0, 30) * 1000; a.fonte = fonte; a.ouvido = C.antenaOk ? ouvidos.get(a.hex) || 0 : null; novos.set(a.hex, a); };
    if (C.redeOk) r.aircraft.filter(serve).forEach((a) => juntar(a, "rede"));
    if (C.antenaOk) l.aircraft.filter(serve).forEach((a) => juntar(a, "prof"));      // o que a antena ouve vale mais
    if (!local.value && !rede.value) { painel(); return; }
    if (modo === "antena" && C.antenaOk && C.redeOk) verPerdas(novos);
    C.ac = novos; C.suja = true;
    if (!C.pronta) { C.pronta = true; apontarInicio(); }
    painel();
  }
  // um avião que a antena ouvia e deixou de ouvir, mas que a rede continua a ver no ar
  function verPerdas(novos) {
    for (const a of novos.values()) {
      const antes = C.ac.get(a.hex);
      a.ouviu = a.ouvido === 2 ? { ts: Date.now() / 1000, lat: a.lat, lon: a.lon, alt: a.alt } : antes?.ouviu || null;
      if (a.ouvido === 0 && a.ouviu && !antes?.perdido) {
        const c = noCeu(a.ouviu.lat, a.ouviu.lon, a.ouviu.alt * 0.3048, C.antena);
        C.perdas = [{ hex: a.hex, nome: nome(a), ts: a.ouviu.ts, el: c.el, az: c.az, km: c.km }, ...C.perdas.filter((p) => p.hex !== a.hex)].slice(0, 4);
      }
      a.perdido = a.ouvido === 0;
      if (a.ouvido) C.perdas = C.perdas.filter((p) => p.hex !== a.hex);
    }
  }
  let dadosAntena = null;
  async function prepararAntena(rx) {
    dadosAntena = dadosAntena || fetch("/static/ceu_antena.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const d = await dadosAntena, bate = d && Math.abs(d.lat - rx.lat) < 0.002 && Math.abs(d.lon - rx.lon) < 0.002;   // só serve para a posição para que foi feito
    C.antena = { lat: rx.lat, lon: rx.lon, k: K_RADIO, alt: bate ? d.solo_m + d.acima_solo_m : rx.alt_m || 30, relevo: bate ? d.horizonte : null, sombra: bate ? d.sombra : null };
  }

  /* ------------------------------------------------------------ relevo à volta de quem vê (modelo do terreno da vista 3D) */
  async function relevoDe(lat, lon) {
    const tiles = new Map();
    const xy = (la, lo, z) => { const n = 2 ** z * 256; return [(lo + 180) / 360 * n, (1 - Math.asinh(Math.tan(rad(la))) / Math.PI) / 2 * n]; };
    const buscar = (z, x, y) => {
      const k = z + "/" + x + "/" + y;
      if (!tiles.has(k)) tiles.set(k, (async () => {
        const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${k}.png`, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error("relevo");
        const im = await createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
        const c = document.createElement("canvas"); c.width = c.height = 256;
        const x2 = c.getContext("2d", { willReadFrequently: true }); x2.drawImage(im, 0, 0);
        return x2.getImageData(0, 0, 256, 256).data;
      })());
      return tiles.get(k);
    };
    const amostras = [];
    for (let az = 0; az < 360; az += 2) for (let d = 0.2; d < 100; d *= 1.03) amostras.push([az, d, ...xy(...destPoint(lat, lon, az, d), d < 12 ? 11 : 9), d < 12 ? 11 : 9]);
    const [x0, y0] = xy(lat, lon, 11);
    amostras.push([null, 0, x0, y0, 11]);
    amostras.forEach((a) => buscar(a[4], a[2] >> 8, a[3] >> 8));
    const dados = new Map(await Promise.all([...tiles].map(async ([k, p]) => [k, await p])));
    const alt = (a) => { const t = dados.get(`${a[4]}/${a[2] >> 8}/${a[3] >> 8}`), i = ((a[3] & 255) * 256 + (a[2] & 255)) * 4; return Math.max(0, t[i] * 256 + t[i + 1] + t[i + 2] / 256 - 32768); };
    const solo = alt(amostras.pop()), o = { alt: solo + 1.7, k: K_LUZ }, relevo = new Array(180).fill(-9);
    for (const a of amostras) { const e = alturaGraus(alt(a), a[1], o); if (e > relevo[a[0] / 2]) relevo[a[0] / 2] = e; }
    return { solo, relevo };
  }

  /* ------------------------------------------------------------ onde está quem vê */
  const avisar = (html, centro = true) => { C.aviso = html; C.avisoCentro = centro; painel(); };
  function pedirLocal() {
    if (!isSecureContext || !navigator.geolocation) {
      return avisar(`O browser só dá a localização em páginas <b>https</b> ou no próprio PC. Alternativas: o site online ou o centro do mapa.`);
    }
    avisar("À espera da localização. Se o browser perguntar, a opção certa é <b>Permitir</b>.");
    navigator.geolocation.getCurrentPosition(
      (p) => usarLocal(p.coords.latitude, p.coords.longitude, p.coords.accuracy),
      (e) => avisar(e.code === 1 ? (/iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
        ? "O iPhone ou o Safari recusou a localização. Em <b>Definições &gt; Privacidade e Segurança &gt; Serviços de Localização</b>, o Safari tem de estar em <b>Ao usar a app</b>. Depois é preciso recarregar a página. Também dá para usar o centro do mapa."
        : "Sem autorização para usar a localização. Muda-se nas permissões do site, no ícone ao lado do endereço. Também dá para usar o centro do mapa.")
        : "O browser não conseguiu obter a localização. Dá para tentar outra vez ou usar o centro do mapa."),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
  }
  async function usarLocal(lat, lon, precisao = null) {
    C.eu = { lat, lon, k: K_LUZ, alt: 1.7, relevo: null, precisao, aLer: true };
    C.aviso = null; C.modo = "eu"; C.ac = new Map(); C.pronta = false; C.mexeu = false; C.sel = null; C.rasto = []; C.suja = true;
    painel(); ler();
    const eu = C.eu;
    try { const r = await relevoDe(lat, lon); eu.alt = r.solo + 1.7; eu.relevo = r.relevo; } catch (e) { eu.semRelevo = true; }
    eu.aLer = false;
    if (C.eu === eu) { C.suja = true; if (C.pronta && !C.mexeu) apontarInicio(); painel(); }
  }

  /* ------------------------------------------------------------ painel */
  const olhar = (v) => `<b>${ponto(v.az)}</b>, ${altura(v.el)}`;
  function percurso(a) { const c = (x) => x && (x.city || x.name || x.iata || x.icao); return a.origin && a.dest ? `${esc(c(a.origin))} → ${esc(c(a.dest))}` : ""; }
  // quando passa mais perto, se mantiver o rumo e a velocidade
  function maisPerto(v) {
    const a = v.a; if (!(a.gs > 60) || a.track == null) return "";
    const x = v.km * Math.sin(rad(v.az)), y = v.km * Math.cos(rad(v.az)), vel = a.gs * 1.852 / 3600, vx = vel * Math.sin(rad(a.track)), vy = vel * Math.cos(rad(a.track));
    const t = -(x * vx + y * vy) / (vel * vel);
    const min = Math.hypot(x + vx * t, y + vy * t);
    if (t < 20) return "Está a afastar-se.";
    if (t > 1200) return "Está a aproximar-se.";
    if (min > v.km * 0.9) return "Está agora no ponto mais perto de ti.";
    return `Se mantiver o rumo, passa a ${nf(min)} km de ti daqui a <b>${t < 60 ? "menos de 1" : nf(t / 60)} min</b>.`;
  }
  const linha = (v) => `<button class="ceu-li${v.a.hex === C.sel ? " sel" : ""}${C.modo === "antena" && v.a.ouvido === 0 ? " mudo" : ""}" data-hex="${esc(v.a.hex)}"><b>${esc(nome(v.a))}</b><span>${ponto(v.az)}</span><em>${nf(v.reta)} km</em></button>`;
  function cartao(v, titulo) {
    const a = v.a, tipo = [a.airline || a.owner, a.type_name || a.icao_type].filter(Boolean).map(esc).join(" · ");
    const estado = C.modo !== "antena" ? "" : a.ouvido === 2 ? `<p class="ceu-ok">${ic("radio-tower")}A antena ouve-o</p>`
      : a.ouvido === 1 ? `<p>${ic("radio-tower")}A antena ouve-o, mas sem conseguir a posição. A posição é da rede mundial.</p>`
        : a.ouvido === 0 ? `<p class="ceu-nao">${ic("eye")}A antena não o ouve. A posição é da rede mundial.</p>` : "";
    return `<div class="ceu-hero"><small>${titulo}</small><h3>${esc(nome(a))}</h3>${tipo ? `<p>${tipo}</p>` : ""}${percurso(a) ? `<p>${percurso(a)}</p>` : ""}
      <p class="ceu-olha">${ic("compass")}<span>Olha para ${olhar(v)}</span></p>
      <p>Está a <b>${nf(v.reta, v.reta < 10 ? 1 : 0)} km</b> e voa a <b>${nf(a.alt * 0.3048)} m</b> de altitude.${v.tapado ? " Está atrás dos montes." : ""}</p>
      ${C.modo === "eu" ? `<p>${maisPerto(v)}</p>` : estado}
      <div class="ceu-acoes"><button class="btn btn-line" data-ver="${esc(a.hex)}">${ic("eye")}Apontar</button><button class="btn btn-flat" data-mapa="${esc(a.hex)}">${ic("map")}Ver no mapa</button></div></div>`;
  }
  function meio(de, ate) {                                   // valor típico (mediana) da sombra entre dois azimutes
    const s = C.antena.sombra, v = [];
    for (let a = de; a < ate; a += s.setor) { const x = sombraEm(a); if (x != null) v.push(x); }
    v.sort((p, q) => p - q); return v[v.length >> 1];
  }
  function porque() {
    const s = C.antena?.sombra; if (!s) return "";
    const d = (x) => new Date(x + "T12:00").toLocaleDateString("pt-PT", { day: "numeric", month: "long" }), rel = Math.max(...C.antena.relevo);
    const barras = [["Norte", meio(-45, 45)], ["Leste", meio(45, 135)], ["Sul", meio(135, 225)], ["Oeste", meio(225, 315)]];
    return `<details class="sec" ${C.porque ? "open" : ""}><summary>Porque é que a antena não ouve todos?</summary>
      <p>Um avião em cruzeiro que entre na zona rosa costuma desaparecer do radar, mesmo estando no ar. O tamanho da zona muda com a direção (0° é o horizonte, 90° é por cima da cabeça):</p>
      <div class="ceu-barras">${barras.map(([n, v]) => `<span>${n}</span><i><b style="width:${Math.min(100, v / 45 * 100)}%"></b></i><em>abaixo de ${grau(v)}</em>`).join("")}</div>
      <p>O relevo só tapa até ${nf(rel, 1)}°, por isso não são os montes. A explicação mais provável é um obstáculo perto da antena, como um edifício, mas isso não foi confirmado no local.</p>
      <p class="muted">${nf(s.posicoes)} posições de ${nf(s.avioes)} aviões acima de 25 000 pés, ouvidas de ${d(s.de)} a ${d(s.ate)}. A posição da antena é a configurada no site e pode ter um erro de alguns quilómetros.</p></details>`;
  }
  let htmlAntes = "";
  function painel() {
    if (!C.aberto) return;
    const caixa = $("ceu").querySelector(".ceu-corpo"), l = visiveis(), eu = C.modo === "eu", esc1 = C.sel && l.find((v) => v.a.hex === C.sel);
    $("ceu").querySelectorAll(".ceu-modo button").forEach((b) => b.classList.toggle("on", b.dataset.modo === C.modo));
    let h = "";
    if (C.aviso) h += `<div class="ceu-aviso"><p>${C.aviso}</p>${!C.avisoCentro || /Permitir/.test(C.aviso) ? "" : `<button class="btn btn-line" data-centro>${ic("crosshair")}Usar o centro do mapa</button>`}</div>`;
    if (C.falhas >= 2) h += `<div class="ceu-aviso"><p>O servidor não responde. O céu está parado.</p></div>`;
    else if (C.pronta && !C.antenaOk && !eu) h += `<div class="ceu-aviso"><p>A antena não responde agora. Os aviões mostrados são da rede mundial.</p></div>`;
    else if (C.pronta && !C.redeOk) h += `<div class="ceu-aviso"><p>A rede mundial não responde agora. ${eu ? "Só aparecem aviões ouvidos pela antena local." : "Só aparecem os aviões que a antena ouve."}</p></div>`;
    if (!C.pronta) h += `<p class="muted">A ler os aviões que estão no ar…</p>`;
    else if (eu) {
      const cima = porCima(l), v = principal(l);
      C.titulo = !v || v === cima ? "por cima de ti" : esc1 ? "escolhido" : "mais perto de ti";
      h += v ? cartao(v, esc1 && v !== cima ? "Avião escolhido" : v === cima ? "Por cima de ti agora" : `Mais perto de ti${cima ? "" : ". Por cima não há nenhum"}`) : `<p>Não há aviões a menos de ${ALCANCE_KM} km de ti.</p>`;
      const so = sol(C.eu);
      if (!C.bussola) h += `<p>${temBussola() ? "O botão <b>Rodar com o telemóvel</b> faz a vista acompanhar o movimento." : "O computador não tem bússola: a direção escolhe-se nos botões por baixo do céu."}${so.el > 3 ? ` Para orientação, o Sol está agora a <b>${ponto(so.az)}</b>.` : ""}</p>`;
      const p = C.eu.precisao;
      h += `<p class="muted">${p == null ? "A usar o centro do mapa." : `Localização com margem de ${p < 1000 ? nf(p) + " m" : nf(p / 1000, 1) + " km"}.${p > 2000 ? " No telemóvel é muito mais certa." : ""}`} Não é guardada.${C.eu.semRelevo ? " Sem relevo: o mapa do terreno não respondeu." : ""}</p>`;
    } else {
      const ouve = l.filter((v) => v.a.ouvido === 2).length;
      if (C.antenaOk && C.redeOk) h += `<p class="ceu-conta">A antena ouve <b>${nf(ouve)}</b> dos <b>${nf(l.length)}</b> aviões que estão acima do horizonte, até ${ALCANCE_KM} km.</p>`;
      if (C.antena.sombra) h += "<p>Para leste e para sul, quase só ouve os que passam altos no céu.</p>";
      if (esc1) h += cartao(esc1, "Avião escolhido");
      if (C.perdas.length) h += `<h4>A antena acabou de perder</h4>${C.perdas.map((p) => `<button class="ceu-li" data-hex="${esc(p.hex)}"><b>${esc(p.nome)}</b><span>${ponto(p.az)}</span><em>${hora(p.ts, false)}</em></button>`).join("")}`;
      h += porque();
    }
    if (C.pronta && l.length) h += `<h4>Mais perto ${eu ? "de ti" : "da antena"}</h4>${l.slice(0, 5).map(linha).join("")}`;
    if (h !== htmlAntes) { htmlAntes = h; const y = caixa.scrollTop; caixa.innerHTML = h; caixa.scrollTop = y;
      const det = caixa.querySelector("details"); if (det) det.ontoggle = () => { C.porque = det.open; }; }
  }

  /* ------------------------------------------------------------ mover a vista */
  let anim = 0;
  function apontar(az, el, fov = C.fov) {
    const a0 = C.az, e0 = C.el, f0 = C.fov, da = ((az - a0 + 540) % 360) - 180, t0 = performance.now(), n = ++anim;
    const passo = (t) => {
      if (n !== anim || !C.aberto) return;
      const k = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : Math.min(1, Math.max(0, (t - t0) / 700)), s = k * k * (3 - 2 * k);
      C.az = (a0 + da * s + 360) % 360; C.el = e0 + (el - e0) * s; C.fov = f0 + (fov - f0) * s; C.suja = true;
      if (k < 1) requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  }
  const apontarA = (v) => C.bussola || apontar(v.az, v.el < 42 ? 0 : v.el * 0.75, 85);
  function apontarInicio() {
    const v = principal(visiveis());
    if (C.modo === "eu") { if (v) apontarA(v); } else apontar(90, 0, 85);      // para leste, onde a antena perde mais aviões
  }
  async function escolher(hex, mover) {
    C.sel = hex; C.rasto = []; C.suja = true; htmlAntes = ""; painel();
    const caixa = $("ceu").querySelector(".ceu-corpo"); if (hex) caixa.scrollTop = 0;
    if (!hex) return;
    const v = visiveis().find((x) => x.a.hex === hex);
    if (v && mover) apontarA(v);
    try {
      const pts = await (await fetch(`/api/track/${hex}?minutes=60&src=${C.modo === "eu" && v?.a.fonte === "rede" ? "rede" : "prof"}`)).json();
      if (C.sel === hex) { C.rasto = pts; C.suja = true; }
    } catch (e) { /* sem rasto */ }
  }
  function verNoMapa(hex) {
    const a = C.ac.get(hex); fechar();
    if (a && a.fonte === "rede" && S.src !== "rede") setSrc("rede", false);
    if (a) map.setView([a.lat, a.lon], 9, { animate: false });
    if (a) S.ac.set(hex, a);
    select(hex);
  }
  function limites() { C.el = Math.max(-5, Math.min(90, C.el)); C.fov = Math.max(25, Math.min(235, C.fov)); C.az = (C.az + 360) % 360; C.suja = C.mexeu = true; }

  /* ------------------------------------------------------------ bússola do telemóvel: a vista roda com o aparelho
     Android: deviceorientationabsolute (já vem em relação ao norte). iPhone: webkitCompassHeading, com autorização.
     Só há sensores em páginas https. O norte é o magnético: no Porto difere cerca de 1 grau do verdadeiro, menos do que a bússola erra. */
  const temBussola = () => matchMedia("(pointer: coarse)").matches && "DeviceOrientationEvent" in window;
  // para onde aponta a câmara de trás; com o telemóvel deitado, para onde aponta o topo
  function direcao(alfa, beta, gama) {
    const a = rad(alfa), b = rad(beta), c = rad(gama), sa = Math.sin(a), ca = Math.cos(a), sb = Math.sin(b), cb = Math.cos(b), sc = Math.sin(c), cc = Math.cos(c);
    const x = -(ca * sc + sa * sb * cc), y = -(sa * sc - ca * sb * cc), el = deg(Math.asin(Math.max(-1, Math.min(1, -cb * cc))));
    return { az: (deg(el < -60 ? Math.atan2(-sa * cb, ca * cb) : Math.atan2(x, y)) + 360) % 360, el };
  }
  function virar(e) {
    if (!C.bussola || e.beta == null || e.alpha == null) return;
    let alfa = e.alpha;
    if (e.webkitCompassHeading != null) {                    // no iPhone o alpha não parte do norte: acerta-se pela bússola com o aparelho pouco inclinado
      if (e.webkitCompassHeading < 0) return;
      if (C.acerto == null || (Math.abs(e.beta) < 60 && Math.abs(e.gamma) < 30)) C.acerto = 360 - e.webkitCompassHeading - alfa;
      alfa += C.acerto;
    } else if (!e.absolute) return;                          // sem norte não serve: a direção seria inventada
    const d = direcao(alfa, e.beta, e.gamma), el = Math.max(0, Math.min(85, d.el)), k = C.leu ? 0.2 : 1;
    if (!C.leu) { C.leu = true; anim++; C.fov = 85; }
    C.az += (((d.az - C.az + 540) % 360) - 180) * k; C.el += (el - C.el) * k;
    limites();
  }
  async function seguir() {
    if (!isSecureContext) return avisar("O telemóvel só dá a bússola em páginas <b>https</b>. Alternativas: o site online ou os botões por baixo do céu.", false);
    try {
      if (DeviceOrientationEvent.requestPermission && (await DeviceOrientationEvent.requestPermission()) !== "granted") return avisar("Sem autorização para usar a bússola. A direção escolhe-se nos botões por baixo do céu.", false);
    } catch (e) { return avisar("O telemóvel não deixou usar a bússola. A direção escolhe-se nos botões por baixo do céu.", false); }
    C.bussola = true; C.leu = false; C.acerto = null; C.aviso = null; C.suja = true; painel();
    for (const n of ["deviceorientationabsolute", "deviceorientation"]) addEventListener(n, virar);
    setTimeout(() => { if (C.bussola && !C.leu) { largarBussola(); avisar("Este aparelho não tem bússola, ou o browser não a dá. A direção escolhe-se nos botões por baixo do céu.", false); } }, 3000);
  }
  function largarBussola() {
    if (!C.bussola) return;
    C.bussola = false; C.suja = true;
    for (const n of ["deviceorientationabsolute", "deviceorientation"]) removeEventListener(n, virar);
  }
  function gestos() {
    const longe = (h, e) => Math.hypot(h[0] - e.offsetX, h[1] - e.offsetY), perto = (e) => C.hits.filter((h) => longe(h, e) < h[2]).sort((a, b) => longe(a, e) - longe(b, e))[0];
    const dedos = new Map(); let andou = 0, aberturaAntes = 0;
    cv.addEventListener("pointerdown", (e) => { cv.setPointerCapture(e.pointerId); dedos.set(e.pointerId, [e.offsetX, e.offsetY]); if (dedos.size === 1) andou = 0; aberturaAntes = 0; if (!C.bussola) anim++; });
    cv.addEventListener("pointermove", (e) => {
      const d = dedos.get(e.pointerId);
      if (!d) { const h = perto(e), s = h ? h[3] : null; cv.style.cursor = h ? "pointer" : "grab"; if (s !== C.sobre) { C.sobre = s; C.suja = true; } return; }
      const dx = e.offsetX - d[0], dy = e.offsetY - d[1]; dedos.set(e.pointerId, [e.offsetX, e.offsetY]); andou += Math.abs(dx) + Math.abs(dy);
      if (dedos.size === 2) {
        const [p, q] = [...dedos.values()], ab = Math.hypot(p[0] - q[0], p[1] - q[1]);
        if (aberturaAntes) C.fov *= aberturaAntes / ab;
        aberturaAntes = ab;
      } else if (P && (!C.bussola || andou > 24)) { largarBussola(); const gpx = deg(1 / (2 * P.s)) * 2; C.az -= dx * gpx / Math.max(0.35, Math.cos(rad(C.el))); C.el += dy * gpx; }
      limites();
    });
    const largar = (e) => {
      const havia = dedos.delete(e.pointerId); aberturaAntes = 0;
      if (!havia || e.type === "pointercancel" || dedos.size || andou > 8) return;
      const h = perto(e);
      escolher(h ? h[3] : null);
    };
    cv.addEventListener("pointerup", largar); cv.addEventListener("pointercancel", largar);
    cv.addEventListener("pointerleave", () => { if (C.sobre) { C.sobre = null; C.suja = true; } });
    cv.addEventListener("wheel", (e) => { e.preventDefault(); anim++; C.fov *= Math.exp(e.deltaY * 0.001); limites(); }, { passive: false });
    cv.addEventListener("keydown", (e) => {
      const m = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] }[e.key];
      if (m) { e.preventDefault(); anim++; C.az += m[0]; C.el += m[1]; limites(); }
    });
  }

  /* ------------------------------------------------------------ abrir e fechar */
  function montar() {
    const d = document.createElement("div"); d.id = "ceu"; d.className = "hidden"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "Vista do céu");
    d.innerHTML = `<div class="ceu-tela"><canvas tabindex="0" aria-label="Céu com os aviões. Arrastar para rodar."></canvas>
        <div class="ceu-cima"><div class="ceu-frase"></div><button class="btn btn-main ceu-segue hidden" data-bussola></button></div><button class="ceu-seta hidden"></button>
        <div class="ceu-bar"><button data-ir="0">Norte</button><button data-ir="90">Leste</button><button data-ir="180">Sul</button><button data-ir="270">Oeste</button><i></i><button data-tudo>Céu todo</button><i></i>
          <button data-zoom="0.8" aria-label="Aproximar">${ic("plus")}</button><button data-zoom="1.25" aria-label="Afastar">${ic("minus")}</button></div></div>
      <aside><div class="ceu-topo"><h2>Vista do céu</h2><button class="x" aria-label="Fechar">${ic("x")}</button></div>
        <div class="type-chips ceu-modo"><button data-modo="antena">Da antena</button><button data-modo="eu">Onde estou</button></div><div class="ceu-corpo"></div></aside>`;
    document.querySelector("main").append(d);
    cv = d.querySelector("canvas"); g = cv.getContext("2d");
    gestos();
    new ResizeObserver(() => {
      const c = cv.parentElement; if (!c.clientWidth) return;
      W0 = c.clientWidth; H0 = c.clientHeight; const p = Math.min(2, devicePixelRatio || 1); cv.width = W0 * p; cv.height = H0 * p; C.suja = true;
    }).observe(cv.parentElement);
    d.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      const k = b.dataset; SFX.click();
      if (b.classList.contains("x")) fechar();
      else if (k.ir) { largarBussola(); C.mexeu = true; apontar(+k.ir, 0, 85); }
      else if ("tudo" in k) { largarBussola(); C.mexeu = true; apontar(180, 90, 222); }      // norte em cima; ao olhar para cima, o leste fica à esquerda
      else if ("bussola" in k) { if (C.bussola) largarBussola(); else seguir(); }
      else if (k.zoom) { anim++; C.fov *= +k.zoom; limites(); }
      else if (k.modo === "eu") pedirLocal();
      else if (k.modo === "antena") { largarBussola(); C.n++; Object.assign(C, { modo: "antena", aviso: null, ac: new Map(), pronta: false, sel: null, rasto: [], suja: true }); painel(); ler(); }
      else if ("centro" in k) { const c = map.getCenter().wrap(); usarLocal(c.lat, c.lng); }
      else if (k.ver) { const v = visiveis().find((x) => x.a.hex === k.ver); if (v) apontarA(v); }
      else if (k.mapa) verNoMapa(k.mapa);
      else if (k.hex) escolher(k.hex, true);
    });
  }
  let relogio = 0;
  async function abrir() {
    SFX.click(); if (C.aberto) return;
    if (S.replay) closeReplay();
    stopTour(); toggleLayersPanel(false); deselect();
    if (document.body.classList.contains("antena-on") && typeof anFechar === "function") anFechar();     // mapa de alcance (antena.js)
    if (!cv) montar();
    C.aberto = true; C.ultimo = 0; C.pronta = false; C.aviso = null; C.ac = new Map(); C.modo = "antena"; C.mexeu = false; C.perdas = []; C.falhas = 0; htmlAntes = "";
    $("ceu").classList.remove("hidden"); $("btnCeu").setAttribute("aria-expanded", "true");
    painel();
    await prepararAntena({ lat: S.rx.lat, lon: S.rx.lon, alt_m: S.rx.alt_m });
    if (!C.aberto) return;
    C.suja = true; requestAnimationFrame(quadro);
    ler(); clearInterval(relogio); relogio = setInterval(ler, LER_MS);
  }
  function fechar() {
    if (!C.aberto) return;
    largarBussola(); C.aberto = false; C.n++; C.sel = null; C.rasto = []; C.eu = null;          // a localização é esquecida ao fechar
    clearInterval(relogio); $("ceu").classList.add("hidden"); $("btnCeu").setAttribute("aria-expanded", "false"); $("btnCeu").focus();
  }
  $("btnCeu").onclick = abrir;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") fechar(); });
  if (location.hash === "#ceu") abrir();
})();
