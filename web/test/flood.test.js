import { expect, describe, test } from "vitest";
import { explain, onGrid, readZones } from "../src/flood/fema.js";
import { parse, pick } from "../src/flood/storms.js";
import { floodWords, fullBy, stormWords } from "../src/flood/findings.js";
import { cellsIn } from "../src/boundary.js";
import { NOAA } from "./noaa-sample.js";

test("NOAA's 24-hour storms are read from its own table (West Palm Beach)", () => {
  expect(parse(NOAA)).toEqual([{ years: 10, inches: 9.38 }, { years: 25, inches: 12 }, { years: 100, inches: 16.6 }, { years: 500, inches: 22.8 }]);
});
test("a changed or broken storm table is refused, not guessed at", () => {
  expect(() => parse("result = 'none';")).toThrow();
  expect(() => pick([[1, 2, 3]])).toThrow();
  const rows = JSON.parse(NOAA.match(/quantiles = (\[\[.*?\]\]);/)[1].replace(/'/g, '"'));
  expect(() => pick(rows.map((r) => r.slice().reverse()))).toThrow();
});

describe("FEMA zones", () => {
  const feature = (FLD_ZONE, ZONE_SUBTY, STATIC_BFE = -9999, V_DATUM = "", ring = [[0, 0], [30, 0], [30, -30], [0, -30], [0, 0]], DEPTH = -9999) => ({ attributes: { FLD_ZONE, ZONE_SUBTY, STATIC_BFE, V_DATUM, DEPTH }, geometry: { rings: [ring] } });
  test("the kinds FEMA returned nearby are explained correctly", () => {
    const risk = (zone, kind) => explain({ zone, kind }).risk;
    expect(risk("X", "AREA OF MINIMAL FLOOD HAZARD")).toBe("low");
    expect(risk("X", "0.2 PCT ANNUAL CHANCE FLOOD HAZARD IN COASTAL ZONE")).toBe("some");
    expect(risk("AE", "COASTAL FLOODPLAIN")).toBe("high");
    expect(risk("VE", "COASTAL FLOODPLAIN")).toBe("high");
    expect(risk("X", "AREA WITH REDUCED FLOOD HAZARD DUE TO ACCREDITED LEVEE SYSTEM")).toBe("some");
    expect(risk("D", "")).toBe("unknown"); expect(risk("AREA NOT INCLUDED", "")).toBe("unknown"); expect(risk("OPEN WATER", "")).toBe("water");
    expect(explain({ zone: "AE", kind: "FLOODWAY" }).label).toMatch(/floodway/);
  });
  test("-9999 means no value, and errors are not read as no risk", () => {
    const [z] = readZones({ features: [feature("X", "AREA OF MINIMAL FLOOD HAZARD")] });
    expect([z.bfe, z.depth]).toEqual([null, null]);
    expect(() => readZones({ error: { code: 500 } })).toThrow();
  });
  test("water fills to the flood level only inside its zone, and never in the wrong datum", () => {
    const n = 20, frame = { x0: 0, y1: 0, cell: 3 }, ground = new Float32Array(n * n).fill(4); ground[0] = 9;
    const go = (datum) => onGrid(readZones({ features: [feature("AE", "COASTAL FLOODPLAIN", 7, datum)] }), ground, frame, n, cellsIn);
    const g = go("NAVD88");
    expect(g.levels).toBe(true); expect(g.water[0]).toBe(0); expect(g.water[1]).toBe(3); expect(g.water[15]).toBe(0); expect(g.which[15]).toBe(0);
    expect(go("NGVD29").levels).toBe(false);
  });
  test("a hole in a zone stays out of it", () => {
    const m = cellsIn([[[0, 0], [30, 0], [30, -30], [0, -30]], [[9, -9], [21, -9], [21, -21], [9, -21]]], { x0: 0, y1: 0, cell: 3 }, 10);
    expect(m.reduce((a, b) => a + b, 0)).toBe(100 - 16);
  });
  test("the summary gets above and below the right way round", () => {
    const zone = { ...readZones({ features: [feature("AE", "COASTAL FLOODPLAIN", 7, "NAVD88")] })[0] };
    const say = (ground, z = zone) => floodWords({ pin: { zone: z, ground }, shares: [{ zone: z, share: 0.4 }], panel: null }).join(" ");
    expect(say(5.2)).toMatch(/ground at the pin is 5\.2 ft, 1\.8 ft below it.*40% of the site is in a high-risk zone/);
    expect(say(8.5)).toMatch(/1\.5 ft above it/);
    expect(say(5, { ...zone, datum: "NGVD29" })).toMatch(/can't be compared/);
  });
});

test("storm words", () => {
  expect(stormWords([{ years: 100, inches: 16.6, wetShare: 0.12, deepest: 2.13, atPin: 0.4 }]).join(" ")).toBe("A 100-year storm here is 16.6 inches in 24 hours. Water could stand on 12% of the site, up to 2.1 ft deep. In that storm, water within 50 ft of the pin could reach 5 in.");
  expect(stormWords([])).toEqual([]);
});
test("says when bigger storms can't show more ponding", () => {
  const r = (years, wetShare, deepest) => ({ years, wetShare, deepest });
  expect(fullBy([r(10, 0.05, 1), r(25, 0.1, 3.3), r(100, 0.1, 3.3), r(500, 0.1, 3.3)])).toMatch(/full in the 25-year storm/);
  expect(fullBy([r(10, 0.05, 1), r(500, 0.1, 3.3)])).toBe(""); expect(fullBy([r(10, 0, 0), r(500, 0, 0)])).toBe(""); expect(fullBy([])).toBe("");
});
