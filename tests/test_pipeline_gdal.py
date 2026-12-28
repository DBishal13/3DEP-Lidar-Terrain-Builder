"""Runs whole jobs through real PDAL/GDAL on a simulated hillside.

The USGS reader is swapped for a local LAS file in the same CRS (EPSG:3857),
clipped with the same polygon, so CRS mix-ups show up as empty or wrong output.
Skipped where PDAL/GDAL aren't installed.
"""
import json

import numpy as np
import pytest

pdal = pytest.importorskip("pdal")
gdal = pytest.importorskip("osgeo.gdal")
import pyproj  # noqa: E402

from pipeline import cli  # noqa: E402

LON, LAT = -80.0536, 26.7134
D = 0.0012
AOI = {"type": "Polygon", "coordinates": [[[LON - D, LAT - D], [LON + D, LAT - D], [LON + D, LAT + D], [LON - D, LAT + D], [LON - D, LAT - D]]]}


@pytest.fixture
def hillside(tmp_path, monkeypatch):
    """Ground rising 5% to the east, with 6 m high 'buildings' on class 1."""
    utm = pyproj.Transformer.from_crs(26917, 3857, always_xy=True)
    cx, cy = pyproj.Transformer.from_crs(4326, 26917, always_xy=True).transform(LON, LAT)
    x, y = (a.ravel() for a in np.meshgrid(np.arange(-220, 220, 0.8), np.arange(-220, 220, 0.8)))
    z = 20 + 0.05 * x
    roof = (np.abs(x % 100 - 50) < 6) & (np.abs(y % 100 - 50) < 6)
    z = z + 6 * roof
    mx, my = utm.transform(cx + x, cy + y)
    pts = np.zeros(x.size, dtype=[("X", "f8"), ("Y", "f8"), ("Z", "f8"), ("Classification", "u1"), ("ReturnNumber", "u1"), ("NumberOfReturns", "u1")])
    pts["X"], pts["Y"], pts["Z"] = mx, my, z
    pts["Classification"] = np.where(roof, 1, 2)
    pts["ReturnNumber"] = pts["NumberOfReturns"] = 1
    las = str(tmp_path / "in.las")
    pdal.Writer.las(las, a_srs="EPSG:3857", scale_x=0.001, scale_y=0.001, scale_z=0.001, offset_x="auto", offset_y="auto").pipeline(pts).execute()

    execute = cli._execute_pdal_pipeline

    def local(d):
        stages = []
        for s in d["pipeline"]:
            if s["type"] == "readers.ept":
                stages += [{"type": "readers.las", "filename": las}, {"type": "filters.crop", "polygon": s["polygon"]}]
            else:
                stages.append(s)
        execute({"pipeline": stages})

    monkeypatch.setattr(cli, "_execute_pdal_pipeline", local)
    return tmp_path


def read(path):
    ds = gdal.Open(path)
    a = ds.GetRasterBand(1).ReadAsArray().astype(float)
    nd = ds.GetRasterBand(1).GetNoDataValue()
    if nd is not None:
        a[a == nd] = np.nan
    return a, ds.GetGeoTransform(), ds.GetSpatialRef()


@pytest.mark.parametrize("crs, epsg, cell", [(None, "26917", 1.0), (2236, "2236", 3.280833)])
@pytest.mark.parametrize("reclassify", [False, True])
def test_job_measures_the_hill_correctly(hillside, crs, epsg, cell, reclassify):
    job = {"aoi": AOI, "dataset_mode": "manual", "datasets": ["x"], "output_crs": crs, "reclassify_ground": reclassify,
           "products": ["dtm", "dsm", "slope", "hillshade", "aspect", "contours"], "output_dir": str(hillside / "out")}
    out = cli.run_job(json.loads(json.dumps(job)))
    dtm, gt, srs = read(out["dtm"])
    assert srs.GetAuthorityCode(None) == epsg
    assert gt[1] == pytest.approx(cell, rel=1e-3)          # 1 m cells, whatever the unit
    assert dtm.shape[1] * gt[1] * (1 if crs is None else 0.3048006) == pytest.approx(239, abs=8)
    assert np.nanmin(dtm) > 12 and np.nanmax(dtm) < 28     # no roofs in bare earth
    dsm, _, _ = read(out["dsm"])
    assert np.nanmax(dsm - dtm[: dsm.shape[0], : dsm.shape[1]]) > 5 # roofs still in the surface model
    slope, _, _ = read(out["slope"])
    assert np.nanmedian(slope) == pytest.approx(5.0, abs=0.25)
    assert out["contours"]
