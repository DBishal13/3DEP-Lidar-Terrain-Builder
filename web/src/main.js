import "@fontsource-variable/overpass/wght.css";
import "./style.css";
import { createMap } from "./map.js";
import { findAddress } from "./geocode.js";
import { fetchGround, planGrid } from "./engine/dem.js";
import { countyAt, toLonLat, toPlane, ZONES } from "./engine/zones.js";
import { AROUND, fetchAround, fetchPhoto } from "./engine/photo.js";
import { isIndex } from "./export/dxf.js";
import { cellsIn, maskOf, readBoundary } from "./boundary.js";
import { fetchZones, onGrid } from "./flood/fema.js";
import { floodWords, fullBy, groundWords, stormWords } from "./flood/findings.js";
import { fetchStorms } from "./flood/storms.js";
import { showBearings } from "./bearings.js";
import { follow, whereAmI } from "./locate.js";
import { surveysFor } from "./lidar/surveys.js";
import { drape, KINDS, paintGround, paintLayer, paintZones, WET_FT, withWater, zoneColor } from "./paint.js";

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
const bearings = (v) => showBearings($("compass"), $("scale-bar"), v);
const view = createMap($("map"), { onView: (v) => mode === "map" && bearings(v), onPick: (lon, lat) => drawing ? addCorner(lon, lat) : place({ lon, lat, name: `${lat.toFixed(5)}, ${lon.toFixed(5)}` }, false) });

// The 3D model loads the first time it's needed. Without WebGL the map does the job.
let scene = null, mode = "map", tool = "drop";
async function loadScene() {
  if (scene) return scene;
  try {
    const { createScene } = await import("./scene.js");
    $("scene").hidden = false;
    scene = createScene($("scene"), { onHover: (p) => p && !$("section").contains(document.activeElement) && describe(p), onTap: tap, onView: (v) => mode === "3d" && bearings(v) });
  } catch { $("scene").hidden = true; }
  return scene;
}
function setView(v) {
  mode = v;
  const solid = v === "3d";
  $("scene").hidden = !solid;
  $("tools").hidden = $("stretch-row").hidden = !solid;
  if (!solid) closeSection();
  document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.view === v));
  document.body.classList.toggle("flat", !solid);
  $("compass").disabled = !solid;
  if (!solid) view.report();
  solid ? scene.start() : scene?.stop();
  say(solid ? TOOL_HINT[tool] : "Point at or tap the ground to read it.");
}
const TOOL_HINT = { drop: "Tap the ground to drop water. Drag to turn, pinch or scroll to zoom.", section: "Tap two spots to cut a line between them." };
const say = (msg) => { $("readout").textContent = msg; };

const stage = (s) => { document.body.dataset.stage = s; view.setPicking(s !== "result"); };
const problem = (msg) => { $("problem").hidden = !msg; $("problem").textContent = msg || ""; };
const busy = (msg) => { $("busy").hidden = !msg; $("busy").firstElementChild.textContent = msg || ""; };
const interval = () => +document.querySelector("[name=interval]:checked").value;
const acres = (sqft) => sqft / 43560;

const sideFt = () => site.side ?? +$("side").value;
function corners(side = sideFt()) {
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
  $("boundary-row").hidden = $("upload-hint").hidden = $("side-row").hidden = !!site.ring;
  $("boundary-set").hidden = !site.ring;
  view.place(site.lon, site.lat, site.ring ?? corners(), fit || view.map.getZoom() < 14);
}

// A site can follow its own boundary, drawn on the map or read from a file.
let drawing = null;
const MAX_SIDE = 5000;
function addCorner(lon, lat) { drawing.push([lon, lat]); showDrawing(); }
function showDrawing() {
  $("drawing").hidden = !drawing;
  $("boundary-row").hidden = $("upload-hint").hidden = $("side-row").hidden = $("build").hidden = !!drawing;
  view.sketch(drawing);
  if (!drawing) return;
  const k = drawing.length;
  $("drawing-note").textContent = k < 3 ? `Tap each corner of the site on the map. ${k ? `${k} so far, 3 needed.` : ""}` : `${k} corners. Add more, or use it as it is.`;
  $("undo").textContent = k ? "Undo" : "Cancel";
  $("done").disabled = k < 3;
}
function useRing(ring, name, extra = "") {
  const lons = ring.map((p) => p[0]), lats = ring.map((p) => p[1]), mid = (a) => (Math.min(...a) + Math.max(...a)) / 2;
  const lon = mid(lons), lat = mid(lats), county = countyAt(lon, lat);
  if (!county) return problem("That boundary is outside Florida. FloodSite only covers Florida for now.");
  const plane = ring.map((p) => toPlane(county.zone, ...p)), xs = plane.map((p) => p[0]), ys = plane.map((p) => p[1]);
  const side = Math.ceil((Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 12) / 6) * 6;
  const area = Math.abs(plane.reduce((s, [x, y], i) => { const [a, b] = plane[(i + 1) % plane.length]; return s + (x - xs[0]) * (b - ys[0]) - (a - xs[0]) * (y - ys[0]); }, 0)) / 2;
  if (side > MAX_SIDE) return problem(`That boundary is ${side.toLocaleString()} ft across. The limit is ${MAX_SIDE.toLocaleString()} ft, so split it into smaller sites.`);
  if (side < 60 || area < 400) return problem("That boundary is too small to build. Use one at least 50 ft across.");
  drawing = null;
  showDrawing();
  place({ lon, lat, name, ring, side: Math.max(side, 150) });
  $("boundary-note").textContent = `Your boundary, ${acres(area).toFixed(1)} acres${extra}`;
}
// Your own position: to start a site from, or to see yourself on one.
$("here").addEventListener("click", async () => {
  problem();
  $("here").disabled = true;
  busy("Finding where you are");
  try {
    const p = await whereAmI();
    place({ lon: p.lon, lat: p.lat, name: `My location, ${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}` });
    view.setMe(p);
  } catch (err) { problem(err.message); }
  finally { busy(); $("here").disabled = false; }
});
let stopFollowing = null, told = false, wasInside = null;
function unfollow() {
  stopFollowing?.();
  stopFollowing = null;
  view.setMe(null);
  scene?.setMe(null);
  $("follow").setAttribute("aria-pressed", "false");
}
$("follow").addEventListener("click", () => {
  problem();
  if (stopFollowing) return unfollow();
  told = false;
  $("follow").setAttribute("aria-pressed", "true");
  if (model) say("Finding where you are");
  stopFollowing = follow(showMe, (err) => { if (told && err.code !== 1) return; /* a brief dropout: keep the last spot and wait */ unfollow(); problem(err.message); });
});
function showMe(p) {
  view.setMe(p);
  const first = !told;
  told = true;
  if (!model || document.body.dataset.stage !== "result") { if (first) view.map.setView([p.lat, p.lon], Math.max(17, view.map.getZoom())); return; }
  const [x, y] = toPlane(site.zone, p.lon, p.lat), c = Math.floor((x - model.frame.x0) / model.frame.cell), r = Math.floor((model.frame.y1 - y) / model.frame.cell);
  const inside = c >= 0 && r >= 0 && c < model.n && r < model.n;
  scene?.setMe(inside ? [c, r] : null);
  if (!first && inside === wasInside) return; // speak up at the start, and on crossing the edge
  wasInside = inside;
  const [px, py] = toPlane(site.zone, site.lon, site.lat), far = Math.hypot(x - px, y - py);
  say(inside
    ? `You're here, within about ${Math.max(1, Math.round(p.within))} ft. ${words(heightAt(c, r), waterAt(c, r))}`
    : `You're ${far < 5280 ? `${Math.round(far / 10) * 10} ft` : `${(far / 5280).toFixed(far < 52800 ? 1 : 0)} miles`} from this site, so you aren't on the model.`);
}
$("compass").addEventListener("click", () => scene?.faceNorth());
$("compass").disabled = true;

