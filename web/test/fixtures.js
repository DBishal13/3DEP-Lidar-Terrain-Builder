// Simulated Florida-like ground: a low coastal ridge, a road grid, a canal and
// a couple of retention ponds. Not real terrain; used only by the tests.
export function fakeGround(size, cell) {
  const z = new Float32Array(size * size), w = size * cell;
  const bump = (x, y, cx, cy, r) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * r * r));
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++) {
      const x = (c + 0.5) * cell, y = (r + 0.5) * cell;
      let v = 11 + 4.5 * Math.sin((x / w) * 2.4 + 0.5) + 1.4 * Math.sin(y / 310 + x / 520) + 0.7 * Math.sin(x / 170) * Math.cos(y / 140);
      v -= 5 * bump(x, y, w * 0.36, w * 0.6, 95) + 3.5 * bump(x, y, w * 0.63, w * 0.35, 70) + 2 * bump(x, y, w * 0.55, w * 0.7, 120);
      const road = Math.min(Math.abs(((x + 200) % 640) - 320), Math.abs(((y + 90) % 560) - 280));
      if (road < 26) v += 0.9 * (1 - road / 26);
      const canal = Math.abs(x - w * 0.8 - 50 * Math.sin(y / 500));
      if (canal < 34) v = Math.min(v, 1.2 + canal * 0.12);
      z[r * size + c] = v + 0.03 * Math.sin(c * 12.9898 + r * 78.233);
    }
  return z;
}
