// Ground elevation as a 32-bit GeoTIFF in State Plane, elevations in feet.
import { writeArrayBuffer } from "geotiff";

export function toGeoTiff(z, size, frame, epsg) {
  const values = Float32Array.from(z, (v) => (Number.isFinite(v) ? v : -9999));
  return writeArrayBuffer(values, {
    width: size, height: size,
    ModelPixelScale: [frame.cell, frame.cell, 0],
    ModelTiepoint: [0, 0, 0, frame.x0, frame.y1, 0],
    GTModelTypeGeoKey: 1, GTRasterTypeGeoKey: 1, ProjectedCSTypeGeoKey: epsg,
    GDAL_NODATA: "-9999",
  });
}