$("draw").addEventListener("click", () => { problem(); drawing = []; showDrawing(); $("map").scrollIntoView({ block: "start" }); });
$("undo").addEventListener("click", () => { if (drawing.length) drawing.pop(); else { drawing = null; } showDrawing(); if (!drawing) place(site); });
$("done").addEventListener("click", () => { problem(); useRing(drawing, site.name); });
$("boundary-clear").addEventListener("click", () => place({ lon: site.lon, lat: site.lat, name: site.name }));
$("upload").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  problem();
  try {
    const { ring, others } = await readBoundary(file);
    useRing(ring, file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "), others ? `. The file has ${others + 1} shapes and this is the largest` : "");
  } catch (err) { problem(err.message); }
  e.target.value = "";
});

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
    const [cx, cy] = toPlane(site.zone, site.lon, site.lat), grid = planGrid(cx, cy, sideFt());
    busy("Getting the ground from USGS");
    const z = await fetchGround(grid, ZONES[site.zone].epsg);
    busy("Working out where water runs");
    const { ground, frame } = await run("prepare", { z, grid }, [z.buffer]);
    const ring = site.ring?.map((p) => toPlane(site.zone, ...p)), mask = ring && maskOf(ring, frame, grid.siteSize);
    const heights = ground.filter((v, i) => Number.isFinite(v) && (!mask || mask[i])).sort();
    if (!heights.length) throw new Error("USGS has no ground elevation here. Try a nearby spot on land.");
    const n = grid.siteSize;
    model = { ground, frame, n, side: n * frame.cell, heights, low: heights[0], high: heights.at(-1), mean: heights.reduce((a, b) => a + b, 0) / heights.length, depth: null, inches: 0, ring, mask };
    model.acres = ring ? acres(mask.reduce((a, b) => a + b, 0) * frame.cell ** 2) : acres(model.side ** 2);
    model.bases = {};
    model.layer = "ground";
    // Tint from the 2nd to 98th percentile so one ditch doesn't flatten the picture.
    const q = (p) => heights[Math.floor((heights.length - 1) * p)];
    model.base = paintGround(ground, n, frame.cell, q(0.02), q(0.98));
    model.pictures = {};
    model.paint = view.drawGround(withWater(model.base, null, n, mask), frame, n, site.zone);
    $("rain").value = 0;
    $("show-photo").checked = false;
    $("site-name").textContent = site.name.replace(/, FL, \d{5}$/, "");
    $("site-meta").textContent = `${site.county} County, ${model.acres.toFixed(1)} acres, ground ${model.low.toFixed(1)} to ${model.high.toFixed(1)} ft (NAVD88)`;
    busy("Building the model");
    await loadScene();
    if (scene) {
      const [pc, pr] = pinCell();
      scene.setSite({ ground, n, cell: frame.cell, low: model.low, high: model.high, pin: [pc, pr] });
      if (ring) scene.setOutline(ring.map(([x, y]) => [(x - frame.x0) / frame.cell - 0.5, (frame.y1 - y) / frame.cell - 0.5]));
      // Enough stretch that the site's relief stands about a tenth of its width.
      $("stretch").value = Math.round(Math.min(25, Math.max(1, (model.side * 0.1) / Math.max(1, q(0.98) - q(0.02)))));
      stretch();
    }
    await Promise.all([redrawContours(), redrawRain()]);
    stage("result");
    view.fit();
    setTool("drop");
    listSurveys();
    showLayer();
    findFlood();
    findStorms();
    setAround();
    if (scene) { setView("3d"); scene.enter(); } else { $("views").hidden = true; setView("map"); }
    $("panel").scrollTop = 0;
    $("site-name").focus({ preventScroll: true });
  } catch (err) { problem(err.message); }
  finally { busy(); $("build").disabled = false; }
});

