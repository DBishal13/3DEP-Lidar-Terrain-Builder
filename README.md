# FloodSite terrain

Enter a Florida address and see the ground around it in feet, test where rain collects, and download files that open in CAD and GIS. It all runs in the browser: nothing to install, no server to pay for.

Part of FloodSite, by Bishal Dhungana.

The result opens as a 3D model you can turn. Tap it to follow a drop of water downhill, play a storm, cut a cross-section, or lay the aerial photo over the ground. A flat map view is one tap away, and is used on its own where WebGL isn't available.

## What you get

| Download | Format | Details |
|---|---|---|
| CAD contours | DXF (R12) | Polylines at true elevation, index and minor layers, labels |
| Plan sheet | PDF, 11 x 17 | Drawn to an engineering scale with a title block |
| Ground surface | GeoTIFF | 3 ft grid, elevations in feet |
| GIS contours | GeoJSON | Longitude/latitude |

DXF, PDF and GeoTIFF use NAD83 State Plane in US survey feet (EPSG 2236, 2237 or 2238, chosen by county). Elevations are NAVD88.

## Limits

This is for screening and planning. It is not a survey, a flood zone determination or an elevation certificate.

- Ground is the best USGS 3DEP data available for the spot. Detail varies, and newer earthwork doesn't show.
- Ponding fills low spots and spills downhill. It ignores storm drains, tides, storm surge and infiltration over time.
- Runoff is counted from 300 ft around the site, not from the whole watershed.

## How it's built

`web/` is the app (Vite, no framework).

- `src/engine/dem.js` requests bare-earth ground from the USGS 3DEP image service, already in State Plane.
- `src/engine/ponding.js` is a port of the rainfall ponding model in [surge-exposure](https://github.com/DBishal13/surge-exposure) (branch `add-rainfall-ponding`). Tests hold it to the Python output.
- `src/scene.js` is the 3D model (three.js). `src/engine/photo.js` gets the USGS aerial photo.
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

`pipeline/` builds bare-earth and surface models, slope, hillshade, aspect, contours and point clouds straight from the USGS 3DEP point clouds. Use it when you need rooftops, trees or finer control than the app gives.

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
