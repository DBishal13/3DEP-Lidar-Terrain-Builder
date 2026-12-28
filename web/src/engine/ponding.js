// Rainfall ponding by fill-and-spill. JavaScript port of
// surge_exposure/data/ponding.py (DBishal13/surge-exposure, branch
// add-rainfall-ponding); test/ponding.test.js checks it against that code.
//
// 1. Priority-flood fills each closed low spot to its spill level.
// 2. Every other cell drains downhill to a low spot or off the grid.
// 3. Rain fills each low spot; what doesn't fit spills to the next one down.
// Not modelled: storm drains, infiltration over time, rainfall timing, tides.

const DR = [-1, -1, -1, 0, 0, 1, 1, 1];
const DC = [-1, 0, 1, -1, 1, -1, 0, 1];
const DIST = DR.map((r, k) => (r && DC[k] ? Math.SQRT2 : 1));

class Heap {
  constructor(cap) { this.key = new Float64Array(cap); this.seq = new Int32Array(cap); this.val = new Int32Array(cap); this.n = 0; this.s = 0; }
  push(key, val) {
    let i = this.n++;
    const s = this.s++;
    while (i) {
      const p = (i - 1) >> 1;
      if (this.key[p] <= key) break; // an earlier entry wins a tie
      this.key[i] = this.key[p]; this.seq[i] = this.seq[p]; this.val[i] = this.val[p];
      i = p;
    }
    this.key[i] = key; this.seq[i] = s; this.val[i] = val;
  }
  pop() {
    this.topKey = this.key[0]; this.topVal = this.val[0];
    const n = --this.n;
    if (!n) return;
    const key = this.key[n], seq = this.seq[n], val = this.val[n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && (this.key[c + 1] < this.key[c] || (this.key[c + 1] === this.key[c] && this.seq[c + 1] < this.seq[c]))) c++;
      if (this.key[c] > key || (this.key[c] === key && this.seq[c] > seq)) break;
      this.key[i] = this.key[c]; this.seq[i] = this.seq[c]; this.val[i] = this.val[c];
      i = c;
    }
    this.key[i] = key; this.seq[i] = seq; this.val[i] = val;
  }
}

function label(mask, rows, cols) {
  const lab = new Int32Array(mask.length), stack = [];
  let n = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || lab[i]) continue;
    lab[i] = ++n;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop(), r = (j / cols) | 0, c = j - r * cols;
      for (let k = 0; k < 8; k++) {
        const rr = r + DR[k], cc = c + DC[k];
        if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
        const q = rr * cols + cc;
        if (mask[q] && !lab[q]) { lab[q] = n; stack.push(q); }
      }
    }
  }
  return [lab, n];
}

