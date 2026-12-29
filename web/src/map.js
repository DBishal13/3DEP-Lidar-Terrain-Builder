// The map: site placement, the terrain picture and the contour lines.
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import counties from "./data/fl-counties.json";
import { toLonLat } from "./engine/zones.js";
import { isIndex } from "./export/dxf.js";

const FLORIDA = [[24.4, -87.7], [31.05, -79.9]];
const ROOM = { paddingTopLeft: [16, 74], paddingBottomRight: [16, 16] }; // the top row holds the controls
const CLOSE = 11;
const TILES = "https://basemap.nationalmap.gov/arcgis/rest/services";
const credit = 'Map: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS The National Map</a>';

// Leaflet stretches an image to a north-up box; ours arrives as a canvas already drawn that way.
const CanvasOverlay = L.ImageOverlay.extend({
  _initImage() {
    const el = (this._image = this._url);
    el.classList.add("leaflet-image-layer");
    if (this._zoomAnimated) el.classList.add("leaflet-zoom-animated");
    el.onselectstart = el.onmousemove = () => false;
  },
});

export function createMap(el, { onPick, onView }) {
  const map = L.map(el, { zoomControl: false, preferCanvas: true, minZoom: 5, maxZoom: 21, zoomSnap: 0.25 }).fitBounds(FLORIDA, ROOM);
  map.attributionControl.setPrefix(false);
  L.control.zoom({ position: "topright" }).addTo(map);
  const tileUrl = (kind) => `${TILES}/${kind === "photo" ? "USGSImageryOnly" : "USGSTopo"}/MapServer/tile/{z}/{y}/{x}`;
  const tiles = L.tileLayer(tileUrl("streets"), { minZoom: CLOSE, maxNativeZoom: 16, maxZoom: 21, attribution: credit }).addTo(map);
  // From far out, the bundled county outlines are the map. Photos take over close in.
  const chart = L.layerGroup(counties.map((c) =>
    L.polygon(c.polygons.map((p) => p.map((ring) => ring.map(([x, y]) => [y, x]))), { color: "#a98c45", weight: 1, fillColor: "#f3dc93", fillOpacity: 1, interactive: false })));
  const swap = () => (map.getZoom() < CLOSE ? chart.addTo(map) : chart.remove());
  map.on("zoomend", swap);
  swap();
  map.createPane("site").style.zIndex = 450;
  const lines = L.layerGroup().addTo(map);
  const renderer = L.canvas({ padding: 0.3 });
  const box = L.polygon([], { color: "#a41269", weight: 3, fill: false, pane: "site", interactive: false }).addTo(map);
  const pin = L.marker([0, 0], { draggable: true, keyboard: false, icon: L.divIcon({ className: "pin", html: "<i></i>", iconSize: [22, 22], iconAnchor: [11, 26] }) });
  const sketch = L.layerGroup().addTo(map);
  let overlay, picking = true;
  pin.on("dragend", () => { const p = pin.getLatLng(); onPick(p.lng, p.lat); });
  map.on("click", (e) => picking && onPick(e.latlng.lng, e.latlng.lat));
  // Web Mercator stretches with latitude, so the scale is worked out at the middle of the view.
  const report = () => onView({ turn: 0, pxPerFt: (256 * 2 ** map.getZoom()) / (40075016.686 * Math.cos((map.getCenter().lat * Math.PI) / 180)) / (3937 / 1200) });
  map.on("move zoom", report);
  queueMicrotask(report);
  const me = L.marker([0, 0], { interactive: false, keyboard: false, icon: L.divIcon({ className: "me", html: "<i></i>", iconSize: [22, 22] }) });
  const about = L.circle([0, 0], { radius: 1, color: "#1f5fe0", weight: 1.5, fillOpacity: 0.12, pane: "site", interactive: false });
  new ResizeObserver(() => map.invalidateSize()).observe(el);

  return {
    map,
    place(lon, lat, corners, fit) {
      pin.setLatLng([lat, lon]).addTo(map);
      box.setLatLngs(corners.map(([x, y]) => [y, x]));
      if (fit) map.fitBounds(box.getBounds(), { padding: [28, 28], maxZoom: 18 });
    },
    /** The boundary while it's being drawn: a dot per corner and the line so far. */
    sketch(ring) {
      sketch.clearLayers();
      if (!ring?.length) return;
      box.setLatLngs([]); pin.remove();
      const at = ring.map(([x, y]) => [y, x]), style = { color: "#a41269", weight: 3, pane: "site", interactive: false };
      L.polygon(at, { ...style, fillOpacity: 0.12 }).addTo(sketch);
      for (const p of at) L.circleMarker(p, { ...style, radius: 6, fillColor: "#fff", fillOpacity: 1 }).addTo(sketch);
    },
    report,
    /** p: { lon, lat, within (feet) } or null. */
    setMe(p) {
      if (!p) { me.remove(); about.remove(); return; }
      me.setLatLng([p.lat, p.lon]).addTo(map);
      about.setLatLng([p.lat, p.lon]).setRadius(p.within / (3937 / 1200)).addTo(map);
    },
    setPicking(on) { picking = on; on ? pin.dragging?.enable() : pin.dragging?.disable(); },
    fit() { map.fitBounds(box.getBounds(), { paddingTopLeft: [12, 74], paddingBottomRight: [12, 12] }); },
    /** picture: site canvas in State Plane, row 0 north. Rotated by a hair to sit true on the map. */
    drawGround(picture, frame, size, zone) {
      const w = size * frame.cell, at = (x, y) => { const [lon, lat] = toLonLat(zone, x, y); return L.CRS.EPSG3857.project(L.latLng(lat, lon)); };
      const nw = at(frame.x0, frame.y1), ne = at(frame.x0 + w, frame.y1), sw = at(frame.x0, frame.y1 - w), se = at(frame.x0 + w, frame.y1 - w);
      const xs = [nw, ne, sw, se].map((p) => p.x), ys = [nw, ne, sw, se].map((p) => p.y);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const px = Math.min(1800, picture.width * 1.5), s = px / (maxX - minX);
      const canvas = document.createElement("canvas");
      canvas.width = px; canvas.height = Math.round((maxY - minY) * s);
      const paint = (pic) => {
        const g = canvas.getContext("2d");
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, canvas.width, canvas.height);
        const n = pic.width;
        g.setTransform(((ne.x - nw.x) * s) / n, (-(ne.y - nw.y) * s) / n, ((sw.x - nw.x) * s) / n, (-(sw.y - nw.y) * s) / n, (nw.x - minX) * s, (maxY - nw.y) * s);
        g.drawImage(pic, 0, 0);
      };
      paint(picture);
      const un = (x, y) => L.CRS.EPSG3857.unproject(L.point(x, y));
      overlay?.remove();
      overlay = new CanvasOverlay(canvas, L.latLngBounds(un(minX, minY), un(maxX, maxY))).addTo(map);
      return paint;
    },
    drawContours(contours, interval, zone) {
      lines.clearLayers();
      const sets = { index: [], minor: [] };
      for (const { level, points } of contours)
        sets[isIndex(level, interval) ? "index" : "minor"].push(points.map(([x, y]) => { const [lon, lat] = toLonLat(zone, x, y); return [lat, lon]; }));
      L.polyline(sets.minor, { renderer, color: "#8a5a1e", weight: 0.9, opacity: 0.75, interactive: false, smoothFactor: 0.7 }).addTo(lines);
      L.polyline(sets.index, { renderer, color: "#6b410e", weight: 2, interactive: false, smoothFactor: 0.7 }).addTo(lines);
    },
    setBackground(kind) {
      if (kind === "none") return void tiles.remove();
      tiles.setUrl(tileUrl(kind)).addTo(map);
    },
    clear() {
      sketch.clearLayers(); map.fitBounds(FLORIDA, ROOM); overlay?.remove(); overlay = null; lines.clearLayers(); box.setLatLngs([]); pin.remove(); },
  };
}
