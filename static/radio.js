// Rádio dos aviões: botão que liga e desliga uma GRAVAÇÃO de pilotos e controladores (não é em direto).
// Som: excertos de "Air Traffic Control Communication" (controlo aéreo de Praga), Luboš Šmídl,
//      Universidade da Boémia Ocidental, licença CC BY-NC-SA 4.0 (sem fins comerciais, com créditos).
//      http://hdl.handle.net/11858/00-097C-0000-0001-CCA1-0
//      Alterações: escolhidos 9 diálogos, silêncios cortados, volume ajustado, convertido para MP3.
(() => {
  const botao = document.getElementById("btnRadio");
  if (!botao) return;
  const estado = botao.querySelector(".radio-estado");
  let som = null;                          // só é descarregado quando se liga pela primeira vez
  function mostrar(ligado, texto) {
    botao.classList.toggle("on", ligado);
    botao.setAttribute("aria-pressed", ligado);
    estado.textContent = texto || (ligado ? "ligado" : "desligado");
  }
  botao.addEventListener("click", async () => {
    if (som && !som.paused) { som.pause(); return; }
    if (!som) {
      som = new Audio("/static/radio_atc.mp3");
      som.loop = true;
      som.volume = 0.6;
      som.addEventListener("play", () => mostrar(true));
      som.addEventListener("pause", () => mostrar(false));
    }
    try { await som.play(); }
    catch (e) { if (e.name !== "AbortError") { som = null; mostrar(false, "não foi possível tocar"); } }
  });
})();
