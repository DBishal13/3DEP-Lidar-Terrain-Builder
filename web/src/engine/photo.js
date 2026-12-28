// Aerial photo of the site from USGS (NAIP), cut to the same State Plane square.
const SERVICE = "https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage";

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
