"""Regenerates src/data/fl-surveys.json: the USGS lidar surveys that touch Florida.

    curl -LO https://raw.githubusercontent.com/hobuinc/usgs-lidar/master/boundaries/resources.geojson
    python scripts/build-surveys.py resources.geojson      (needs shapely)
"""
import json, pathlib, re, sys
from shapely.geometry import Polygon, shape
from shapely.ops import unary_union

here = pathlib.Path(__file__).parent.parent / "src/data"
counties = json.loads((here / "fl-counties.json").read_text())
florida = unary_union([Polygon(p[0]).buffer(0) for c in counties for p in c["polygons"]]).buffer(0.02)
out = []
for f in json.loads(pathlib.Path(sys.argv[1]).read_text())["features"]:
    p, g = f["properties"], shape(f["geometry"]).buffer(0)
    if not g.intersects(florida):
        continue
    name = re.sub(r"_LAS_\d{4}$", "", p["name"])  # that year is when it was processed, not flown
    years = [int(y) for y in re.findall(r"(?<!\d)(?:19|20)\d{2}(?!\d)", name)]
    g = g.intersection(florida.buffer(0.1)).simplify(0.0015).buffer(0)
    parts = [q for q in getattr(g, "geoms", [g]) if q.geom_type == "Polygon" and q.area > 1e-6]
    if not parts or not years:
        continue
    out.append(dict(id=p["name"], year=max(years), polygons=[
        [[[round(x, 4), round(y, 4)] for x, y in r.coords] for r in [q.exterior, *q.interiors]] for q in parts]))
out.sort(key=lambda s: (-s["year"], s["id"]))
(here / "fl-surveys.json").write_text(json.dumps(out, separators=(",", ":")))
print(len(out), "surveys", (here / "fl-surveys.json").stat().st_size // 1024, "KB")
