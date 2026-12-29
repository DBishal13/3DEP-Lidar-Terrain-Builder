// Full click-through with the outside services simulated: node test/e2e.mjs [outdir]
// Needs `npx vite build` first. CHROME_PATH can point at an existing Chromium.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { preview } from "vite";
import { fakeGround } from "./fixtures.js";
import { NOAA } from "./noaa-sample.js";
import { toGeoTiff } from "../src/export/raster.js";

const out = process.argv[2] || "/tmp/floodsite-e2e";
mkdirSync(out, { recursive: true });
const server = await preview({ preview: { port: 4179 }, logLevel: "error" });
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"], executablePath: process.env.CHROME_PATH || undefined });
const maker = await browser.newPage(); // a stand-in aerial photo: green lots, grey streets
const photo = await maker.evaluate(() => { const c = Object.assign(document.createElement("canvas"), { width: 600, height: 600 }), g = c.getContext("2d"); g.fillStyle = "#6f8f58"; g.fillRect(0, 0, 600, 600); for (let i = 0; i < 400; i++) { g.fillStyle = ["#50703f", "#c9c4b8", "#8a5f4c", "#86a56b"][i % 4]; g.fillRect((i * 97) % 600, (i * 193) % 600, 22, 16); } return c.toDataURL().split(",")[1]; });
const streets = await maker.evaluate(() => { const c = Object.assign(document.createElement("canvas"), { width: 1000, height: 1000 }), g = c.getContext("2d"); g.fillStyle = "#f4f2ee"; g.fillRect(0, 0, 1000, 1000); g.fillStyle = "#bfdcf2"; g.fillRect(800, 0, 200, 1000); g.strokeStyle = "#b9a9a0"; g.lineWidth = 6; for (let i = 0; i <= 1000; i += 100) { g.strokeRect(i, -9, 0, 1020); g.strokeRect(-9, i, 1020, 0); } g.fillStyle = "#333"; g.font = "22px sans-serif"; for (let i = 0; i < 10; i++) g.fillText("TEST ST " + i, 120, i * 100 + 40); return c.toDataURL().split(",")[1]; });
await maker.close();
let failures = 0;
const check = (ok, what) => { console.log(ok ? "ok  " : "FAIL", what); if (!ok) failures++; };

