// v-more: marks a scrolling list that has more below, so it fades at its lower edge only then (canvas mac.css ".sx-fill").
import type { Directive } from "vue";

const stops = new WeakMap<HTMLElement, () => void>();
const mark = (el: HTMLElement) => { el.classList.toggle("more", el.scrollTop + el.clientHeight < el.scrollHeight - 1); };

export const vMore: Directive<HTMLElement> = {
  mounted(el) {
    const set = () => mark(el);
    const ro = new ResizeObserver(set);
    ro.observe(el);
    el.addEventListener("scroll", set, { passive: true });
    stops.set(el, () => { ro.disconnect(); el.removeEventListener("scroll", set); });
    set();
  },
  updated: mark,
  unmounted(el) { stops.get(el)?.(); },
};
