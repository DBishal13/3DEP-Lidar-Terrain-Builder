// Address lookup through the US Census geocoder. It has no CORS support, so it
// is called the way it documents for browsers: JSONP.
let n = 0;
const ENDPOINT = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";

export function parseCoordinates(text) {
  const m = text.trim().match(/^(-?\d{1,3}(?:\.\d+)?)[,\s]+(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  let [lat, lon] = [+m[1], +m[2]];
  if (Math.abs(lat) > 60) [lat, lon] = [lon, lat];
  return { lat, lon: -Math.abs(lon), name: `${lat.toFixed(5)}, ${(-Math.abs(lon)).toFixed(5)}` };
}

const tidyCase = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/, Fl,/, ", FL").replace(/\b(\d+)(St|Nd|Rd|Th)\b/g, (_, d, x) => d + x.toLowerCase()).replace(/\b(Ne|Nw|Se|Sw)\b/g, (x) => x.toUpperCase());

export async function findAddress(text) {
  const typed = parseCoordinates(text);
  if (typed) return typed;
  const query = /\b(fl|florida)\b/i.test(text) ? text : `${text}, FL`;
  const data = await new Promise((resolve, reject) => {
    const name = `floodsiteGeocode${++n}`, s = document.createElement("script");
    const done = () => { clearTimeout(timer); s.remove(); window[name] = () => {}; };
    const fail = () => { done(); reject(new Error("Address search isn't responding. Try again, or tap your site on the map.")); };
    const timer = setTimeout(fail, 15000);
    window[name] = (d) => { done(); resolve(d); };
    s.onerror = fail;
    s.src = `${ENDPOINT}?${new URLSearchParams({ address: query, benchmark: "Public_AR_Current", format: "jsonp", callback: name })}`;
    document.head.append(s);
  });
  const hit = data?.result?.addressMatches?.[0];
  if (!hit) throw new Error("No match for that address. Add the city or ZIP code, or tap your site on the map.");
  return { lon: hit.coordinates.x, lat: hit.coordinates.y, name: tidyCase(hit.matchedAddress) };
}
