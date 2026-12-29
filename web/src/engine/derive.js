// Terrain layers worked out from elevation grids. Row 0 is the north edge and
// NaN marks missing ground. Formulas follow GDAL's (Horn), and are tested against it.

function horn(z, n, cell, visit) {
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const i = r * n + c, mid = z[i];
      if (!Number.isFinite(mid)) { visit(i, NaN, NaN); continue; }
      const v = (dr, dc) => {
        const rr = r + dr, cc = c + dc, q = rr < 0 || cc < 0 || rr >= n || cc >= n ? NaN : z[rr * n + cc];
        if (Number.isFinite(q)) return q;
        const a = r - dr, b = c - dc, o = a < 0 || b < 0 || a >= n || b >= n ? NaN : z[a * n + b]; // mirror past an edge
        return Number.isFinite(o) ? 2 * mid - o : mid;
      };
      const nw = v(-1, -1), no = v(-1, 0), ne = v(-1, 1), w = v(0, -1), e = v(0, 1), sw = v(1, -1), s = v(1, 0), se = v(1, 1);
      visit(i, (ne + 2 * e + se - nw - 2 * w - sw) / (8 * cell), (sw + 2 * s + se - nw - 2 * no - ne) / (8 * cell)); // east, south
    }
}

/** Percent rise. */
export function slope(z, n, cell) {
  const out = new Float32Array(n * n);
  horn(z, n, cell, (i, x, y) => { out[i] = 100 * Math.hypot(x, y); });
  return out;
}
/** Compass bearing the ground faces, 0 to 360; -1 where it is flat. */
export function aspect(z, n, cell) {
  const out = new Float32Array(n * n);
  horn(z, n, cell, (i, x, y) => {
    out[i] = x !== x ? NaN : Math.hypot(x, y) < 1e-6 ? -1 : (Math.atan2(-x, y) * 180 / Math.PI + 360) % 360;
  });
  return out;
}
/** 1 to 255, lit from a compass bearing and height above the horizon. */
export function hillshade(z, n, cell, bearing = 315, height = 45, stretch = 1) {
  const out = new Float32Array(n * n), a = (bearing * Math.PI) / 180, h = (height * Math.PI) / 180;
  horn(z, n, cell, (i, x, y) => {
    const gx = x * stretch, gy = y * stretch;
    const lit = (Math.sin(h) - Math.cos(h) * (gx * Math.sin(a) - gy * Math.cos(a))) / Math.sqrt(1 + gx * gx + gy * gy);
    out[i] = lit !== lit ? NaN : 1 + 254 * Math.max(0, lit);
  });
  return out;
}

/** Fill gaps from their surroundings: average down to coarser grids, then back up. */
export function fillGaps(z, n) {
  if (z.every(Number.isFinite)) return z;
  if (n < 2) return z;
  const m = Math.ceil(n / 2), sum = new Float64Array(m * m), cnt = new Uint16Array(m * m);
  for (let i = 0; i < z.length; i++) if (Number.isFinite(z[i])) { const k = (((i / n) | 0) >> 1) * m + ((i % n) >> 1); sum[k] += z[i]; cnt[k]++; }
  const coarse = fillGaps(Float32Array.from(sum, (v, k) => (cnt[k] ? v / cnt[k] : NaN)), m), out = Float32Array.from(z);
  for (let i = 0; i < z.length; i++) {
    if (Number.isFinite(z[i])) continue;
    const y = Math.min(m - 1, Math.max(0, (((i / n) | 0) - 0.5) / 2)), x = Math.min(m - 1, Math.max(0, ((i % n) - 0.5) / 2));
    const r = Math.min(m - 1, y | 0), c = Math.min(m - 1, x | 0), r1 = Math.min(m - 1, r + 1), c1 = Math.min(m - 1, c + 1), fy = y - r, fx = x - c;
    out[i] = (coarse[r * m + c] * (1 - fx) + coarse[r * m + c1] * fx) * (1 - fy) + (coarse[r1 * m + c] * (1 - fx) + coarse[r1 * m + c1] * fx) * fy;
  }
  return out;
}

/** Area-weighted average onto coarser square cells, anchored at the NW corner. */
export function coarsen(z, n, cell, to) {
  if (to <= cell) return { z, n, cell };
  const m = Math.floor((n * cell) / to + 1e-9), k = to / cell, sum = new Float64Array(m * m), wt = new Float64Array(m * m);
  const shares = Array.from({ length: n }, (_, i) => {
    const a = i / k, b = (i + 1) / k, first = Math.floor(a + 1e-9), edge = first + 1;
    return b <= edge + 1e-9 ? [[first, 1]] : [[first, (edge - a) / (b - a)], [edge, (b - edge) / (b - a)]];
  });
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const v = z[r * n + c];
    if (!Number.isFinite(v)) continue;
    for (const [rr, wr] of shares[r]) for (const [cc, wc] of shares[c]) if (rr < m && cc < m && wr * wc > 0) { sum[rr * m + cc] += v * wr * wc; wt[rr * m + cc] += wr * wc; }
  }
  return { z: Float32Array.from(sum, (v, i) => (wt[i] ? v / wt[i] : NaN)), n: m, cell: to };
}
