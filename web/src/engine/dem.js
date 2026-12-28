// Bare-earth ground elevation from the USGS 3DEP image service, requested
// directly in State Plane feet so every cell is square and distances are true.
import { fromArrayBuffer } from "geotiff";

export const SERVICE =
  "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage";
export const M_TO_USFT = 3937 / 1200;
export const MARGIN_FT = 300; // ground around the site, so runoff from next door is counted
export const CELL_FT = 3; // the source grid is about 1 m
const NODATA = -9999;

/** Snap a square site to the cell grid and add the runoff margin. */
export function planGrid(cx, cy, sideFt) {
  const n = Math.max(2, Math.round(sideFt / CELL_FT));
  const pad = Math.round(MARGIN_FT / CELL_FT);
  const x0 = Math.round((cx - (n * CELL_FT) / 2) / CELL_FT) * CELL_FT;
  const y1 = Math.round((cy + (n * CELL_FT) / 2) / CELL_FT) * CELL_FT;
  return { cell: CELL_FT, pad, siteSize: n, size: n + 2 * pad, x0: x0 - pad * CELL_FT, y1: y1 + pad * CELL_FT };
}

export function exportUrl(grid, epsg) {
  const w = grid.size * grid.cell;
  const q = new URLSearchParams({
    bbox: [grid.x0, grid.y1 - w, grid.x0 + w, grid.y1].join(","),
    bboxSR: epsg, imageSR: epsg, size: `${grid.size},${grid.size}`,
    format: "tiff", pixelType: "F32", noData: NODATA, noDataInterpretation: "esriNoDataMatchAny",
    interpolation: "RSP_BilinearInterpolation", f: "image",
  });
  return `${SERVICE}?${q}`;
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Returns elevations in feet (NAVD88), row 0 at the north edge, NaN where missing. */
export async function fetchGround(grid, epsg, { signal, tries = 3 } = {}) {
  let lastProblem = "";
  for (let t = 0; t < tries; t++) {
    if (t) await pause(1200 * t);
    try {
      const res = await fetch(exportUrl(grid, epsg), {
        signal: AbortSignal.any([signal, AbortSignal.timeout(45000)].filter(Boolean)),
      });
      if (!res.ok) { lastProblem = `it answered with error ${res.status}`; continue; }
      const buf = await res.arrayBuffer();
      const magic = new Uint8Array(buf.slice(0, 2));
      if (!((magic[0] === 73 && magic[1] === 73) || (magic[0] === 77 && magic[1] === 77))) {
        lastProblem = "it sent back something other than elevation data";
        continue;
      }
      return await decode(buf, grid.size);
    } catch (e) {
      if (signal?.aborted) throw e;
      lastProblem = e.name === "TimeoutError" ? "it took too long to answer" : "it could not be reached";
    }
  }
  throw new Error(`The USGS elevation service isn't responding (${lastProblem}). Wait a minute and try again.`);
}

async function decode(buf, size) {
  const img = await (await fromArrayBuffer(buf)).getImage();
  if (img.getWidth() !== size || img.getHeight() !== size) throw new Error("unexpected grid size");
  const [m] = await img.readRasters();
  const z = new Float32Array(m.length);
  let good = 0;
  for (let i = 0; i < m.length; i++) {
    if (Number.isFinite(m[i]) && m[i] > -500 && m[i] < 9000) { z[i] = m[i] * M_TO_USFT; good++; }
    else z[i] = NaN;
  }
  if (!good) throw new Error("no ground data");
  return z;
}