async function redrawContours() {
  const i = interval(), lines = await run("contours", { interval: i, mask: model.mask });
  if (i !== interval()) return;
  Object.assign(model, { lines, interval: i });
  view.drawContours(lines, i, site.zone);
  model.pictures = {};
  dress();
}

// While the slider moves, only the latest position is worth computing.
let raining = false, rainAgain = false;
async function redrawRain() {
  if (raining) { rainAgain = true; return; }
  raining = true;
  do {
    rainAgain = false;
    const inches = +$("rain").value, runoff = +$("runoff").value, m = model, level = m.toLevel;
    const known = m.storms?.find((s) => Math.abs(s.inches - inches) < 0.051);
    $("rain-out").textContent = inches ? `${known ? known.inches : inches} inches${known ? `, ${known.years}-year` : ""}` : "None";
    document.querySelectorAll("#storms button").forEach((b) => b.setAttribute("aria-pressed", !!inches && +b.dataset.years === known?.years));
    $("flood-level").setAttribute("aria-pressed", !!level);
    const rained = await run("rain", { inches, runoff }), depth = level ? m.flood.water : rained;
    if (m !== model) { raining = false; return; }
    Object.assign(m, { depth, inches, runoff });
    paintMap();
    scene?.setDepth(depth, storm ? 90 : 220);
    if (cut.b) drawSection();
    summarise();
  } while (rainAgain);
  raining = false;
}

/** How much of the site is under water in a depth grid, how deep, and how deep near the pin. */
function measure(depth) {
  const { n, frame, heights } = model;
  let wet = 0, deepest = 0, atPin = 0;
  if (depth) {
    const [px, py] = toPlane(site.zone, site.lon, site.lat), pc = (px - frame.x0) / frame.cell, pr = (frame.y1 - py) / frame.cell, R = 50 / frame.cell;
    for (let i = 0; i < depth.length; i++) {
      const d = depth[i];
      if (d < WET_FT || (model.mask && !model.mask[i])) continue;
      wet++;
      if (d > deepest) deepest = d;
      if (d > atPin && Math.hypot((i % n) + 0.5 - pc, Math.floor(i / n) + 0.5 - pr) <= R) atPin = d;
    }
  }
  return { wetAcres: acres(wet * frame.cell ** 2), wetShare: wet / heights.length, deepest, atPin };
}

