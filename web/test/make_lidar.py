"""Rebuilds the test point cloud (test/lidar) and test/layers-reference.json.

Simulated ground (test/fixtures.js) with three buildings and some trees, tiled by
Entwine like the USGS clouds. Needs numpy, scipy, pyproj, pdal, gdal and the
entwine command; `node test/grid.mjs` supplies the ground.
"""
import json, os, pathlib, shutil, subprocess, sys, tempfile
import numpy as np, pdal, pyproj
from osgeo import gdal, osr
from scipy.interpolate import RegularGridInterpolator

here = pathlib.Path(__file__).parent
g = json.loads(subprocess.check_output([os.environ.get("NODE", "node"), str(here / "grid.mjs")]))
n, cell, x0, y1 = g["size"], g["cell"], g["x0"], g["y1"]
z = np.array(g["z"]).reshape(n, n)
rng = np.random.default_rng(3)
side, pad = n * cell, g["pad"] * cell
m = 62000
x, y = rng.uniform(pad - 30, side - pad + 30, (2, m))  # feet from the north-west corner
c = (np.arange(n) + 0.5) * cell
h = RegularGridInterpolator((c, c), z)(np.c_[y, x])
cls = np.full(m, 2, np.uint8); ret = np.ones(m, np.uint8); num = np.ones(m, np.uint8)
for bx, by, w, d, tall in [(60, 60, 60, 45, 22), (170, 70, 70, 60, 35), (70, 190, 90, 50, 14)]:
    b = (x > pad + bx) & (x < pad + bx + w) & (y > pad + by) & (y < pad + by + d)
    h[b] = z.mean() + tall; cls[b] = 6
for tx, ty, r, tall in [(210, 200, 18, 30), (250, 230, 14, 24), (150, 250, 16, 28), (30, 150, 12, 20)]:
    q = np.hypot(x - pad - tx, y - pad - ty); t = (q < r) & (rng.random(m) < 0.8)
    h[t] += tall * np.sqrt(np.clip(1 - (q[t] / r) ** 2, 0, 1)) + 4; cls[t] = 5; num[t] = 2
noise = rng.choice(m, 40, replace=False); h[noise] += 300; cls[noise] = 7
X, Y = pyproj.Transformer.from_crs(2236, 4326, always_xy=True).transform(x0 + x, y1 - y)
X, Y = pyproj.Transformer.from_crs(4326, 3857, always_xy=True).transform(X, Y)
pts = np.zeros(m, dtype=[("X", "f8"), ("Y", "f8"), ("Z", "f8"), ("Intensity", "u2"), ("Classification", "u1"), ("ReturnNumber", "u1"), ("NumberOfReturns", "u1")])
pts["X"], pts["Y"], pts["Z"] = X, Y, h * 1200 / 3937
pts["Classification"], pts["ReturnNumber"], pts["NumberOfReturns"], pts["Intensity"] = cls, ret, num, rng.integers(200, 4000, m)
with tempfile.TemporaryDirectory() as tmp:
    las = f"{tmp}/in.las"
    pdal.Writer.las(las, a_srs="EPSG:3857", minor_version=4, dataformat_id=6, scale_x=.01, scale_y=.01, scale_z=.01, offset_x="auto", offset_y="auto").pipeline(pts).execute()
    subprocess.check_call([os.environ.get("ENTWINE", "entwine"), "build", "-i", las, "-o", f"{tmp}/ept", "--span", "64", "--srs", "EPSG:3857"], stdout=subprocess.DEVNULL)
    shutil.rmtree(here / "lidar", ignore_errors=True)
    for part in ["ept.json", "ept-data", "ept-hierarchy"]:
        src = pathlib.Path(tmp, "ept", part)
        (here / "lidar").mkdir(exist_ok=True)
        (shutil.copytree if src.is_dir() else shutil.copy)(src, here / "lidar" / part)

k = 40
w = z[100:100 + k, 100:100 + k].astype("f4")
ds = gdal.GetDriverByName("MEM").Create("", k, k, 1, gdal.GDT_Float32); ds.SetGeoTransform([0, 3, 0, 0, 0, -3]); ds.GetRasterBand(1).WriteArray(w)
s = osr.SpatialReference(); s.ImportFromEPSG(2236); ds.SetProjection(s.ExportToWkt())
def run(kind, **kw):
    a = gdal.DEMProcessing("", ds, kind, format="MEM", **({} if kind == "aspect" else dict(scale=1)), **kw).ReadAsArray().astype(float)
    return np.round(a[1:-1, 1:-1], 4).ravel().tolist()
(here / "layers-reference.json").write_text(json.dumps(dict(n=k, z=[round(float(v), 5) for v in w.ravel()], slope=run("slope", slopeFormat="percent"), aspect=run("aspect"), hillshade=run("hillshade", azimuth=300, altitude=40, zFactor=2))))
