// Contours as an AutoCAD R12 DXF: 3D-elevated polylines on two layers, with
// elevation labels on the index contours. Coordinates are State Plane feet.
import { labelSpots } from "./labels.js";

export const isIndex = (level, interval) => Math.abs(level / (interval * 5) - Math.round(level / (interval * 5))) < 1e-6;
const f = (n) => n.toFixed(3);

export function toDxf(lines, { interval, frame, size, outline, notes = [] }) {
  const o = [];
  const p = (...kv) => { for (let i = 0; i < kv.length; i += 2) o.push(kv[i], kv[i + 1]); };
  for (const n of notes) p(999, n);
  const w = size * frame.cell;
  p(0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1009",
    9, "$EXTMIN", 10, f(frame.x0), 20, f(frame.y1 - w), 30, "0.0",
    9, "$EXTMAX", 10, f(frame.x0 + w), 20, f(frame.y1), 30, "0.0", 0, "ENDSEC");
  p(0, "SECTION", 2, "TABLES", 0, "TABLE", 2, "LTYPE", 70, 1,
    0, "LTYPE", 2, "CONTINUOUS", 70, 0, 3, "Solid line", 72, 65, 73, 0, 40, "0.0", 0, "ENDTAB",
    0, "TABLE", 2, "LAYER", 70, 4);
  for (const [name, color] of [["C-TOPO-MAJR", 34], ["C-TOPO-MINR", 33], ["C-TOPO-TEXT", 7], ["C-TOPO-SITE", 6]])
    p(0, "LAYER", 2, name, 70, 0, 62, color, 6, "CONTINUOUS");
  p(0, "ENDTAB", 0, "ENDSEC", 0, "SECTION", 2, "ENTITIES");
  const poly = (layer, pts, z, closed) => {
    p(0, "POLYLINE", 8, layer, 66, 1, 10, "0.0", 20, "0.0", 30, f(z), 70, closed ? 1 : 0);
    for (const [x, y] of pts) p(0, "VERTEX", 8, layer, 10, f(x), 20, f(y), 30, f(z));
    p(0, "SEQEND", 8, layer);
  };
  for (const { level, points } of lines) {
    const a = points[0], b = points.at(-1), closed = points.length > 3 && a[0] === b[0] && a[1] === b[1];
    poly(isIndex(level, interval) ? "C-TOPO-MAJR" : "C-TOPO-MINR", closed ? points.slice(0, -1) : points, level, closed);
  }
  poly("C-TOPO-SITE", outline ?? [[frame.x0, frame.y1], [frame.x0 + w, frame.y1], [frame.x0 + w, frame.y1 - w], [frame.x0, frame.y1 - w]], 0, true);
  for (const { x, y, angle, level } of labelSpots(lines.filter((l) => isIndex(l.level, interval)), w / 5))
    p(0, "TEXT", 8, "C-TOPO-TEXT", 10, f(x), 20, f(y), 30, f(level), 40, f(w / 150), 1, String(level), 50, f(angle),
      72, 1, 11, f(x), 21, f(y), 31, f(level), 73, 2);
  p(0, "ENDSEC", 0, "EOF");
  return o.join("\r\n") + "\r\n";
}
