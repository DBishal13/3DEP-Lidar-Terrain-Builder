// Full click-through with the outside services simulated: node test/e2e.mjs [outdir]
// Needs `npx vite build` first. CHROME_PATH can point at an existing Chromium.
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { preview } from "vite";
import { fakeGround } from "./fixtures.js";
import { toGeoTiff } from "../src/export/raster.js";

const out = process.argv[2] || "/tmp/floodsite-e2e";
mkdirSync(out, { recursive: true });
const server = await preview({ preview: { port: 4179 }, logLevel: "error" });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
let failures = 0;
const check = (ok, what) => { console.log(ok ? "ok  " : "FAIL", what); if (!ok) failures++; };

for (const [name, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1360, height: 850 }]]) {
  const ctx = await browser.newContext({ viewport, hasTouch: name === "phone", isMobile: name === "phone", deviceScaleFactor: name === "phone" ? 2 : 1 });
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let calls = 0, down = false;
  await page.route(/^https:/, async (route) => {
    const u = new URL(route.request().url());
    if (u.host.startsWith("geocoding")) {
      const cb = u.searchParams.get("callback"), miss = /nowhere/.test(u.searchParams.get("address"));
      return route.fulfill({ contentType: "text/javascript", body: `${cb}(${JSON.stringify({ result: { addressMatches: miss ? [] : [{ coordinates: { x: -80.053596, y: 26.713419 }, matchedAddress: "401 CLEMATIS ST, WEST PALM BEACH, FL, 33401" }] } })})` });
    }
    if (u.host.startsWith("elevation")) {
      calls++;
      if (down || calls === 1) return route.fulfill({ status: 502, headers: { "access-control-allow-origin": "*" }, body: "Bad Gateway" });
      const n = +u.searchParams.get("size").split(",")[0];
      const m = fakeGround(n, 3).map((v) => (v * 1200) / 3937);
      return route.fulfill({ contentType: "image/tiff", headers: { "access-control-allow-origin": "*" }, body: Buffer.from(toGeoTiff(m, n, { x0: 0, y1: 0, cell: 3 }, 2236)) });
    }
    return route.abort();
  });
  const shot = (s, o) => page.screenshot({ path: `${out}/${name}-${s}.png`, ...o });
  await page.goto("http://localhost:4179/");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
  await shot("1-find");
  const chart = await page.evaluate(() => { const c = document.querySelector("#map .leaflet-overlay-pane canvas"); return c ? c.getContext("2d").getImageData(0, 0, c.width, c.height).data.filter((v, i) => i % 4 === 3 && v).length : 0; });
  check(chart > 5000, `${name}: opens on a map of Florida`);
  await page.fill("#address", "nowhere"); await page.press("#address", "Enter");
  await page.waitForSelector("#problem:not([hidden])");
  check(/No match/.test(await page.textContent("#problem")), `${name}: unknown address explains itself`);
  await page.fill("#address", "33.749, -84.388"); await page.press("#address", "Enter");
  await page.waitForFunction(() => /outside Florida/.test(document.getElementById("problem").textContent));
  check(true, `${name}: refuses sites outside Florida`);
  await page.fill("#address", "401 clematis st west palm beach"); await page.press("#address", "Enter");
  await page.waitForSelector("body[data-stage=place]");
  await page.fill("#side", "1500");
  await shot("2-place");
  await page.click("#build");
  await page.waitForSelector("body[data-stage=result]", { timeout: 30000 });
  check(calls === 2, `${name}: retried after a 502`);
  await page.waitForTimeout(400);
  const dry = await page.textContent("#verdict");
  await page.fill("#rain", "8");
  await page.waitForFunction((d) => document.getElementById("verdict").textContent !== d, dry);
  await page.waitForTimeout(400);
  console.log("    ", await page.textContent("#site-meta"), "|", await page.textContent("#verdict"));
  await page.evaluate(() => scrollTo(0, 0));
  await shot("3-result"); await shot("4-full", { fullPage: true });
  const box = await page.locator("#map").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  check(/^Ground -?\d/.test(await page.textContent("#readout")), `${name}: reads the ground under the pointer`);
  for (const kind of ["dxf", "tif", "geojson", "pdf"]) {
    const [d] = await Promise.all([page.waitForEvent("download"), page.click(`[data-file=${kind}]`)]);
    await d.saveAs(`${out}/${name}-${d.suggestedFilename()}`);
  }
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: no sideways scrolling`);
  const small = await page.$$eval("button, input, select, .interval span", (els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.width && getComputedStyle(e).opacity !== "0" && e.type !== "checkbox" && r.height < 43; }).map((e) => e.id || e.textContent));
  check(!small.length, `${name}: tap targets are big enough ${small}`);
  await page.click("#restart"); down = true;
  await page.fill("#address", "26.7134, -80.0536"); await page.press("#address", "Enter");
  await page.waitForSelector("body[data-stage=place]"); await page.click("#build");
  await page.waitForSelector("#problem:not([hidden])", { timeout: 20000 });
  check(/isn't responding/.test(await page.textContent("#problem")) && (await page.isEnabled("#build")), `${name}: an outage is explained and can be retried`);
  check(!errors.length, `${name}: no script errors ${errors}`);
  await ctx.close();
}
await browser.close();
await server.close();
process.exit(failures ? 1 : 0);
