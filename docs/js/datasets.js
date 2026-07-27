// Client-side mirror of pipeline/dataset_lookup.py: finds which USGS 3DEP
// EPT collections intersect an AOI, preferring the most recent flight(s)
// that together fully cover it. This is a *preview* for the UI -- the
// generated script re-derives the same thing for real when it runs (or the
// user can force "manual"/"all" mode), so a mismatch here is cosmetic, not
// a correctness bug in the actual pipeline.

window.App = window.App || {};

App.datasets = (function () {
  const RESOURCES_URL =
    "https://raw.githubusercontent.com/hobuinc/usgs-lidar/master/boundaries/resources.geojson";
  const YEAR_RE = /(\d{4})/;

  let boundariesPromise = null;

  function extractYear(url) {
    const match = YEAR_RE.exec(url || "");
    return match ? parseInt(match[1], 10) : null;
  }

  async function fetchBoundaries() {
    if (!boundariesPromise) {
      boundariesPromise = fetch(RESOURCES_URL)
        .then((res) => {
          if (!res.ok) throw new Error(`Failed to fetch 3DEP boundary index (HTTP ${res.status})`);
          return res.json();
        })
        .then((geojson) => {
          for (const f of geojson.features) {
            f.properties = f.properties || {};
            f.properties.__year = extractYear(f.properties.url);
          }
          return geojson;
        });
    }
    return boundariesPromise;
  }

  /**
   * @param {object} aoiGeoJSON - Polygon/MultiPolygon geometry in EPSG:4326
   * @param {"latest_coverage"|"all"} mode
   * @returns {Promise<{candidates: object[], selected: object[], fullyCovered: boolean}>}
   */
  async function findIntersecting(aoiGeoJSON, mode) {
    const boundaries = await fetchBoundaries();
    const aoiFeature =
      aoiGeoJSON.type === "Feature" ? aoiGeoJSON : turf.feature(aoiGeoJSON);

    const candidates = boundaries.features
      .map((f) => ({
        name: f.properties.name,
        url: f.properties.url,
        year: f.properties.__year,
        numPoints: Number(f.properties.count || 0),
        feature: f,
      }))
      .filter((c) => {
        try {
          return turf.booleanIntersects(c.feature, aoiFeature);
        } catch (e) {
          return false;
        }
      });

    if (mode === "all") {
      return { candidates, selected: candidates, fullyCovered: coverageCheck(candidates, aoiFeature) };
    }

    const dated = candidates.filter((c) => c.year !== null).sort((a, b) => b.year - a.year);

    const selected = [];
    let covered = null;
    for (const candidate of dated) {
      if (covered && aoiFullyCoveredBy(covered, aoiFeature)) break;
      covered = covered ? safeUnion(covered, candidate.feature) : candidate.feature;
      selected.push(candidate);
    }

    const fullyCovered = covered ? aoiFullyCoveredBy(covered, aoiFeature) : false;
    return { candidates, selected, fullyCovered };
  }

  function coverageCheck(candidates, aoiFeature) {
    if (candidates.length === 0) return false;
    let covered = candidates[0].feature;
    for (let i = 1; i < candidates.length; i++) {
      covered = safeUnion(covered, candidates[i].feature);
    }
    return aoiFullyCoveredBy(covered, aoiFeature);
  }

  function safeUnion(a, b) {
    try {
      return turf.union(a, b) || a;
    } catch (e) {
      return a;
    }
  }

  function aoiFullyCoveredBy(coverGeom, aoiFeature) {
    try {
      const diff = turf.difference(aoiFeature, coverGeom);
      return diff === null || diff === undefined;
    } catch (e) {
      return false;
    }
  }

  function estimatedPoints(candidate, aoiFeature) {
    try {
      const overlap = turf.intersect(candidate.feature, aoiFeature);
      if (!overlap) return 0;
      const overlapArea = turf.area(overlap);
      const totalArea = turf.area(candidate.feature);
      if (totalArea === 0) return 0;
      return Math.round((overlapArea / totalArea) * candidate.numPoints);
    } catch (e) {
      return 0;
    }
  }

  return { fetchBoundaries, findIntersecting, estimatedPoints, RESOURCES_URL };
})();
