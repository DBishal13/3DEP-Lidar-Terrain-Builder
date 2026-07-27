"""Derive terrain products (hillshade, slope, aspect, contours) from a DEM.

Ports the raster-processing functions from
``notebooks/Generate_DEM_Products.ipynb``. These need real GDAL/RichDEM
bindings, so unlike :mod:`pipeline.geometry` and :mod:`pipeline.dataset_lookup`
they are not covered by the pip-only unit tests -- they're exercised by
actually running a generated job locally (see the top-level README).
"""

from __future__ import annotations

import os

METERS_TO_FEET = 3.28084


def fill_voids_and_clip(
    dem_path: str,
    output_path: str,
    cutline_path: str | None = None,
    max_search_dist: int = 100,
):
    """Fill nodata voids in a DEM (GDAL's FillNodata) and optionally clip it
    to an AOI vector (``cutline_path``, e.g. a shapefile or GeoJSON).
    """
    from osgeo import gdal
    import numpy as np

    src_ds = gdal.Open(dem_path, gdal.GA_Update)
    src_band = src_ds.GetRasterBand(1)
    gdal.FillNodata(targetBand=src_band, maskBand=None, maxSearchDist=max_search_dist, smoothingIterations=0)

    if cutline_path:
        gdal.Warp(
            output_path,
            src_ds,
            cutlineDSName=cutline_path,
            cropToCutline=True,
            dstNodata=np.nan,
        )
    else:
        gdal.Translate(output_path, src_ds)

    src_ds = None
    return output_path


def calculate_slope(
    dem_path: str,
    output_path: str,
    cell_size: float | None = None,
    units: str = "percentage",
):
    """Calculate slope from a DEM with RichDEM and save as GeoTIFF.

    ``units`` is either ``"percentage"`` or ``"degree"`` (passed through to
    RichDEM's ``slope_percentage`` / ``slope_degrees`` attribute).
    """
    import richdem as rd
    import rasterio
    import rasterio.warp
    from rasterio.enums import Resampling
    import numpy as np

    attrib = "slope_percentage" if units == "percentage" else "slope_degrees"
    dem = rd.LoadGDAL(dem_path)
    slope = rd.TerrainAttribute(dem, attrib=attrib)

    with rasterio.open(dem_path) as src:
        if not cell_size:
            with rasterio.open(output_path, "w", **src.profile) as dst:
                dst.write(np.array(slope), 1)
            return output_path

        transform = src.transform
        new_transform = rasterio.Affine(cell_size, transform.b, transform.c, transform.d, -cell_size, transform.f)
        new_width = int((src.bounds.right - src.bounds.left) / cell_size)
        new_height = int((src.bounds.top - src.bounds.bottom) / cell_size)

        slope_resampled = np.empty((new_height, new_width), dtype=np.float32)
        rasterio.warp.reproject(
            source=np.array(slope),
            destination=slope_resampled,
            src_transform=transform,
            src_crs=src.crs,
            dst_transform=new_transform,
            dst_crs=src.crs,
            resampling=Resampling.bilinear,
        )

        profile = src.profile
        profile.update(dtype="float32", height=new_height, width=new_width, transform=new_transform)
        with rasterio.open(output_path, "w", **profile) as dst:
            dst.write(slope_resampled, 1)

    return output_path


def calculate_hillshade(
    dem_path: str,
    output_path: str,
    azimuth: float = 315,
    altitude: float = 45,
    z_factor: float = 1,
):
    """Calculate a hillshade raster from a DEM using GDAL and save as GeoTIFF."""
    from osgeo import gdal

    dem_ds = gdal.Open(dem_path)
    hillshade_ds = gdal.DEMProcessing(
        "", dem_ds, "hillshade", azimuth=azimuth, altitude=altitude, zFactor=z_factor, format="MEM"
    )
    driver = gdal.GetDriverByName("GTiff")
    out_ds = driver.CreateCopy(output_path, hillshade_ds)
    out_ds = None
    return output_path


def calculate_aspect(dem_path: str, output_path: str, trim_edges: bool = True):
    """Calculate an aspect raster (compass direction of steepest downhill
    slope, in degrees) from a DEM using GDAL and save as GeoTIFF.
    """
    from osgeo import gdal

    dem_ds = gdal.Open(dem_path)
    aspect_ds = gdal.DEMProcessing(
        "", dem_ds, "aspect", trigonometric=False, zeroForFlat=True, format="MEM"
    )
    driver = gdal.GetDriverByName("GTiff")
    out_ds = driver.CreateCopy(output_path, aspect_ds)
    out_ds = None
    return output_path


def create_contours(
    input_raster: str,
    output_directory: str,
    intervals: list[float],
    elevation_units: str = "feet",
    source_units: str = "meters",
):
    """Create a contour-line shapefile per interval from a DEM.

    Elevation values are converted from ``source_units`` to
    ``elevation_units`` before contouring (the original notebook always
    converted meters -> feet; both are now explicit parameters).
    """
    from osgeo import gdal, ogr, osr

    os.makedirs(output_directory, exist_ok=True)

    scale = 1.0
    if source_units == "meters" and elevation_units == "feet":
        scale = METERS_TO_FEET
    elif source_units == "feet" and elevation_units == "meters":
        scale = 1.0 / METERS_TO_FEET

    src_ds = gdal.Open(input_raster)
    src_band = src_ds.GetRasterBand(1)
    elevation_array = src_band.ReadAsArray()
    if scale != 1.0:
        elevation_array = elevation_array * scale

    mem_driver = gdal.GetDriverByName("MEM")
    mem_ds = mem_driver.Create("", src_ds.RasterXSize, src_ds.RasterYSize, 1, gdal.GDT_Float32)
    mem_ds.SetGeoTransform(src_ds.GetGeoTransform())
    mem_ds.SetProjection(src_ds.GetProjection())
    mem_band = mem_ds.GetRasterBand(1)
    mem_band.WriteArray(elevation_array)

    shp_driver = ogr.GetDriverByName("ESRI Shapefile")
    if shp_driver is None:
        raise RuntimeError("ESRI Shapefile driver is not available")

    output_paths = []
    for interval in intervals:
        output_path = os.path.join(output_directory, f"contours_{interval}{elevation_units[0]}.shp")
        ds = shp_driver.CreateDataSource(output_path)
        if ds is None:
            raise RuntimeError(f"Could not create shapefile: {output_path}")

        srs = osr.SpatialReference()
        srs.ImportFromWkt(src_ds.GetProjection())
        layer = ds.CreateLayer("contour", srs, ogr.wkbLineString)
        layer.CreateField(ogr.FieldDefn("ID", ogr.OFTInteger))
        layer.CreateField(ogr.FieldDefn("ELEV", ogr.OFTReal))

        gdal.ContourGenerate(mem_band, interval, 0, [], 0, 0, layer, 0, 1)
        ds = None
        output_paths.append(output_path)

    src_ds = None
    mem_ds = None
    return output_paths
