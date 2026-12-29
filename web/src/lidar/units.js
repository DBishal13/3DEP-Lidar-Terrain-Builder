// The files don't say whether heights are in metres or feet, and both occur.
// Compare ground points with the USGS ground (feet) and keep the closer fit.
export const M_TO_FT = 3937 / 1200;

export function verticalScale(count, pair) {
  const off = { feet: [], metres: [] }, step = Math.max(1, Math.floor(count / 200000));
  for (let i = 0; i < count; i += step) {
    const p = pair(i);
    if (!p || !Number.isFinite(p[1])) continue;
    off.feet.push(Math.abs(p[0] - p[1]));
    off.metres.push(Math.abs(p[0] * M_TO_FT - p[1]));
  }
  if (off.feet.length < 20) return M_TO_FT;
  const mid = (a) => a.sort((p, q) => p - q)[a.length >> 1];
  return mid(off.feet) < mid(off.metres) ? 1 : M_TO_FT;
}
