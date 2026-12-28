// Florida State Plane (NAD83, US survey feet): which zone a point is in, and
// conversion to and from longitude/latitude.
import proj4 from "proj4";
import counties from "../data/fl-counties.json";

const TM = (lon0, k) =>
  `+proj=tmerc +lat_0=24.3333333333333 +lon_0=${lon0} +k=${k} +x_0=200000.0001016 +y_0=0 +ellps=GRS80 +towgs84=0,0,0 +units=us-ft +no_defs`;

export const ZONES = {
  east: { epsg: 2236, label: "Florida East", def: TM(-81, 0.999941177) },
  west: { epsg: 2237, label: "Florida West", def: TM(-82, 0.999941177) },
  north: {
    epsg: 2238,
    label: "Florida North",
    def: "+proj=lcc +lat_1=30.75 +lat_2=29.5833333333333 +lat_0=29 +lon_0=-84.5 +x_0=600000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0 +units=us-ft +no_defs",
  },
};

const converters = Object.fromEntries(
  Object.entries(ZONES).map(([k, z]) => [k, proj4("EPSG:4326", z.def)])
);
export const toPlane = (zone, lon, lat) => converters[zone].forward([lon, lat]);
export const toLonLat = (zone, x, y) => converters[zone].inverse([x, y]);

function inRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** County containing the point, else the nearest one within ~3 km (the outlines
 *  are simplified, so waterfront lots can fall just outside), else null. */
export function countyAt(lon, lat) {
  for (const c of counties)
    if (c.polygons.some((p) => inRing(p[0], lon, lat) && !p.slice(1).some((h) => inRing(h, lon, lat)))) return c;
  let best = null, bestD = 0.03;
  for (const c of counties)
    for (const p of c.polygons)
      for (const [x, y] of p[0]) {
        const d = Math.hypot((x - lon) * 0.88, y - lat);
        if (d < bestD) { bestD = d; best = c; }
      }
  return best;
}
