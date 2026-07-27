// Wires the map, dataset lookup, and script generator to the page's DOM.

(function () {
  let lastCoverage = null; // { candidates, selected, fullyCovered } from App.datasets.findIntersecting
  let manualSelection = new Set();

  document.addEventListener("DOMContentLoaded", () => {
    App.map.init();
    App.map.onChange(handleAoiChange);

    document.getElementById("btn-draw-polygon").addEventListener("click", () => App.map.startDraw("polygon"));
    document.getElementById("btn-draw-rect").addEventListener("click", () => App.map.startDraw("rectangle"));
    document.getElementById("btn-clear-aoi").addEventListener("click", () => App.map.clearAoi());

    document.getElementById("basemap-select").addEventListener("change", (e) => {
      App.map.setBasemap(e.target.value);
    });

    document.getElementById("toggle-3dep-layer").addEventListener("change", (e) => {
      if (e.target.checked) {
        App.datasets.fetchBoundaries().then((gj) => App.map.addOrUpdateThreeDepLayer(gj));
      } else {
        App.map.removeThreeDepLayer();
      }
    });
    // Show the coverage outline layer by default, matching the checked checkbox.
    App.datasets.fetchBoundaries().then((gj) => App.map.addOrUpdateThreeDepLayer(gj)).catch(() => {});

    document.getElementById("file-upload").addEventListener("change", handleFileUpload);

    document.getElementById("pc-resolution").addEventListener("change", (e) => {
      document.getElementById("pc-resolution-custom").classList.toggle("hidden", e.target.value !== "custom");
    });

    document.querySelectorAll('input[name="dataset-mode"]').forEach((input) => {
      input.addEventListener("change", renderDatasetList);
    });

    document.getElementById("btn-generate").addEventListener("click", handleGenerate);
  });

  async function handleAoiChange(aoiGeoJSON) {
    const summaryEl = document.getElementById("aoi-summary");
    const errorEl = document.getElementById("aoi-error");
    errorEl.classList.add("hidden");

    if (!aoiGeoJSON) {
      summaryEl.classList.add("hidden");
      document.getElementById("coverage-results").classList.add("hidden");
      document.getElementById("coverage-placeholder").classList.remove("hidden");
      lastCoverage = null;
      return;
    }

    const summary = App.map.getAoiSummary();
    document.getElementById("aoi-area").textContent =
      `Area: ${summary.areaAcres.toFixed(1)} acres (${summary.areaHectares.toFixed(1)} ha)`;
    document.getElementById("aoi-bbox").textContent = `Bounds: ${summary.bbox.map((n) => n.toFixed(4)).join(", ")}`;
    summaryEl.classList.remove("hidden");

    document.getElementById("coverage-placeholder").classList.add("hidden");
    document.getElementById("coverage-results").classList.remove("hidden");
    document.getElementById("dataset-list").innerHTML = '<li class="placeholder">Checking 3DEP coverage…</li>';

    try {
      lastCoverage = await App.datasets.findIntersecting(aoiGeoJSON, "latest_coverage");
      manualSelection = new Set(lastCoverage.selected.map((c) => c.name));
      renderDatasetList();
    } catch (err) {
      document.getElementById("dataset-list").innerHTML = "";
      errorEl.textContent = `Could not check lidar coverage: ${err.message}`;
      errorEl.classList.remove("hidden");
    }
  }

  function currentDatasetMode() {
    return document.querySelector('input[name="dataset-mode"]:checked').value;
  }

  function renderDatasetList() {
    if (!lastCoverage) return;
    const mode = currentDatasetMode();
    const listEl = document.getElementById("dataset-list");
    const warningEl = document.getElementById("coverage-warning");
    const aoiGeoJSON = App.map.getAoiGeoJSON();
    const aoiFeature = turf.feature(aoiGeoJSON);

    let activeNames;
    if (mode === "auto") activeNames = new Set(lastCoverage.selected.map((c) => c.name));
    else if (mode === "all") activeNames = new Set(lastCoverage.candidates.map((c) => c.name));
    else activeNames = manualSelection;

    listEl.innerHTML = "";
    if (lastCoverage.candidates.length === 0) {
      listEl.innerHTML = '<li>No 3DEP lidar coverage intersects this AOI.</li>';
    }

    lastCoverage.candidates
      .slice()
      .sort((a, b) => (b.year || 0) - (a.year || 0))
      .forEach((c) => {
        const li = document.createElement("li");
        const isActive = activeNames.has(c.name);
        li.className = isActive ? "selected" : "";

        const estPoints = App.datasets.estimatedPoints(c, aoiFeature);
        const label = document.createElement("label");
        label.style.display = "flex";
        label.style.gap = "8px";
        label.style.alignItems = "center";
        label.style.cursor = mode === "manual" ? "pointer" : "default";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = isActive;
        checkbox.disabled = mode !== "manual";
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) manualSelection.add(c.name);
          else manualSelection.delete(c.name);
          renderDatasetList();
        });

        const text = document.createElement("span");
        text.innerHTML = `<span class="dataset-name">${c.name}</span> <span class="dataset-meta">${c.year || "unknown year"} &middot; ~${estPoints.toLocaleString()} pts in AOI</span>`;

        label.appendChild(checkbox);
        label.appendChild(text);
        li.appendChild(label);
        listEl.appendChild(li);
      });

    App.map.highlightDatasets(
      lastCoverage.candidates.filter((c) => activeNames.has(c.name)).map((c) => c.feature)
    );

    const fullyCovered = mode === "manual" ? true : lastCoverage.fullyCovered;
    if (!fullyCovered && mode !== "manual") {
      warningEl.textContent =
        "The selected dataset(s) don't fully cover the AOI. Try \"All intersecting\" or pick datasets manually.";
      warningEl.classList.remove("hidden");
    } else {
      warningEl.classList.add("hidden");
    }
  }

  async function handleFileUpload(e) {
    const file = e.target.files[0];
    if (!file) return;
    const errorEl = document.getElementById("aoi-error");
    errorEl.classList.add("hidden");
    try {
      const geojson = await App.map.parseUploadedFile(file);
      App.map.setAoiFromGeoJSON(geojson);
    } catch (err) {
      errorEl.textContent = `Could not read ${file.name}: ${err.message}`;
      errorEl.classList.remove("hidden");
    } finally {
      e.target.value = "";
    }
  }

  function selectedProducts() {
    return Array.from(document.querySelectorAll('input[name="product"]:checked')).map((el) => el.value);
  }

  function handleGenerate() {
    const errorEl = document.getElementById("generate-error");
    errorEl.classList.add("hidden");

    const aoiGeoJSON = App.map.getAoiGeoJSON();
    if (!aoiGeoJSON) {
      return showGenerateError("Draw or upload an area of interest first.");
    }

    const products = selectedProducts();
    if (products.length === 0) {
      return showGenerateError("Select at least one product.");
    }

    const needsDem = products.some((p) => ["hillshade", "slope", "aspect", "contours"].includes(p));
    if (needsDem && !products.includes("dtm") && !products.includes("dsm")) {
      return showGenerateError("Hillshade/slope/aspect/contours require DTM or DSM to also be selected.");
    }

    if (!lastCoverage || lastCoverage.candidates.length === 0) {
      return showGenerateError("No 3DEP lidar coverage was found for this AOI.");
    }

    const mode = currentDatasetMode();
    const datasetNames =
      mode === "auto"
        ? lastCoverage.selected.map((c) => c.name)
        : mode === "all"
        ? lastCoverage.candidates.map((c) => c.name)
        : Array.from(manualSelection);

    if (datasetNames.length === 0) {
      return showGenerateError("No datasets are selected. Pick at least one in the coverage section above.");
    }

    const config = App.scriptgen.buildConfig({ aoiGeoJSON, products, datasetNames });
    const script = App.scriptgen.renderScript(config);
    const filename = `${config.name}.py`;
    App.scriptgen.download(filename, script);

    document.getElementById("generated-filename").textContent = filename;
    document.getElementById("config-preview").textContent = JSON.stringify(config, null, 2);
    document.getElementById("generate-result").classList.remove("hidden");
  }

  function showGenerateError(message) {
    const errorEl = document.getElementById("generate-error");
    errorEl.textContent = message;
    errorEl.classList.remove("hidden");
    document.getElementById("generate-result").classList.add("hidden");
  }
})();
