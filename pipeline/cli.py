"""End-to-end job runner: AOI + options -> point cloud / DEM / DSM / terrain products.

Run it on a job file:

    python -m pipeline.cli job_config.json

It requires the full conda environment from ``environment.yml`` (GDAL, PDAL) -- see the top-level README for setup. Heavy imports are done lazily
inside functions so merely importing this module (e.g. for the config
validation tests) doesn't require those libraries to be installed.
"""

from __future__ import annotations

import json
import os
import sys

from .config import JobConfig, RESOLUTION_PRESETS
from .geometry import WEB_MERCATOR_EPSG, aoi_to_gcs_and_projected, local_utm_epsg, metres_per_unit


def _log(message: str) -> None:
    print(f"[pipeline] {message}", flush=True)


def _resolve_datasets(config: JobConfig, aoi_projected) -> list[str]:
    if config.dataset_mode == "manual":
        return config.datasets

    from .dataset_lookup import fetch_3dep_boundaries, find_intersecting_datasets

    _log("Fetching USGS 3DEP dataset boundaries...")
    candidates = fetch_3dep_boundaries()
    selected, fully_covered = find_intersecting_datasets(candidates, aoi_projected, mode="latest_coverage")

    if not selected:
        raise RuntimeError("No 3DEP lidar coverage intersects this AOI.")
    if not fully_covered:
        _log("Warning: selected dataset(s) do not fully cover the AOI. Consider dataset_mode='all' manually.")

    names = [c.name for c in selected]
    _log(f"Selected dataset(s): {', '.join(names)}")
    return names


def _resolve_pc_resolution(config: JobConfig) -> float:
    value = config.pointcloud_resolution
    if isinstance(value, str):
        try:
            return RESOLUTION_PRESETS[value.lower()]
        except KeyError:
            raise ValueError(
                f"Unknown pointcloud_resolution preset {value!r}; use a number or one of {list(RESOLUTION_PRESETS)}"
            )
    return float(value)