function summarise() {
  const { depth, inches, ground } = model, { deepest, atPin, wetShare: wet } = Object.assign(model, measure(depth));
  const deep = (ft) => (ft < 1 ? `${Math.max(1, Math.round(ft * 12))} in` : `${ft.toFixed(1)} ft`);
  if (model.toLevel) {
    $("verdict").textContent = wet
      ? `At FEMA's flood level, water covers ${Math.max(1, Math.round(wet * 100))}% of the site, up to ${deep(deepest)} deep. ${atPin ? `Within 50 ft of the pin it reaches ${deep(atPin)}.` : "The ground within 50 ft of the pin stays dry."}`
      : "All the ground here is above FEMA's flood level.";
    return drawProfile(ground, depth);
  }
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
    if (!Number.isFinite(ground[i]) || (model.mask && !model.mask[i])) continue;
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

const pinCell = () => {
  const [x, y] = toPlane(site.zone, site.lon, site.lat);
  return [Math.floor((x - model.frame.x0) / model.frame.cell), Math.floor((model.frame.y1 - y) / model.frame.cell)];
};
const photoOn = () => $("show-photo").checked && model.photo;
const paintMap = () => model.paint(withWater(photoOn() ? model.photoBase : layerBase(), model.depth, model.n, model.mask));

/** Put the chart or the photo, with contours, on the 3D model. */
function dress() {
  if (!scene || !model.lines) return;
  const lifted = RAISED.includes(model.layer), kind = (photoOn() ? "photo" : model.layer) + (lifted ? "-plain" : "");
  model.pictures[kind] ??= drape(photoOn() ? model.photo : withWater(layerBase(), null, model.n, model.mask), model.n, model.frame, lifted ? [] : model.lines, (l) => isIndex(l, model.interval));
  scene.setPicture(model.pictures[kind], !!photoOn());
}

// Terrain layers. Ground, slope, aspect and hillshade come from the bare-earth
// grid. Surface, heights and points need the raw lidar, read when first asked for.
const RAISED = ["surface", "height"], RAW = ["surface", "height", "points"];
const swatch = (c, t) => `<span><i style="background:rgb(${c.map(Math.round)})"></i>${t}</span>`;
const LEGENDS = {
  slope: [[[246, 240, 214], "Flat"], [[226, 214, 150], "2%"], [[233, 176, 88], "5%"], [[209, 110, 62], "10%"], [[150, 47, 62], "20% or more"]],
  aspect: [[[58, 108, 176], "Faces north"], [[92, 160, 108], "East"], [[232, 188, 84], "South"], [[192, 82, 78], "West"], [[225, 222, 214], "Flat"]],
  height: [[[226, 220, 200], "Ground"], [[126, 170, 104], "8 ft"], [[70, 128, 96], "20 ft"], [[40, 86, 110], "40 ft"], [[66, 44, 108], "100 ft or more"]],
  points: [[KINDS[2], "Ground"], [KINDS[5], "Vegetation"], [KINDS[6], "Buildings"], [KINDS[9], "Water"], [[168, 160, 150], "Unlabeled"]],
};
const NOTES = {
  ground: "Bare earth, with buildings and trees removed. Green is low, gold is high.",
  slope: "How steep the ground is, as percent rise.",
  aspect: "Which way the ground faces, which is the way it drains.",
  zones: "FEMA's mapped flood zones.",
  shade: "The ground lit from the north-west.",
  surface: "Everything the laser hit first, including roofs and treetops.",
  height: "How far each roof or tree stands above the ground.",
  points: "The laser returns themselves, colored by what the surveyors labeled them.",
};

// Flood zones and design storms arrive on their own time; the model doesn't wait for them.
async function findFlood() {
  const m = model, half = m.side, { x0, y1 } = m.frame, tile = document.querySelector("[name=layer][value=zones]"), card = document.querySelector(".flood");
  tile.disabled = true;
  delete card.dataset.risk;
  $("flood-tools").hidden = $("flood-retry").hidden = true;
  $("flood-head").textContent = "Checking FEMA's flood map";
  $("flood-more").textContent = "";
  try {
    const { zones, panel } = await fetchZones([x0, y1 - half, x0 + half, y1], ZONES[site.zone].epsg);
    if (m !== model) return;
    const grid = onGrid(zones, m.ground, m.frame, m.n, cellsIn), count = new Map();
    grid.which.forEach((k, i) => { if (k && (!m.mask || m.mask[i])) count.set(k, (count.get(k) || 0) + 1); });
    const total = [...count.values()].reduce((a, b) => a + b, 0), [pc, pr] = pinCell(), at = pr * m.n + pc;
    m.flood = { zones, panel, ...grid, shares: [...count].map(([k, c]) => ({ zone: zones[k - 1], share: c / total })).sort((a, b) => b.share - a.share), pin: { zone: zones[grid.which[at] - 1] ?? null, ground: m.ground[at] } };
    m.flood.words = floodWords(m.flood);
    const [first, ...rest] = m.flood.words;
    $("flood-head").textContent = first;
    $("flood-more").textContent = rest.join(" ");
    card.dataset.risk = m.flood.pin.zone?.risk ?? "unknown";
    $("flood-tools").hidden = !total;
    $("flood-level").hidden = !grid.levels;
    tile.disabled = !total;
  } catch (err) {
    if (m !== model) return;
    $("flood-head").textContent = err.message;
    $("flood-retry").hidden = false;
  }
}
$("flood-retry").addEventListener("click", findFlood);
$("flood-show").addEventListener("click", () => { problem(); showLayer("zones"); (scene && mode === "3d" ? $("scene") : $("map")).scrollIntoView({ block: "nearest" }); });
$("flood-level").addEventListener("click", () => {
  stopStorm();
  model.toLevel = !model.toLevel;
  if (model.toLevel) $("rain").value = 0;
  redrawRain();
});
/** One legend entry per kind of zone on the site, with its flood level where FEMA gives one. */
function zoneLegend() {
  const seen = new Map();
  for (const { zone: z } of model.flood.shares) {
    const c = zoneColor(z);
    const t = z.label + (z.risk === "high" && z.bfe !== null ? `, level ${z.bfe} ft` : z.risk === "high" && z.depth > 0 ? `, ${z.depth} ft deep` : "");
    seen.set(t, c);
  }
  return [...seen].map(([t, c]) => [c, t]);
}

async function findStorms() {
  const m = model;
  $("storms").innerHTML = "";
  $("storms-note").textContent = "Looking up NOAA's storm amounts";
  try {
    const storms = await fetchStorms(site.lon, site.lat);
    if (m !== model) return;
    m.storms = storms;
    $("rain").max = Math.max(24, Math.ceil(storms.at(-1).inches));
    for (const s of storms) {
      const b = document.createElement("button");
      b.type = "button"; b.dataset.years = s.years; b.setAttribute("aria-pressed", "false");
      b.innerHTML = `${s.years}-year<span>${s.inches} in</span>`;
      b.addEventListener("click", () => { stopStorm(); m.toLevel = false; $("rain").value = s.inches; redrawRain(); });
      $("storms").append(b);
    }
    $("storms-note").textContent = "NOAA's 24-hour storms for this address. A 100-year storm has a 1% chance each year.";
  } catch (err) { if (m === model) $("storms-note").textContent = err.message; }
}

const layerBase = () => model.bases[model.layer] ?? model.base;

async function makeBase(kind) {
  const m = model;
  if (m.bases[kind] || kind === "ground" || kind === "points") return;
  if (kind === "zones") {
    const shade = (await run("layer", { kind: "shade", stretch: 3 })).z;
    m.bases.zones = paintZones(m.flood.which, m.flood.zones, shade, m.n);
    return;
  }
  const raised = RAISED.includes(kind), z = raised ? m.lidar.surface : undefined;
  const shade = (await run("layer", { kind: "shade", z, stretch: raised ? 1 : 3 })).z;
  let values = shade;
  if (kind === "slope" || kind === "aspect") values = (await run("layer", { kind })).z;
  if (kind === "height" || kind === "surface") values = m.lidar.surface.map((v, i) => Math.max(0, v - m.ground[i]));
  m.bases[kind] = paintLayer(kind, values, kind === "shade" ? null : shade, m.n);
}
const chosenLayer = () => document.querySelector("[name=layer]:checked").value;
const chooseLayer = (k) => { document.querySelector(`[name=layer][value=${k}]`).checked = true; };

async function showLayer(kind = "ground") {
  const m = model, before = m.layer;
  chooseLayer(kind);
  try {
    if (RAW.includes(kind)) await needLidar();
    await makeBase(kind);
  } catch (err) {
    if (m === model && !err.dropped) { problem(err.message); chooseLayer(before); }
    return;
  }
  if (m !== model || chosenLayer() !== kind) return;
  m.layer = kind;
  $("legend").innerHTML = (kind === "zones" ? zoneLegend() : LEGENDS[kind] ?? []).map(([c, t]) => swatch(c, t)).join("");
  $("layer-note").textContent = NOTES[kind];
  dress();
  paintMap();
  if (!scene) return;
  // Buildings at eleven times their height would be absurd, so go true to scale and back.
  const tall = RAW.includes(kind);
  if (tall !== !!m.wasStretch) {
    if (tall) { m.wasStretch = $("stretch").value; $("stretch").value = 1; } else { $("stretch").value = m.wasStretch; m.wasStretch = null; }
    stretch();
  }
  scene.setSurface(RAISED.includes(kind) ? m.lidar.surface : null);
  scene.setPoints(...(kind === "points" ? cloud(m.lidar) : [null]));
}
document.querySelectorAll("[name=layer]").forEach((r) => r.addEventListener("change", () => { problem(); showLayer(r.value); }));

function cloud(l) {
  const step = Math.max(1, Math.ceil(l.count / 1.5e6)), k = Math.ceil(l.count / step), out = { x: new Float32Array(k), y: new Float32Array(k), z: new Float32Array(k) }, rgb = new Uint8Array(k * 3);
  for (let i = 0, j = 0; i < l.count; i += step, j++) {
    out.x[j] = l.x[i]; out.y[j] = l.y[i]; out.z[j] = l.z[i];
    const c = KINDS[l.kind[i]] ?? [168, 160, 150], lit = 0.75 + Math.min(0.4, l.intensity[i] / 9000);
    rgb.set(c.map((v) => Math.min(255, v * lit)), j * 3);
  }
  return [out, rgb];
}

function listSurveys() {
  const found = surveysFor(corners());
  model.surveys = found;
  $("survey").innerHTML = "";
  for (const s of found) $("survey").add(new Option(`${s.year}, ${s.name}${s.share < 0.98 ? ` (covers ${Math.max(1, Math.round(s.share * 100))}%)` : ""}`, s.id));
  $("survey-row").hidden = !found.length;
  document.querySelectorAll("[name=layer]").forEach((r) => (r.disabled = RAW.includes(r.value) && !found.length));
  document.querySelectorAll("#builder .lidar input").forEach((r) => { r.disabled = !found.length; if (r.disabled) r.checked = false; });
  $("survey-note").textContent = "Used for surface, heights and points. Reading it takes a few seconds to a minute.";
}
$("survey").addEventListener("change", () => {
  dropLidar();
  model.lidar = null;
  for (const k of RAISED) { delete model.bases[k]; delete model.pictures[`${k}-plain`]; }
  $("survey-note").textContent = "Used for surface, heights and points. Reading it takes a few seconds to a minute.";
  if (RAW.includes(chosenLayer())) showLayer(chosenLayer());
});

let reader = null;
function dropLidar() {
  reader?.worker.terminate();
  reader?.reject(Object.assign(new Error("dropped"), { dropped: true }));
  reader = null;
}
/** Read the chosen survey over the site, once. */
function needLidar() {
  const m = model;
  if (m.lidar) return m.lidar;
  if (reader) return reader.promise;
  const small = innerWidth < 700 || navigator.deviceMemory <= 4, id = $("survey").value, name = $("survey").selectedOptions[0].text;
  const w = new Worker(new URL("./lidar/worker.js", import.meta.url), { type: "module" }), job = { worker: w };
  reader = job;
  job.promise = new Promise((resolve, reject) => {
    job.reject = reject;
    busy("Finding the lidar");
    w.onerror = () => reject(new Error("The lidar reader couldn't start in this browser."));
    w.onmessage = ({ data }) => {
      if (data.progress) return busy(`Reading lidar, ${Math.round((100 * data.progress[0]) / data.progress[1])}%`);
      data.error ? reject(new Error(data.error)) : resolve(data.result);
    };
    w.postMessage({ id, zone: site.zone, corners: corners(m.side), frame: m.frame, n: m.n, ground: m.ground, spacing: 0.5, most: small ? 4e6 : 9e6 });
  }).then((l) => {
    m.lidar = l;
    l.name = name; l.id = id;
    const per = l.count / (m.side / 3.28084) ** 2;
    $("survey-note").textContent = `${l.count.toLocaleString()} points read, about ${per < 10 ? per.toFixed(1) : Math.round(per)} per square meter.${l.cut ? " The survey is denser than this. Choose a smaller site for more detail." : ""}`;
    return l;
  }).finally(() => { w.terminate(); if (reader === job) { reader = null; busy(); } });
  return job.promise;
}
async function togglePhoto() {
  problem();
  const m = model;
  if ($("show-photo").checked && !m.photo) {
    busy("Getting the aerial photo from USGS");
    try {
      const photo = await fetchPhoto(m.frame, m.n, ZONES[site.zone].epsg);
      const c = document.createElement("canvas");
      c.width = c.height = m.n;
      const g = c.getContext("2d");
      g.drawImage(photo, 0, 0, m.n, m.n);
      Object.assign(m, { photo, photoBase: g.getImageData(0, 0, m.n, m.n).data });
    } catch (err) { $("show-photo").checked = false; problem(err.message); }
    finally { busy(); }
    if (m !== model) return;
  }
  dress();
  paintMap();
}
/** The neighbourhood behind the model, and the matching tiles on the flat map. */
async function setAround() {
  const kind = document.querySelector("[name=around]:checked").value, m = model;
  view.setBackground(kind);
  if (!scene) return;
  if (kind === "none") return scene.setAround(null);
  m.around ??= {};
  try {
    const image = await (m.around[kind] ??= fetchAround(kind, m.frame, m.n, ZONES[site.zone].epsg));
    if (m === model && document.querySelector("[name=around]:checked").value === kind) { scene.setAround(image, AROUND); problem(); }
  } catch (err) {
    delete m.around[kind];
    if (m === model) problem(err.message);
  }
}
document.querySelectorAll("[name=around]").forEach((r) => r.addEventListener("change", setAround));
function stretch() {
  $("stretch-out").textContent = +$("stretch").value === 1 ? "True to scale" : `${$("stretch").value} times`;
  scene?.setStretch(+$("stretch").value);
}
$("stretch").addEventListener("input", stretch);
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
$("home").addEventListener("click", () => { scene.home(); scene.clearDrops(); closeSection(); say(TOOL_HINT[tool]); });

// Tapping the model
function setTool(t) {
  tool = t;
  document.querySelectorAll("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.tool === t));
  if (t !== "section") closeSection();
  say(TOOL_HINT[t]);
}
document.querySelectorAll("[data-tool]").forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool)));

