// Where a reference chip's hover card goes (canvas "Reference chips: hover"): below the chip, above it when there is no room,
// and, for a chip in a list, beside the list so the rows under the chip stay readable.
export interface ChipRect { left: number; top: number; bottom: number; /** the chip's right edge, or the list's when it stands in one */ right: number; inList?: boolean }
export type Spot = { left: string; top: string } | { left: string; bottom: string };
export const CARD_W = 340, CARD_ROOM = 260, CARD_GAP = 6;

export function cardSpot(r: ChipRect, vw: number, vh: number): Spot {
  if (r.inList && r.right + CARD_GAP + CARD_W + 8 <= vw) return { left: r.right + CARD_GAP + "px", top: Math.max(8, Math.min(r.top - 12, vh - CARD_ROOM)) + "px" };
  const left = Math.max(8, Math.min(r.left, vw - CARD_W - 8)) + "px";
  return r.bottom + CARD_GAP + CARD_ROOM <= vh || r.top < CARD_ROOM ? { left, top: r.bottom + CARD_GAP + "px" } : { left, bottom: vh - r.top + CARD_GAP + "px" };
}
