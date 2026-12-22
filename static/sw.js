// Service worker da app (Fase 3): permite instalar a app e abrir a interface sem rede.
// Interface -> rede primeiro, cache se estiver offline; API -> sempre rede (tempo real).
const CACHE = "staer-v24";
const SHELL = [
  "/", "/static/style.css", "/static/app.js", "/static/liveries.js", "/static/mundo.js", "/static/estado.js", "/static/espaco.js", "/static/antena.js", "/static/antena.css", "/static/icones.js", "/static/mapabase.js", "/static/curiosidades.js", "/static/curiosidades.json", "/static/radio.js", "/static/ceu.js", "/static/ceu.css", "/static/ceu_antena.json",
  "/static/fontes/figtree-latin-wght-normal.woff2", "/static/fontes/bricolage-grotesque-latin-wght-normal.woff2", "/manifest.webmanifest",
  "/static/icons/icon-192.png", "/static/icons/icon-512.png", "/static/icons/favicon.svg",
  "/static/vendor/leaflet/leaflet.css",
  "/static/vendor/leaflet/leaflet.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.pathname.startsWith("/api/") || url.pathname.startsWith("/data/")) return;
  if (url.origin !== location.origin) return;      // mapas e fotografias de outros sites: nunca se guardam cópias
  if (url.pathname.endsWith(".mp3")) return;        // o som vem em pedidos parciais (206), que a cache não aceita
  e.respondWith(
    fetch(e.request).then((r) => {
      const copy = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request))
  );
});
