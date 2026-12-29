# FloodSite terrain

Build the terrain under any Florida site from USGS lidar, see it in 3D, test where rain collects, and download files that open in CAD and GIS. It all runs in the browser: nothing to install, no server to pay for.

Part of FloodSite, by Bishal Dhungana.

## What it builds

Start from an address, a boundary you draw, or a boundary file (GeoJSON, KML, zipped shapefile).

| Layer | From | Download |
|---|---|---|
| Ground | USGS 3DEP bare-earth grid | GeoTIFF |
| Slope, aspect, hillshade | The ground | GeoTIFF |
| Contours | The ground | DXF, GeoJSON |
| Surface, with roofs and trees | First returns of the survey you pick | GeoTIFF |
| Heights above ground | Surface minus ground | GeoTIFF |
| Ground from one survey | That survey's own ground points | GeoTIFF |
| Points | The survey, noise removed | LAS |
| Plan sheet | Contours, drawn to an engineering scale | PDF, 11 x 17 |

**Make the site report** builds a three-page PDF: FEMA flood zone and flood level against the ground, NOAA's 10, 25, 100 and 500-year storms with the ponding each could cause, slope, and a plain summary.

**Build a terrain package** zips any mix of these at a 3, 5, 10 or 20 ft grid cell. Everything is in NAD83 State Plane, US survey feet (EPSG 2236, 2237 or 2238, chosen by county), with NAVD88 elevations. GeoJSON is in longitude/latitude.

The 3D model turns, follows a drop of water downhill, plays a storm and cuts cross-sections. A flat map view is one tap away, and is used on its own where WebGL isn't available.

## Limits

This is for screening and planning. It is not a survey, a flood zone determination or an elevation certificate.

- Ground is the best USGS 3DEP data available for the spot. Detail varies, and newer earthwork doesn't show.
- Ponding fills low spots and spills downhill. It ignores storm drains, tides, storm surge and infiltration over time.
- Flood zones are FEMA's, read live, and the official maps are at msc.fema.gov. Ground is compared with FEMA's flood level only where that level is in NAVD88.
- "Fill to FEMA's level" is a flat fill within the zone, without waves, walls or flow.
- Storms are NOAA Atlas 14 24-hour totals. The ponding model uses the total, not how fast it falls. Once a site's low spots are full, a bigger storm shows the same ponding, though real drains and streets can back up.
- Heights in the raw lidar may be in feet or metres, and the files don't say which. The app works it out by comparing with the USGS ground.
- Runoff is counted from 300 ft around the site, not from the whole watershed.

## How it's built

`web/` is the app (Vite, no framework).

- `src/engine/dem.js` requests bare-earth ground from the USGS 3DEP image service, already in State Plane.
- `src/engine/ponding.js` is a port of the rainfall ponding model in [surge-exposure](https://github.com/DBishal13/surge-exposure) (branch `add-rainfall-ponding`). Tests hold it to the Python output.
- `src/scene.js` is the 3D model (three.js). `src/engine/photo.js` gets the USGS aerial photo.
- `src/lidar/` streams the point cloud (Entwine tiles on AWS) for just the site and grids it. `src/data/fl-surveys.json` lists the surveys; `scripts/build-surveys.py` refreshes it.
- `src/engine/derive.js` makes slope, aspect and hillshade, tested against GDAL.
- `src/flood/` reads FEMA zones and NOAA storms and writes the plain-English findings. NOAA's server may not allow direct reads, so it falls back to a sandboxed frame that can't touch the page.
- `src/engine/contours.js` traces contours. `src/export/` writes the files.

```bash
cd web
npm ci
npm run dev        # local site
npm test           # engine tests
npm run build && npm run test:e2e   # full click-through, outside services simulated
```

Pushing to `main` publishes `web/` to GitHub Pages.

## Raw lidar pipeline

`pipeline/` builds bare-earth and surface models, slope, hillshade, aspect, contours and point clouds straight from the USGS 3DEP point clouds. Use it for areas outside Florida, larger sites, or when ground points need reclassifying.

```bash
conda env create -f environment.yml
conda activate lidar-3dep
python -m pipeline.cli job.json
```

```json
{
  "aoi": {"type": "Polygon", "coordinates": [[[-80.055, 26.712], [-80.052, 26.712], [-80.052, 26.715], [-80.055, 26.715], [-80.055, 26.712]]]},
  "name": "clematis",
  "products": ["dtm", "slope", "contours"],
  "output_crs": 2236
}
```

Every option is in `pipeline/config.py`. Leave out `output_crs` to use the local UTM zone. Web Mercator is refused because it distorts distance and slope. Raster elevations are in metres; contours are in feet unless you set `contour_units`.

`pytest tests/` runs the checks. The ones that need PDAL and GDAL skip themselves if those aren't installed. The original notebooks are in `notebooks/`.

## Credits

The point cloud workflow is based on [OT_3DEP_Workflows](https://github.com/OpenTopography/OT_3DEP_Workflows) by Cole Speed, Matthew Beckley, Christopher Crosby (UNAVCO) and Viswanath Nandigam (San Diego Supercomputer Center). Elevation and imagery: USGS. Address search and county outlines: US Census Bureau.