/** Everything that doesn't depend on rain. Run once per site. */
export function prepare(z, rows, cols, cell, minDepth = 0) {
  const n = rows * cols;
  const ok = new Uint8Array(n);
  let validCells = 0;
  for (let i = 0; i < n; i++) if (Number.isFinite(z[i])) { ok[i] = 1; validCells++; }

  const filled = Float64Array.from(z);
  const parent = new Int32Array(n).fill(-1);
  const popOrder = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const heap = new Heap(n + 1);
  for (let i = 0; i < n; i++) {
    if (!ok[i]) { closed[i] = 1; continue; }
    const r = (i / cols) | 0, c = i - r * cols;
    let seed = r === 0 || c === 0 || r === rows - 1 || c === cols - 1;
    for (let k = 0; k < 8 && !seed; k++) seed = !ok[(r + DR[k]) * cols + c + DC[k]];
    if (seed) { closed[i] = 1; heap.push(z[i], i); }
  }
  let pops = 0;
  while (heap.n) {
    heap.pop();
    const level = heap.topKey, i = heap.topVal;
    popOrder[i] = pops++;
    const r = (i / cols) | 0, c = i - r * cols;
    for (let k = 0; k < 8; k++) {
      const rr = r + DR[k], cc = c + DC[k];
      if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
      const j = rr * cols + cc;
      if (closed[j]) continue;
      closed[j] = 1;
      filled[j] = Math.max(level, z[j]);
      parent[j] = i;
      heap.push(filled[j], j);
    }
  }

  const inDep = new Uint8Array(n);
  for (let i = 0; i < n; i++) inDep[i] = ok[i] && filled[i] - z[i] > 1e-9 ? 1 : 0;
  let [lab, nDep] = label(inDep, rows, cols);
  if (minDepth > 0 && nDep) {
    const deepest = new Float64Array(nDep + 1);
    for (let i = 0; i < n; i++) if (lab[i]) deepest[lab[i]] = Math.max(deepest[lab[i]], filled[i] - z[i]);
    const keep = new Uint8Array(n);
    for (let i = 0; i < n; i++) keep[i] = lab[i] && deepest[lab[i]] >= minDepth ? 1 : 0;
    [lab, nDep] = label(keep, rows, cols);
  }

  // term: 0 = leaves the area, k = drains to low spot k. Resolved by walking
  // each drainage path once and writing the answer back along it.
  const surface = (i) => (inDep[i] && !lab[i] ? filled[i] : z[i]);
  const term = new Int32Array(n).fill(-1);
  const path = [];
  for (let i = 0; i < n; i++) {
    if (!ok[i]) { term[i] = 0; continue; }
    let j = i, t = -1;
    path.length = 0;
    while (t < 0) {
      if (j < 0) { t = 0; break; }
      if (term[j] >= 0) { t = term[j]; break; }
      if (lab[j]) { t = lab[j]; path.push(j); break; }
      if (path.length > n) throw new Error("drainage paths did not converge");
      path.push(j);
      const r = (j / cols) | 0, c = j - r * cols, zj = surface(j);
      let best = 0, next = parent[j];
      for (let k = 0; k < 8; k++) {
        const rr = r + DR[k], cc = c + DC[k];
        if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
        const q = rr * cols + cc;
        if (!ok[q]) continue;
        const s = (zj - surface(q)) / DIST[k];
        if (s > best) { best = s; next = q; }
      }
      j = next;
    }
    for (const p of path) term[p] = t;
  }
  const catchment = new Float64Array(nDep + 1);
  for (let i = 0; i < n; i++) if (ok[i]) catchment[term[i]]++;

  const firstCell = new Int32Array(nDep + 1).fill(-1);
  const count = new Int32Array(nDep + 2);
  for (let i = 0; i < n; i++) {
    const d = lab[i];
    if (!d) continue;
    count[d + 1]++;
    if (firstCell[d] < 0 || popOrder[i] < popOrder[firstCell[d]]) firstCell[d] = i;
  }
  const spillTo = new Int32Array(nDep + 1);
  for (let d = 1; d <= nDep; d++) {
    let j = parent[firstCell[d]];
    while (j >= 0) {
      if (lab[j] && lab[j] !== d) { spillTo[d] = lab[j]; break; }
      if (!lab[j] && term[j] !== d) { spillTo[d] = term[j]; break; }
      j = parent[j];
    }
  }

  // Cells grouped by low spot, lowest ground first, with running sums so a
  // water level can be solved without re-sorting for every rainfall.
  for (let d = 1; d <= nDep + 1; d++) count[d] += count[d - 1];
  const start = count.slice(), cursor = count.slice();
  const cells = new Int32Array(start[nDep + 1]);
  for (let i = 0; i < n; i++) if (lab[i]) cells[cursor[lab[i]]++] = i;
  const cum = new Float64Array(cells.length);
  const area = cell * cell;
  const capacity = new Float64Array(nDep + 1);
  for (let d = 1; d <= nDep; d++) {
    const group = cells.subarray(start[d], start[d + 1]).sort((a, b) => z[a] - z[b]);
    let sum = 0;
    group.forEach((i, k) => { sum += z[i]; cum[start[d] + k] = sum; capacity[d] += (filled[i] - z[i]) * area; });
  }

  return { parent, lab, term, firstCell, surface, z, filled, rows, cols, area, validCells, nDep, catchment, spillTo, order: upstreamFirst(spillTo, nDep), start, cells, cum, capacity };
}

