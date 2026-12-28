// Aerial photo of the site from USGS (NAIP), cut to the same State Plane square.
const SERVICE = "https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage";

const STREETS = "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/export";
export const AROUND = 5; // the surrounding map is this many site-widths across

/** The neighbourhood, centred on the site, as a street map or a photo. */
export async function fetchAround(kind, frame, n, epsg) {
  const w = n * frame.cell, side = w * AROUND, x0 = frame.x0 - (side - w) / 2, y1 = frame.y1 + (side - w) / 2;
  const px = Math.max(1000, Math.min(2048, Math.round(side / 4.5)));
  const q = new URLSearchParams({
    bbox: [x0, y1 - side, x0 + side, y1].join(","), bboxSR: epsg, imageSR: epsg, size: `${px},${px}`,
    format: kind === "photo" ? "jpg" : "png", f: "image",
  });
  for (let t = 0; t < 2; t++) {
    const res = await fetch(`${kind === "photo" ? SERVICE : STREETS}?${q}`, { signal: AbortSignal.timeout(40000) }).catch(() => null);
    if (res?.ok && res.headers.get("content-type")?.startsWith("image/")) return createImageBitmap(await res.blob());
  }
  throw new Error("The map around the site didn't load. USGS may be busy, so pick it again in a minute.");
}

export async function fetchPhoto(frame, n, epsg) {
  const w = n * frame.cell, px = Math.min(2048, Math.round(w / 1.6)); // source pixels are about 2 ft
  const q = new URLSearchParams({
    bbox: [frame.x0, frame.y1 - w, frame.x0 + w, frame.y1].join(","),
    bboxSR: epsg, imageSR: epsg, size: `${px},${px}`, format: "jpg", f: "image",
  });
  const res = await fetch(`${SERVICE}?${q}`, { signal: AbortSignal.timeout(30000) }).catch(() => null);
  if (!res?.ok || !res.headers.get("content-type")?.startsWith("image/"))
    throw new Error("The USGS aerial photo isn't available right now. Try it again in a minute.");
  return createImageBitmap(await res.blob());
}