def run_job(config: dict, output_dir: str | None = None) -> dict:
    """Run a full job from a (already-validated-able) config dict.

    Returns a dict of product name -> output file path(s) actually written.
    """
    job = JobConfig.from_dict(config)
    if output_dir:
        job.output_dir = output_dir

    pc_dir = os.path.join(job.output_dir, "pointcloud")
    tif_dir = os.path.join(job.output_dir, "raster")
    shp_dir = os.path.join(job.output_dir, "vector")
    for d in (pc_dir, tif_dir, shp_dir):
        os.makedirs(d, exist_ok=True)

    # The EPT reader and the coverage index both work in Web Mercator, whatever
    # CRS the outputs are written in.
    aoi_gcs, aoi_projected = aoi_to_gcs_and_projected(job.aoi, target_epsg=WEB_MERCATOR_EPSG)
    out_crs = job.output_crs or local_utm_epsg(aoi_gcs)
    unit_m = metres_per_unit(out_crs)
    _log(f"Output CRS: EPSG:{out_crs}")
    aoi_wkt = aoi_projected.wkt

    dataset_names = _resolve_datasets(job, aoi_projected)
    pc_resolution = _resolve_pc_resolution(job)

    outputs: dict = {}

    from .pdal_pipelines import build_pointcloud_pipeline, build_dem_pipeline

    if "pointcloud" in job.products:
        _log("Building & executing point cloud pipeline...")
        pc_out_name = os.path.join(pc_dir, job.name)
        pipeline_dict = build_pointcloud_pipeline(
            aoi_wkt,
            dataset_names,
            pc_resolution,
            filter_noise=job.filter_noise,
            reclassify=job.reclassify_ground,
            save_point_cloud=True,
            out_crs=out_crs,
            ground_crs=local_utm_epsg(aoi_gcs),
            pc_out_name=pc_out_name,
            pc_out_type="laz",
        )
        _execute_pdal_pipeline(pipeline_dict)
        outputs["pointcloud"] = f"{pc_out_name}.laz"
        _log(f"Wrote {outputs['pointcloud']}")

    dem_resolution_m = job.dem_resolution
    if job.dem_resolution_units == "feet":
        dem_resolution_m = job.dem_resolution * 0.3048
    dem_cell = dem_resolution_m / unit_m  # grid cells are in output CRS units

    dtm_path = None
    dsm_path = None

    for dem_type in ("dtm", "dsm"):
        if dem_type not in job.products:
            continue
        _log(f"Building & executing {dem_type.upper()} pipeline...")
        dem_out_name = os.path.join(tif_dir, f"{job.name}_{dem_type}")
        pipeline_dict = build_dem_pipeline(
            aoi_wkt,
            dataset_names,
            pc_resolution,
            dem_cell,
            dem_type=dem_type,
            filter_noise=job.filter_noise,
            reclassify=job.reclassify_ground,
            save_point_cloud=False,
            out_crs=out_crs,
            ground_crs=local_utm_epsg(aoi_gcs),
            dem_out_name=dem_out_name,
        )
        _execute_pdal_pipeline(pipeline_dict)
        path = f"{dem_out_name}.tif"
        outputs[dem_type] = path
        _log(f"Wrote {path}")
        if dem_type == "dtm":
            dtm_path = path
        else:
            dsm_path = path

    base_dem_path = dtm_path or dsm_path
    needs_derivative = any(p in job.products for p in ("hillshade", "slope", "aspect", "contours"))

    if needs_derivative and base_dem_path is None:
        raise RuntimeError(
            "hillshade/slope/aspect/contours require 'dtm' or 'dsm' to also be in products"
        )

    if needs_derivative and job.fill_voids:
        from .raster_products import fill_voids_and_clip

        filled_path = base_dem_path.replace(".tif", "_filled.tif")
        _log(f"Filling voids in {base_dem_path}...")
        fill_voids_and_clip(base_dem_path, filled_path)
        base_dem_path = filled_path
        outputs["filled_dem"] = filled_path

    if "hillshade" in job.products:
        from .raster_products import calculate_hillshade

        out_path = os.path.join(tif_dir, f"{job.name}_hillshade.tif")
        calculate_hillshade(
            base_dem_path,
            out_path,
            azimuth=job.hillshade_azimuth,
            altitude=job.hillshade_altitude,
            z_factor=job.hillshade_z_factor,
            metres_per_unit=unit_m,
        )
        outputs["hillshade"] = out_path
        _log(f"Wrote {out_path}")

    if "slope" in job.products:
        from .raster_products import calculate_slope

        out_path = os.path.join(tif_dir, f"{job.name}_slope.tif")
        calculate_slope(base_dem_path, out_path, metres_per_unit=unit_m)
        outputs["slope"] = out_path
        _log(f"Wrote {out_path}")

    if "aspect" in job.products:
        from .raster_products import calculate_aspect

        out_path = os.path.join(tif_dir, f"{job.name}_aspect.tif")
        calculate_aspect(base_dem_path, out_path)
        outputs["aspect"] = out_path
        _log(f"Wrote {out_path}")

    if "contours" in job.products:
        from .raster_products import create_contours

        contour_paths = create_contours(
            base_dem_path,
            shp_dir,
            job.contour_intervals,
            elevation_units=job.contour_units,
            source_units="meters",
        )
        outputs["contours"] = contour_paths
        _log(f"Wrote {len(contour_paths)} contour shapefile(s)")

    _log("Done.")
    return outputs


def _execute_pdal_pipeline(pipeline_dict: dict) -> None:
    import pdal

    pipeline = pdal.Pipeline(json.dumps(pipeline_dict))
    # Ground classification (SMRF) needs every point at once; the rest streams.
    if pipeline.streamable:
        pipeline.execute_streaming(chunk_size=1_000_000)
    else:
        pipeline.execute()


def main(argv: list[str] | None = None) -> int:
    argv = argv if argv is not None else sys.argv[1:]
    if len(argv) != 1:
        print("Usage: python -m pipeline.cli <job_config.json>", file=sys.stderr)
        return 2

    with open(argv[0], "r", encoding="utf-8") as f:
        config = json.load(f)

    run_job(config)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
