// The north arrow and scale bar, shared by the flat map and the 3D model.
const FT_PER_MILE = 5280;

/** Longest 1, 2 or 5 step that fits in `room` pixels: { feet, px, text }. */
export function scaleStep(pxPerFt, room = 96) {
  const most = room / pxPerFt, unit = most >= FT_PER_MILE ? FT_PER_MILE : 1, want = most / unit;
  const ten = 10 ** Math.floor(Math.log10(want)), step = [5, 2, 1].find((s) => s * ten <= want * (1 + 1e-9)) * ten;
  const feet = step * unit;
  return { feet, px: feet * pxPerFt, text: unit === 1 ? `${step.toLocaleString("en-US")} ft` : `${step.toLocaleString("en-US")} mi` };
}

const POINTS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
/** turn: degrees the view faces, clockwise from north. */
export const facingName = (turn) => POINTS[Math.round((((turn % 360) + 360) % 360) / 45) % 8];

export function showBearings(compass, bar, { turn, pxPerFt }) {
  compass.firstElementChild.style.rotate = `${-turn}deg`;
  const name = facingName(turn), label = name === "north" ? "North is up" : `Facing ${name}. Turn to face north`;
  if (compass.getAttribute("aria-label") !== label) compass.setAttribute("aria-label", label);
  if (!(pxPerFt > 0)) return;
  const s = scaleStep(pxPerFt);
  bar.firstElementChild.style.width = `${s.px.toFixed(1)}px`;
  if (bar.lastElementChild.textContent !== s.text) bar.lastElementChild.textContent = s.text;
}
