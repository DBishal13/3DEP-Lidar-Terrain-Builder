import "@fontsource-variable/overpass/wght.css";
import "./style.css";
import { createMap } from "./map.js";
import { findAddress } from "./geocode.js";
import { fetchGround, planGrid } from "./engine/dem.js";
import { countyAt, toLonLat, toPlane, ZONES } from "./engine/zones.js";
import { paintGround, WET_FT, withWater } from "./paint.js";

const $ = (id) => document.getElementById(id);
const worker = new Worker(new URL("./engine/worker.js", import.meta.url), { type: "module" });
const waiting = new Map();
let ticket = 0;
worker.onmessage = ({ data }) => {
  const w = waiting.get(data.id);
  waiting.delete(data.id);
  data.error ? w.reject(new Error(data.error)) : w.resolve(data.result);
};
const run = (job, args, transfer = []) =>
  new Promise((resolve, reject) => { waiting.set(++ticket, { resolve, reject }); worker.postMessage({ id: ticket, job, args }, transfer); });

let site = null; // where: { lon, lat, name, county, zone }
let model = null; // what we worked out there
const view = createMap($("map"), { onPick: (lon, lat) => place({ lon, lat, name: `${lat.toFixed(5)}, ${lon.toFixed(5)}` }, false) });

const stage = (s) => { document.body.dataset.stage = s; view.setPicking(s !== "result"); };
const problem = (msg) => { $("problem").hidden = !msg; $("problem").textContent = msg || ""; };
const busy = (msg) => { $("busy").hidden = !msg; $("busy").firstElementChild.textContent = msg || ""; };
const interval = () => +document.querySelector("[name=interval]:checked").value;
const acres = (sqft) => sqft / 43560;

function corners(side = +$("side").value) {
  const [cx, cy] = toPlane(site.zone, site.lon, site.lat), g = planGrid(cx, cy, side), w = g.siteSize * g.cell;
  const x = g.x0 + g.pad * g.cell, y = g.y1 - g.pad * g.cell;
  return [[x, y], [x + w, y], [x + w, y - w], [x, y - w]].map((p) => toLonLat(site.zone, ...p));
}
function showSide() {
  const s = +$("side").value;
  $("side-out").textContent = `${s.toLocaleString()} ft square, ${acres(s * s).toFixed(acres(s * s) < 10 ? 1 : 0)} acres`;
}
function place(where, fit = true) {
  problem();
  const county = countyAt(where.lon, where.lat);
  if (!county) return problem("That spot is outside Florida. FloodSite only covers Florida for now.");
  site = { ...where, county: county.name, zone: county.zone };
  stage("place");
  showSide();
  view.place(site.lon, site.lat, corners(), fit || view.map.getZoom() < 14);
}

$("find").addEventListener("submit", async (e) => {
  e.preventDefault();
  problem();
  const button = e.submitter ?? e.target.querySelector("button");
  button.disabled = true;
  try { place(await findAddress($("address").value)); document.activeElement?.blur(); }
  catch (err) { problem(err.message); }
  finally { button.disabled = false; }
});
$("side").addEventListener("input", () => { showSide(); view.place(site.lon, site.lat, corners(), true); });

$("build").addEventListener("click", async () => {
  problem();
  $("build").disabled = true;
  try {
    const [cx, cy] = toPlane(site.zone, site.lon, site.lat), grid = planGrid(cx, cy, +$("side").value);
    busy("Getting the ground from USGS");
    const z = await fetchGround(grid, ZONES[site.zone].epsg);
    busy("Working out where water runs");
    const { ground, frame } = await run("prepare", { z, grid }, [z.buffer]);
    const heights = ground.filter(Number.isFinite).sort();
    if (!heights.length) throw new Error("USGS has no ground elevation here. Try a nearby spot on land.");
    const n = grid.siteSize;
    model = { ground, frame, n, side: n * frame.cell, heights, low: heights[0], high: heights.at(-1), mean: heights.reduce((a, b) => a + b, 0) / heights.length, depth: null, inches: 0 };
    // Tint from the 2nd to 98th percentile so one ditch doesn't flatten the picture.
    const q = (p) => heights[Math.floor((heights.length - 1) * p)];
    model.base = paintGround(ground, n, frame.cell, q(0.02), q(0.98));
    model.paint = view.drawGround(withWater(model.base, null, n), frame, n, site.zone);
    $("rain").value = 0;
    $("show-photo").checked = false;
    $("site-name").textContent = site.name.replace(/, FL, \d{5}$/, "");
    $("site-meta").textContent = `${site.county} County, ${acres(model.side ** 2).toFixed(1)} acres, ground ${model.low.toFixed(1)} to ${model.high.toFixed(1)} ft (NAVD88)`;
    await Promise.all([redrawContours(), redrawRain()]);
    stage("result");
    view.fit();
    $("panel").scrollTop = 0;
    $("site-name").focus({ preventScroll: true });
  } catch (err) { problem(err.message); }
  finally { busy(); $("build").disabled = false; }
});

