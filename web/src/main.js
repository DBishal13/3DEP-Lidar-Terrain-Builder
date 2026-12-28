import "@fontsource-variable/overpass/wght.css";
import "./style.css";
import { createMap } from "./map.js";
import { findAddress } from "./geocode.js";
import { fetchGround, planGrid } from "./engine/dem.js";
import { countyAt, toLonLat, toPlane, ZONES } from "./engine/zones.js";
import { AROUND, fetchAround, fetchPhoto } from "./engine/photo.js";
import { isIndex } from "./export/dxf.js";
import { drape, paintGround, WET_FT, withWater } from "./paint.js";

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

// The 3D model loads the first time it's needed. Without WebGL the map does the job.
let scene = null, mode = "map", tool = "drop";
async function loadScene() {
  if (scene) return scene;
  try {
    const { createScene } = await import("./scene.js");
    $("scene").hidden = false;
    scene = createScene($("scene"), { onHover: (p) => p && !$("section").contains(document.activeElement) && describe(p), onTap: tap });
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
    model.pictures = {};
    model.paint = view.drawGround(withWater(model.base, null, n), frame, n, site.zone);
    $("rain").value = 0;
    $("show-photo").checked = false;
    $("site-name").textContent = site.name.replace(/, FL, \d{5}$/, "");
    $("site-meta").textContent = `${site.county} County, ${acres(model.side ** 2).toFixed(1)} acres, ground ${model.low.toFixed(1)} to ${model.high.toFixed(1)} ft (NAVD88)`;
    busy("Building the model");
    await loadScene();
    if (scene) {
      const [pc, pr] = pinCell();
      scene.setSite({ ground, n, cell: frame.cell, low: model.low, high: model.high, pin: [pc, pr] });
      // Enough stretch that the site's relief stands about a tenth of its width.
      $("stretch").value = Math.round(Math.min(25, Math.max(1, (model.side * 0.1) / Math.max(1, q(0.98) - q(0.02)))));
      stretch();
    }
    await Promise.all([redrawContours(), redrawRain()]);
    stage("result");
    view.fit();
    setTool("drop");
    setAround();
    if (scene) { setView("3d"); scene.enter(); } else { $("views").hidden = true; setView("map"); }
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
    const inches = +$("rain").value, runoff = +$("runoff").value;
    $("rain-out").textContent = inches ? `${inches} inches` : "None";
    const depth = inches ? await run("rain", { inches, runoff }) : null;
    Object.assign(model, { depth, inches, runoff });
    paintMap();
    scene?.setDepth(depth, storm ? 90 : 220);
    if (cut.b) drawSection();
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

const pinCell = () => {
  const [x, y] = toPlane(site.zone, site.lon, site.lat);
  return [Math.floor((x - model.frame.x0) / model.frame.cell), Math.floor((model.frame.y1 - y) / model.frame.cell)];
};
const photoOn = () => $("show-photo").checked && model.photo;
const paintMap = () => model.paint(withWater(photoOn() ? model.photoBase : model.base, model.depth, model.n));

/** Put the chart or the photo, with contours, on the 3D model. */
function dress() {
  if (!scene || !model.lines) return;
  const kind = photoOn() ? "photo" : "chart";
  model.pictures[kind] ??= drape(photoOn() ? model.photo : withWater(model.base, null, model.n), model.n, model.frame, model.lines, (l) => isIndex(l, model.interval));
  scene.setPicture(model.pictures[kind], kind === "photo");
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
const words = (v, d) => `Ground ${v.toFixed(1)} ft${d >= WET_FT ? `, water ${d.toFixed(1)} ft deep` : ""}`;
function describe({ c, r }) {
  const v = heightAt(c, r);
  if (Number.isFinite(v)) say(words(v, waterAt(c, r)));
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
  const N = 240, pts = Array.from({ length: N + 1 }, (_, i) => { const p = along(i / N); return [heightAt(p.c, p.r), waterAt(p.c, p.r)]; });
  const good = pts.filter(([g]) => Number.isFinite(g));
  if (!good.length) return;
  const low = Math.min(...good.map(([g]) => g)), high = Math.max(...good.map(([g, d]) => g + d)), span = Math.max(1, high - low);
  const X = (i) => ((i / N) * 640).toFixed(1), Y = (v) => (150 - ((v - low) / span) * 135).toFixed(1);
  let ground = "", water = "";
  pts.forEach(([g, d], i) => {
    if (!Number.isFinite(g)) return;
    ground += `L${X(i)} ${Y(g)}`;
    if (d >= WET_FT) water += `<rect x="${X(i - 0.5)}" y="${Y(g + d)}" width="${(640 / N + 0.4).toFixed(1)}" height="${(Y(g) - Y(g + d) + 1).toFixed(1)}"/>`;
  });
  $("section-chart").innerHTML = `<g fill="#64aed3">${water}</g><path d="M0 170${ground}L640 170Z" fill="#e3b75d"/><path d="M${ground.slice(1)}" fill="none" stroke="#6b410e" stroke-width="2" vector-effect="non-scaling-stroke"/><path id="section-cursor" d="" stroke="#a41269" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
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
  const target = +$("rain").value || 10, began = performance.now(), length = 7000;
  $("storm").textContent = "Stop";
  scene?.setRain(mode === "3d");
  const step = (now) => {
    const t = Math.min(1, (now - began) / length), inches = Math.round(target * t * 10) / 10;
    if (inches !== +$("rain").value) { $("rain").value = inches; redrawRain(); }
    if (t < 1) storm = requestAnimationFrame(step); else stopStorm();
  };
  storm = requestAnimationFrame(step);
});

$("rain").addEventListener("input", () => { stopStorm(); redrawRain(); });
$("runoff").addEventListener("change", redrawRain);
document.querySelectorAll("[name=interval]").forEach((r) => r.addEventListener("change", redrawContours));
$("show-photo").addEventListener("change", togglePhoto);
$("restart").addEventListener("click", () => { stopStorm(); closeSection(); scene?.stop(); $("scene").hidden = true; document.querySelector("[name=around][value=streets]").checked = true; view.setBackground("streets"); view.clear(); model = null; problem(); stage("find"); $("address").value = ""; $("address").focus({ preventScroll: true }); });

// Point at (or tap) the ground to read it.
function read(e) {
  if (!model || document.body.dataset.stage !== "result") return;
  const [x, y] = toPlane(site.zone, e.latlng.lng, e.latlng.lat);
  const c = Math.floor((x - model.frame.x0) / model.frame.cell), r = Math.floor((model.frame.y1 - y) / model.frame.cell);
  if (c >= 0 && r >= 0 && c < model.n && r < model.n) describe({ c, r });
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
