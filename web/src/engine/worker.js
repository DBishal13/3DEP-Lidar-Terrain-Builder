// Runs the slow parts off the main thread so the map stays responsive.
import { prepare, simulate } from "./ponding.js";
import { smooth, contours, tidy } from "./contours.js";

const NOISE_FT = 0.1; // low spots shallower than this are lidar noise
let state, site;

function cropped(z, g) {
  const n = g.siteSize, out = new Float32Array(n * n);
  for (let r = 0; r < n; r++) out.set(z.subarray((r + g.pad) * g.size + g.pad, (r + g.pad) * g.size + g.pad + n), r * n);
  return out;
}

const jobs = {
  prepare({ z, grid }) {
    state = prepare(z, grid.size, grid.size, grid.cell, NOISE_FT);
    const n = grid.siteSize;
    site = { grid, ground: cropped(z, grid), frame: { x0: grid.x0 + grid.pad * grid.cell, y1: grid.y1 - grid.pad * grid.cell, cell: grid.cell } };
    site.smooth = smooth(site.ground, n, n);
    return { ground: site.ground, frame: site.frame };
  },
  contours({ interval }) {
    const n = site.grid.siteSize;
    return tidy(contours(site.smooth, n, n, site.frame, interval), 60);
  },
  rain({ inches, runoff }) {
    return cropped(simulate(state, inches / 12, runoff).depth, site.grid);
  },
};

self.onmessage = ({ data: { id, job, args } }) => {
  try { self.postMessage({ id, result: jobs[job](args) }); }
  catch (e) { self.postMessage({ id, error: e.message }); }
};