for (const [name, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1360, height: 850 }]]) {
  if (process.env.ONLY && process.env.ONLY !== name) continue;
  const ctx = await browser.newContext({ viewport, hasTouch: name === "phone", isMobile: name === "phone", deviceScaleFactor: name === "phone" ? 2 : 1 });
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let calls = 0, down = false, noMap = false, backup = false, noLidar = false, noFema = false;
  const asked = [];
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
    if (u.host.startsWith("basemap") && u.pathname.endsWith("/export")) {
      asked.push(u.searchParams.get("bbox"));
      backup ||= u.pathname.includes("USGSImageryOnly");
      return route.fulfill({ contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: Buffer.from(streets, "base64") });
    }
    if (u.host.startsWith("s3-us-west-2")) {
      const f = new URL("./lidar/" + u.pathname.split("/").slice(3).join("/"), import.meta.url);
      if (noLidar) return route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*" } });
      return existsSync(f) ? route.fulfill({ headers: { "access-control-allow-origin": "*" }, body: readFileSync(f) }) : route.fulfill({ status: 404 });
    }
    if (u.host.startsWith("hazards")) {
      if (noFema) return route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*" } });
      const [a, b, c, d] = u.searchParams.get("geometry").split(",").map(Number), w = c - a, h = d - b;
      const box = (l, t, r, e) => ({ rings: [[[a + w * l, d - h * t], [a + w * r, d - h * t], [a + w * r, d - h * e], [a + w * l, d - h * e], [a + w * l, d - h * t]]] });
      const f = (FLD_ZONE, ZONE_SUBTY, STATIC_BFE, geometry) => ({ attributes: { FLD_ZONE, ZONE_SUBTY, STATIC_BFE, DEPTH: -9999, V_DATUM: STATIC_BFE > 0 ? "NAVD88" : "" }, geometry });
      const json = u.pathname.includes("/3/")
        ? { features: [{ attributes: { FIRM_PAN: "12099C0583G", EFF_DATE: 1734652800000 } }] }
        : { features: [f("AE", "COASTAL FLOODPLAIN", 15, box(-0.2, -0.2, 0.62, 1.2)), f("X", "0.2 PCT ANNUAL CHANCE FLOOD HAZARD", -9999, box(0.62, -0.2, 0.75, 1.2)), f("X", "AREA OF MINIMAL FLOOD HAZARD", -9999, box(0.75, -0.2, 1.2, 1.2))] };
      return route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(json) });
    }
    if (u.host.startsWith("hdsc")) return route.fulfill({ contentType: "text/javascript", body: NOAA }); // no CORS header, so this takes the sandboxed route
    if (u.host.startsWith("imagery")) {
      if (noMap) return route.fulfill({ status: 503 });
      const svg = Buffer.from(photo, "base64");
      return route.fulfill({ contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: svg });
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
  check(!(await page.isVisible("#deck")) && !(await page.isVisible("#views")), `${name}: model controls wait for a model`);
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
  await page.waitForTimeout(2200);
  const dry = await page.textContent("#verdict");
  await page.fill("#rain", "8");
  await page.waitForFunction((d) => document.getElementById("verdict").textContent !== d, dry);
  await page.waitForTimeout(400);
  console.log("    ", await page.textContent("#site-meta"), "|", await page.textContent("#verdict"));
  await page.evaluate(() => scrollTo(0, 0));
  await shot("3-result"); await shot("4-full", { fullPage: true });
  const box = await page.locator("#scene canvas").boundingBox(), said = () => page.textContent("#readout");
  const at = (x, y) => [box.x + box.width * x, box.y + box.height * y];
  const press = async (x, y) => (name === "phone" ? page.touchscreen.tap(...at(x, y)) : page.mouse.click(...at(x, y)));
  await press(0.5, 0.42);
  await page.waitForFunction(() => /^Water (from|stays)/.test(document.getElementById("readout").textContent), null, { timeout: 15000 });
  console.log("    ", await said());
  await press(0.62, 0.36); await page.waitForTimeout(300);
  await page.waitForFunction(() => /^Water (from|stays)/.test(document.getElementById("readout").textContent), null, { timeout: 15000 });
  check(true, `${name}: a tap runs water downhill`);
  await shot("5-drop");
  await page.mouse.move(...at(0.5, 0.4)); await page.mouse.down(); await page.mouse.move(...at(0.8, 0.3), { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(500);
  await shot("6-turned");
  check(!/Following/.test(await said()), `${name}: turning the model doesn't drop water`);
  await page.click("#home"); await page.waitForTimeout(300);
  await page.click("[data-tool=section]");
  await press(0.3, 0.42); await page.waitForTimeout(150); await press(0.68, 0.42);
  await page.waitForSelector("#section:not([hidden])");
  const slice = await page.locator("#section-chart").boundingBox();
  await page.mouse.move(slice.x + slice.width * 0.4, slice.y + 30);
  check(/ft along: ground/.test(await said()), `${name}: the section reads out as you slide`);
  await page.evaluate(() => scrollTo(0, 0)); await shot("7-section");
  await page.check("#show-photo"); await page.waitForTimeout(600);
  await page.evaluate(() => scrollTo(0, 0)); await shot("8-photo");
  check(await page.isChecked("#show-photo"), `${name}: photo drapes over the ground`);
  const [x0, , x1] = asked[0].split(",").map(Number);
  check(asked.length === 1 && x1 - x0 === 7500, `${name}: the surrounding map covers five site-widths`);
  await page.uncheck("#show-photo");
  await page.click("[name=around][value=none] + span"); await page.waitForTimeout(200);
  noMap = true; await page.click("[name=around][value=photo] + span"); await page.waitForTimeout(700);
  await page.evaluate(() => scrollTo(0, 0)); await shot("8b-around-photo");
  check(backup && (await page.isHidden("#problem")), `${name}: a backup photo steps in when the sharp one fails`);
  await page.click("[name=around][value=streets] + span"); await page.waitForTimeout(700);
  if (name === "desktop") check(await page.evaluate(() => scrollY === 0 && document.documentElement.scrollHeight <= innerHeight), `${name}: the page itself never scrolls, only the side panel`);
  check(await page.isHidden("#problem"), `${name}: background switches without reloading`);
  await page.click("[data-tool=drop]");
  await page.click("#storm"); await page.waitForTimeout(700);
  await page.evaluate(() => scrollTo(0, 0)); await shot("9-storm");
  await page.waitForFunction(() => document.getElementById("storm").textContent === "Play the storm", null, { timeout: 30000 });
  check(+(await page.inputValue("#rain")) === 8, `${name}: the storm builds to the chosen rain`);
  await page.emulateMedia({ reducedMotion: "reduce" }); // still water, so the rest runs quickly without a graphics card
  await page.click("[data-view=map]"); await page.waitForTimeout(300); await shot("10-map");
  const m = await page.locator("#map").boundingBox();
  await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2); await page.mouse.move(m.x + m.width / 2 + 4, m.y + m.height / 2);
  check(/^Ground -?\d/.test(await said()), `${name}: the map reads the ground under the pointer`);
  await page.click("[data-view='3d']");
  for (const kind of ["dxf", "tif", "geojson", "pdf"]) {
    const [d] = await Promise.all([page.waitForEvent("download"), page.click(`[data-file=${kind}]`)]);
    await d.saveAs(`${out}/${name}-${d.suggestedFilename()}`);
  }
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: no sideways scrolling`);
  const small = await page.$$eval("button, input, select, .interval span", (els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.width && getComputedStyle(e).opacity !== "0" && e.type !== "checkbox" && r.height < 43; }).map((e) => e.id || e.textContent));
  check(!small.length, `${name}: tap targets are big enough ${small}`);
  // Flood zone, design storms and the site report
  await page.waitForFunction(() => document.querySelectorAll("#storms button").length === 4, null, { timeout: 20000 });
  check(/100-year16\.6 in/.test(await page.textContent("#storms")), `${name}: NOAA storms load through the locked-down frame`);
  check(/^The pin is in Zone AE/.test(await page.textContent("#flood-head")), `${name}: names the flood zone`);
  console.log("    ", await page.textContent("#flood-head"), await page.textContent("#flood-more"));
  await page.click("#storms [data-years='100']"); await page.waitForFunction(() => /100-year/.test(document.getElementById("rain-out").textContent));
  await page.waitForTimeout(300); console.log("    ", await page.textContent("#verdict"));
  const under100 = await page.textContent("#verdict");
  await page.locator(".flood").scrollIntoViewIfNeeded(); await shot("f-panel");
  await page.click("#flood-show"); await page.waitForFunction(() => /FEMA's mapped/.test(document.getElementById("layer-note").textContent));
  await page.click("#flood-level"); await page.waitForFunction(() => /^At FEMA's flood level/.test(document.getElementById("verdict").textContent));
  await page.waitForTimeout(700); await page.evaluate(() => scrollTo(0, 0)); await shot("f-level");
  await page.click("#storms [data-years='100']"); await page.waitForFunction((t) => document.getElementById("verdict").textContent === t, under100);
  check((await page.getAttribute("#flood-level", "aria-pressed")) === "false", `${name}: picking a storm drains FEMA's level`);
  const [rep] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.click("#report")]);
  await rep.saveAs(`${out}/${name}-report.pdf`);
  check((await page.textContent("#verdict")) === under100 && (await page.isEnabled("#report")), `${name}: the report leaves the model alone`);
  await page.click("[name=layer][value=ground] + span"); await page.waitForTimeout(600);

  // North arrow, scale and current location
  const turned = () => page.evaluate(() => parseFloat(document.querySelector("#compass svg").style.rotate));
  const barFt = () => page.evaluate(() => { const [t, u] = document.getElementById("scale-text").textContent.replace(",", "").split(" "); return [parseFloat(t) * (u === "mi" ? 5280 : 1), document.querySelector("#scale-bar i").getBoundingClientRect().width]; });
  await page.click("#home"); await page.waitForTimeout(500);
  const before = await turned();
  check(Math.abs(before) > 10, `${name}: the arrow turns with the model`);
  await page.click("#compass"); await page.waitForTimeout(1200);
  check(Math.abs(await turned()) < 0.5, `${name}: tapping the arrow faces north`);
  await page.evaluate(() => scrollTo(0, 0)); await shot("n-north");
  await page.click("[data-view=map]"); await page.waitForTimeout(400);
  const [ft, px] = await barFt(), boxFt = 1500, boxPx = await page.evaluate(() => { const b = document.querySelector(".leaflet-image-layer").getBoundingClientRect(); return b.width; });
  check(Math.abs((px / ft) / (boxPx / boxFt) - 1) < 0.03, `${name}: the map scale matches the 1,500 ft site (${ft} ft is ${px.toFixed(0)} px)`);
  await shot("n-map"); await page.click("[data-view='3d']");
  await ctx.grantPermissions(["geolocation"], { origin: "http://localhost:4179" });
  await ctx.setGeolocation({ latitude: 26.7139, longitude: -80.0530, accuracy: 6 });
  await page.click("#follow"); await page.waitForFunction(() => /^You're here/.test(document.getElementById("readout").textContent));
  console.log("    ", await said()); await page.waitForTimeout(500); await shot("n-me");
  await ctx.setGeolocation({ latitude: 26.70, longitude: -80.10, accuracy: 20 });
  await page.waitForFunction(() => /miles from this site/.test(document.getElementById("readout").textContent)); check(true, `${name}: notices when you leave the site`);
  await page.click("#follow"); check((await page.getAttribute("#follow", "aria-pressed")) === "false", `${name}: following can be turned off`);
  await page.click("#restart"); await page.click("#here"); await page.waitForSelector("body[data-stage=place]");
  check(true, `${name}: starts a site from the current location`); await page.waitForTimeout(300); await shot("n-here");
  await ctx.clearPermissions(); await page.click("#restart"); await page.click("#here"); await page.waitForSelector("#problem:not([hidden])");
  check(/Location is turned off/.test(await page.textContent("#problem")), `${name}: a blocked location is explained`);

  // Terrain builder: a small site over the simulated point cloud
  const start = async (side) => {
    if (await page.isVisible("#restart")) await page.click("#restart");
    await page.fill("#address", "401 clematis st west palm beach"); await page.press("#address", "Enter");
    await page.waitForSelector("body[data-stage=place]");
    if (side) await page.fill("#side", String(side));
  };
  const built = async () => { await page.click("#build"); await page.waitForSelector("body[data-stage=result]", { timeout: 60000 }); await page.waitForTimeout(1800); };
  const layer = async (k) => { await page.click(`[name=layer][value=${k}] + span`); await page.waitForFunction((v) => document.getElementById("layer-note").textContent.startsWith(v), { slope: "How steep", aspect: "Which way", shade: "The ground lit", surface: "Everything", height: "How far", points: "The laser", ground: "Bare" }[k], { timeout: 60000 }); await page.waitForTimeout(1300); await page.evaluate(() => scrollTo(0, 0)); };
  noFema = true; await start(300); await built();
  await page.waitForSelector("#flood-retry:not([hidden])", { timeout: 30000 });
  check(/didn't load/.test(await page.textContent("#flood-head")), `${name}: a FEMA outage isn't shown as no risk`);
  const [thin] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.click("#report")]); await thin.saveAs(`${out}/${name}-report-nofema.pdf`);
  noFema = false; await page.click("#flood-retry"); await page.waitForFunction(() => /^The pin is in/.test(document.getElementById("flood-head").textContent)); check(true, `${name}: and can be tried again`);
  check(/^2019/.test(await page.$eval("#survey", (s) => s.selectedOptions[0].text)), `${name}: picks the newest full survey`);
  for (const k of ["slope", "aspect", "shade"]) { await layer(k); await shot(`l-${k}`); }
  noLidar = true; await page.click("[name=layer][value=surface] + span");
  await page.waitForSelector("#problem:not([hidden])", { timeout: 60000 });
  check(/lidar files aren't responding/.test(await page.textContent("#problem")) && (await page.isChecked("[name=layer][value=shade]")), `${name}: a lidar outage is explained and the old layer stays`);
  noLidar = false;
  for (const k of ["surface", "height", "points"]) { await layer(k); await shot(`l-${k}`); }
  check(/points read/.test(await page.textContent("#survey-note")), `${name}: reads the point cloud`);
  check((await page.textContent("#stretch-out")) === "True to scale", `${name}: buildings are shown true to scale`);
  await layer("surface"); await page.check("#show-photo"); await page.waitForTimeout(700); await page.evaluate(() => scrollTo(0, 0)); await shot("l-surface-photo"); await page.uncheck("#show-photo");
  for (const v of ["aspect", "surface", "height", "bare", "points"]) await page.check(`[name=part][value=${v}]`);
  const [pack] = await Promise.all([page.waitForEvent("download", { timeout: 90000 }), page.click("#builder [type=submit]")]);
  await pack.saveAs(`${out}/${name}-package.zip`);
  await layer("ground");
  check((await page.textContent("#stretch-out")) !== "True to scale", `${name}: the height stretch comes back`);

  // Your own boundary, from a file and by hand
  const ring = [[-80.0541, 26.7139], [-80.0531, 26.7139], [-80.0531, 26.7134], [-80.0536, 26.7130], [-80.0541, 26.7131], [-80.0541, 26.7139]];
  writeFileSync(`${out}/lot_12.geojson`, JSON.stringify({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } }));
  await page.click("#restart");
  await page.setInputFiles("#upload", `${out}/lot_12.geojson`);
  await page.waitForSelector("#boundary-set:not([hidden])");
  check(/acres/.test(await page.textContent("#boundary-note")), `${name}: takes a boundary file from the first screen`);
  await shot("b-file");
  await built(); await page.evaluate(() => scrollTo(0, 0)); await shot("b-built");
  console.log("    ", await page.textContent("#site-name"), "|", await page.textContent("#site-meta"));
  await page.check("[name=part][value=points]"); await page.selectOption("#cell", "5");
  const [clipped] = await Promise.all([page.waitForEvent("download", { timeout: 90000 }), page.click("#builder [type=submit]")]);
  await clipped.saveAs(`${out}/${name}-clipped.zip`);
  for (const k of ["pdf", "dxf"]) { const [d] = await Promise.all([page.waitForEvent("download"), page.click(`[data-file=${k}]`)]); await d.saveAs(`${out}/${name}-lot.${k}`); }
  await start();
  await page.click("#draw");
  const mb = await page.locator("#map").boundingBox();
  for (const [x, y] of [[0.3, 0.3], [0.7, 0.35], [0.6, 0.7]]) await page.mouse.click(mb.x + mb.width * x, mb.y + mb.height * y);
  check(/^3 corners/.test(await page.textContent("#drawing-note")), `${name}: taps add corners`);
  await shot("b-draw");
  await page.click("#done"); await page.waitForSelector("#boundary-set:not([hidden])");
  await page.click("#boundary-clear"); check(await page.isVisible("#side"), `${name}: a boundary can be removed`);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: still no sideways scrolling`);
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
