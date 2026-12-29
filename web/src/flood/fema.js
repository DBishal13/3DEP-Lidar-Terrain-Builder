// FEMA's flood zones over the site, from the National Flood Hazard Layer.
import { readText } from "./outside.js";

const MAP = "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer";
const real = (v) => (typeof v === "number" && v > -999 ? v : null);

/** What a zone means, in plain words. risk: high, some, low or unknown. */
export function explain({ zone, kind }) {
  const k = (kind || "").toUpperCase();
  if (/OPEN WATER/.test(zone + k)) return { risk: "water", label: "Open water", text: "open water" };
  if (/^(A|V)/.test(zone) && !/NOT INCLUDED/.test(zone + k)) {
    if (/FLOODWAY/.test(k) && !/COMMUNITY/.test(k)) return { risk: "high", label: `Zone ${zone}, floodway`, text: "high risk, inside a regulatory floodway where building is tightly restricted" };
    if (zone.startsWith("V")) return { risk: "high", label: `Zone ${zone}`, text: "high risk on the coast, with damaging waves" };
    return { risk: "high", label: `Zone ${zone}`, text: "high risk, with at least a 1% chance of flooding in any year" };
  }
  if (zone === "X" && /0\.2|1 PCT|1 PERCENT|1-PCT|1-PERCENT|NON-ACCREDITED/.test(k)) return { risk: "some", label: "Zone X, moderate", text: "moderate risk, below the 1% a year mark" };
  if (zone === "X" && /LEVEE/.test(k)) return { risk: "some", label: "Zone X, behind a levee", text: "lower risk because of a levee, as long as the levee holds" };
  if (zone === "X") return { risk: "low", label: "Zone X, minimal", text: "minimal mapped risk" };
  return { risk: "unknown", label: zone === "D" ? "Zone D, not studied" : "Not mapped", text: "not studied by FEMA, so the risk is unknown" };
}

export function readZones(json) {
  if (json.error || !Array.isArray(json.features)) throw new Error("bad answer");
  return json.features.map(({ attributes: a, geometry: g }) => {
    const z = { zone: (a.FLD_ZONE || "").trim(), kind: a.ZONE_SUBTY || "", bfe: real(a.STATIC_BFE), depth: real(a.DEPTH), datum: (a.V_DATUM || "").trim(), rings: g?.rings ?? [] };
    return { ...z, ...explain(z) };
  });
}

/** box: [minX, minY, maxX, maxY] in the site's State Plane feet. */
export async function fetchZones(box, epsg) {
  const area = { geometry: box.join(","), geometryType: "esriGeometryEnvelope", inSR: epsg, spatialRel: "esriSpatialRelIntersects", f: "json" };
  const ask = async (layer, more) => {
    for (let t = 0; ; t++) {
      try {
        const json = JSON.parse(await readText(`${MAP}/${layer}/query?${new URLSearchParams({ ...area, ...more })}`, 30000));
        if (json.error) throw new Error("bad answer");
        return json;
      } catch (e) { if (t >= 2) throw e; await new Promise((r) => setTimeout(r, 1500 * (t + 1))); }
    }
  };
  try {
    const [zones, panels] = await Promise.all([
      ask(28, { outFields: "FLD_ZONE,ZONE_SUBTY,STATIC_BFE,DEPTH,V_DATUM", returnGeometry: true, outSR: epsg, geometryPrecision: 1, maxAllowableOffset: 1 }),
      ask(3, { outFields: "FIRM_PAN,EFF_DATE", returnGeometry: false }).catch(() => null),
    ]);
    const p = panels?.features?.[0]?.attributes;
    return { zones: readZones(zones), panel: p ? { id: p.FIRM_PAN, date: p.EFF_DATE ? new Date(p.EFF_DATE) : null } : null };
  } catch { throw new Error("FEMA's flood map didn't load. Its service goes down at times, so try again in a minute."); }
}

/** Which zone each cell is in (index + 1, 0 for none) and the water depth at FEMA's flood level. */
export function onGrid(zones, ground, frame, n, cellsIn) {
  const which = new Uint8Array(n * n), water = new Float32Array(n * n);
  let levels = false;
  zones.slice(0, 254).forEach((z, k) => {
    const mask = cellsIn(z.rings, frame, n);
    const level = z.risk === "high" && z.bfe !== null && z.datum === "NAVD88" ? z.bfe : null;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      which[i] = k + 1;
      if (level !== null) { levels = true; water[i] = Math.max(0, level - ground[i]) || 0; }
      else if (z.risk === "high" && z.depth !== null && z.depth > 0) { levels = true; water[i] = z.depth; }
    }
  });
  return { which, water, levels };
}
