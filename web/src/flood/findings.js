// The plain-English part: what the numbers say about this site.
const ft = (v) => `${v.toFixed(1)} ft`;
const deep = (v) => (v < 1 ? `${Math.max(1, Math.round(v * 12))} in` : ft(v));
const pct = (v) => (v > 0 && v < 0.01 ? "less than 1%" : `${Math.round(v * 100)}%`);

/** pin: { zone, ground }, shares: [{ zone, share }] largest first. */
export function floodWords({ pin, shares, panel }) {
  const out = [];
  if (!pin.zone) out.push("FEMA has no flood zone mapped at the pin.");
  else {
    const z = pin.zone;
    out.push(`The pin is in ${z.label}: ${z.text}.`);
    if (z.risk === "high" && z.bfe !== null) {
      if (z.datum !== "NAVD88") out.push(`FEMA's flood level here is ${ft(z.bfe)}, but measured from ${z.datum || "an unstated datum"}, so it can't be compared directly with the ground heights here.`);
      else {
        const gap = pin.ground - z.bfe;
        out.push(`FEMA's flood level is ${ft(z.bfe)}. The ground at the pin is ${ft(pin.ground)}, ${Math.abs(gap) < 0.05 ? "level with it" : `${ft(Math.abs(gap))} ${gap < 0 ? "below" : "above"} it`}.`);
      }
    } else if (z.risk === "high" && z.depth > 0) out.push(`FEMA expects water about ${ft(z.depth)} deep here.`);
    else if (z.risk === "high") out.push("FEMA doesn't give a single flood level for this zone. Check the official map or ask your local floodplain office.");
  }
  const high = shares.filter((s) => s.zone.risk === "high").reduce((a, s) => a + s.share, 0);
  if (high > 0 && high < 0.995) out.push(`${pct(high)} of the site is in a high-risk zone.`);
  if (high >= 0.995 && pin.zone?.risk === "high") out.push("The whole site is in a high-risk zone.");
  if (panel?.id) out.push(`FEMA panel ${panel.id}${panel.date ? `, effective ${panel.date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })}` : ""}.`);
  return out;
}

/** runs: [{ years, inches, wetShare, deepest, atPin }] */
export function stormWords(runs) {
  const big = runs.find((r) => r.years === 100);
  if (!big) return [];
  if (!big.wetShare) return [`A 100-year storm here is ${big.inches} inches in 24 hours. Water runs off without ponding on the site.`];
  return [
    `A 100-year storm here is ${big.inches} inches in 24 hours. Water could stand on ${pct(big.wetShare)} of the site, up to ${deep(big.deepest)} deep.`,
    big.atPin ? `In that storm, water within 50 ft of the pin could reach ${deep(big.atPin)}.` : "In that storm, the ground within 50 ft of the pin stays clear.",
  ];
}

/** The model stops deepening once low spots are full, so say so when bigger storms look the same. */
export function fullBy(runs) {
  if (!runs.length) return "";
  const last = runs.at(-1), first = runs.find((r) => r.wetShare > 0 && Math.abs(r.wetShare - last.wetShare) < 0.005 && Math.abs(r.deepest - last.deepest) < 0.05);
  return first && first !== last
    ? `The low spots here are already full in the ${first.years}-year storm, so bigger storms show the same ponding. In this model the extra water runs off, but in a real storm streets and drains can back up and flood deeper.`
    : "";
}

export function groundWords({ low, high, medianSlope }) {
  const drop = high - low;
  return [`The ground runs from ${ft(low)} to ${ft(high)}, a ${ft(drop)} difference. Half the site slopes less than ${medianSlope.toFixed(1)}%${medianSlope < 1 ? ", which is flat enough that water drains slowly" : ""}.`];
}
export { deep, pct };
