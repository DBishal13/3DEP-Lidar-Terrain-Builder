// How much rain the big storms bring here: NOAA Atlas 14, 24-hour totals.
import { readText, readVariables } from "./outside.js";

const YEARS = [1, 2, 5, 10, 25, 50, 100, 200, 500, 1000], DAY = 9; // the tenth duration row is 24 hours
export const SHOWN = [10, 25, 100, 500];
const urlFor = (lon, lat) => `https://hdsc.nws.noaa.gov/cgi-bin/new/cgi_readH5.py?${new URLSearchParams({ lat: lat.toFixed(4), lon: lon.toFixed(4), type: "pf", data: "depth", units: "english", series: "pds" })}`;

/** rows: NOAA's table, durations down and return periods across. */
export function pick(rows) {
  const day = rows?.[DAY]?.map(Number);
  if (rows?.length !== 19 || day?.length !== YEARS.length || day.some((v, i) => !(v > 0 && v < 100) || (i && v < day[i - 1]))) throw new Error("unexpected table");
  return SHOWN.map((years) => ({ years, inches: day[YEARS.indexOf(years)] }));
}
export function parse(text) {
  const found = text.match(/quantiles\s*=\s*(\[\[[^;]*\]\])/);
  if (!found) throw new Error("no table");
  return pick(JSON.parse(found[1].replace(/'/g, '"')));
}

export async function fetchStorms(lon, lat) {
  const url = urlFor(lon, lat);
  try { return parse(await readText(url)); } catch { /* not readable directly */ }
  try { return pick((await readVariables(url, ["quantiles"])).quantiles); }
  catch { throw new Error("NOAA's storm amounts didn't load. The rain slider still works."); }
}
