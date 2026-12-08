// The 2D map's wheel: a mouse wheel zooms, a trackpad's two-finger scroll pans (a pinch arrives as ctrl+wheel and zooms).
// A browser does not name the device. A trackpad scroll has wheelDeltaY === -3 * deltaY (Chrome, Safari); a mouse wheel
// steps in 120s (wheelDeltaY) with no sideways part, or reports lines or pages (Firefox).

export interface Wheel { deltaX: number; deltaY: number; deltaMode: number; wheelDeltaY?: number }

/** Notches of a mouse wheel, positive = away from the user (zoom in), at most 3; 0 for a trackpad scroll. */
export function wheelNotches(e: Wheel): number {
  if (e.deltaX || !e.deltaY) return 0;
  const w = e.wheelDeltaY ?? 0;
  const mouse = e.deltaMode !== 0 || (w !== 0 && w % 120 === 0 && w !== -3 * e.deltaY);
  if (!mouse) return 0;
  const n = w ? Math.abs(w) / 120 : 1;
  return -Math.sign(e.deltaY) * Math.max(1, Math.min(3, n));
}

// The camera maths of every map on this base: the 2D agents map and the Sidekick flow maps (ZoomMap.vue).
export interface View { x: number; y: number; zoom: number }
interface Point { x: number; y: number }
interface Size { w: number; h: number }

/** The view after a zoom by `f` that keeps the point `p` of the box still. */
export function zoomedAt(v: View, f: number, p: Point, min: number, max: number): View {
  const k = Math.max(min, Math.min(max, v.zoom * f)), r = k / v.zoom;
  return { x: p.x - (p.x - v.x) * r, y: p.y - (p.y - v.y) * r, zoom: k };
}
/** A mouse wheel zooms at the cursor; a trackpad's two-finger scroll pans and its pinch (ctrl+wheel) zooms. */
export function wheelView(e: Wheel & { ctrlKey?: boolean; metaKey?: boolean }, v: View, p: Point, pageH: number, min: number, max: number): View {
  const m = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pageH : 1, dx = e.deltaX * m, dy = e.deltaY * m;
  if (e.ctrlKey || e.metaKey) return zoomedAt(v, Math.exp(-dy * 0.01), p, min, max);
  const n = wheelNotches(e);
  return n ? zoomedAt(v, Math.exp(n * 0.15), p, min, max) : { x: v.x - dx, y: v.y - dy, zoom: v.zoom };
}
/** Where a drawing opens at zoom `k`: centred on an axis it fits; else on `on` (drawing pixels), never past an edge. */
export function openView(drawing: Size, box: Size, k: number, on?: Point | null): View {
  const axis = (d: number, b: number, c?: number) => (d * k <= b ? (b - d * k) / 2 : c === undefined ? 0 : Math.min(0, Math.max(b - d * k, b / 2 - c * k)));
  return { x: axis(drawing.w, box.w, on?.x), y: axis(drawing.h, box.h, on?.y), zoom: k };
}
