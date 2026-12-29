// Which USGS lidar surveys cover a site, newest first.
import surveys from "../data/fl-surveys.json";

const inside = (ring, x, y) => {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};
const covers = (s, x, y) => s.polygons.some((p) => inside(p[0], x, y) && !p.slice(1).some((h) => inside(h, x, y)));

const label = (id) => id.replace(/^USGS_LPC_|^ARRA-|_LAS_\d{4}$/g, "").replace(/^FL_/, "").replace(/_?(?:\d{4}-)?\d{4}(?!\d)/, " ").replace(/[_ ]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();

/** corners: the site's four [lon, lat] corners. Returns [{ id, year, name, share }]. */
export function surveysFor(corners) {
  const [a, b, c, d] = corners, spots = [];
  for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
    const u = i / 6, v = j / 6, mix = (k) => (a[k] * (1 - u) + b[k] * u) * (1 - v) + (d[k] * (1 - u) + c[k] * u) * v;
    spots.push([mix(0), mix(1)]);
  }
  return surveys
    .map((s) => ({ id: s.id, year: s.year, name: label(s.id), share: spots.filter(([x, y]) => covers(s, x, y)).length / spots.length }))
    .filter((s) => s.share > 0)
    .sort((p, q) => (q.share > 0.98) - (p.share > 0.98) || q.year - p.year || q.share - p.share);
}
