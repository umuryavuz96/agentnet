// Refer anything (docs/plans/sidekick-architecture.md 7 rule 8): one popover for every view and kind of the Sidekick panel.
// A view or a kind renderer marks what can be referred with `v-refer` (the element gets `data-refer`; the payload, a function
// that makes the reference, is kept beside it), or opens the popover itself with `showRefer` (an area dragged on a picture).
// The shell (ReferPopover.vue) draws the one popover on right-click, on a text selection and from the keyboard (Shift+F10 or
// the menu key), and its first entry puts the `:ref` chip above the composer (refer.ts). A mark may add its own entries
// (`extra`: "Box is right", "Add as element"), drawn under it in the same popover.
import { reactive, type Directive } from "vue";
import type { RefMake } from "../../../src/net/works/api";
import type { IconName } from "../ui/icons";
import { refer } from "./refer";

/** The popover's first entry, the only place the words are written. */
export const REFER_LABEL = "Refer in chat";

export interface ReferExtra { label: string; icon: IconName; run: () => void }
export interface ReferMark {
  /** the reference for this thing; `quote` is the words selected inside it, if any. Null: nothing to refer. */
  make: (quote: string | null) => RefMake | null;
  /** more entries for this thing, under "Refer in chat" */
  extra?: () => ReferExtra[];
}
type MarkValue = ReferMark | ReferMark["make"];

const marks = new WeakMap<Element, ReferMark>();
const asMark = (v: MarkValue): ReferMark => (typeof v === "function" ? { make: v } : v);

/** `v-refer="(quote) => makeRef(...)"` or `v-refer="{ make, extra }"`. */
export const vRefer: Directive<Element, MarkValue> = {
  mounted(el, b) { marks.set(el, asMark(b.value)); el.setAttribute("data-refer", ""); },
  updated(el, b) { marks.set(el, asMark(b.value)); },
  unmounted(el) { marks.delete(el); },
};

/** The marked thing at or above `el`, with its element. */
export function markAt(el: Element | null): { el: Element; mark: ReferMark } | null {
  const at = el?.closest?.("[data-refer]") ?? null;
  const mark = at ? marks.get(at) : undefined;
  return at && mark ? { el: at, mark } : null;
}

export const referMenu = reactive({
  /** the popover is open at x, y (window px) for `mark`, with `quote` the selected words */
  open: false, x: 0, y: 0, quote: null as string | null, mark: null as ReferMark | null,
  /** where focus goes back to when the popover closes */
  back: null as HTMLElement | null,
});

export function showRefer(mark: ReferMark, x: number, y: number, quote: string | null = null, back: HTMLElement | null = null) {
  Object.assign(referMenu, { open: true, x, y, quote, mark, back: back ?? (document.activeElement as HTMLElement | null) });
}
export function closeRefer(restore = true) {
  if (!referMenu.open) return;
  const back = referMenu.back;
  Object.assign(referMenu, { open: false, mark: null, quote: null, back: null });
  if (restore && back?.isConnected) back.focus({ preventScroll: true });
}
/** The popover's first entry: makes the reference and holds its chip above the composer. */
export async function referNow(): Promise<void> {
  const m = referMenu.mark, q = referMenu.quote;
  closeRefer();
  const make = m?.make(q);
  if (make) await refer(make);
}
/** A row's own refer button (touch has no right-click): opens the same popover under the button, for the mark it sits in. */
export function referFrom(btn: HTMLElement) {
  const m = markAt(btn);
  if (!m) return;
  const s = getSelection(), q = s && !s.isCollapsed && m.el.contains(s.anchorNode) ? s.toString().trim() || null : null;
  const r = btn.getBoundingClientRect();
  showRefer(m.mark, r.left, r.bottom + 4, q, btn);
}
