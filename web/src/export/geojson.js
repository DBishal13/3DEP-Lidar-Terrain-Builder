// Contours as GeoJSON (longitude/latitude, per the GeoJSON standard).
import { toLonLat } from "../engine/zones.js";
import { isIndex } from "./dxf.js";

export function toGeoJson(lines, zone, interval) {
  return JSON.stringify({
    type: "FeatureCollection",
    features: lines.map(({ level, points }) => ({
      type: "Feature",
      properties: { elev_ft: level, index: isIndex(level, interval), datum: "NAVD88" },
      geometry: { type: "LineString", coordinates: points.map(([x, y]) => toLonLat(zone, x, y).map((n) => +n.toFixed(7))) },
    })),
  });
}
