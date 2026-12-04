// Small helpers every kind renderer uses for in-place editing. A field saves on change (blur or Enter), Esc puts the stored
// value back, and Alt+Up / Alt+Down move a row. Pure, no fetch: the renderer emits, the shell writes.

/** A field's text: strings as they are, numbers printed, anything else empty. */
export const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** The value a field shows after Esc: the stored one. Returns true when the field was reset. */
export function revert(e: KeyboardEvent, stored: string): boolean {
  const el = e.target as HTMLInputElement | HTMLTextAreaElement;
  if (el.value === stored) return false;
  el.value = stored;
  e.stopPropagation(); // the first Esc drops the edit; the next one goes outward to the panel (spec 6.2, Esc order)
  return true;
}

/** The new text of a changed field, or null when it did not change or is empty where empty is refused. */
export function changed(e: Event, stored: string, allowEmpty = false): string | null {
  const v = (e.target as HTMLInputElement | HTMLTextAreaElement).value;
  const t = allowEmpty ? v : v.trim();
  if (t === stored || (!allowEmpty && !t)) { if (!t) (e.target as HTMLInputElement).value = stored; return null; }
  return t;
}

/** Alt+Up / Alt+Down on a row: its new place, or null. */
export function moveKey(e: KeyboardEvent, at: number, count: number): number | null {
  if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return null;
  const to = at + (e.key === "ArrowUp" ? -1 : 1);
  if (to < 0 || to >= count) return null;
  e.preventDefault();
  return to;
}

/** The `data-refer` payload the shell's one "Refer in chat" popover reads (spec 7.8). */
export const refer = (label: string, quote?: string): string => JSON.stringify(quote ? { label: label.slice(0, 120), quote: quote.slice(0, 500) } : { label: label.slice(0, 120) });

/** A ticket's words at the right of its row (page 10, the tickets draft): the type as the tracker writes it ("Story"), points,
 *  parent. */
export function ticketTags(t: Record<string, unknown>): string {
  const type = str(t.type);
  return [type && type[0]!.toUpperCase() + type.slice(1), typeof t.points === "number" ? `${t.points} pt` : "", str(t.parent)].filter(Boolean).join(" · ");
}
