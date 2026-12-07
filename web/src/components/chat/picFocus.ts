// A picture preview in the chat opens large in place (FocusView), not in a new tab (owner 8402). The thumbnail keeps a real
// href so a middle-click or cmd/ctrl/shift-click still opens a tab; only a plain click (or Enter, which fires click) is taken.
import { computed, ref } from "vue";

export type Origin = { x: number; y: number; w: number; h: number };
export type Item = { src: string; path: string; video?: boolean };
/** `list`: every picture and video of the same reply, in message order; `at`: the one that was opened. */
export type Pic = { src: string; path: string; origin: Origin | null; list: Item[]; at: number };

type ClickLike = { button?: number; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; defaultPrevented?: boolean };

/** A plain click: left button, no modifier key. Anything else is left to the browser (new tab, download, ...). */
export function plainClick(e: ClickLike): boolean {
  return !e.defaultPrevented && (e.button ?? 0) === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/** The pictures of the feed row that holds `el`, read from the page at open time: document order is message order, and no
 *  store has to follow the feed. A thumbnail carries `data-pic` (path) and `data-src` (address). Outside a row: this one. */
function replyOf(el: HTMLElement | null, src: string, path: string): { list: Item[]; at: number } {
  const nodes = [...(el?.closest?.("[data-k]")?.querySelectorAll<HTMLElement>("[data-pic]") ?? [])];
  const list = nodes.map((n): Item => ({ src: n.getAttribute("data-src")!, path: n.getAttribute("data-pic")!, ...(n.hasAttribute("data-video") ? { video: true } : {}) }));
  // the thumbnail is the clicked element or inside it; a control beside it (a video's expand button) finds it by address
  let at = nodes.findIndex((n) => el!.contains(n));
  if (at < 0) at = list.findIndex((x) => x.src === src);
  return at < 0 ? { list: [{ src, path }], at: 0 } : { list, at };
}

/** One viewer per component: `open(e, src, path)` on the thumbnail's click, FocusView v-if on `pic`. `from`: the box the
 *  view grows out of, when it is not the clicked element. */
export function usePicFocus() {
  const pic = ref<Pic | null>(null);
  function open(e: MouseEvent | KeyboardEvent, src: string, path: string, from?: HTMLElement | null) {
    const el = e.currentTarget as HTMLElement | null;
    // a link's modified click is the browser's; a card or a button has no address, so any click on it opens
    if (e instanceof MouseEvent && !(el && !el.getAttribute?.("href")) && !plainClick(e)) return;
    e.preventDefault();
    const img = from ?? el?.querySelector("img") ?? el;
    const r = img?.getBoundingClientRect();
    // Focus the thumbnail first: FocusView returns focus to whatever had it when it opened (Safari does not focus a clicked link).
    el?.focus?.({ preventScroll: true });
    pic.value = { src, path, origin: r && r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null, ...replyOf(el, src, path) };
  }
  return { pic, open, close: () => { pic.value = null; } };
}

/** The steps through a viewer's list: the arrow keys and the two buttons. The ends stop; there is no wrap. */
export function useSteps(list: () => Item[] | undefined, start: () => number | undefined) {
  const at = ref(start() ?? 0);
  const total = computed(() => list()?.length ?? 0);
  const item = computed(() => (total.value > 1 ? list()![at.value]! : null));
  const go = (by: number) => { at.value = Math.min(Math.max(0, total.value - 1), Math.max(0, at.value + by)); };
  /** True when the key was a step. A modified arrow is the browser's; a focused video player seeks with it. */
  function key(e: KeyboardEvent): boolean {
    const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!by || total.value < 2 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || (e.target as HTMLElement | null)?.tagName === "VIDEO") return false;
    e.preventDefault();
    e.stopPropagation();
    go(by);
    return true;
  }
  return { at, total, item, go, key };
}
