// Curiosidade do dia: a data escolhe o facto em curiosidades.json, por isso é igual para todos nesse dia.
(async () => {
  const caixa = document.getElementById("curiosidade");
  if (!caixa) return;
  let factos;
  try {
    const r = await fetch("/static/curiosidades.json");
    if (!r.ok) return;
    factos = (await r.json()).factos;
  } catch (e) { return; }                 // sem dados, a caixa fica escondida
  let diaMostrado = null;
  function mostrar() {
    const h = new Date();
    const dia = Date.UTC(h.getFullYear(), h.getMonth(), h.getDate()) / 86400000;   // dias desde 1970, pela data local
    if (dia === diaMostrado) return;
    diaMostrado = dia;
    const f = factos[dia % factos.length];
    caixa.querySelector(".cur-texto").textContent = f.texto;
    caixa.querySelector(".cur-fonte").href = f.fonte;
    caixa.classList.remove("hidden");
  }
  mostrar();
  setInterval(mostrar, 60000);            // página aberta à meia-noite
})();
