// Turns ground and water depth into the chart-style picture.
const LAND = [[0, [176, 196, 134]], [0.3, [226, 217, 150]], [0.6, [243, 220, 147]], [1, [214, 160, 82]]];
const WATER = [[0.08, [178, 220, 238]], [0.5, [120, 190, 222]], [1.5, [62, 143, 189]], [3, [26, 98, 145]]];

function ramp(stops, t) {
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [b, cb] = stops[i], [a, ca] = stops[i - 1];
    if (t <= b) { const k = (t - a) / (b - a); return ca.map((v, j) => v + (cb[j] - v) * k); }
  }
  return stops.at(-1)[1];
}

export const WET_FT = 0.1; // about an inch; shallower than this is just damp

/** Base picture: tinted by elevation, shaded from the north-west. */
export function paintGround(z, n, cell, low, high) {
  const out = new Uint8ClampedArray(n * n * 4);
  const table = Array.from({ length: 256 }, (_, i) => ramp(LAND, i / 255));
  const exaggerate = Math.min(8, Math.max(1.5, 60 / Math.max(1, high - low))); // flat ground needs help to read
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const i = r * n + c, v = z[i];
      if (!Number.isFinite(v)) continue;
      const W = z[c ? i - 1 : i], E = z[c < n - 1 ? i + 1 : i], N = z[r ? i - n : i], S = z[r < n - 1 ? i + n : i];
      const dx = (((E - W) || 0) / (2 * cell)) * exaggerate, dy = (((S - N) || 0) / (2 * cell)) * exaggerate;
      const shade = (0.707 + 0.5 * dx + 0.5 * dy) / Math.sqrt(1 + dx * dx + dy * dy) / 0.707;
      const k = Math.min(1.18, Math.max(0.45, shade));
      const col = table[Math.max(0, Math.min(255, Math.round(((v - low) / Math.max(0.5, high - low)) * 255)))];
      out[4 * i] = col[0] * k; out[4 * i + 1] = col[1] * k; out[4 * i + 2] = col[2] * k; out[4 * i + 3] = 255;
    }
  return out;
}

const SLOPES = [[0, [246, 240, 214]], [2, [226, 214, 150]], [5, [233, 176, 88]], [10, [209, 110, 62]], [20, [150, 47, 62]], [40, [84, 22, 60]]];
const HEIGHTS = [[0, [226, 220, 200]], [2, [205, 214, 165]], [8, [126, 170, 104]], [20, [70, 128, 96]], [40, [40, 86, 110]], [100, [66, 44, 108]]];
export const KINDS = { 2: [201, 160, 92], 3: [150, 182, 110], 4: [104, 156, 84], 5: [58, 122, 66], 6: [196, 74, 58], 9: [72, 148, 196], 17: [120, 120, 130] };
export const facing = (deg) => { // north blue, east green, south gold, west red
  const wheel = [[58, 108, 176], [92, 160, 108], [232, 188, 84], [192, 82, 78], [58, 108, 176]], t = deg / 90, i = Math.min(3, Math.floor(t));
  return wheel[i].map((v, k) => v + (wheel[i + 1][k] - v) * (t - i));
};

/** Colour a layer. shade (1 to 255) darkens and lights it so the shape still reads. */
export function paintLayer(kind, values, shade, n) {
  const out = new Uint8ClampedArray(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    const c = kind === "slope" ? ramp(SLOPES, v) : kind === "height" ? ramp(HEIGHTS, v) : kind === "surface" ? [238, 229, 208] : kind === "aspect" ? (v < 0 ? [225, 222, 214] : facing(v)) : [v, v, v];
    const k = shade ? 0.5 + (0.5 * shade[i]) / 181 : 1;
    out[4 * i] = c[0] * k; out[4 * i + 1] = c[1] * k; out[4 * i + 2] = c[2] * k; out[4 * i + 3] = 255;
  }
  return out;
}

export const RISK = { high: [190, 130, 172], some: [232, 176, 104], low: [216, 222, 196], unknown: [196, 190, 200], water: [140, 190, 222] };
/** Kept away from blue, which always means water here. */
export const zoneColor = (z) => (!z ? RISK.unknown : /floodway/.test(z.label) ? [92, 36, 92] : z.risk === "high" && z.zone.startsWith("V") ? [140, 70, 140] : RISK[z.risk]);
/** which: zone index + 1 per cell. */
export function paintZones(which, zones, shade, n) {
  const out = new Uint8ClampedArray(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    const c = zoneColor(zones[which[i] - 1]), k = 0.5 + (0.5 * shade[i]) / 181;
    const edge = which[i] !== which[i + 1] && (i + 1) % n ? 0.62 : which[i + n] !== undefined && which[i] !== which[i + n] ? 0.62 : 1;
    out[4 * i] = c[0] * k * edge; out[4 * i + 1] = c[1] * k * edge; out[4 * i + 2] = c[2] * k * edge; out[4 * i + 3] = 255;
  }
  return out;
}

/** Contours drawn over a picture of the site, for draping on the 3D model. */
export function drape(source, n, frame, lines, isIndex, px = 2048) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px;
  const g = canvas.getContext("2d"), k = px / (n * frame.cell);
  g.imageSmoothingQuality = "high";
  g.drawImage(source, 0, 0, px, px);
  g.lineJoin = "round";
  for (const index of [false, true]) {
    g.beginPath();
    for (const { level, points } of lines) {
      if (isIndex(level) !== index) continue;
      points.forEach(([x, y], i) => g[i ? "lineTo" : "moveTo"]((x - frame.x0) * k, (frame.y1 - y) * k));
    }
    g.strokeStyle = index ? "rgba(92,54,10,.95)" : "rgba(110,68,20,.6)";
    g.lineWidth = (index ? 2.6 : 1.3) * (px / 1024);
    g.stroke();
  }
  return canvas;
}

export function withWater(base, depth, n, mask) {
  const px = base.slice();
  if (depth)
    for (let i = 0; i < depth.length; i++)
      if (depth[i] >= WET_FT) { const w = ramp(WATER, depth[i]); px[4 * i] = w[0]; px[4 * i + 1] = w[1]; px[4 * i + 2] = w[2]; }
  if (mask) // outside the boundary, fade back
    for (let i = 0; i < mask.length; i++) if (!mask[i]) for (let k = 0; k < 3; k++) px[4 * i + k] = px[4 * i + k] * 0.4 + 146;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = n;
  canvas.getContext("2d").putImageData(new ImageData(px, n, n), 0, 0);
  return canvas;
}