async function redrawContours() {
  const i = interval(), lines = await run("contours", { interval: i });
  if (i !== interval()) return;
  Object.assign(model, { lines, interval: i });
  view.drawContours(lines, i, site.zone);
}

// While the slider moves, only the latest position is worth computing.
let raining = false, rainAgain = false;
async function redrawRain() {
  if (raining) { rainAgain = true; return; }
  raining = true;
  do {
    rainAgain = false;
    const inches = +$("rain").value, runoff = +$("runoff").value;
    $("rain-out").textContent = inches ? `${inches} inches` : "None";
    const depth = inches ? await run("rain", { inches, runoff }) : null;
    Object.assign(model, { depth, inches, runoff });
    model.paint(withWater(model.base, depth, model.n));
    summarise();
  } while (rainAgain);
  raining = false;
}

function summarise() {
  const { depth, inches, n, frame, ground, heights } = model;
  let wet = 0, deepest = 0, atPin = 0;
  if (depth) {
    const [px, py] = toPlane(site.zone, site.lon, site.lat), pc = (px - frame.x0) / frame.cell, pr = (frame.y1 - py) / frame.cell, R = 50 / frame.cell;
    for (let i = 0; i < depth.length; i++) {
      const d = depth[i];
      if (d < WET_FT) continue;
      wet++;
      if (d > deepest) deepest = d;
      if (d > atPin && Math.hypot((i % n) + 0.5 - pc, Math.floor(i / n) + 0.5 - pr) <= R) atPin = d;
    }
  }
  Object.assign(model, { wetAcres: acres(wet * frame.cell ** 2), wetShare: wet / heights.length, deepest, atPin });
  const deep = (ft) => (ft < 1 ? `${Math.max(1, Math.round(ft * 12))} in` : `${ft.toFixed(1)} ft`);
  $("verdict").textContent = !inches
    ? "Move the slider to see where rain collects."
    : !wet
      ? `${inches} inches of rain runs off without ponding here.`
      : `Water stands on ${Math.max(1, Math.round(model.wetShare * 100))}% of the site, up to ${deep(deepest)} deep. ` +
        (atPin ? `Within 50 ft of the pin it reaches ${deep(atPin)}.` : "The ground within 50 ft of the pin stays clear.");
  drawProfile(ground, depth);
}

/** Share of the site at each elevation, with the ponded part in blue. */
function drawProfile(ground, depth) {
  const bins = 40, { low, high } = model, span = Math.max(0.5, high - low), dry = new Float64Array(bins), wet = new Float64Array(bins);
  for (let i = 0; i < ground.length; i++) {
    if (!Number.isFinite(ground[i])) continue;
    const b = Math.min(bins - 1, Math.floor(((ground[i] - low) / span) * bins));
    (depth && depth[i] >= WET_FT ? wet : dry)[b]++;
  }
  const top = Math.max(...dry.map((v, i) => v + wet[i])), w = 320 / bins;
  let bars = "";
  for (let i = 0; i < bins; i++) {
    const a = (wet[i] / top) * 70, b = (dry[i] / top) * 70, x = (i * w).toFixed(1);
    bars += `<rect x="${x}" y="${(74 - a).toFixed(1)}" width="${w + 0.2}" height="${a.toFixed(1)}" fill="#3e8fbd"/><rect x="${x}" y="${(74 - a - b).toFixed(1)}" width="${w + 0.2}" height="${b.toFixed(1)}" fill="#e3b75d"/>`;
  }
  $("profile").innerHTML = `${bars}<path d="M0 74.5H320" stroke="#162936" stroke-width="1.5"/><text x="0" y="91">${low.toFixed(1)} ft</text><text x="160" y="91" text-anchor="middle">${((low + high) / 2).toFixed(1)} ft</text><text x="320" y="91" text-anchor="end">${high.toFixed(1)} ft</text>`;
  $("profile-note").textContent = `How much of the site sits at each elevation${depth ? ", with ponded ground in blue" : ""}. Average ${model.mean.toFixed(1)} ft.`;
}

