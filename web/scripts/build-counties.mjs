// Regenerates src/data/fl-counties.json: Florida county outlines (US Census via
// us-atlas) tagged with their State Plane zone.
import { readFileSync, writeFileSync } from "node:fs";
import { feature } from "topojson-client";

const WEST = "Charlotte,Citrus,DeSoto,Hardee,Hernando,Hillsborough,Lee,Levy,Manatee,Marion,Pasco,Pinellas,Polk,Sarasota,Sumter".split(",");
const EAST = "Brevard,Broward,Clay,Collier,Duval,Flagler,Glades,Hendry,Highlands,Indian River,Lake,Martin,Miami-Dade,Monroe,Nassau,Okeechobee,Orange,Osceola,Palm Beach,Putnam,St. Johns,St. Lucie,Seminole,Volusia".split(",");

const topo = JSON.parse(readFileSync(new URL("../node_modules/us-atlas/counties-10m.json", import.meta.url)));
const fl = feature(topo, topo.objects.counties).features.filter((f) => f.id.startsWith("12"));
if (fl.length !== 67) throw new Error(`Expected 67 counties, got ${fl.length}`);
for (const n of [...WEST, ...EAST]) if (!fl.some((f) => f.properties.name === n)) throw new Error(`No county named ${n}`);

const round = (n) => Math.round(n * 1e4) / 1e4;
const out = fl.map((f) => ({
  name: f.properties.name,
  zone: WEST.includes(f.properties.name) ? "west" : EAST.includes(f.properties.name) ? "east" : "north",
  polygons: (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates)
    .map((p) => p.map((ring) => ring.map(([x, y]) => [round(x), round(y)]))),
}));
writeFileSync(new URL("../src/data/fl-counties.json", import.meta.url), JSON.stringify(out));
console.log(out.reduce((a, c) => ((a[c.zone] = (a[c.zone] || 0) + 1), a), {}));
