// The concentric corner rule (an owner rule): a rounded box inside a rounded box keeps the same centre for its
// corner. Inner radius = outer radius - distance to the outer edge (border + padding), never under half the outer radius.
// Once that distance reaches 2x the outer radius the inner box keeps its own radius. Used by scripts/radius-audit.ts
// (measures the live page) and radiusRule.test.ts. The CSS side is one expression, `--an-r-in` in next/tokens.css.

export interface Corner {
  outer: number; // outer border radius at this corner, px
  gx: number; // distance from the outer box edge to the inner box edge, horizontal, px (border included)
  gy: number; // same, vertical
  inner: number; // inner radius at this corner, px
  innerMin: number; // smaller side of the inner box, px (a radius cannot exceed half of it)
}

/** Distance between the two corner arcs: the larger of the two edge gaps. */
export const cornerGap = (c: Pick<Corner, "gx" | "gy">) => Math.max(c.gx, c.gy);

/** The radius the inner corner must have, or null when the rule does not apply (inner box far from the corner). */
export function expectedInner(c: Corner): number | null {
  if (c.outer <= 0) return null;
  const d = cornerGap(c);
  if (d >= 2 * c.outer) return null;
  return Math.min(Math.max(c.outer - d, c.outer / 2), c.innerMin / 2);
}

/** True when the inner corner breaks the rule (0.5 px tolerance). A radius above half the box counts as half. */
export function violates(c: Corner): boolean {
  const e = expectedInner(c);
  if (e === null) return false;
  return Math.abs(Math.min(c.inner, c.innerMin / 2) - e) > 0.5;
}
