// Pictures of the ground from USGS, cut to State Plane squares: a sharp aerial
// photo, a coarser backup from the basemap when that service is slow, and streets.
const SHARP = "https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage";
const BASEMAP = (name) => `https://basemap.nationalmap.gov/arcgis/rest/services/${name}/MapServer/export`;
const PHOTO = [[SHARP, "jpg", 12000], [BASEMAP("USGSImageryOnly"), "png", 30000]];
const STREETS = [[BASEMAP("USGSTopo"), "png", 20000], [BASEMAP("USGSTopo"), "png", 30000]];

export const AROUND = 5; // the surrounding map is this many site-widths across

/** Try each source in turn; null if none of them gives an image in time. */
async function picture(sources, [x0, y1, side], px, epsg) {
  for (const [url, format, patience] of sources) {
    const q = new URLSearchParams({
      bbox: [x0, y1 - side, x0 + side, y1].join(","), bboxSR: epsg, imageSR: epsg, size: `${px},${px}`, format, f: "image",
    });
    try {
      const res = await fetch(`${url}?${q}`, { signal: AbortSignal.timeout(patience) });
      if (res.ok && res.headers.get("content-type")?.startsWith("image/")) return await createImageBitmap(await res.blob());
    } catch { /* slow or unreachable: try the next one */ }
  }
  return null;
}

/** The neighbourhood, centred on the site, as a street map or a photo. */
export async function fetchAround(kind, frame, n, epsg) {
  const w = n * frame.cell, side = w * AROUND, edge = (side - w) / 2;
  const px = Math.max(1000, Math.min(2048, Math.round(side / 4.5)));
  const image = await picture(kind === "photo" ? PHOTO : STREETS, [frame.x0 - edge, frame.y1 + edge, side], px, epsg);
  if (!image) throw new Error("The map around the site didn't load. USGS may be busy, so pick it again in a minute.");
  return image;
}

export async function fetchPhoto(frame, n, epsg) {
  const w = n * frame.cell, image = await picture(PHOTO, [frame.x0, frame.y1, w], Math.min(2048, Math.round(w / 1.6)), epsg);
  if (!image) throw new Error("The USGS aerial photo isn't available right now. Try it again in a minute.");
  return image;
}
