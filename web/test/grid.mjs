// The simulated ground for a 300 ft site at the test address, as JSON.
import { fakeGround } from "./fixtures.js";
import proj4 from "proj4";
const def = "+proj=tmerc +lat_0=24.3333333333333 +lon_0=-81 +k=0.999941177 +x_0=200000.0001016 +y_0=0 +ellps=GRS80 +towgs84=0,0,0 +units=us-ft +no_defs";
const [cx, cy] = proj4("EPSG:4326", def).forward([-80.053596, 26.713419]);
const { planGrid } = await import("../src/engine/dem.js");
const g = planGrid(cx, cy, 300);
process.stdout.write(JSON.stringify({ ...g, z: [...fakeGround(g.size, g.cell)] }));