const heightAt = (c, r) => model.ground[r * model.n + c];
const waterAt = (c, r) => model.depth?.[r * model.n + c] ?? 0;
const roofAt = (c, r) => (RAISED.includes(model.layer) ? model.lidar.surface[r * model.n + c] - heightAt(c, r) : 0);
const words = (v, d) => `Ground ${v.toFixed(1)} ft${d >= WET_FT ? `, water ${d.toFixed(1)} ft deep` : ""}`;
function describe({ c, r }) {
  const v = heightAt(c, r);
  if (Number.isFinite(v)) say(words(v, waterAt(c, r)) + (roofAt(c, r) > 2 ? `, ${Math.round(roofAt(c, r))} ft tall` : ""));
}
async function tap(p) {
  if (tool === "section") return tapSection(p);
  const m = model, { points, end, spills } = await run("drop", p);
  if (m !== model || !points.length) return;
  let feet = 0;
  for (let i = 1; i < points.length; i++) feet += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]) * m.frame.cell;
  const last = points.at(-1), over = spills ? `, filling and spilling over ${spills === 1 ? "a low spot" : `${spills} low spots`},` : "";
  const far = `${Math.round(feet / 10) * 10 || Math.round(feet)} ft`;
  const story = end === "away"
    ? `Water from here runs ${far}${over} and leaves the site.`
    : feet < 10 ? "Water stays right here. This is a low spot."
      : `Water from here runs ${far}${over} and collects at ${heightAt(...last).toFixed(1)} ft.`;
  say("Following the water");
  scene.addDrop(points, () => say(story));
}

