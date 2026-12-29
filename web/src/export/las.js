// Points as LAS 1.2 in State Plane feet, readable by any lidar software.
export function toLas(p, frame, epsg, keep = () => true) {
  const picked = [];
  for (let i = 0; i < p.x.length; i++) if (keep(p.x[i], p.y[i])) picked.push(i);
  const keys = [1, 1, 0, 5, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg, 3076, 0, 1, 9003, 4099, 0, 1, 9003];
  const start = 227 + 54 + keys.length * 2, bytes = new Uint8Array(start + picked.length * 20), d = new DataView(bytes.buffer);
  const word = (s, at) => { for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i); };
  word("LASF", 0); d.setUint8(24, 1); d.setUint8(25, 2); word("FloodSite", 26); word("FloodSite", 58);
  const now = new Date();
  d.setUint16(90, Math.ceil((now - new Date(now.getFullYear(), 0, 1)) / 864e5) || 1, true); d.setUint16(92, now.getFullYear(), true);
  d.setUint16(94, 227, true); d.setUint32(96, start, true); d.setUint32(100, 1, true);
  d.setUint8(104, 0); d.setUint16(105, 20, true); d.setUint32(107, picked.length, true);
  const ox = Math.floor(frame.x0), oy = Math.floor(frame.y1), S = 0.001;
  [S, S, S, ox, oy, 0].forEach((v, i) => d.setFloat64(131 + i * 8, v, true));
  word("LASF_Projection", 229); d.setUint16(245, 34735, true); d.setUint16(247, keys.length * 2, true);
  keys.forEach((k, i) => d.setUint16(281 + i * 2, k, true));
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], byReturn = [0, 0, 0, 0, 0];
  picked.forEach((i, k) => {
    const at = start + k * 20, v = [Math.round((frame.x0 + p.x[i] - ox) / S), Math.round((frame.y1 - p.y[i] - oy) / S), Math.round(p.z[i] / S)];
    v.forEach((q, a) => { d.setInt32(at + a * 4, q, true); lo[a] = Math.min(lo[a], q); hi[a] = Math.max(hi[a], q); });
    const ret = Math.min(5, Math.max(1, p.nth[i]));
    byReturn[ret - 1]++;
    d.setUint16(at + 12, p.intensity[i], true); d.setUint8(at + 14, ret | (ret << 3)); d.setUint8(at + 15, p.kind[i] & 31);
  });
  byReturn.forEach((v, i) => d.setUint32(111 + i * 4, v, true));
  [ox, oy, 0].forEach((o, a) => { d.setFloat64(179 + a * 16, hi[a] * S + o, true); d.setFloat64(187 + a * 16, lo[a] * S + o, true); });
  return bytes;
}