function upstreamFirst(spillTo, n) {
  for (;;) {
    const indeg = new Int32Array(n + 1);
    for (let d = 1; d <= n; d++) if (spillTo[d]) indeg[spillTo[d]]++;
    const queue = [], order = [], placed = new Uint8Array(n + 1);
    for (let d = 1; d <= n; d++) if (!indeg[d]) queue.push(d);
    while (queue.length) {
      const d = queue.pop();
      order.push(d); placed[d] = 1;
      const t = spillTo[d];
      if (t && --indeg[t] === 0) queue.push(t);
    }
    if (order.length === n) return order;
    // Equal spill levels can form a loop: cut one link, sending it off the grid.
    for (let d = 1; d <= n; d++) if (!placed[d] && spillTo[d]) { spillTo[d] = 0; break; }
  }
}

/** Pond `rain` (same units as z) after `runoff` (0 to 1) of it runs off. */
export function simulate(s, rain, runoff = 1) {
  const eff = rain * runoff;
  const received = Float64Array.from(s.catchment, (c) => c * eff * s.area);
  let offGrid = received[0], storedTotal = 0;
  const spilling = new Uint8Array(s.nDep + 1);
  const depth = new Float32Array(s.z.length);
  for (const d of s.order) {
    const stored = Math.min(received[d], s.capacity[d]);
    const excess = received[d] - stored;
    if (excess > 0) { spilling[d] = 1; if (s.spillTo[d]) received[s.spillTo[d]] += excess; else offGrid += excess; }
    storedTotal += stored;
    if (stored <= 0) continue;
    const a = s.start[d], b = s.start[d + 1];
    if (stored >= s.capacity[d] - 1e-9) {
      for (let k = a; k < b; k++) depth[s.cells[k]] = s.filled[s.cells[k]] - s.z[s.cells[k]];
      continue;
    }
    // Most cells k such that filling to the k-th lowest ground needs <= stored.
    let lo = 1, hi = b - a;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((s.z[s.cells[a + mid - 1]] * mid - s.cum[a + mid - 1]) * s.area <= stored) lo = mid; else hi = mid - 1;
    }
    const level = (stored / s.area + s.cum[a + lo - 1]) / lo;
    for (let k = a; k < b; k++) {
      const h = level - s.z[s.cells[k]];
      if (h <= 0) break;
      depth[s.cells[k]] = h;
    }
  }
  return { depth, spilling, stored: storedTotal, offGrid, rainVolume: s.validCells * eff * s.area };
}

/** Follow one drop from a cell: downhill to a low spot, and on over its lip if
 *  that spot is overflowing. Returns the cells crossed and how it ends. */
export function trace(s, start, spilling) {
  const cells = [start], { rows, cols } = s;
  const lower = (j, height) => {
    const r = (j / cols) | 0, c = j - r * cols, h = height(j);
    let best = 0, next = -1;
    for (let k = 0; k < 8; k++) {
      const rr = r + DR[k], cc = c + DC[k];
      if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
      const q = rr * cols + cc, d = (h - height(q)) / DIST[k];
      if (d > best) { best = d; next = q; }
    }
    return next;
  };
  let j = start, spills = 0;
  for (let guard = 0; guard < rows * cols; guard++) {
    const d = s.lab[j];
    if (!d) {
      const next = lower(j, s.surface);
      j = next >= 0 ? next : s.parent[j];
      if (j < 0) return { cells, end: "away", spills };
      cells.push(j);
      continue;
    }
    for (let next; (next = lower(j, (i) => s.z[i])) >= 0 && s.lab[next] === d; ) cells.push((j = next));
    if (!spilling?.[d]) return { cells, end: "pool", spills };
    // Out the way the flood came in, until the ground falls away elsewhere.
    spills++;
    for (j = s.parent[j]; j >= 0; j = s.parent[j]) {
      cells.push(j);
      if (s.lab[j] ? s.lab[j] !== d : s.term[j] !== d) break;
    }
    if (j < 0) return { cells, end: "away", spills };
  }
  return { cells, end: "pool", spills };
}