// Cutting a section
let cut = {};
function closeSection() { cut = {}; $("section").hidden = true; scene?.setSection(null); scene?.point(null); }
function tapSection(p) {
  cut = cut.a && !cut.b ? { a: cut.a, b: p } : { a: p };
  scene.setSection(cut.a, cut.b);
  $("section").hidden = !cut.b;
  say(cut.b ? "Slide along the section to read it." : "Now tap the other end.");
  if (cut.b) drawSection();
}
const along = (t) => ({ c: Math.round(cut.a.c + (cut.b.c - cut.a.c) * t), r: Math.round(cut.a.r + (cut.b.r - cut.a.r) * t) });
const cutLength = () => Math.hypot(cut.b.c - cut.a.c, cut.b.r - cut.a.r) * model.frame.cell;
function drawSection() {
  const roofs = RAISED.includes(model.layer) && model.lidar.surface;
  const N = 240, pts = Array.from({ length: N + 1 }, (_, i) => { const p = along(i / N); return [heightAt(p.c, p.r), waterAt(p.c, p.r), roofs ? roofs[p.r * model.n + p.c] : -Infinity]; });
  const good = pts.filter(([g]) => Number.isFinite(g));
  if (!good.length) return;
  const low = Math.min(...good.map(([g]) => g)), high = Math.max(...good.map(([g, d, t]) => Math.max(g + d, t))), span = Math.max(1, high - low);
  const X = (i) => ((i / N) * 640).toFixed(1), Y = (v) => (150 - ((v - low) / span) * 135).toFixed(1);
  let ground = "", water = "";
  pts.forEach(([g, d], i) => {
    if (!Number.isFinite(g)) return;
    ground += `L${X(i)} ${Y(g)}`;
    if (d >= WET_FT) water += `<rect x="${X(i - 0.5)}" y="${Y(g + d)}" width="${(640 / N + 0.4).toFixed(1)}" height="${(Y(g) - Y(g + d) + 1).toFixed(1)}"/>`;
  });
  const over = roofs ? `<path d="M0 170${pts.map(([, , t], i) => `L${X(i)} ${Y(t)}`).join("")}L640 170Z" fill="#8fb08a"/>` : "";
  $("section-chart").innerHTML = `${over}<g fill="#64aed3">${water}</g><path d="M0 170${ground}L640 170Z" fill="#e3b75d"/><path d="M${ground.slice(1)}" fill="none" stroke="#6b410e" stroke-width="2" vector-effect="non-scaling-stroke"/><path id="section-cursor" d="" stroke="#a41269" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
  $("section-note").textContent = `${Math.round(cutLength()).toLocaleString()} ft long, ${low.toFixed(1)} to ${Math.max(...good.map(([g]) => g)).toFixed(1)} ft`;
}
$("section-close").addEventListener("click", () => { closeSection(); say(TOOL_HINT.section); });
$("section-chart").addEventListener("pointermove", slide);
$("section-chart").addEventListener("pointerdown", slide);
function slide(e) {
  if (!cut.b) return;
  const b = $("section-chart").getBoundingClientRect(), t = Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), p = along(t);
  $("section-cursor").setAttribute("d", `M${t * 640} 0V170`);
  scene.point(p);
  const v = heightAt(p.c, p.r);
  if (Number.isFinite(v)) say(`${Math.round(t * cutLength())} ft along: ${words(v, waterAt(p.c, p.r)).toLowerCase()}`);
}

// Playing the storm runs the rain slider up by itself.
let storm = 0;
function stopStorm() {
  cancelAnimationFrame(storm);
  storm = 0;
  scene?.setRain(false);
  $("storm").textContent = "Play the storm";
}
$("storm").addEventListener("click", () => {
  if (storm) return stopStorm();
  model.toLevel = false;
  const target = +$("rain").value || model.storms?.find((s) => s.years === 100)?.inches || 10, began = performance.now(), length = 7000;
  $("storm").textContent = "Stop";
  scene?.setRain(mode === "3d");
  const step = (now) => {
    const t = Math.min(1, (now - began) / length), inches = Math.round(target * t * 10) / 10;
    if (inches !== +$("rain").value) { $("rain").value = inches; redrawRain(); }
    if (t < 1) storm = requestAnimationFrame(step); else stopStorm();
  };
  storm = requestAnimationFrame(step);
});

$("rain").addEventListener("input", () => { stopStorm(); model.toLevel = false; redrawRain(); });
$("runoff").addEventListener("change", redrawRain);
document.querySelectorAll("[name=interval]").forEach((r) => r.addEventListener("change", redrawContours));
$("show-photo").addEventListener("change", togglePhoto);
$("restart").addEventListener("click", () => { unfollow(); mode = "map"; document.body.classList.remove("flat"); $("compass").disabled = true; stopStorm(); dropLidar(); busy(); closeSection(); scene?.stop(); $("scene").hidden = true; drawing = null; showDrawing(); document.querySelector("[name=around][value=streets]").checked = true; view.setBackground("streets"); view.clear(); model = null; problem(); stage("find"); $("address").value = ""; $("address").focus({ preventScroll: true }); });

// Point at (or tap) the ground to read it.
function read(e) {
  if (!model || document.body.dataset.stage !== "result") return;
  const [x, y] = toPlane(site.zone, e.latlng.lng, e.latlng.lat);
  const c = Math.floor((x - model.frame.x0) / model.frame.cell), r = Math.floor((model.frame.y1 - y) / model.frame.cell);
  if (c >= 0 && r >= 0 && c < model.n && r < model.n) describe({ c, r });
}
view.map.on("mousemove", read).on("click", read);

$("report").addEventListener("click", async () => {
  problem();
  const m = model, b = $("report");
  b.disabled = true;
  busy("Making the report");
  try {
    const { toReport } = await import("./export/report.js");
    const runs = [];
    for (const s of m.storms ?? []) {
      const depth = await run("rain", { inches: s.inches, runoff: +$("runoff").value, aside: true });
      runs.push({ ...s, ...measure(depth), depth });
    }
    const slope = (await run("layer", { kind: "slope" })).z, inside = slope.filter((v, i) => Number.isFinite(v) && (!m.mask || m.mask[i])).sort();
    if (m !== model) return;
    const share = (a, z) => inside.filter((v) => v >= a && v < z).length / inside.length;
    for (const k of ["slope", ...(m.flood?.shares.length ? ["zones"] : [])]) await makeBase(k);
    const draw = (base, depth, lines) => drape(withWater(base, depth, m.n, m.mask), m.n, m.frame, lines, (l) => isIndex(l, m.interval), 900).toDataURL("image/jpeg", 0.88);
    const big = runs.find((r) => r.years === 100), zoned = m.flood?.shares.length;
    const shot = scene && mode === "3d" ? scene.still() : null, flat = shot ? null : drape(withWater(m.base, m.depth, m.n, m.mask), m.n, m.frame, m.lines, (l) => isIndex(l, m.interval), 1000);
    const words = groundWords({ low: m.low, high: m.high, medianSlope: inside[inside.length >> 1] });
    const doc = await toReport({
      title: site.name.replace(/, FL,? \d{5}$/, ""), place: `${site.county} County, Florida`, center: [site.lon, site.lat],
      date: new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
      hero: shot
        ? { image: shot.toDataURL("image/jpeg", 0.88), ratio: shot.width / shot.height, caption: +$("stretch").value > 1 ? `The site in 3D. Heights are stretched ${$("stretch").value} times so slopes are visible.` : "The site in 3D, true to scale." }
        : { image: flat.toDataURL("image/jpeg", 0.88), ratio: 1, caption: `Ground height with ${m.interval} ft contours. North is up.` },
      maps: {
        zones: zoned ? { image: draw(m.bases.zones, null, []), caption: "FEMA flood zones. North is up.", legend: zoneLegend() } : { image: draw(m.base, null, m.lines), caption: "FEMA's flood zones weren't available when this was made, so this shows the ground only." },
        storm: { image: draw(m.base, big?.depth ?? null, m.lines), caption: big ? `Where water could stand in a 100-year storm, ${big.inches} inches in 24 hours. Darker blue is deeper.` : "The ground, without rain." },
        contours: { image: draw(m.base, null, m.lines), caption: `Ground height with ${m.interval} ft contours. Green is low, gold is high.` },
        slope: { image: draw(m.bases.slope, null, []), caption: "Slope, as percent rise.", legend: LEGENDS.slope },
      },
      facts: [
        ["Site", `${m.acres.toFixed(1)} acres`],
        ["Flood zone at the pin", m.flood ? m.flood.pin.zone?.label ?? "Not mapped" : "Not available"],
        ["FEMA flood level at the pin", m.flood?.pin.zone?.risk === "high" && m.flood.pin.zone.bfe !== null ? `${m.flood.pin.zone.bfe.toFixed(1)} ft ${m.flood.pin.zone.datum}` : m.flood ? "None given" : "Not available"],
        ["Ground at the pin", `${heightAt(...pinCell()).toFixed(1)} ft NAVD88`],
        ["Lowest and highest ground", `${m.low.toFixed(1)} to ${m.high.toFixed(1)} ft NAVD88`],
        ["100-year storm", big ? `${big.inches} inches in 24 hours` : "Not available"],
      ],
      flood: m.flood?.words ?? ["FEMA's flood map wasn't available when this was made. Look the address up at msc.fema.gov."],
      storms: { runs, full: fullBy(runs), words: stormWords(runs), runoff: +$("runoff").value },
      ground: words,
      slopes: [["Under 1%", share(-1, 1)], ["1 to 2%", share(1, 2)], ["2 to 5%", share(2, 5)], ["5 to 10%", share(5, 10)], ["Over 10%", share(10, Infinity)]],
      sources: [
        "Ground: USGS 3D Elevation Program, best available bare-earth lidar.",
        `Flood zones: FEMA National Flood Hazard Layer${m.flood?.panel ? `, panel ${m.flood.panel.id}` : ""}. Official maps: msc.fema.gov.`,
        "Storm rainfall: NOAA Atlas 14, Volume 9, 24-hour partial duration series.",
        `Coordinates: NAD83 State Plane ${ZONES[site.zone].label} (EPSG:${ZONES[site.zone].epsg}). Elevations in feet, NAVD88.`,
      ],
    });
    save("site-report.pdf", "application/pdf", doc.output("arraybuffer"));
  } catch (err) { problem(`The report couldn't be made: ${err.message}`); }
  finally { busy(); b.disabled = false; }
});

