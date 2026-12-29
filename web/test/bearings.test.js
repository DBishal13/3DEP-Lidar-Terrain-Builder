import { expect, test } from "vitest";
import { facingName, scaleStep } from "../src/bearings.js";

test("the scale bar picks round steps that fit, and its length is true", () => {
  for (const pxPerFt of [0.00002, 0.0013, 0.02, 0.11, 0.5, 3, 41]) {
    const s = scaleStep(pxPerFt);
    expect(s.px).toBeLessThanOrEqual(96.001); expect(s.px).toBeGreaterThan(38); // steps are at most 2.5 times apart
    expect(s.px).toBeCloseTo(s.feet * pxPerFt, 6);
  }
  expect(scaleStep(0.4)).toMatchObject({ feet: 200, px: 80, text: "200 ft" });
  expect(scaleStep(96 / 5280 / 3)).toMatchObject({ feet: 10560, text: "2 mi" });
});
test("directions are named", () => {
  expect([0, 44, 90, -90, 180, 359, 720].map(facingName)).toEqual(["north", "north-east", "east", "west", "south", "north", "north"]);
});
