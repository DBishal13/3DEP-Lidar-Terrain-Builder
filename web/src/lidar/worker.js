// Turns raw lidar over a site into grids: the top surface, bare ground, and the points.
import { createLazPerf } from "laz-perf/lib/worker";
import wasm from "laz-perf/lib/worker/laz-perf.wasm?url";
import proj4 from "proj4";
import { fillGaps } from "../engine/derive.js";
import { toPlane } from "../engine/zones.js";
import { findTiles, getTile, unpack } from "./ept.js";
import { verticalScale } from "./units.js";

const R = 6378137, merc = proj4("EPSG:4326", "EPSG:3857");

self.onmessage = async ({ data }) => {
  try {
    const out = await build(data, (done, of) => self.postMessage({ progress: [done, of] }));
    self.postMessage({ result: out }, [out.x.buffer, out.y.buffer, out.z.buffer, out.kind.buffer, out.nth.buffer, out.intensity.buffer, out.surface.buffer, out.bare.buffer]);
  } catch (e) { self.postMessage({ error: e.message }); }
};

async function build({ id, zone, corners, frame, n, ground, spacing, most }, progress) {
  const pts = corners.map((c) => merc.forward(c)), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  let plan;
  try { plan = await findTiles(id, box, spacing, most); }
  catch (e) { throw new Error(/format/.test(e.message) ? e.message : "The USGS lidar files aren't responding. Try again in a minute, or pick another survey."); }
  if (!plan.tiles.length) throw new Error("That survey has no points here. Pick another one.");

  // Web Mercator to State Plane through a 33 x 33 lookup: exact to well under
  // a hundredth of a foot over a site, and far quicker than projecting each point.
  const G = 32, gx = new Float64Array((G + 1) ** 2), gy = new Float64Array((G + 1) ** 2), wide = box[2] - box[0], tall = box[3] - box[1];
  for (let r = 0; r <= G; r++) for (let c = 0; c <= G; c++) {
    const X = box[0] + (wide * c) / G, Y = box[1] + (tall * r) / G;
    const [px, py] = toPlane(zone, (X / R) * (180 / Math.PI), (2 * Math.atan(Math.exp(Y / R)) - Math.PI / 2) * (180 / Math.PI));
    gx[r * (G + 1) + c] = px - frame.x0; gy[r * (G + 1) + c] = frame.y1 - py;
  }

  const laz = await createLazPerf({ locateFile: () => wasm });
  let cap = 1 << 20, count = 0;
  let x = new Float32Array(cap), y = new Float32Array(cap), z = new Float32Array(cap), kind = new Uint8Array(cap), nth = new Uint8Array(cap), intensity = new Uint16Array(cap);
  const grow = (a) => { const b = new a.constructor(cap); b.set(a); return b; };
  const side = n * frame.cell;
  const take = (X, Y, Z, cls, ret, power) => {
    if (cls === 7 || cls === 18) return; // noise
    const u = ((X - box[0]) / wide) * G, v = ((Y - box[1]) / tall) * G;
    if (u < 0 || v < 0 || u > G || v > G) return;
    const c = Math.min(G - 1, u | 0), r = Math.min(G - 1, v | 0), fu = u - c, fv = v - r, i = r * (G + 1) + c, j = i + G + 1;
    const blend = (g) => (g[i] * (1 - fu) + g[i + 1] * fu) * (1 - fv) + (g[j] * (1 - fu) + g[j + 1] * fu) * fv;
    const px = blend(gx), py = blend(gy);
    if (px < 0 || py < 0 || px >= side || py >= side) return;
    if (count === cap) { cap *= 2; [x, y, z, kind, nth, intensity] = [x, y, z, kind, nth, intensity].map(grow); }
    x[count] = px; y[count] = py; z[count] = Z; kind[count] = cls; nth[count] = ret; intensity[count] = power;
    count++;
  };

  let next = 0, done = 0;
  progress(0, plan.tiles.length);
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < plan.tiles.length) {
      const t = plan.tiles[next++];
      let bytes;
      try { bytes = await getTile(t.url); }
      catch { throw new Error("The USGS lidar download stopped partway. Try again in a minute."); }
      unpack(laz, bytes, take);
      progress(++done, plan.tiles.length);
    }
  }));
  if (count < 100) throw new Error("That survey has almost no points here. Pick another one.");
  [x, y, z, kind, nth, intensity] = [x, y, z, kind, nth, intensity].map((a) => a.slice(0, count));

  const cellOf = (i) => Math.min(n - 1, (y[i] / frame.cell) | 0) * n + Math.min(n - 1, (x[i] / frame.cell) | 0);
  const scale = verticalScale(count, (i) => (kind[i] === 2 ? [z[i], ground[cellOf(i)]] : null));
  const top = new Float32Array(n * n).fill(NaN), sum = new Float64Array(n * n), hits = new Uint16Array(n * n);
  let groundPoints = 0;
  for (let i = 0; i < count; i++) {
    z[i] *= scale;
    const k = cellOf(i);
    if (nth[i] <= 1 && !(top[k] >= z[i])) top[k] = z[i];
    if (kind[i] === 2 && hits[k] < 65535) { sum[k] += z[i]; hits[k]++; groundPoints++; }
  }
  const bare = groundPoints ? fillGaps(Float32Array.from(sum, (s, k) => (hits[k] ? s / hits[k] : NaN)), n) : new Float32Array(n * n).fill(NaN);
  return { x, y, z, kind, nth, intensity, surface: fillGaps(top, n), bare, count, cut: plan.cut, feet: scale === 1 };
}