const clip = (z) => (model.mask ? z.map((v, i) => (model.mask[i] ? v : NaN)) : z);

$("builder").addEventListener("submit", async (e) => {
  e.preventDefault();
  problem();
  const m = model, button = e.submitter ?? e.target.querySelector("[type=submit]"), want = new Set([...document.querySelectorAll("[name=part]:checked")].map((c) => c.value));
  if (!want.size) return problem("Pick at least one thing to build.");
  button.disabled = true;
  try {
    if (["surface", "height", "bare", "points"].some((k) => want.has(k))) await needLidar();
    busy("Building the package");
    const [{ toGeoTiff }, { toDxf }, { toLas }, { zip, strToU8 }] = await Promise.all([import("./export/raster.js"), import("./export/dxf.js"), import("./export/las.js"), import("fflate")]);
    const zone = ZONES[site.zone], to = +$("cell").value, sun = [+$("sun-bearing").value, +$("sun-height").value], files = {}, about = [];
    const add = async (name, what, args) => {
      const g = await run("layer", { to, ...args });
      files[`${name}.tif`] = new Uint8Array(toGeoTiff(g.z, g.n, { ...m.frame, cell: g.cell }, zone.epsg));
      about.push(`${name}.tif: ${what}`);
    };
    if (want.has("ground")) await add("ground", "bare earth, feet NAVD88 (USGS 3DEP)", { z: clip(m.ground) });
    if (want.has("bare")) await add("ground-this-survey", "bare earth from this survey's own ground points, feet NAVD88", { z: clip(m.lidar.bare) });
    if (want.has("surface")) await add("surface", "highest first return, feet NAVD88", { z: clip(m.lidar.surface) });
    if (want.has("height")) await add("heights-above-ground", "surface minus ground, feet", { z: clip(m.lidar.surface.map((v, i) => Math.max(0, v - m.ground[i]))) });
    if (want.has("slope")) await add("slope", "percent rise", { kind: "slope", z: clip(m.ground) });
    if (want.has("aspect")) await add("aspect", "degrees clockwise from grid north, -1 where flat", { kind: "aspect", z: clip(m.ground) });
    if (want.has("shade")) await add("hillshade", `1 to 255, sun from ${sun[0]} degrees at ${sun[1]} degrees high`, { kind: "shade", z: clip(m.ground), sun });
    if (want.has("contours")) {
      files["contours.dxf"] = strToU8(toDxf(m.lines, { interval: m.interval, frame: m.frame, size: m.n, outline: m.ring }));
      about.push(`contours.dxf: every ${m.interval} ft`);
    }
    if (want.has("points")) {
      const inside = m.mask && ((x, y) => m.mask[Math.min(m.n - 1, (y / m.frame.cell) | 0) * m.n + Math.min(m.n - 1, (x / m.frame.cell) | 0)]);
      files["points.las"] = toLas(m.lidar, m.frame, zone.epsg, inside || undefined);
      about.push("points.las: laser returns with their classes, noise removed");
    }
    files["README.txt"] = strToU8([
      `FloodSite terrain package`, `${site.name}, ${site.county} County, Florida`, `Built ${new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}`, "",
      `Coordinates: NAD83 State Plane ${zone.label} (EPSG:${zone.epsg}), US survey feet`, `Elevations: feet, NAVD88`, `Grid cell: ${to} ft`,
      ...(m.lidar ? [`Lidar survey: ${m.lidar.id}`] : []), "", ...about, "",
      "For planning only. Not a boundary or topographic survey, a flood zone determination or an elevation certificate.", ""].join("\r\n"));
    const body = await new Promise((ok, no) => zip(files, { level: 6 }, (err, d) => (err ? no(err) : ok(d))));
    save("terrain.zip", "application/zip", body);
  } catch (err) { if (!err.dropped) problem(err.message); }
  finally { busy(); button.disabled = false; }
});

