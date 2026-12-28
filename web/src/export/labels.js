// Where to print an elevation on a contour: mid-line, reading left to right.
export function labelSpots(lines, minLength) {
  const spots = [];
  for (const { level, points } of lines) {
    const run = [0];
    for (let i = 1; i < points.length; i++)
      run.push(run[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    if (run.at(-1) < minLength) continue;
    const i = Math.max(1, run.findIndex((d) => d >= run.at(-1) / 2));
    const a = points[Math.max(0, i - 4)], b = points[Math.min(points.length - 1, i + 4)];
    let angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    if (angle > 90) angle -= 180;
    if (angle <= -90) angle += 180;
    const [x, y] = points[i];
    if (spots.some((s) => Math.hypot(s.x - x, s.y - y) < minLength / 4)) continue;
    spots.push({ x, y, angle, level });
  }
  return spots;
}
