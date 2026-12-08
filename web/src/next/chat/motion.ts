// A size change in the chat, drawn with transform, opacity and a clip only: the layout changes at once, then every
// row glides from where it was and the opened box is uncovered from its old height. A card's own surface is the one
// thing that really changes size, as an empty copy out of the flow (see plate). Lengths and curves come from the
// tokens, which Reduce Motion sets to nothing.
import { nextTick } from "vue";

export const reduced = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** "pin" is the shelf's own spring, set in Shelf.vue. */
export function timing(el: Element, name: "row" | "spring" | "fold" | "slide" | "pin" | "pop" | "page"): KeyframeAnimationOptions {
  const s = getComputedStyle(el), d = s.getPropertyValue(`--an-dur-${name}`).trim(), e = s.getPropertyValue(`--an-ease-${name}`).trim();
  // an engine without linear() refuses the whole animation, so it gets the nearest bezier
  const easing = e.startsWith("linear(") && !CSS.supports("animation-timing-function", "linear(0, 1)") ? "cubic-bezier(.3,1.15,.5,1)" : e;
  return { duration: d.endsWith("ms") ? parseFloat(d) : parseFloat(d) * 1000 || 0, easing: easing || "ease" };
}

interface Size { w: number; h: number; r: string }
const size = (e: HTMLElement): Size => ({ w: e.offsetWidth, h: e.offsetHeight, r: getComputedStyle(e).borderRadius });
const plates = new WeakMap<HTMLElement, { el: HTMLElement; run: Animation }>();
/** A `[data-grow]` card that changed size: an empty copy of it lies under it and really grows or shrinks, so the
 *  border, corners, shadow and glass move as one card with what it holds. The copy is out of the flow (the card's
 *  parent is positioned), so no other row is laid out again; the card itself is bare until the copy is taken away. */
function plate(card: HTMLElement, from: Size, opts: KeyframeAnimationOptions) {
  const old = plates.get(card);
  if (old) { from = size(old.el); old.run.cancel(); old.el.remove(); }
  card.classList.remove("an-plated");
  const to = size(card);
  if (Math.abs(to.w - from.w) < 1 && Math.abs(to.h - from.h) < 1) { plates.delete(card); return; }
  const el = card.cloneNode(false) as HTMLElement;
  for (const a of ["data-grow", "data-flip", "id", "role", "tabindex"]) el.removeAttribute(a);
  el.setAttribute("aria-hidden", "true");
  Object.assign(el.style, { position: "absolute", left: `${card.offsetLeft}px`, top: `${card.offsetTop}px`, boxSizing: "border-box", margin: "0", padding: "0", pointerEvents: "none" });
  card.before(el);
  card.classList.add("an-plated");
  const px = (n: number) => `${n}px`;
  const run = el.animate([{ width: px(from.w), height: px(from.h), borderRadius: from.r }, { width: px(to.w), height: px(to.h), borderRadius: to.r }], { ...opts, fill: "both" });
  plates.set(card, { el, run });
  run.finished.then(() => { el.remove(); card.classList.remove("an-plated"); if (plates.get(card)?.run === run) plates.delete(card); }, () => {});
  // what the card holds is uncovered as far as the copy has grown
  const dw = Math.max(0, to.w - from.w), dh = Math.max(0, to.h - from.h);
  if (dw >= 1 || dh >= 1) track(card.animate([{ clipPath: `inset(0 ${dw}px ${dh}px 0 round ${from.r})` }, { clipPath: `inset(0 round ${to.r})` }], opts));
}

const flights = new Set<Animation>();
const track = (a: Animation) => { flights.add(a); const drop = () => flights.delete(a); a.finished.then(drop, drop); };

/** Run `change` and glide every `[data-flip]` row under `root` to its new place; a row inside another moves by what is
 *  left once its parent has moved. `box` is the part that grows or shrinks: when it grew it is uncovered from its old
 *  height. `settle` runs once the page has changed and before anything is measured: the list holds its place there. */
export async function glide(root: HTMLElement | null | undefined, box: HTMLElement | null | undefined, name: "row" | "spring", change: () => void, settle?: () => void): Promise<void> {
  if (!root || reduced()) { change(); await nextTick(); settle?.(); return; }
  const rows = [...root.querySelectorAll<HTMLElement>("[data-flip]")];
  const was = rows.map((r) => r.getBoundingClientRect().top), h0 = box?.offsetHeight ?? 0;
  const cards: HTMLElement[] = [];
  for (let c = box?.closest<HTMLElement>("[data-grow]"); c && root.contains(c); c = c.parentElement?.closest<HTMLElement>("[data-grow]")) cards.push(c);
  const sizes = cards.map(size);
  change();
  await nextTick();
  // a second turn in mid-flight goes on from where the rows are; a glide elsewhere (the to-do strip, another list) flies on
  for (const a of flights) { const t = (a.effect as KeyframeEffect).target; if (!t?.isConnected || root.contains(t)) { a.cancel(); flights.delete(a); } }
  settle?.();
  const opts = timing(root, name), view = root.getBoundingClientRect();
  const moved = new Map<HTMLElement, number>(), rect = new Map<HTMLElement, DOMRect>();
  rows.forEach((r, i) => { if (r.isConnected) { const now = r.getBoundingClientRect(); rect.set(r, now); moved.set(r, was[i]! - now.top); } });
  for (const r of rows) {
    const now = rect.get(r);
    if (!now || cards.includes(r) || (box && box !== r && box.contains(r))) continue; // a growing card moves as its own copy
    const up = r.parentElement?.closest<HTMLElement>("[data-flip]"), all = moved.get(r)!, d = all - ((up && moved.get(up)) || 0);
    if (Math.abs(d) < 1 || now.bottom < view.top - Math.abs(all) || now.top > view.bottom + Math.abs(all)) continue;
    track(r.animate([{ transform: `translateY(${d}px)` }, { transform: "none" }], opts));
  }
  cards.forEach((c, i) => { if (c.isConnected) plate(c, sizes[i]!, opts); });
  if (!box?.isConnected || cards.includes(box)) return;
  const grew = box.offsetHeight - h0;
  if (grew > 1) track(box.animate([{ clipPath: `inset(-24px -24px ${grew}px -24px)` }, { clipPath: "inset(-24px -24px -24px -24px)" }], opts));
}

/** Parts that leave the feed: each fades out where it is (Reduce Motion: opacity only), then `change` takes them out of
 *  the page and every row glides into the freed room. */
export async function leave(root: HTMLElement | null | undefined, gone: HTMLElement[], change: () => void, settle?: () => void): Promise<void> {
  const out: Keyframe = reduced() ? { opacity: 0 } : { opacity: 0, transform: "scale(.97)" };
  await Promise.all(gone.map((el) => el.animate([reduced() ? { opacity: 1 } : { opacity: 1, transform: "none" }, out], { ...timing(el, "pop"), ...(reduced() ? { duration: 150 } : null), fill: "forwards" }).finished.catch(() => {})));
  await glide(root, null, "row", change, settle);
}
