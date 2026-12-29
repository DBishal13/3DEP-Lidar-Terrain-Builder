import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { createLazPerf } from "laz-perf/lib/node";
import { aspect, coarsen, fillGaps, hillshade, slope } from "../src/engine/derive.js";
import { maskOf } from "../src/boundary.js";
import { findTiles, getTile, unpack } from "../src/lidar/ept.js";
import { surveysFor } from "../src/lidar/surveys.js";
import { verticalScale, M_TO_FT } from "../src/lidar/units.js";
import { toLas } from "../src/export/las.js";

const here = (p) => new URL(p, import.meta.url);

describe("layers match GDAL", () => {
  const ref = JSON.parse(readFileSync(here("./layers-reference.json"))), n = ref.n, z = Float32Array.from(ref.z);
  const worst = (out, want, turn) => {
    let w = 0, k = 0;
    for (let r = 1; r < n - 1; r++) for (let c = 1; c < n - 1; c++) { let d = Math.abs(out[r * n + c] - want[k++]); if (turn) d = Math.min(d, 360 - d); w = Math.max(w, d); }
    return w;
  };
  test("slope", () => expect(worst(slope(z, n, 3), ref.slope)).toBeLessThan(0.01));
  test("aspect", () => expect(worst(aspect(z, n, 3), ref.aspect, true)).toBeLessThan(0.05));
  test("hillshade", () => expect(worst(hillshade(z, n, 3, 300, 40, 2), ref.hillshade)).toBeLessThan(1.01)); // GDAL rounds to whole numbers
  test("missing ground stays missing and doesn't spread", () => {
    const h = Float32Array.from(z); h[5 * n + 5] = NaN;
    const s = slope(h, n, 3);
    expect(s[5 * n + 5]).toBeNaN(); expect(s.filter((v) => v !== v).length).toBe(1);
  });
});

test("gaps fill smoothly and known cells are untouched", () => {
  const n = 64, z = Float32Array.from({ length: n * n }, (_, i) => 5 + (i % n) * 0.1), h = z.map((v, i) => ((((i / n) | 0) > 20 && ((i / n) | 0) < 30 && i % n > 20 && i % n < 32) ? NaN : v)), f = fillGaps(h, n);
  f.forEach((v, i) => expect(Math.abs(v - z[i])).toBeLessThan(Number.isFinite(h[i]) ? 1e-9 : 0.5));
});
test("coarser cells keep the average", () => {
  const n = 30, z = Float32Array.from({ length: n * n }, (_, i) => (i * 7) % 13);
  const c = coarsen(z, n, 3, 5), mean = (a) => a.reduce((p, q) => p + q, 0) / a.length;
  expect([c.n, c.cell]).toEqual([18, 5]); expect(mean(c.z)).toBeCloseTo(mean(z), 4);
});
test("heights in feet and in metres are both recognised", () => {
  const g = Array.from({ length: 500 }, (_, i) => 3 + (i % 40) / 4);
  expect(verticalScale(500, (i) => [g[i] + 0.1, g[i]])).toBe(1);
  expect(verticalScale(500, (i) => [g[i] / M_TO_FT + 0.03, g[i]])).toBe(M_TO_FT);
});
test("a boundary masks exactly its own cells", () => {
  const m = maskOf([[0, 0], [30, 0], [30, -60], [0, -60]], { x0: 0, y1: 0, cell: 3 }, 30);
  expect(m.reduce((a, b) => a + b, 0)).toBe(10 * 20); expect(m[9]).toBe(1); expect(m[10]).toBe(0);
});
test("the newest survey that covers the whole site comes first", () => {
  const at = (x, y) => surveysFor([[x, y], [x + 0.003, y], [x + 0.003, y - 0.003], [x, y - 0.003]]);
  expect(at(-80.055, 26.7145)[0]).toMatchObject({ id: "FL_Peninsular_FDEM_PalmBeach_2019", year: 2019, share: 1 });
  expect(at(-81.38, 28.54)[0].year).toBe(2018);
  expect(at(-90, 35)).toEqual([]);
});

describe("reading an Entwine cloud", () => {
  let laz;
  const box = JSON.parse(readFileSync(here("./lidar/ept.json"))).boundsConforming, all = [box[0], box[1], box[3], box[4]];
  beforeAll(async () => {
    laz = await createLazPerf();
    vi.stubGlobal("fetch", async (u) => new Response(readFileSync(here("./lidar/" + u.split("/test/")[1]))));
  });
  test("every point is found once and unpacks to the right place", async () => {
    const { tiles, total, cut } = await findTiles("test", all, 0.01, 1e7);
    expect(cut).toBe(false); expect(total).toBe(62000);
    let n = 0; const kinds = {};
    for (const t of tiles) unpack(laz, await getTile(t.url), (x, y, z, cls, ret) => {
      n++; kinds[cls] = (kinds[cls] || 0) + 1;
      if (x < box[0] - 1 || x > box[3] + 1 || y < box[1] - 1 || y > box[4] + 1 || ret !== 1) throw new Error("misplaced point");
    });
    expect(n).toBe(62000); expect(kinds[7]).toBe(40); expect(kinds[6]).toBeGreaterThan(1000);
  });
  test("a small box needs few tiles, and a point limit is honoured", async () => {
    const cx = (all[0] + all[2]) / 2, cy = (all[1] + all[3]) / 2, whole = await findTiles("test", all, 0.01, 1e7);
    const few = await findTiles("test", [cx, cy, cx + 5, cy + 5], 0.01, 1e7);
    expect(few.tiles.length).toBeLessThan(whole.tiles.length);
    const capped = await findTiles("test", all, 0.01, 30000);
    expect(capped.cut).toBe(true); expect(capped.total).toBeLessThanOrEqual(30000);
  });
});

test("LAS header counts and extents are right", () => {
  const p = { x: [1, 2, 3], y: [4, 5, 6], z: [7, 8, 9], kind: [2, 5, 6], nth: [1, 1, 2], intensity: [10, 20, 30] };
  const b = toLas(p, { x0: 960000.5, y1: 860000 }, 2236, (x) => x > 1), d = new DataView(b.buffer);
  expect(d.getUint32(107, true)).toBe(2); expect(d.getFloat64(179, true)).toBeCloseTo(960003.5, 3); expect(d.getFloat64(203, true)).toBeCloseTo(859994, 3);
});
