/* =============================================================================
   STAER Radar – mapa base desenhado pelo site
   Os mapas "Claro", "Escuro" e "Rosa" são vetoriais: as linhas e as letras são
   desenhadas no próprio ecrã, por isso ficam nítidas em qualquer resolução.
   Dados: OpenStreetMap, servidos pela OpenFreeMap (grátis, sem chave).
   ============================================================================= */
"use strict";
const PALETAS = {
  claro: { terra: "#f8f5f2", agua: "#c5deea", verde: "#e4ecdb", gelo: "#ffffff", urbano: "#eee7e6", fronteira: "#b793a5", regiao: "#dccbd3", estrada: "#ffffff", orla: "#ddd0d2",
    pista: "#b8a9b1", predio: "#e6dcdc", letra: "#4b3341", letra2: "#80697a", mar: "#5d8aa3", halo: "#f8f5f2" },
  rosa: { terra: "#fff6f9", agua: "#f5c9da", verde: "#fbe6ee", gelo: "#ffffff", urbano: "#fdeaf1", fronteira: "#c65f8d", regiao: "#ecbfd1", estrada: "#ffffff", orla: "#efcddb",
    pista: "#d18bab", predio: "#f7dbe6", letra: "#6b2547", letra2: "#a45f80", mar: "#b0557f", halo: "#fff6f9" },
  escuro: { terra: "#2b1c2e", agua: "#170e1b", verde: "#2a2230", gelo: "#3b2d3f", urbano: "#332237", fronteira: "#8a5c7c", regiao: "#4a3350", estrada: "#46304b", orla: "#2b1c2e",
    pista: "#7a5a78", predio: "#38263c", letra: "#ecd6e4", letra2: "#b291a8", mar: "#7f6a92", halo: "#1c1220" },
};
function estiloMapa(k) {
  const c = PALETAS[k], nome = ["coalesce", ["get", "name:pt"], ["get", "name:latin"], ["get", "name"]];
  const f = (id, sl, filter, paint, x = {}) => ({ id, type: "fill", source: "m", "source-layer": sl, ...(filter ? { filter } : {}), paint, ...x });
  const l = (id, sl, filter, cor, larg, x = {}) => ({ id, type: "line", source: "m", "source-layer": sl, filter, layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": cor, "line-width": larg, ...(x.paint || {}) }, ...(x.minzoom ? { minzoom: x.minzoom } : {}) });
  const t = (id, sl, filter, tam, cor, x = {}) => ({ id, type: "symbol", source: "m", "source-layer": sl, filter, ...(x.minzoom ? { minzoom: x.minzoom } : {}), ...(x.maxzoom ? { maxzoom: x.maxzoom } : {}),
    layout: { "text-field": nome, "text-font": [x.font || "Noto Sans Regular"], "text-size": tam, "text-max-width": 8, "text-padding": x.pad || 6, ...(x.layout || {}) },
    paint: { "text-color": cor, "text-halo-color": c.halo, "text-halo-width": 1.4 } });
  const z = (...p) => ["interpolate", ["exponential", 1.4], ["zoom"], ...p];
  const classe = (...v) => ["in", ["get", "class"], ["literal", v]];
  const lugar = (v, min, max) => ["all", ["==", ["get", "class"], v], ["<=", ["coalesce", ["get", "rank"], 9], ["step", ["zoom"], min, 5, min + 2, 6, max]]];
  return {
    version: 8, glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: { m: { type: "vector", url: "https://tiles.openfreemap.org/planet" } },
    layers: [
      { id: "terra", type: "background", paint: { "background-color": c.terra } },
      f("verde", "landcover", classe("wood", "grass"), { "fill-color": c.verde, "fill-opacity": 0.8 }),
      f("gelo", "landcover", classe("ice"), { "fill-color": c.gelo }),
      f("urbano", "landuse", classe("residential", "suburb", "neighbourhood"), { "fill-color": c.urbano }),
      f("agua", "water", ["!=", ["get", "brunnel"], "tunnel"], { "fill-color": c.agua }),
      l("rios", "waterway", classe("river"), c.agua, z(7, 0.6, 14, 4), { minzoom: 7 }),
      f("pista-a", "aeroway", ["==", ["geometry-type"], "Polygon"], { "fill-color": c.pista, "fill-opacity": 0.35 }, { minzoom: 11 }),
      l("pista", "aeroway", ["all", ["==", ["geometry-type"], "LineString"], classe("runway")], c.pista, z(9, 1, 12, 4, 16, 34), { minzoom: 9 }),
      l("taxi", "aeroway", ["all", ["==", ["geometry-type"], "LineString"], classe("taxiway")], c.pista, z(12, 0.6, 16, 9), { minzoom: 12 }),
      l("ruas", "transportation", classe("tertiary", "minor", "service"), c.estrada, z(12, 0.6, 18, 12), { minzoom: 12 }),
      l("vias-o", "transportation", classe("motorway", "trunk", "primary", "secondary"), c.orla, z(7, 0.8, 10, 2, 18, 24), { minzoom: 7 }),
      l("vias", "transportation", classe("motorway", "trunk", "primary", "secondary"), c.estrada, z(9, 0.6, 10, 1.2, 18, 20), { minzoom: 9 }),
      f("predios", "building", null, { "fill-color": c.predio }, { minzoom: 14 }),
      l("regioes", "boundary", ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]], c.regiao, 1, { minzoom: 5, paint: { "line-dasharray": [3, 2] } }),
      l("fronteiras", "boundary", ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]], c.fronteira, z(2, 0.6, 8, 1.8)),
      t("mar", "water_name", ["==", ["geometry-type"], "Point"], z(2, 11, 8, 15), c.mar, { font: "Noto Sans Italic", layout: { "text-letter-spacing": 0.08 } }),
      t("vilas", "place", classe("town"), z(8, 11, 14, 15), c.letra2, { minzoom: 8 }),
      t("aldeias", "place", classe("village", "suburb"), z(11, 11, 15, 14), c.letra2, { minzoom: 11 }),
      t("cidades", "place", lugar("city", 3, 14), z(4, 11, 10, 17), c.letra, { minzoom: 4, maxzoom: 15 }),
      t("aeroportos", "aerodrome_label", ["has", "iata"], 11.5, c.fronteira, { minzoom: 8, font: "Noto Sans Bold", layout: { "text-field": ["get", "iata"] } }),
      t("paises", "place", classe("country"), z(2, 10.5, 6, 16), c.letra, { maxzoom: 7, font: "Noto Sans Bold", layout: { "text-letter-spacing": 0.04 } }),
    ],
  };
}
/** Camada Leaflet do mapa vetorial, ou null se este browser não tiver WebGL. */
function camadaVetorial(k) {
  if (!PALETAS[k] || !L.maplibreGL || camadaVetorial.falhou) return null;
  try {
    return L.maplibreGL({ style: estiloMapa(k), pane: "base", fadeDuration: 0,
      attributionControl: { customAttribution: '&copy; <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>, &copy; OpenMapTiles, &copy; OpenStreetMap' } });
  } catch (e) { camadaVetorial.falhou = true; console.warn("mapa vetorial:", e); return null; }
}
