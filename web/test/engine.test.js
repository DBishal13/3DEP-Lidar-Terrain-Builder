import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { fromArrayBuffer } from "geotiff";
import { prepare, simulate } from "../src/engine/ponding.js";
import { contours, smooth, tidy } from "../src/engine/contours.js";
import { countyAt, toLonLat, toPlane, ZONES } from "../src/engine/zones.js";
import { exportUrl, planGrid } from "../src/engine/dem.js";
import { toGeoTiff } from "../src/export/raster.js";
import { toDxf } from "../src/export/dxf.js";
import { fakeGround } from "./fixtures.js";

describe("ponding matches the original Python model", () => {
  const cases = JSON.parse(readFileSync(new URL("./ponding-reference.json", import.meta.url)));
  test.each(cases.map((c, i) => [i, c]))("case %i", (_, c) => {
    const s = prepare(Float64Array.from(c.z, (v) => v ?? NaN), c.rows, c.cols, 3, c.minDepth);
    expect(s.nDep).toBe(c.nDep);
    for (const run of c.runs) {
      const r = simulate(s, run.rain, run.runoff);
      expect(r.rainVolume).toBeCloseTo(run.volume, 4);
      expect(r.offGrid).toBeCloseTo(run.off, 4);
      expect(r.stored + r.offGrid).toBeCloseTo(r.rainVolume, 4);
      let worst = 0;
      run.depth.forEach((d, i) => { worst = Math.max(worst, Math.abs(d - r.depth[i])); });
      expect(worst).toBeLessThan(1e-5);
    }
  });
});

describe("contours", () => {
  test("a cone gives closed circles at the right radius", () => {
    const n = 101, z = new Float32Array(n * n);
    for (let i = 0; i < z.length; i++) z[i] = 20 - Math.hypot((i % n) - 50, ((i / n) | 0) - 50) * 0.3;
    const lines = contours(z, n, n, { x0: 1000, y1: 5000, cell: 3 }, 2).filter((l) => l.level >= 6 && l.level < 20);
    expect(lines.map((l) => l.level)).toEqual([6, 8, 10, 12, 14, 16, 18]);
    for (const { level, points } of lines) {
      expect(points[0]).toEqual(points.at(-1));
      for (const [x, y] of points)
        expect(Math.abs(Math.hypot(x - 1151.5, y - 4848.5) - ((20 - level) / 0.3) * 3)).toBeLessThan(0.5);
    }
  });
  test("every vertex of rough ground sits on its level, and gaps are left alone", () => {
    const n = 120, z = fakeGround(n, 9);
    z.fill(NaN, 50 * n + 40, 50 * n + 60);
    for (const { level, points } of contours(z, n, n, { x0: 0, y1: 0, cell: 1 }, 0.5))
      for (const [x, y] of points) {
        const c = x - 0.5, r = -y - 0.5, at = (rr, cc) => z[rr * n + cc];
        const onRow = Math.abs(r - Math.round(r)) < 1e-6, onCol = Math.abs(c - Math.round(c)) < 1e-6;
        expect(onRow || onCol).toBe(true);
        const r0 = onRow ? Math.round(r) : Math.floor(r), c0 = onCol ? Math.round(c) : Math.floor(c);
        const far = onRow ? (onCol ? at(r0, c0) : at(r0, c0 + 1)) : at(r0 + 1, c0);
        const t = onRow ? c - c0 : r - r0;
        expect(Math.abs(at(r0, c0) * (1 - t) + far * t - level)).toBeLessThan(1e-3);
      }
  });
});

describe("State Plane", () => {
  // Reference values from PROJ (pyproj, always_xy)
  const ref = JSON.parse(readFileSync(new URL("./plane-reference.json", import.meta.url)));
  test.each(ref)("$zone $lon $lat", ({ zone, lon, lat, x, y }) => {
    const p = toPlane(zone, lon, lat);
    expect(Math.hypot(p[0] - x, p[1] - y)).toBeLessThan(0.05);
    const b = toLonLat(zone, x, y);
    expect(b[0]).toBeCloseTo(lon, 6); expect(b[1]).toBeCloseTo(lat, 6);
  });
  test("counties resolve to their official zone", () => {
    const z = (lon, lat) => { const c = countyAt(lon, lat); return c && `${c.name} ${c.zone}`; };
    expect(z(-80.0536, 26.7134)).toBe("Palm Beach east");
    expect(z(-82.4572, 27.9506)).toBe("Hillsborough west");
    expect(z(-84.2807, 30.4383)).toBe("Leon north");
    expect(z(-81.7826, 24.5551)).toBe("Monroe east");
    expect(z(-84.388, 33.749)).toBeNull();
  });
});

test("the request to USGS is a whole-cell square with a runoff margin", () => {
  const g = planGrid(960000.7, 870000.2, 900);
  const [w, s, e, n] = new URL(exportUrl(g, 2236)).searchParams.get("bbox").split(",").map(Number);
  expect(e - w).toBe(1500); expect(n - s).toBe(1500); expect(g.size).toBe(500); expect(g.siteSize).toBe(300);
});

test("GeoTIFF reads back with its position and values", async () => {
  const z = Float32Array.from([1.5, 2, NaN, 4]);
  const img = await (await fromArrayBuffer(toGeoTiff(z, 2, { x0: 946000, y1: 863000, cell: 3 }, 2236))).getImage();
  expect([...(await img.readRasters())[0]]).toEqual([1.5, 2, -9999, 4]);
  expect(img.getBoundingBox()).toEqual([946000, 862994, 946006, 863000]);
  expect(img.getGeoKeys().ProjectedCSTypeGeoKey).toBe(2236);
});

test("a full-size site is quick enough to feel live", () => {
  const n = 1200, z = fakeGround(n, 3);
  let t = performance.now();
  const s = prepare(z, n, n, 3, 0.1);
  const prep = performance.now() - t;
  t = performance.now(); simulate(s, 0.7, 0.6); const sim = performance.now() - t;
  t = performance.now(); const l = tidy(contours(smooth(z, n, n), n, n, { x0: 0, y1: 0, cell: 3 }, 1), 60); const con = performance.now() - t;
  console.log({ prep, sim, con, lowSpots: s.nDep, lines: l.length });
  expect(prep).toBeLessThan(15000); expect(sim).toBeLessThan(600);
  expect(toDxf(l, { interval: 1, frame: { x0: 0, y1: 0, cell: 3 }, size: n })).toMatch(/EOF\r\n$/);
});

test("zones carry the EPSG codes used in every export", () => {
  expect(Object.values(ZONES).map((z) => z.epsg)).toEqual([2236, 2237, 2238]);
});