$("rain").addEventListener("input", redrawRain);
$("runoff").addEventListener("change", redrawRain);
document.querySelectorAll("[name=interval]").forEach((r) => r.addEventListener("change", redrawContours));
$("show-photo").addEventListener("change", (e) => view.showPhoto(e.target.checked));
$("restart").addEventListener("click", () => { view.clear(); model = null; $("readout").hidden = true; problem(); stage("find"); $("address").value = ""; $("address").focus({ preventScroll: true }); });

// Point at (or tap) the ground to read it.
function read(e) {
  if (!model || document.body.dataset.stage !== "result") return;
  const [x, y] = toPlane(site.zone, e.latlng.lng, e.latlng.lat);
  const c = Math.floor((x - model.frame.x0) / model.frame.cell), r = Math.floor((model.frame.y1 - y) / model.frame.cell);
  const v = c >= 0 && r >= 0 && c < model.n && r < model.n ? model.ground[r * model.n + c] : NaN;
  $("readout").hidden = !Number.isFinite(v);
  if (!Number.isFinite(v)) return;
  const d = model.depth?.[r * model.n + c] ?? 0;
  $("readout").textContent = `Ground ${v.toFixed(1)} ft${d >= WET_FT ? `, water ${d.toFixed(1)} ft deep` : ""}`;
}
view.map.on("mousemove", read).on("click", read);

const makers = {
  async dxf() {
    const { toDxf } = await import("./export/dxf.js"), z = ZONES[site.zone];
    return ["contours.dxf", "application/dxf", toDxf(model.lines, { interval: model.interval, frame: model.frame, size: model.n, notes: [`FloodSite contours, NAD83 State Plane ${z.label} (EPSG:${z.epsg}), US survey feet, elevations NAVD88 feet`, "Ground: USGS 3D Elevation Program. For planning only, not a survey."] })];
  },
  async tif() {
    const { toGeoTiff } = await import("./export/raster.js");
    return ["ground-ft.tif", "image/tiff", toGeoTiff(model.ground, model.n, model.frame, ZONES[site.zone].epsg)];
  },
  async geojson() {
    const { toGeoJson } = await import("./export/geojson.js");
    return ["contours.geojson", "application/geo+json", toGeoJson(model.lines, site.zone, model.interval)];
  },
  async pdf() {
    const { toPdf } = await import("./export/sheet.js");
    const { doc } = await toPdf({
      title: site.name.replace(/, FL, \d{5}$/, ""), county: site.county, zone: ZONES[site.zone], center: [site.lon, site.lat],
      frame: model.frame, size: model.n, lines: model.lines, interval: model.interval, stats: model,
      picture: withWater(model.base, model.depth, model.n).toDataURL("image/png"),
      date: new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
    });
    return ["plan-sheet.pdf", "application/pdf", doc.output("arraybuffer")];
  },
};
document.querySelectorAll("[data-file]").forEach((b) => b.addEventListener("click", async () => {
  problem();
  b.disabled = true;
  try {
    const [name, type, body] = await makers[b.dataset.file]();
    const slug = site.name.split(", FL")[0].toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "site";
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([body], { type })), download: `${slug}-${name}` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch (err) { problem(`That file couldn't be made: ${err.message}`); }
  finally { b.disabled = false; }
}));
