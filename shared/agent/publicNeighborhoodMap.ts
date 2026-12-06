import type { PublicAgentPageRenderInput } from "./agentPageTypes";
import { readCustomNeighborhoodBoundary } from "./neighborhoodCustomBoundary";
import { boundaryBounds, readBoundaryGeometry } from "./neighborhoodListingGeo";
import { OSM_TILE_ORIGIN, OSM_TILE_SIZE } from "./neighborhoodMapTiles";
import type { publicRealEstateCopy } from "./publicRealEstateLocale";

export function renderPublicNeighborhoodMap(
  data: PublicAgentPageRenderInput,
  text: (key: keyof typeof publicRealEstateCopy) => string,
): string {
  const neighborhood = data.neighborhood;
  if (!neighborhood) return "";
  const custom = readCustomNeighborhoodBoundary(neighborhood.customBoundary);
  const official = neighborhood.customBoundary == null && data.neighborhoodListings?.boundaryStatus === "verified"
    ? readBoundaryGeometry(data.neighborhoodListings.officialMapBoundary) : null;
  const geometry = custom ?? official;
  if (!geometry) return "";

  // Only serialize validated geometry. Listing markers are read from compliance-filtered cards.
  const geometryData = JSON.stringify({ geometry: { type: geometry.type, coordinates: geometry.coordinates }, bounds: boundaryBounds(geometry) }).replace(/</g, "\\u003c");
  return `<section id="neighborhood-map" aria-labelledby="neighborhood-map-title">
    <h2 id="neighborhood-map-title">${text("Neighborhood map")}</h2>
    <p id="neighborhood-map-source">${custom
      ? text("Area drawn by this agent; it is not an official municipal neighborhood boundary.")
      : text("Official neighborhood boundary")}</p>
    <div class="neighborhood-map-viewport" tabindex="0" role="region" aria-labelledby="neighborhood-map-title" aria-describedby="neighborhood-map-source">
      <div class="neighborhood-map-layer">
        <div class="neighborhood-map-tiles" aria-hidden="true"></div>
        <svg class="neighborhood-map-outline" aria-hidden="true"><path fill-rule="evenodd" /></svg>
        <div class="neighborhood-map-markers"></div>
      </div>
      <div class="neighborhood-map-controls" hidden>
        <button type="button" data-map-zoom="1" aria-label="${text("Zoom in")}">+</button>
        <button type="button" data-map-zoom="-1" aria-label="${text("Zoom out")}">−</button>
        <button type="button" data-map-fit aria-label="${text("Fit neighborhood boundary")}">⌂</button>
      </div>
    </div>
    <p class="neighborhood-map-attribution" dir="ltr">© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors</p>
    <script type="application/json" id="neighborhood-map-data">${geometryData}</script>
  </section>`;
}

export const publicNeighborhoodMapCss = `
  #neighborhood-map { margin: 2rem 0; }
  #neighborhood-map h2 { margin: 0 0 .35rem; }
  #neighborhood-map-source { margin: 0 0 .75rem; color: #475569; }
  .neighborhood-map-viewport { position: relative; height: clamp(260px, 46vw, 420px); overflow: hidden;
    border: 1px solid #cbd5e1; border-radius: .75rem; background: #e9eef1; isolation: isolate; }
  @media (min-width: 861px) {
    .neighborhood-map-viewport { height: clamp(360px, 40vw, 500px); }
  }
  .neighborhood-map-viewport[data-ready] { cursor: grab; touch-action: none; }
  .neighborhood-map-viewport[data-dragging] { cursor: grabbing; }
  .neighborhood-map-layer, .neighborhood-map-tiles, .neighborhood-map-outline, .neighborhood-map-markers { position: absolute; inset: 0; }
  .neighborhood-map-tiles, .neighborhood-map-outline, .neighborhood-map-markers { pointer-events: none; }
  .neighborhood-map-tiles img { position: absolute; width: 256px; height: 256px; max-width: none; }
  .neighborhood-map-outline { width: 100%; height: 100%; overflow: visible; }
  .neighborhood-map-outline path { fill: #04785738; stroke: #065f46; stroke-width: 3px; }
  .neighborhood-map-controls { position: absolute; inset-block-start: .6rem; inset-inline-end: .6rem; }
  .neighborhood-map-controls:not([hidden]) { display: grid; gap: .25rem; }
  .neighborhood-map-controls button { width: 2.5rem; height: 2.5rem; border: 1px solid #64748b; border-radius: .4rem;
    color: #0f172a; background: white; cursor: pointer; font-size: 1.15rem; }
  .neighborhood-map-marker { position: absolute; width: 28px; height: 28px; transform: translate(-50%, -50%);
    border: 3px solid white; border-radius: 50%; box-shadow: 0 1px 5px #0f172a; background: #065f46; pointer-events: auto; }
  .neighborhood-map-marker:focus-visible { outline: 3px solid #0f172a; z-index: 1; }
  .neighborhood-map-attribution { text-align: end; font-size: .75rem; margin: .3rem 0 0; }
`;

