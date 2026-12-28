"""Build PDAL pipeline definitions for pulling and gridding USGS 3DEP EPT data.

Ports ``build_pdal_pipeline`` / ``make_DEM_pipeline`` from
``notebooks/Generate_DEM_AOI.ipynb`` into reusable functions. These only build
pipeline *dictionaries* (plain JSON-able data); executing them requires the
real ``pdal`` python bindings, which is left to :mod:`pipeline.cli` so this
module stays importable/testable without PDAL installed.
"""

from __future__ import annotations

from typing import Optional

EPT_BASE_URL = "https://s3-us-west-2.amazonaws.com/usgs-lidar-public/{}/ept.json"


def build_pointcloud_pipeline(
    extent_wkt: str,
    dataset_names: list[str],
    pc_resolution: float,
    filter_noise: bool = True,
    reclassify: bool = False,
    save_point_cloud: bool = True,
    out_crs: int = 26917,
    ground_crs: int = 26917,
    pc_out_name: str = "pointcloud",
    pc_out_type: str = "laz",
    requests_per_reader: int = 3,
) -> dict:
    """Build a PDAL pipeline dict that reads one or more EPT datasets clipped
    to ``extent_wkt``, a WKT polygon in EPSG:3857 (the CRS of the USGS EPT data).
    """
    readers = [
        {
            "type": "readers.ept",
            "filename": EPT_BASE_URL.format(name),
            "polygon": str(extent_wkt),
            "requests": requests_per_reader,
            "resolution": pc_resolution,
        }
        for name in dataset_names
    ]

    pipeline = {"pipeline": readers}

    if filter_noise:
        pipeline["pipeline"].append({"type": "filters.range", "limits": "Classification![7:7]"})
        pipeline["pipeline"].append({"type": "filters.range", "limits": "Classification![18:18]"})

    if reclassify:
        # SMRF compares horizontal and vertical distance, so classify in a
        # metre-based CRS (elevations are metres) before the final reprojection.
        pipeline["pipeline"].append({"type": "filters.reprojection", "out_srs": f"EPSG:{ground_crs}"})
        pipeline["pipeline"].append({"type": "filters.assign", "value": "Classification = 0"})
        pipeline["pipeline"].append({"type": "filters.smrf"})

    pipeline["pipeline"].append({"type": "filters.reprojection", "out_srs": f"EPSG:{out_crs}"})

    if save_point_cloud:
        if pc_out_type == "las":
            pipeline["pipeline"].append(
                {"type": "writers.las", "filename": f"{pc_out_name}.{pc_out_type}"}
            )
        elif pc_out_type == "laz":
            pipeline["pipeline"].append(
                {
                    "type": "writers.las",
                    "compression": "laszip",
                    "filename": f"{pc_out_name}.{pc_out_type}",
                }
            )
        else:
            raise ValueError("pc_out_type must be 'las' or 'laz'")

    return pipeline


def build_dem_pipeline(
    extent_wkt: str,
    dataset_names: list[str],
    pc_resolution: float,
    dem_resolution: float,
    dem_type: str = "dtm",
    filter_noise: bool = True,
    reclassify: bool = False,
    save_point_cloud: bool = False,
    out_crs: int = 26917,
    ground_crs: int = 26917,
    pc_out_name: str = "pointcloud",
    pc_out_type: str = "laz",
    grid_method: Optional[str] = None,
    dem_out_name: str = "dem",
    dem_out_ext: str = "tif",
    driver: str = "GTiff",
    nodata: float = -9999,
) -> dict:
    """Build a PDAL pipeline dict that grids a DTM (ground-classified) or DSM
    (first-surface) raster from EPT data.

    ``grid_method`` defaults to ``"idw"`` for DTM (smooth bare-earth
    interpolation) and ``"max"`` for DSM (keeps the highest hit per cell, i.e.
    canopy/roof tops, instead of averaging them away).
    """
    if dem_type not in ("dtm", "dsm"):
        raise ValueError("dem_type must be 'dtm' or 'dsm'")

    if grid_method is None:
        grid_method = "idw" if dem_type == "dtm" else "max"

    pipeline = build_pointcloud_pipeline(
        extent_wkt,
        dataset_names,
        pc_resolution,
        filter_noise=filter_noise,
        reclassify=reclassify,
        save_point_cloud=save_point_cloud,
        out_crs=out_crs,
        ground_crs=ground_crs,
        pc_out_name=pc_out_name,
        pc_out_type=pc_out_type,
    )

    if dem_type == "dtm":
        pipeline["pipeline"].append({"type": "filters.range", "limits": "Classification[2:2]"})

    pipeline["pipeline"].append(
        {
            "type": "writers.gdal",
            "filename": f"{dem_out_name}.{dem_out_ext}",
            "gdaldriver": driver,
            "nodata": nodata,
            "output_type": grid_method,
            "resolution": float(dem_resolution),
            "gdalopts": "COMPRESS=LZW,TILED=YES,blockxsize=256,blockysize=256,COPY_SRC_OVERVIEWS=YES",
        }
    )

    return pipeline
