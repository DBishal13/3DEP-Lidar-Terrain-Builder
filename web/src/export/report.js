// The site report: three letter-size pages someone can hand to a client.
import { deep, pct } from "../flood/findings.js";

const W = 612, H = 792, M = 46, INK = [22, 41, 54], SOFT = [74, 96, 109], BUFF = [243, 220, 147], RULE = [195, 205, 210], MAG = [164, 18, 105];

export async function toReport({ title, place, center, date, hero, maps, facts, flood, storms, ground, slopes, sources }) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "letter", compress: true });
  let y = M, page = 1;
  const wide = W - 2 * M;
  const write = (text, { size = 10.5, bold = false, color = INK, x = M, width = wide, lead = 1.38, after = 0 } = {}) => {
    doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size).setTextColor(...color);
    for (const line of doc.splitTextToSize(text, width)) { doc.text(line, x, y + size * 0.8); y += size * lead; }
    y += after;
  };
  const heading = (t) => write(t, { size: 15, bold: true, after: 5 });
  const foot = () => {
    doc.setDrawColor(...RULE).setLineWidth(0.5).line(M, H - 40, W - M, H - 40);
    doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(...INK).text("FloodSite", M, H - 26);
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...SOFT).text("For planning only. Not a survey, flood zone determination or elevation certificate.", W / 2, H - 26, { align: "center" });
    doc.text(`${page}`, W - M, H - 26, { align: "right" });
  };
  const next = () => { foot(); doc.addPage(); page++; y = M; };
  const table = (head, rows, widths) => {
    const line = (cells, bold, fill) => {
      if (fill) doc.setFillColor(...fill).rect(M, y, wide, 19, "F");
      doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(9.5).setTextColor(...INK);
      let x = M + 7;
      cells.forEach((c, i) => { doc.text(String(c), i ? x + widths[i] - 14 : x, y + 13, i ? { align: "right" } : undefined); x += widths[i]; });
      y += 19;
      doc.setDrawColor(...RULE).setLineWidth(0.5).line(M, y, W - M, y);
    };
    if (head) line(head, true, BUFF);
    rows.forEach((r) => line(r, false));
  };
  const picture = ({ image, caption, legend }, x, size) => {
    const top = y;
    doc.addImage(image, "JPEG", x, top, size, size);
    doc.setDrawColor(...INK).setLineWidth(0.8).rect(x, top, size, size);
    y = top + size + 6;
    write(caption, { size: 9, x, width: size, color: SOFT });
    let lx = x;
    for (const [c, t] of legend ?? []) {
      doc.setFontSize(8.5);
      const w = doc.getTextWidth(t) + 21;
      if (lx + w > x + size) { lx = x; y += 13; }
      doc.setFillColor(...c.map(Math.round)).setDrawColor(...SOFT).setLineWidth(0.3).rect(lx, y + 1, 8, 8, "FD");
      doc.setTextColor(...INK).text(t, lx + 11, y + 8);
      lx += w;
    }
    const end = y + (legend?.length ? 14 : 0);
    y = top;
    return end;
  };

  // Page 1: the site and what stands out
  write("Site report", { size: 10.5, bold: true, color: MAG, after: 1 });
  write(title, { size: 23, bold: true, lead: 1.12, after: 3 });
  write(`${place}. ${center[1].toFixed(5)}, ${center[0].toFixed(5)}. ${date}.`, { color: SOFT, after: 10 });
  const tall = Math.min(258, wide / hero.ratio), across = tall * hero.ratio;
  doc.addImage(hero.image, "JPEG", M + (wide - across) / 2, y, across, tall);
  doc.setDrawColor(...INK).setLineWidth(0.8).rect(M + (wide - across) / 2, y, across, tall);
  y += tall + 5;
  write(hero.caption, { size: 8.5, color: SOFT, after: 10 });
  heading("What stands out");
  for (const s of [...flood.slice(0, 3), ...storms.words, ...ground]) {
    doc.setFillColor(...MAG).circle(M + 3, y + 5, 1.9, "F");
    write(s, { x: M + 14, width: wide - 14, after: 3.5 });
  }
  y += 7;
  if (y + 24 + facts.length * 19 > H - 52) next();
  heading("At a glance");
  table(null, facts, [wide * 0.45, wide * 0.55]);
  next();

  // Page 2: water
  heading("Flood zone and rain");
  const half = (wide - 18) / 2, a = picture(maps.zones, M, half), b = picture(maps.storm, M + half + 18, half);
  y = Math.max(a, b) + 12;
  heading("FEMA flood zone");
  for (const s of flood) write(s, { after: 3 });
  y += 9;
  heading("Rain at this address");
  if (storms.runs.length) {
    table(["Storm", "Chance each year", "Rain in 24 hours", "Site ponded", "Deepest", "Near the pin"],
      storms.runs.map((r) => [`${r.years}-year`, `${100 / r.years}%`, `${r.inches} in`, r.wetShare ? pct(r.wetShare) : "None", r.wetShare ? deep(r.deepest) : "-", r.atPin ? deep(r.atPin) : "Clear"]),
      [wide * 0.13, wide * 0.19, wide * 0.19, wide * 0.17, wide * 0.15, wide * 0.17]);
    y += 6;
    write(`Rain amounts are NOAA Atlas 14 estimates. Ponding assumes ${Math.round(storms.runoff * 100)}% of the rain runs off, and "near the pin" means within 50 ft.`, { size: 9, color: SOFT, after: 5 });
    if (storms.full) write(storms.full);
  } else write("NOAA's storm amounts weren't available when this was made.");
  next();

  // Page 3: ground, limits, sources
  heading("The ground");
  const c = picture(maps.contours, M, half), d = picture(maps.slope, M + half + 18, half);
  y = Math.max(c, d) + 10;
  for (const s of ground) write(s, { after: 3 });
  if (slopes.length) { y += 4; table(["Slope", ...slopes.map((s) => s[0])], [["Share of site", ...slopes.map((s) => pct(s[1]))]], [wide * 0.24, ...slopes.map(() => (wide * 0.76) / slopes.length)]); }
  y += 14;
  heading("What this report can't tell you");
  for (const s of [
    "Ponding is a screening estimate from the shape of the ground. It leaves out storm drains, tides, storm surge, and water soaking in over time.",
    "The ground comes from the best lidar USGS holds for this spot. Grading or building since that flight won't show.",
    "FEMA maps don't cover every kind of flooding, and low-risk areas do flood. Your local floodplain office has the final word on the zone and any building height rules.",
    "Before you build, buy or insure based on height, have a licensed surveyor measure it.",
  ]) { doc.setFillColor(...INK).circle(M + 3, y + 5, 1.5, "F"); write(s, { x: M + 14, width: wide - 14, after: 3 }); }
  y += 9;
  heading("Sources");
  for (const s of sources) write(s, { size: 9, color: SOFT, after: 1 });
  foot();
  return doc;
}
