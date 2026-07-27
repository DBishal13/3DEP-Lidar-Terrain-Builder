// Leaflet map setup: basemap switching, AOI drawing, and AOI file upload
// (shapefile .zip via shpjs, KML via togeojson, or raw GeoJSON).

window.App = window.App || {};

App.map = (function () {
  let map, drawnItems, threeDepLayer;
  let aoiGeoJSON = null; // always a single Polygon/MultiPolygon geometry, EPSG:4326
  const listeners = [];

  const basemaps = {
    topo: L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
      { attribution: "Tiles &copy; Esri", maxZoom: 19 }
    ),
    imagery: L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      { attribution: "Tiles &copy; Esri", maxZoom: 19 }
    ),
    osm: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }),
  };

  function init() {
    map = L.map("map", { center: [39.5, -98.35], zoom: 4, layers: [basemaps.topo] });

    drawnItems = new L.FeatureGroup();
    map.addLayer(drawnItems);

    map.on(L.Draw.Event.CREATED, (e) => {
      setAoiFromLayer(e.layer);
    });

    return map;
  }

  function setBasemap(key) {
    Object.values(basemaps).forEach((layer) => map.removeLayer(layer));
    (basemaps[key] || basemaps.topo).addTo(map);
  }

  function startDraw(shape) {
    const options = { shapeOptions: { color: "#1f6feb", weight: 2 } };
    const drawer = shape === "rectangle" ? new L.Draw.Rectangle(map, options) : new L.Draw.Polygon(map, options);
    drawer.enable();
  }

  function clearAoi() {
    drawnItems.clearLayers();
    aoiGeoJSON = null;
    notify();
  }

  function setAoiFromLayer(layer) {
    drawnItems.clearLayers();
    drawnItems.addLayer(layer);
    setAoiGeoJSON(layer.toGeoJSON().geometry);
  }

  function setAoiFromGeoJSON(geojson) {
    let geometry;
    if (geojson.type === "FeatureCollection") {
      if (!geojson.features.length) throw new Error("File has no features.");
      geometry = mergeGeometries(geojson.features.map((f) => f.geometry));
    } else if (geojson.type === "Feature") {
      geometry = geojson.geometry;
    } else {
      geometry = geojson;
    }

    drawnItems.clearLayers();
    const layer = L.geoJSON(geometry, { style: { color: "#1f6feb", weight: 2 } });
    layer.eachLayer((l) => drawnItems.addLayer(l));
    map.fitBounds(layer.getBounds(), { maxZoom: 15, padding: [20, 20] });

    setAoiGeoJSON(geometry);
  }

  function mergeGeometries(geometries) {
    if (geometries.length === 1) return geometries[0];
    let merged = turf.feature(geometries[0]);
    for (let i = 1; i < geometries.length; i++) {
      merged = turf.union(merged, turf.feature(geometries[i])) || merged;
    }
    return merged.geometry;
  }

  function setAoiGeoJSON(geometry) {
    aoiGeoJSON = geometry;
    notify();
  }

  function getAoiGeoJSON() {
    return aoiGeoJSON;
  }

  function getAoiSummary() {
    if (!aoiGeoJSON) return null;
    const feature = turf.feature(aoiGeoJSON);
    const areaM2 = turf.area(feature);
    const bbox = turf.bbox(feature);
    return {
      areaAcres: areaM2 / 4046.8564224,
      areaHectares: areaM2 / 10000,
      bbox,
    };
  }

  function addOrUpdateThreeDepLayer(geojson) {
    if (threeDepLayer) map.removeLayer(threeDepLayer);
    threeDepLayer = L.geoJSON(geojson, {
      style: { color: "#2da44e", weight: 1, fillOpacity: 0.05 },
    }).addTo(map);
  }

  function removeThreeDepLayer() {
    if (threeDepLayer) map.removeLayer(threeDepLayer);
    threeDepLayer = null;
  }

  function highlightDatasets(features) {
    App.map._highlightLayer && map.removeLayer(App.map._highlightLayer);
    App.map._highlightLayer = L.geoJSON(
      { type: "FeatureCollection", features },
      { style: { color: "#9a6700", weight: 2, fillOpacity: 0.08 } }
    ).addTo(map);
  }

  function onChange(cb) {
    listeners.push(cb);
  }

  function notify() {
    listeners.forEach((cb) => cb(aoiGeoJSON));
  }

  async function parseUploadedFile(file) {
    const name = file.name.toLowerCase();

    if (name.endsWith(".zip")) {
      const buffer = await file.arrayBuffer();
      const geojson = await shp(buffer);
      return Array.isArray(geojson) ? geojson[0] : geojson;
    }

    if (name.endsWith(".kml")) {
      const text = await file.text();
      const dom = new DOMParser().parseFromString(text, "text/xml");
      return toGeoJSON.kml(dom);
    }

    if (name.endsWith(".json") || name.endsWith(".geojson")) {
      const text = await file.text();
      return JSON.parse(text);
    }

    throw new Error("Unsupported file type. Use a zipped shapefile (.zip), .geojson/.json, or .kml.");
  }

  return {
    init,
    setBasemap,
    startDraw,
    clearAoi,
    setAoiFromGeoJSON,
    getAoiGeoJSON,
    getAoiSummary,
    addOrUpdateThreeDepLayer,
    removeThreeDepLayer,
    highlightDatasets,
    onChange,
    parseUploadedFile,
  };
})();
