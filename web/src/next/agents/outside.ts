// What a click on the Agents page closes (agentnet-mac UI/OutsideClick.swift): the map card's popover on a click
// anywhere outside the card and the popover, and the inspector panel on a click outside it, unless that click picked
// another agent or team. A drag (map pan) closes nothing. Pure, so it is unit tested; the page does the listening.
export const SLOP = 4;
export interface Point { x: number; y: number }
export const isDrag = (down: Point | null, up: Point) => !!down && Math.hypot(up.x - down.x, up.y - down.y) > SLOP;

/** Where a click landed: in the inspector panel, on an overlay (popover, menu, dialog), or on a map card. */
export interface Hit { panel: boolean; overlay: boolean; card: boolean }
export const hitOf = (el: Pick<Element, "closest">): Hit => ({
  panel: !!el.closest(".insp"),
  overlay: !!el.closest("[role=dialog], [role=menu], .an-sheet-wrap, .scrim, .an-toast"),
  card: !!el.closest("[data-card]"),
});
/** A map card moves or toggles the popover itself. */
export const closesPopover = (h: Hit) => !h.overlay && !h.card;
/** `before` and `after` name what the panel showed before and after the click was handled; null: no panel. */
export const closesPanel = (h: Hit, before: string | null, after: string | null) => !h.panel && !h.overlay && before !== null && before === after;
