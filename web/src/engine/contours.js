// Contour lines by marching squares, joined into continuous polylines.

/** Light 3x3 smoothing so contours don't trace every 0.01 ft wobble. */
export function smooth(z, rows, cols) {
  const out = new Float32Array(z.length), W = [1, 2, 1];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (!Number.isFinite(z[i])) { out[i] = NaN; continue; }
      let s = 0, w = 0;
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
          const v = z[rr * cols + cc];
          if (!Number.isFinite(v)) continue;
          const k = W[dr + 1] * W[dc + 1];
          s += v * k; w += k;
        }
      out[i] = s / w;
    }
  return out;
}

/** Returns [{ level, points: [[x, y], ...] }] in the grid's own coordinates. */
export function contours(z, rows, cols, { x0, y1, cell }, interval) {
  let min = Infinity, max = -Infinity;
  for (const v of z) if (Number.isFinite(v)) { if (v < min) min = v; if (v > max) max = v; }
  const lines = [];
  for (let k = Math.ceil(min / interval); k * interval <= max; k++) {
    const level = +(k * interval).toFixed(4);
    for (const pts of trace(z, rows, cols, level))
      lines.push({ level, points: pts.map(([c, r]) => [x0 + (c + 0.5) * cell, y1 - (r + 0.5) * cell]) });
  }
  return lines;
}

function trace(z, rows, cols, level) {
  const v = (r, c) => { const q = z[r * cols + c]; return q === level ? level + 1e-6 : q; };
  // Edge ids: 2*cell for the edge running east from a node, +1 for south.
  const at = (e) => {
    const i = e >> 1, r = (i / cols) | 0, c = i - r * cols, a = v(r, c);
    if (e & 1) return [c, r + (level - a) / (v(r + 1, c) - a)];
    return [c + (level - a) / (v(r, c + 1) - a), r];
  };
  const links = new Map();
  const link = (a, b) => {
    for (const [p, q] of [[a, b], [b, a]]) { const l = links.get(p); if (l) l.push(q); else links.set(p, [q]); }
  };
  for (let r = 0; r < rows - 1; r++)
    for (let c = 0; c < cols - 1; c++) {
      const a = v(r, c), b = v(r, c + 1), d = v(r + 1, c + 1), e = v(r + 1, c);
      const sum = a + b + d + e;
      if (sum !== sum) continue;
      const code = (a > level) | ((b > level) << 1) | ((d > level) << 2) | ((e > level) << 3);
      if (code === 0 || code === 15) continue;
      const i = r * cols + c, N = 2 * i, W = N + 1, E = 2 * (i + 1) + 1, S = 2 * (i + cols);
      if (code === 5 || code === 10) {
        const joined = sum / 4 > level === (code === 5);
        if (joined) { link(N, E); link(W, S); } else { link(N, W); link(E, S); }
      } else {
        const cut = [];
        if (a > level !== b > level) cut.push(N);
        if (b > level !== d > level) cut.push(E);
        if (e > level !== d > level) cut.push(S);
        if (a > level !== e > level) cut.push(W);
        link(cut[0], cut[1]);
      }
    }
  const used = new Set(), out = [];
  const walk = (first) => {
    const ids = [first];
    used.add(first);
    for (let cur = first; ;) {
      const next = links.get(cur).find((e) => !used.has(e));
      if (next === undefined) {
        if (ids.length > 2 && links.get(cur).includes(first)) ids.push(first);
        break;
      }
      used.add(next); ids.push(next); cur = next;
    }
    return ids.map(at);
  };
  for (const [e, l] of links) if (l.length === 1 && !used.has(e)) out.push(walk(e)); // open lines first
  for (const e of links.keys()) if (!used.has(e)) out.push(walk(e));
  return out.filter((p) => p.length > 1);
}

/** Drop loops too short to mean anything on a plan. */
export function tidy(lines, minLengthFt) {
  return lines.filter(({ points }) => {
    let len = 0;
    for (let i = 1; i < points.length && len < minLengthFt; i++)
      len += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    return len >= minLengthFt;
  });
}
