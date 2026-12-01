// Fold or grow the sidebar (Views.swift ShellLayout): the panel slides (Sidebar.vue), the icons come and go one by one
// (IconRail.vue), and the page box takes its new size at once, then moves from where it stood on the slide curve, so
// only a transform animates. Reduce Motion: the page takes its place at once.
import { nextTick } from "vue";

/** The box the owner sees move: the chat pane while it covers the page (the page under it is out of sight), else the page. */
const pageBox = () => document.querySelector<HTMLElement>('.an-shell [data-split="pane"] > .pane') ?? document.querySelector<HTMLElement>(".an-shell .page");
/** Where the page's content starts on screen. */
const contentX = (el: HTMLElement) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft);

export async function withFold(change: () => void) {
  const before = pageBox();
  const from = before ? contentX(before) : 0;
  before?.getAnimations().forEach((a) => a.cancel());
  change();
  await nextTick();
  const el = pageBox();
  if (!el || !before || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const dx = from - contentX(el);
  if (!dx) return;
  const css = getComputedStyle(el);
  el.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], {
    duration: parseFloat(css.getPropertyValue("--an-dur-slide")) * 1000,
    easing: css.getPropertyValue("--an-ease-slide").trim(),
  });
}