function save(name, type, body) {
  const slug = site.name.split(", FL")[0].toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "site";
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([body], { type })), download: `${slug}-${name}` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

const makers = {
  async dxf() {
    const { toDxf } = await import("./export/dxf.js"), z = ZONES[site.zone];
    return ["contours.dxf", "application/dxf", toDxf(model.lines, { interval: model.interval, frame: model.frame, size: model.n, outline: model.ring, notes: [`FloodSite contours, NAD83 State Plane ${z.label} (EPSG:${z.epsg}), US survey feet, elevations NAVD88 feet`, "Ground: USGS 3D Elevation Program. For planning only, not a survey."] })];
  },
  async tif() {
    const { toGeoTiff } = await import("./export/raster.js");
    return ["ground-ft.tif", "image/tiff", toGeoTiff(clip(model.ground), model.n, model.frame, ZONES[site.zone].epsg)];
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
      picture: withWater(model.base, model.depth, model.n, model.mask).toDataURL("image/png"),
      outline: model.ring, date: new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
    });
    return ["plan-sheet.pdf", "application/pdf", doc.output("arraybuffer")];
  },
};
document.querySelectorAll("[data-file]").forEach((b) => b.addEventListener("click", async () => {
  problem();
  b.disabled = true;
  try {
    const [name, type, body] = await makers[b.dataset.file]();
    save(name, type, body);
  } catch (err) { problem(`That file couldn't be made: ${err.message}`); }
  finally { b.disabled = false; }
}));
