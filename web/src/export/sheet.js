// 11 x 17 plan sheet: contours to a true engineering scale, plus a title block.
import { labelSpots } from "./labels.js";
import { isIndex } from "./dxf.js";

const SCALES = [10, 20, 30, 40, 50, 60, 100, 200, 300, 400, 500];
const W = 1224, H = 792, M = 30, BLOCK = 262;
const INK = [22, 41, 54], LINE = [146, 98, 36], SITE = [164, 18, 105];

export async function toPdf({ title, county, zone, center, frame, size, lines, interval, stats, picture, date, outline }) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: [H, W], compress: true });
  const side = size * frame.cell, boxW = W - 2 * M - BLOCK, boxH = H - 2 * M;
  const scale = SCALES.find((s) => (side / s) * 72 <= Math.min(boxW, boxH) - 24) ?? Math.ceil(side / 900) * 100;
  const k = 72 / scale, mw = side * k, ox = M + (boxW - mw) / 2, oy = M + (boxH - mw) / 2;
  const X = (x) => ox + (x - frame.x0) * k, Y = (y) => oy + (frame.y1 - y) * k;

  doc.setDrawColor(...INK).setLineWidth(1.5).rect(M, M, W - 2 * M, H - 2 * M);
  doc.setLineWidth(0.75).line(W - M - BLOCK, M, W - M - BLOCK, H - M);
  doc.addImage(picture, "PNG", ox, oy, mw, mw);

  doc.setDrawColor(...LINE).setLineJoin("round");
  for (const index of [false, true]) {
    doc.setLineWidth(index ? 0.9 : 0.35);
    for (const { level, points } of lines) {
      if (isIndex(level, interval) !== index) continue;
      let [px, py] = [X(points[0][0]), Y(points[0][1])];
      const hops = [];
      for (let i = 1; i < points.length; i++) {
        const nx = X(points[i][0]), ny = Y(points[i][1]);
        if (Math.hypot(nx - px, ny - py) < 0.6 && i < points.length - 1) continue;
        hops.push([nx - px, ny - py]); px = nx; py = ny;
      }
      if (hops.length) doc.lines(hops, X(points[0][0]), Y(points[0][1]));
    }
  }
  doc.setFont("helvetica", "bold").setFontSize(7).setTextColor(...LINE);
  for (const s of labelSpots(lines.filter((l) => isIndex(l.level, interval)), side / 5)) {
    const t = String(s.level), w = doc.getTextWidth(t) / 2, a = (s.angle * Math.PI) / 180;
    const x = Math.min(ox + mw - 10, Math.max(ox + 10, X(s.x))), y = Math.min(oy + mw - 8, Math.max(oy + 8, Y(s.y)));
    doc.setFillColor(255, 255, 255).circle(x, y, w + 1.5, "F");
    doc.text(t, x - w * Math.cos(a) + 2.4 * Math.sin(a), y + w * Math.sin(a) + 2.4 * Math.cos(a), { angle: s.angle });
  }
  doc.setDrawColor(...SITE).setLineWidth(1.4);
  if (outline) doc.lines(outline.slice(1).map(([x, y], i) => [(x - outline[i][0]) * k, -(y - outline[i][1]) * k]), X(outline[0][0]), Y(outline[0][1]), [1, 1], "S", true);
  else doc.rect(ox, oy, mw, mw);

  const bx = W - M - BLOCK + 18, bw = BLOCK - 36;
  let y = M + 34;
  const text = (t, sz, style = "normal", gap = 1.3) => {
    doc.setFont("helvetica", style).setFontSize(sz).setTextColor(...INK);
    for (const l of doc.splitTextToSize(t, bw)) { doc.text(l, bx, y); y += sz * gap; }
  };
  text(title, 17, "bold", 1.15);
  y += 2;
  text(`${county} County, Florida`, 10);
  text(`${center[1].toFixed(6)}, ${center[0].toFixed(6)}`, 10);
  y += 14;
  const rows = [
    ["Site", outline ? `${stats.acres.toFixed(1)} ac` : `${side.toLocaleString()} x ${side.toLocaleString()} ft (${stats.acres.toFixed(1)} ac)`],
    ["Lowest ground", `${stats.low.toFixed(1)} ft`],
    ["Highest ground", `${stats.high.toFixed(1)} ft`],
    ["Average ground", `${stats.mean.toFixed(1)} ft`],
    ["Contour interval", `${interval} ft`],
    stats.toLevel ? ["Water shown", "FEMA flood level"] : ["Rain shown", stats.inches ? `${stats.inches} in, ${Math.round(stats.runoff * 100)}% runoff` : "None"],
  ];
  if (stats.inches || stats.toLevel) rows.push(["Ground ponded", `${stats.wetAcres.toFixed(2)} ac (${Math.round(stats.wetShare * 100)}%)`], ["Deepest ponding", `${stats.deepest.toFixed(1)} ft`]);
  doc.setLineWidth(0.4).setDrawColor(...INK);
  for (const [a, b] of rows) {
    doc.line(bx, y - 12, bx + bw, y - 12);
    doc.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(...INK).text(a, bx, y);
    doc.setFont("helvetica", "bold").text(b, bx + bw, y, { align: "right" });
    y += 18;
  }
  doc.line(bx, y - 12, bx + bw, y - 12);

  // Scale bar and grid north
  y += 30;
  const unit = scale, seg = 72;
  for (let i = 0; i < 2; i++) { doc.setFillColor(...(i ? [255, 255, 255] : INK)); doc.rect(bx + i * seg, y, seg, 6, "FD"); }
  doc.setFont("helvetica", "normal").setFontSize(8);
  for (let i = 0; i < 3; i++) doc.text(`${i * unit}${i === 2 ? " ft" : ""}`, bx + i * seg, y - 4, { align: i ? "center" : "left" });
  doc.setFont("helvetica", "bold").setFontSize(10).text(`1 in = ${scale} ft`, bx, y + 22);
  const nx = bx + bw - 14;
  doc.setFillColor(...INK).triangle(nx, y - 22, nx - 7, y + 6, nx + 7, y + 6, "F");
  doc.text("N", nx, y + 20, { align: "center" });
  y += 48;

  y = Math.max(y, H - M - 178);
  text(`Coordinates: NAD83 State Plane, ${zone.label} (EPSG:${zone.epsg}), US survey feet. Elevations: feet, NAVD88. North is grid north.`, 7.5);
  y += 4;
  text("Ground: USGS 3D Elevation Program, best available. Detail varies by area, and earthwork since the lidar flight is not shown.", 7.5);
  y += 4;
  text("Ponding is a screening estimate. It ignores storm drains, tides, storm surge and ongoing infiltration.", 7.5);
  y += 6;
  text("For planning only. Not a boundary or topographic survey, a flood zone determination or an elevation certificate.", 8.5, "bold");
  doc.setFont("helvetica", "bold").setFontSize(12).text("FloodSite", bx, H - M - 14);
  doc.setFont("helvetica", "normal").setFontSize(8.5).text(date, bx + bw, H - M - 14, { align: "right" });
  return { doc, scale };
}
