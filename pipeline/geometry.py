"""AOI loading and coordinate-reprojection helpers.

Only depends on ``shapely``, ``pyproj``, and ``geopandas`` (all pip-installable
without a system GDAL/PDAL install), so this module is safe to import and unit
test in plain CI, unlike :mod:`pipeline.pdal_pipelines` or
:mod:`pipeline.raster_products` which need real PDAL/GDAL bindings.
"""

from __future__ import annotations

import json
from typing import Optional

import pyproj
from shapely.geometry import shape
from shapely.geometry.base import BaseGeometry
from shapely.ops import transform

WGS84_EPSG = 4326
WEB_MERCATOR_EPSG = 3857


def reproject_geom(geom: BaseGeometry, src_epsg: int, dst_epsg: int) -> BaseGeometry:
    """Reproject a shapely geometry from ``src_epsg`` to ``dst_epsg``."""
    if src_epsg == dst_epsg:
        return geom
    transformer = pyproj.Transformer.from_crs(
        f"EPSG:{src_epsg}", f"EPSG:{dst_epsg}", always_xy=True
    )
    return transform(transformer.transform, geom)


def to_web_mercator(geom: BaseGeometry, src_epsg: int = WGS84_EPSG) -> BaseGeometry:
    """Convenience wrapper: reproject to EPSG:3857 (required by the EPT reader)."""
    return reproject_geom(geom, src_epsg, WEB_MERCATOR_EPSG)


def load_aoi_from_geojson(geojson: dict) -> BaseGeometry:
    """Build a shapely geometry (assumed EPSG:4326) from a GeoJSON Feature,
    FeatureCollection, or bare Geometry dict.

    If a FeatureCollection/collection of features is supplied, the geometries
    are merged into a single polygon (their union) so downstream code always
    deals with one AOI geometry.
    """
    if isinstance(geojson, str):
        geojson = json.loads(geojson)

    geom_type = geojson.get("type")
    if geom_type == "FeatureCollection":
        features = geojson.get("features", [])
        if not features:
            raise ValueError("GeoJSON FeatureCollection has no features")
        geoms = [shape(f["geometry"]) for f in features]
        merged = geoms[0]
        for g in geoms[1:]:
            merged = merged.union(g)
        return merged
    if geom_type == "Feature":
        return shape(geojson["geometry"])
    return shape(geojson)


def load_aoi_from_shapefile(path: str) -> tuple[BaseGeometry, int]:
    """Read the first feature of a shapefile (or any OGR vector source) and
    return ``(geometry_in_original_crs, source_epsg)``.
    """
    import geopandas as gpd

    gdf = gpd.read_file(path)
    if len(gdf) == 0:
        raise ValueError(f"No features found in {path}")
    if len(gdf) > 1:
        geometry = gdf.unary_union
    else:
        geometry = gdf.loc[0, "geometry"]
    src_epsg = gdf.crs.to_epsg() if gdf.crs is not None else WGS84_EPSG
    return geometry, src_epsg


def aoi_to_gcs_and_projected(
    aoi_geojson: dict, target_epsg: int = WEB_MERCATOR_EPSG
) -> tuple[BaseGeometry, BaseGeometry]:
    """Load an AOI from GeoJSON (assumed EPSG:4326, as produced by the web UI)
    and return ``(geometry_gcs_4326, geometry_projected)``.
    """
    geom_4326 = load_aoi_from_geojson(aoi_geojson)
    geom_projected = reproject_geom(geom_4326, WGS84_EPSG, target_epsg)
    return geom_4326, geom_projected


def transform_wkt(wkt: str, target_epsg: int, source_epsg: int = WGS84_EPSG) -> str:
    """Reproject a WKT geometry string to ``target_epsg`` and return WKT."""
    from shapely import wkt as shapely_wkt

    geom = shapely_wkt.loads(wkt)
    reprojected = reproject_geom(geom, source_epsg, target_epsg)
    return reprojected.wkt


def estimate_utm_epsg(lon: float, lat: float) -> int:
    """Return the EPSG code of the appropriate UTM zone for a WGS84 point.

    Handy default "projected CRS" suggestion when the user hasn't picked a
    State Plane zone.
    """
    zone = int((lon + 180) / 6) + 1
    if lat >= 0:
        return 32600 + zone
    return 32700 + zone


def local_utm_epsg(aoi_gcs: BaseGeometry) -> int:
    """EPSG code of the NAD83 UTM zone containing the AOI's centre."""
    zone = int((aoi_gcs.centroid.x + 180) // 6) + 1
    if not 1 <= zone <= 23:
        raise ValueError("AOI is outside the NAD83 UTM zones (is it in longitude/latitude?)")
    return 26900 + zone


def metres_per_unit(epsg: int) -> float:
    """Size in metres of one horizontal unit of a projected CRS.

    Raises for geographic CRSs and Web Mercator: neither has true ground
    distances, so cell sizes and slopes computed in them are wrong.
    """
    crs = pyproj.CRS.from_epsg(epsg)
    if not crs.is_projected or epsg == WEB_MERCATOR_EPSG:
        raise ValueError(
            f"EPSG:{epsg} doesn't preserve ground distance. Use a State Plane or UTM code."
        )
    return crs.axis_info[0].unit_conversion_factor
