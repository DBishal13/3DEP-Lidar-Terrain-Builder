// Reads the part of a USGS point cloud that falls on a site. The clouds are
// Entwine Point Tiles: a tree of small LAZ files, coarse at the root.
export const ROOT = "https://s3-us-west-2.amazonaws.com/usgs-lidar-public";

async function getJson(url) {
  for (let t = 0; ; t++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (res.ok) return await res.json();
      if (res.status === 403 || res.status === 404) throw new Error("missing");
      throw new Error(`error ${res.status}`);
    } catch (e) { if (t >= 2 || e.message === "missing") throw e; }
  }
}
export async function getTile(url) {
  for (let t = 0; ; t++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(45000) });
      if (!res.ok) throw new Error(`error ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    } catch (e) { if (t >= 2) throw e; }
  }
}

/** Tiles touching box [minX, minY, maxX, maxY] (Web Mercator), coarse first,
 *  stopping at `spacing` metres between points or `most` points in all. */
export async function findTiles(id, box, spacing, most) {
  const base = `${ROOT}/${id}`, info = await getJson(`${base}/ept.json`);
  if (info.dataType !== "laszip") throw new Error("This survey is stored in a format FloodSite can't read. Pick another one.");
  const [x0, y0, , x1] = info.bounds, size = x1 - x0;
  const tiles = [];
  let level = [["0-0-0-0", await getJson(`${base}/ept-hierarchy/0-0-0-0.json`)]], total = 0, cut = false;
  for (let d = 0; level.length; d++) {
    const step = size / 2 ** d;
    if (d && step / info.span < spacing / 1.6) break;
    const here = [];
    for (let [key, tree] of level) {
      let count = tree[key];
      if (count === undefined) continue;
      if (count === -1) { tree = await getJson(`${base}/ept-hierarchy/${key}.json`); count = tree[key]; }
      if (count > 0) here.push({ key, count, tree });
    }
    const sum = here.reduce((a, t) => a + t.count, 0);
    if (total + sum > most && d) { cut = true; break; }
    total += sum;
    tiles.push(...here.map(({ key, count }) => ({ key, count, url: `${base}/ept-data/${key}.laz` })));
    level = [];
    for (const { key, tree } of here) {
      const [, x, y, z] = key.split("-").map(Number), half = step / 2;
      for (let i = 0; i < 8; i++) {
        const cx = 2 * x + (i & 1), cy = 2 * y + ((i >> 1) & 1), cz = 2 * z + (i >> 2);
        const ax = x0 + cx * half, ay = y0 + cy * half;
        if (ax > box[2] || ax + half < box[0] || ay > box[3] || ay + half < box[1]) continue;
        level.push([`${d + 1}-${cx}-${cy}-${cz}`, tree]);
      }
    }
  }
  return { tiles, total, cut };
}

/** Unpack one LAZ tile, calling visit(x, y, z, class, return number, intensity). */
export function unpack(laz, bytes, visit) {
  const file = laz._malloc(bytes.length);
  laz.HEAPU8.set(bytes, file);
  const zip = new laz.LASZip();
  try {
    zip.open(file, bytes.length);
    const head = new DataView(bytes.buffer, bytes.byteOffset), f = (o) => head.getFloat64(o, true);
    const [sx, sy, sz, ox, oy, oz] = [131, 139, 147, 155, 163, 171].map(f);
    const modern = zip.getPointFormat() >= 6, length = zip.getPointLength(), at = laz._malloc(length);
    for (let i = 0, n = zip.getCount(); i < n; i++) {
      zip.getPoint(at);
      const heap = laz.HEAPU8, p = at >> 0;
      const int = (o) => heap[p + o] | (heap[p + o + 1] << 8) | (heap[p + o + 2] << 16) | (heap[p + o + 3] << 24);
      visit(int(0) * sx + ox, int(4) * sy + oy, int(8) * sz + oz,
        modern ? heap[p + 16] : heap[p + 15] & 31, modern ? heap[p + 14] & 15 : heap[p + 14] & 7, heap[p + 12] | (heap[p + 13] << 8));
    }
    laz._free(at);
  } finally { zip.delete(); laz._free(file); }
}
