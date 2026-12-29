// A site boundary from a file: GeoJSON, KML or a zipped shapefile.
const area = (r) => Math.abs(r.reduce((s, [x, y], i) => { const [a, b] = r[(i + 1) % r.length]; return s + x * b - a * y; }, 0)) / 2;

function rings(g) {
  if (Array.isArray(g)) return g.flatMap(rings);
  if (!g) return [];
  if (g.type === "FeatureCollection") return g.features.flatMap(rings);
  if (g.type === "Feature") return rings(g.geometry);
  if (g.type === "GeometryCollection") return g.geometries.flatMap(rings);
  if (g.type === "Polygon") return [g.coordinates[0]];
  if (g.type === "MultiPolygon") return g.coordinates.map((p) => p[0]);
  if (g.type === "LineString" && g.coordinates.length > 3) return [g.coordinates];
  return [];
}

export async function readBoundary(file) {
  const name = file.name.toLowerCase();
  let found;
  try {
    if (name.endsWith(".zip")) found = rings(await (await import("shpjs")).default(await file.arrayBuffer()));
    else if (name.endsWith(".kml")) {
      const doc = new DOMParser().parseFromString(await file.text(), "text/xml");
      found = [...doc.getElementsByTagNameNS("*", "Polygon")].map((p) =>
        p.getElementsByTagNameNS("*", "coordinates")[0].textContent.trim().split(/\s+/).map((t) => t.split(",").map(Number)));
    } else found = rings(JSON.parse(await file.text()));
  } catch { throw new Error("That file couldn't be read. Use GeoJSON, KML or a zipped shapefile."); }
  found = found.map((r) => r.map(([x, y]) => [x, y])).filter((r) => r.length > 2);
  if (!found.length) throw new Error("That file has no polygon in it.");
  const ring = found.sort((a, b) => area(b) - area(a))[0];
  if (ring.some(([x, y]) => !(Math.abs(x) <= 180 && Math.abs(y) <= 90)))
    throw new Error("That file isn't in longitude and latitude. Export it as WGS84, or zip the shapefile with its .prj file.");
  const [a, b] = [ring[0], ring.at(-1)];
  return { ring: a[0] === b[0] && a[1] === b[1] ? ring.slice(0, -1) : ring, others: found.length - 1 };
}

/** 1 for grid cells whose centre is inside ring (site coordinates). */
export function maskOf(ring, frame, n) {
  const out = new Uint8Array(n * n);
  for (let r = 0; r < n; r++) {
    const y = frame.y1 - (r + 0.5) * frame.cell, cuts = [];
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (yi > y !== yj > y) cuts.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
    }
    cuts.sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length; k += 2) {
      const from = Math.max(0, Math.ceil((cuts[k] - frame.x0) / frame.cell - 0.5)), to = Math.min(n - 1, Math.floor((cuts[k + 1] - frame.x0) / frame.cell - 0.5));
      for (let c = from; c <= to; c++) out[r * n + c] = 1;
    }
  }
  return out;
}
