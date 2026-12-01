// The 2D map's dotted canvas. Stage units: a dot sits on every GRID crossing, and link lines and card edges run along the
// dot rows and columns, so a straight run passes through dot centres and a corner turns on a dot. A line is wider than a dot
// at every zoom, so the dots under it are simply covered.
export const GRID = 20;

/** The shift that puts v on the nearest grid line inside lo..hi; 0 when none fits. Take v, lo and hi from the cards' resting
 *  places, so a line gliding with its card never steps from one grid line to the next on the way. */
export function toLine(v: number, lo: number, hi: number): number {
  const g = Math.round(v / GRID) * GRID;
  const hit = [g, g - GRID, g + GRID].filter((x) => x >= lo && x <= hi).sort((a, b) => Math.abs(a - v) - Math.abs(b - v))[0];
  return hit === undefined ? 0 : hit - v;
}

/** The space under a box of height h that puts the next box on a grid line, `gap` at least. */
export const rowPad = (h: number, gap: number): number => Math.ceil((h + gap) / GRID) * GRID - h;

/** The dots on screen for a camera: one pattern tile per cell with its dot in the middle, the tile shifted half a cell so
 *  the dot lands on the stage's grid crossing (stage point X is on screen at v.x + X * k). Every dot shows at every zoom, so
 *  a line never runs between two visible dots. The radius follows the zoom and stays under half the line's width, except
 *  zoomed far out, where it keeps half a pixel so the canvas still shows (a tenth of a pixel past the line at most). */
export function gridLook(v: { x: number; y: number; k: number }) {
  const cell = GRID * v.k;
  return { x: v.x - cell / 2, y: v.y - cell / 2, cell, r: Math.max(0.5, Math.min(1.2, 0.75 * v.k)) };
}

/** The radius of a line's bends, in stage px (owner, 2026-12-01: bends are rounded). */
export const BEND = 9;

/** A link's SVG path through its points: straight runs, each bend a quarter circle of radius `r`, less where a run beside
 *  it is short (half the run at most, so two bends never overlap). */
export function linePath(pts: [number, number][], r = BEND): string {
  let d = "M" + pts[0].join(",");
  for (let i = 1; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i - 1], [x, y] = pts[i], [bx, by] = pts[i + 1];
    const la = Math.hypot(x - ax, y - ay), lb = Math.hypot(bx - x, by - y), q = Math.min(r, la / 2, lb / 2);
    const turn = (x - ax) * (by - y) - (y - ay) * (bx - x);
    if (!turn || q < 0.5) { d += ` L${x},${y}`; continue; }
    const n = (v: number) => +v.toFixed(2);
    d += ` L${n(x + ((ax - x) * q) / la)},${n(y + ((ay - y) * q) / la)} A${n(q)},${n(q)} 0 0 ${turn > 0 ? 1 : 0} ${n(x + ((bx - x) * q) / lb)},${n(y + ((by - y) * q) / lb)}`;
  }
  const end = pts[pts.length - 1];
  return pts.length > 1 ? `${d} L${end.join(",")}` : d;
}
