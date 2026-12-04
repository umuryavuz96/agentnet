// The page's side of the globes: one canvas worker for all of them (the page's own thread where a canvas cannot be handed
// over), told which are on screen, the theme and Reduce Motion.
import { ref } from "vue";
import { ambient, onAmbient } from "../../ambient";
import { globeEngine, type GlobeMsg } from "./globe";

type Post = (m: GlobeMsg, transfer?: Transferable[]) => void;

export const lightTheme = ref(false);
/** Reduce Motion is on: the globes hold still and change state by a fade, not by size. */
export const calmMotion = ref(false);
let post: Post | null = null, handsOver = false, seen: IntersectionObserver | null = null, ids = 0;
const watched = new Map<Element, number>();

function start(): Post {
  handsOver = typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" && "transferControlToOffscreen" in HTMLCanvasElement.prototype;
  if (handsOver) {
    const w = new Worker(new URL("./globe.worker.ts", import.meta.url), { type: "module" });
    post = (m, transfer) => w.postMessage(m, transfer ?? []);
  } else {
    const handle = globeEngine(() => document.createElement("canvas"), (fn) => requestAnimationFrame(fn));
    post = (m) => handle(m);
  }
  const root = document.documentElement;
  const theme = () => { lightTheme.value = root.dataset.theme === "light"; };
  theme();
  new MutationObserver(theme).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const still = () => { calmMotion.value = calm.matches; post!({ t: "still", on: calm.matches }); };
  still();
  calm.addEventListener("change", still);
  // hidden or not focused: no globe asks for a frame (ambient.ts)
  post({ t: "pause", on: !ambient.value });
  onAmbient((on) => post!({ t: "pause", on: !on }));
  // off screen (scrolled out of a list, outside the map's view) a globe is not drawn
  seen = new IntersectionObserver((entries) => { for (const e of entries) { const id = watched.get(e.target); if (id) post!({ t: "show", id, on: e.isIntersecting }); } });
  return post;
}

const births = new Map<Element, (delay: number) => void>();
/** Globe.vue: the globe in this slot can be born; the call it gets back takes it off the list. */
export function onBirth(el: Element, born: (delay: number) => void) { births.set(el, born); return () => { births.delete(el); }; }
/** A card that comes in on the page says so here: every globe in it is born from its centre, `delay` ms from now (when
 *  the card itself starts to show). */
export function bearGlobes(under: Element, delay = 0) { for (const [el, born] of births) if (under.contains(el)) born(delay); }

/** Takes over a fresh canvas inside `el`; returns the calls that change and drop its globe. */
export function mountGlobe(el: Element, canvas: HTMLCanvasElement, look: Extract<GlobeMsg, { t: "add" }>["look"]) {
  const send = post ?? start(), id = ++ids;
  const target = handsOver ? canvas.transferControlToOffscreen() : canvas;
  send({ t: "add", id, canvas: target, look: { ...look } }, handsOver ? [target as OffscreenCanvas] : []);
  watched.set(el, id); seen!.observe(el);
  return {
    look: (next: typeof look) => send({ t: "look", id, look: { ...next } }),
    drop: () => { seen!.unobserve(el); watched.delete(el); send({ t: "drop", id }); },
  };
}
