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
