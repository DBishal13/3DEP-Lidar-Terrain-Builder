# 3DEP Lidar Terrain Builder

Generate DEM, DSM, hillshade, slope, aspect, and contour products from USGS 3D Elevation Program (3DEP) lidar for a user-defined area of interest (AOI).

## Author

Bishal Dhungana

Geospatial Data Scientist

## Live web app

**[Draw or upload an AOI and generate a job &rarr;](https://dbishal13.github.io/3DEP-Lidar-Terrain-Builder/)**

The page is a static site (hosted on GitHub Pages) for defining an AOI and picking products/options in a browser. It never uploads your data anywhere — everything runs client-side, and the "Generate" button downloads a small Python script with your AOI and choices baked in. You run that script locally with the conda environment in this repo, which has GDAL/PDAL/RichDEM installed and does the actual lidar processing. See [Architecture](#architecture) for why it works this way, and [Run a generated job](#run-a-generated-job) for the exact steps.

## Overview

### Steps involved

1. **Data source**: Retrieve 3DEP lidar data from the AWS EPT bucket for the selected AOI.
2. **Environment setup**: Clone the repo and create the conda environment (GDAL, PDAL, RichDEM, etc.).
3. **AOI definition**: Draw an AOI on the map, or upload a shapefile/GeoJSON/KML — either in the web app or in the notebooks.
4. **Point cloud processing (PDAL)**: Build and execute a PDAL pipeline against the matching USGS 3DEP EPT dataset(s).
5. **DEM/DSM generation (GDAL)**: Grid the filtered point cloud into a bare-earth DTM and/or a first-surface DSM.
6. **Terrain products**: Derive hillshade, slope, aspect, and contour products from the DEM.

## Architecture

GitHub Pages only serves static files — it can't run Python, GDAL, or PDAL. The actual lidar processing here is heavy (multi-gigabyte point clouds, GDAL/PDAL/RichDEM bindings) and is meant to run locally, same as the original notebooks. So the project is split in two:

| | Where it runs | What it does |
|---|---|---|
| [`docs/`](docs/) | Your browser, via GitHub Pages | Map UI for drawing/uploading an AOI, previewing 3DEP coverage, and choosing products/options. Generates a downloadable Python script. |
| [`pipeline/`](pipeline/) | Your machine, via conda | The actual PDAL/GDAL/RichDEM logic: dataset lookup, point cloud pipelines, DEM/DSM gridding, hillshade/slope/aspect/contours. Imported by the generated script and by [`notebooks/`](notebooks/). |

`pipeline/geometry.py`, `pipeline/dataset_lookup.py`, and `pipeline/config.py` only need `shapely`/`pyproj`/`geopandas`/`requests` (all pip-installable), so they're covered by the pytest suite in `tests/` and run in CI without GDAL/PDAL installed. `pipeline/pdal_pipelines.py` and `pipeline/raster_products.py` need the real PDAL/GDAL/RichDEM bindings from `environment.yml` and are exercised by actually running a job.

## Enabling the web app on your fork

If you fork this repo and want your own copy of the page:

1. In your fork's GitHub settings, go to **Pages** and set the source to **GitHub Actions** (the [`.github/workflows/pages.yml`](.github/workflows/pages.yml) workflow deploys the contents of `docs/` automatically on every push to `main`).
2. Update the repo URL in [`docs/index.html`](docs/index.html) (the "View on GitHub" link and the git-clone instructions) to point at your fork.

## Local setup

Because of the file sizes involved, run everything (notebooks or a generated script) locally:

1. **Create a directory and clone the repo**:
    ```bash
    mkdir post_lidar
    cd post_lidar
    git clone https://github.com/DBishal13/3DEP-Lidar-Terrain-Builder.git
    cd 3DEP-Lidar-Terrain-Builder
    ```

2. **Create the conda environment** (installs GDAL, PDAL, RichDEM, etc. — these aren't reliably pip-installable, especially on Windows):
    ```bash
    conda env create -f environment.yml
    conda activate lidar-3dep
    ```

   If you're on an ArcGIS Pro machine and prefer to extend Esri's Python environment instead:
    ```bash
    cd "C:\Program Files\ArcGIS\Pro\bin\Python\envs\arcgispro-py3-clone"
    conda activate arcgispro-py3-clone
    conda install -c conda-forge gdal pdal python-pdal richdem
    ```

## Run a generated job

1. Use the [web app](#live-web-app) to draw/upload an AOI, pick products, and click **Generate script**. It downloads e.g. `lidar_job.py`.
2. Move that file into the repo root (next to the `pipeline/` folder).
3. Run it:
    ```bash
    python lidar_job.py
    ```
4. Outputs land in `output/<job name>/`, split into `pointcloud/`, `raster/`, and `vector/` subfolders.

The script is just a thin wrapper — a `CONFIG` dict plus a call into `pipeline.cli.run_job`. You can hand-edit the dict, or build one yourself from the schema in `pipeline/config.py`, or run the CLI directly against a JSON file:
```bash
python -m pipeline.cli job_config.json
```

## Using the notebooks instead

The original step-by-step workflow still works and is useful for understanding/debugging a pipeline interactively:

- [`notebooks/Generate_DEM_AOI.ipynb`](notebooks/Generate_DEM_AOI.ipynb) — define an AOI, find intersecting 3DEP datasets, pull the point cloud, generate a DTM.
- [`notebooks/Generate_DEM_Products.ipynb`](notebooks/Generate_DEM_Products.ipynb) — visualize a DEM, fill voids, derive slope/hillshade/contours.

Launch with `jupyter notebook` from the activated conda environment ([beginner's guide](https://jupyter-notebook-beginner-guide.readthedocs.io/en/latest/execute.html) if you're new to notebooks).

### Reprojecting outputs to State Plane (for mapbooks)

```bash
gdalwarp -t_srs EPSG:<state_plane_epsg> input_dem.tif output_dem_stateplane.tif
```

Or set `output_crs` / `state_plane_epsg` in the job config / web UI to skip this manual step for point clouds and DEMs (contours and hillshade/slope/aspect still derive from whatever CRS the source DEM ended up in).

## Testing

```bash
pip install -r requirements-dev.txt
pytest tests/ -v
```

This covers AOI loading/reprojection (`pipeline/geometry.py`), 3DEP dataset intersection/coverage logic (`pipeline/dataset_lookup.py`), and job config validation (`pipeline/config.py`) — the parts that don't need a full GDAL/PDAL/RichDEM install. CI runs this on every push via [`.github/workflows/tests.yml`](.github/workflows/tests.yml).

## Roadmap / extending the workflow

Not yet implemented — contributions welcome:

- **Slope exclusion**: mask out areas above a slope threshold (e.g. for site-suitability studies).
- **Viewshed analysis**: visible-area determination from a point, using GDAL's viewshed tools.
- **Landform classification**: classify terrain into ridges/valleys/etc. from the DEM and its derivatives.
- **A backend option**: for live in-browser processing instead of a downloaded script, `pipeline/` is already decoupled from the notebooks/CLI, so it could be wrapped in a small API (FastAPI, etc.) deployed separately from GitHub Pages.

The place to add these is `pipeline/raster_products.py` (new derived-product functions) plus a new `products` entry in `pipeline/config.py` and `pipeline/cli.py`, and a corresponding checkbox in `docs/index.html`.

## Additional resources

- [OT_3DEP_Workflows](https://github.com/OpenTopography/OT_3DEP_Workflows/tree/main/notebooks) — this project's original inspiration.
- USGS 3DEP lidar point clouds are published as [Entwine Point Tile (EPT)](https://entwine.io/) in this [AWS S3 bucket](https://s3-us-west-2.amazonaws.com/usgs-lidar-public/index.html).
- [PDAL](https://pdal.io/) and [GDAL](https://gdal.org/) documentation.
- [OpenTopography portal](https://opentopography.org/) — another way to access USGS 3DEP data.

## Credits

The point cloud / DEM workflow in `notebooks/Generate_DEM_AOI.ipynb` is based on work by Cole Speed, Matthew Beckley, Christopher Crosby (UNAVCO, Inc.), and Viswanath Nandigam (San Diego Supercomputer Center).