export const publicNeighborhoodMapScript = `
(function () {
  const map = document.querySelector(".neighborhood-map-viewport");
  const layer = map.querySelector(".neighborhood-map-layer");
  const tileLayer = map.querySelector(".neighborhood-map-tiles");
  const outline = map.querySelector("path");
  const markerLayer = map.querySelector(".neighborhood-map-markers");
  const tileSize = ${OSM_TILE_SIZE};
  const tiles = new Map();
  let config, projectedRings, center, zoom, drag, moved = false, adjusted = false;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  function project(lon, lat) {
    const rad = clamp(lat, -85.0511, 85.0511) * Math.PI / 180;
    return [(lon + 180) / 360, (1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2];
  }
  function draw() {
    const scale = tileSize * 2 ** zoom;
    const left = center[0] * scale - map.clientWidth / 2;
    const top = center[1] * scale - map.clientHeight / 2;
    const visible = new Set();
    for (let x = Math.floor(left / tileSize); x <= Math.floor((left + map.clientWidth) / tileSize); x++) {
      for (let y = Math.floor(top / tileSize); y <= Math.floor((top + map.clientHeight) / tileSize); y++) {
        const count = 2 ** zoom;
        if (x < 0 || x >= count || y < 0 || y >= count) continue;
        const key = [zoom, x, y].join("/");
        visible.add(key);
        let img = tiles.get(key);
        if (!img) {
          img = document.createElement("img");
          img.alt = "";
          img.draggable = false;
          img.decoding = "async";
          img.src = "${OSM_TILE_ORIGIN}/" + key + ".png";
          tileLayer.append(img);
          tiles.set(key, img);
        }
        img.style.left = (x * tileSize - left) + "px";
        img.style.top = (y * tileSize - top) + "px";
      }
    }
    for (const [key, img] of tiles) if (!visible.has(key)) { img.remove(); tiles.delete(key); }
    const point = ([x, y]) => [x * scale - left, y * scale - top];
    outline.setAttribute("d", projectedRings.map(ring => "M" + ring.map(p => point(p).join(",")).join("L") + "Z").join(" "));
    const markers = [];
    for (const card of document.querySelectorAll("#neighborhood-properties [data-map-point]")) {
      const link = card.querySelector(".card-img-link");
      if (!link) continue;
      const [x, y] = point(project(...JSON.parse(card.dataset.mapPoint)));
      if (x < 14 || y < 14 || x > map.clientWidth - 14 || y > map.clientHeight - 14) continue;
      const marker = document.createElement("a");
      marker.className = "neighborhood-map-marker";
      marker.href = link.href;
      marker.target = "_blank";
      marker.rel = "noopener noreferrer";
      marker.title = card.dataset.fullAddress;
      marker.setAttribute("aria-label", marker.title);
      marker.style.left = x + "px";
      marker.style.top = y + "px";
      markers.push(marker);
    }
    markerLayer.replaceChildren(...markers);
  }
  function fit() {
    adjusted = false;
    const b = config.bounds;
    const [left, top] = project(b.minLon, b.maxLat);
    const [right, bottom] = project(b.maxLon, b.minLat);
    center = [(left + right) / 2, (top + bottom) / 2];
    zoom = clamp(Math.floor(Math.log2(Math.min(
      Math.max(1, map.clientWidth - 64) / ((right - left) * tileSize),
      Math.max(1, map.clientHeight - 64) / ((bottom - top) * tileSize)
    ))), 0, 18);
    draw();
  }
  function pan(dx, dy) {
    const scale = tileSize * 2 ** zoom;
    adjusted = true;
    center = [clamp(center[0] + dx / scale, 0, 1), clamp(center[1] + dy / scale, 0, 1)];
    draw();
  }
  function changeZoom(delta) { zoom = clamp(zoom + delta, 0, 19); adjusted = true; draw(); }
  function start() {
    config = JSON.parse(document.getElementById("neighborhood-map-data").textContent);
    const rings = config.geometry.type === "Polygon" ? config.geometry.coordinates : config.geometry.coordinates.flat();
    projectedRings = rings.map(ring => ring.map(([lon, lat]) => project(lon, lat)));
    fit();
    map.dataset.ready = "";
    map.querySelector(".neighborhood-map-controls").hidden = false;
    map.querySelector("[data-map-fit]").addEventListener("click", fit);
    map.querySelectorAll("[data-map-zoom]").forEach(button =>
      button.addEventListener("click", () => changeZoom(Number(button.dataset.mapZoom))));
    map.addEventListener("keydown", event => {
      if (event.target !== map) return;
      const shifts = { ArrowLeft: [-80, 0], ArrowRight: [80, 0], ArrowUp: [0, -80], ArrowDown: [0, 80] };
      if (shifts[event.key]) pan(...shifts[event.key]);
      else if (event.key === "+" || event.key === "=") changeZoom(1);
      else if (event.key === "-") changeZoom(-1);
      else return;
      event.preventDefault();
    });
    map.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0 || event.target.closest("button,a")) return;
      moved = false;
      drag = [event.clientX, event.clientY];
      map.setPointerCapture(event.pointerId);
      map.dataset.dragging = "";
    });
    map.addEventListener("pointermove", event => {
      if (!drag || !event.isPrimary) return;
      const dx = event.clientX - drag[0], dy = event.clientY - drag[1];
      moved ||= Math.abs(dx) + Math.abs(dy) > 2;
      layer.style.transform = "translate(" + dx + "px," + dy + "px)";
    });
    function end(event) {
      if (!drag || !event.isPrimary) return;
      layer.style.transform = "";
      delete map.dataset.dragging;
      if (moved && event.type === "pointerup") pan(drag[0] - event.clientX, drag[1] - event.clientY);
      drag = null;
    }
    map.addEventListener("pointerup", end);
    map.addEventListener("pointercancel", end);
    const resize = () => adjusted ? draw() : fit();
    if ("ResizeObserver" in window) new ResizeObserver(resize).observe(map);
    else window.addEventListener("resize", resize);
    const listings = document.getElementById("listings-grid");
    if (listings) new MutationObserver(draw).observe(listings, { childList: true, subtree: true });
  }
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); start(); }
    });
    observer.observe(map);
  } else start();
})();
`;
