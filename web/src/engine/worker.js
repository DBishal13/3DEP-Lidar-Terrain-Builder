// Runs the slow parts off the main thread so the map stays responsive.
import { prepare, simulate, trace } from "./ponding.js";
import { aspect, coarsen, hillshade, slope } from "./derive.js";
import { smooth, contours, tidy } from "./contours.js";

const NOISE_FT = 0.1; // low spots shallower than this are lidar noise
let state, site, spilling = null;

function cropped(z, g) {
  const n = g.siteSize, out = new Float32Array(n * n);
  for (let r = 0; r < n; r++) out.set(z.subarray((r + g.pad) * g.size + g.pad, (r + g.pad) * g.size + g.pad + n), r * n);
  return out;
}

const jobs = {
  prepare({ z, grid }) {
    spilling = null;
    state = prepare(z, grid.size, grid.size, grid.cell, NOISE_FT);
    const n = grid.siteSize;
    site = { grid, ground: cropped(z, grid), frame: { x0: grid.x0 + grid.pad * grid.cell, y1: grid.y1 - grid.pad * grid.cell, cell: grid.cell } };
    site.smooth = smooth(site.ground, n, n);
    return { ground: site.ground, frame: site.frame };
  },
  contours({ interval, mask }) {
    const n = site.grid.siteSize, z = mask ? site.smooth.map((v, i) => (mask[i] ? v : NaN)) : site.smooth;
    return tidy(contours(z, n, n, site.frame, interval), 60);
  },
  /** One layer from a grid (the ground unless z is given), at the cell size asked for. */
  layer({ kind, z, to, sun, stretch }) {
    const n = site.grid.siteSize, cell = site.frame.cell, g = coarsen(z ?? site.ground, n, cell, to ?? cell);
    if (kind === "slope") return { ...g, z: slope(g.z, g.n, g.cell) };
    if (kind === "aspect") return { ...g, z: aspect(g.z, g.n, g.cell) };
    if (kind === "shade") return { ...g, z: hillshade(g.z, g.n, g.cell, sun?.[0], sun?.[1], stretch) };
    return g;
  },
  rain({ inches, runoff, aside }) {
    const run = inches ? simulate(state, inches / 12, runoff) : null;
    if (aside) return run && cropped(run.depth, site.grid); // a what-if, leaving the model as it is
    spilling = run?.spilling;
    return run && cropped(run.depth, site.grid);
  },
  /** One drop, in site cells. Stops where the path leaves the site. */
  drop({ c, r }) {
    const { size, pad, siteSize } = site.grid;
    const path = trace(state, (r + pad) * size + c + pad, spilling), points = [];
    let end = path.end;
    for (const i of path.cells) {
      const rr = ((i / size) | 0) - pad, cc = (i % size) - pad;
      if (rr < 0 || cc < 0 || rr >= siteSize || cc >= siteSize) { end = "away"; break; }
      points.push([cc, rr]);
    }
    return { points, end, spills: path.spills };
  },
};

self.onmessage = ({ data: { id, job, args } }) => {
  try { self.postMessage({ id, result: jobs[job](args) }); }
  catch (e) { self.postMessage({ id, error: e.message }); }
};
