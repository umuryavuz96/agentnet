// One line of text that never overflows its box: the text is shortened to the room it has (at a word when it can) and
// ends in one "…". The page puts the whole text on hover (title) and for a screen reader; nothing is clipped, so
// ui-check sees no cut text because there is none. Used where a row must stay one line (Home's Compact rows).
import type { Directive } from "vue";

const END = "…";
/** The longest start of `text` that fits `room` px with the ellipsis, at a word when one is close; `width` measures. */
export function fitText(text: string, room: number, width: (s: string) => number): string {
  if (width(text) <= room) return text;
  if (width(END) > room) return "";
  let lo = 0, hi = text.length; // the longest prefix k with width(prefix + "…") <= room
  while (lo < hi) { const k = (lo + hi + 1) >> 1; if (width(text.slice(0, k).trimEnd() + END) <= room) lo = k; else hi = k - 1; }
  let cut = text.slice(0, lo);
  const sp = cut.lastIndexOf(" ");
  if (sp > lo * 0.6) cut = cut.slice(0, sp); // a whole word when the last space is near the end
  return cut.replace(/[\s,;:.\-–—]+$/, "") + END;
}

let ctx: CanvasRenderingContext2D | null = null;
const measure = (font: string) => (s: string) => { ctx ??= document.createElement("canvas").getContext("2d"); if (!ctx) return 0; ctx.font = font; return ctx.measureText(s).width; };

/** room "max": the room is the element's max-width (a box whose width comes from its text); else its own width */
interface Fit { text: string; on: boolean; room?: "max" }
const state = new WeakMap<HTMLElement, { v: Fit; ro: ResizeObserver }>();
function draw(el: HTMLElement) {
  const s = state.get(el); if (!s) return;
  const { text, on, room } = s.v, cs = getComputedStyle(el);
  const px = room === "max" ? parseFloat(cs.maxWidth) : el.clientWidth;
  // 1 px of air: a canvas width and a laid-out width can differ by a fraction
  el.textContent = on && px > 0 ? fitText(text, px - 1, measure(cs.font)) : text;
}
/** v-fit="{ text, on, room? }": the element shows `text`, shortened to its room while `on`. It renders no children of its
 *  own. Its width must not come from its text (flex: 1 1 0, a grid cell), unless room is "max" and it has a max-width. */
export const vFit: Directive<HTMLElement, Fit> = {
  mounted(el, b) {
    const ro = new ResizeObserver(() => draw(el));
    state.set(el, { v: b.value, ro });
    if (b.value.room !== "max") ro.observe(el); // a max-width room does not change with the box, and its text sizes the box
    draw(el);
    void document.fonts?.ready.then(() => draw(el));
  },
  updated(el, b) { const s = state.get(el); if (!s || (s.v.text === b.value.text && s.v.on === b.value.on && s.v.room === b.value.room)) return; s.v = b.value; draw(el); },
  unmounted(el) { state.get(el)?.ro.disconnect(); state.delete(el); },
};
