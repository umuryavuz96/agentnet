// The fold of a long code block (chatMarkers.ts codeHtml): its "Show all N lines" button and the `pre` it opens.
// renderMd caches its HTML by text, so two equal messages draw the same string: the ids are set on the drawn DOM.
import type { Directive } from "vue";

let made = 0;
/** Names each code block's `pre` and puts that id in its button's aria-controls. Safe to run again. */
export function wireFolds(root: ParentNode): void {
  for (const more of root.querySelectorAll(".md-more:not([aria-controls])")) {
    const pre = more.previousElementSibling;
    if (!pre) continue;
    pre.id ||= `md-fold-${++made}`;
    more.setAttribute("aria-controls", pre.id);
  }
}
/** The click on a "Show all N lines" button: opens or folds the block, its label and aria-expanded. */
export function toggleFold(more: Element): void {
  const box = more.closest(".md-code");
  if (!box) return;
  const open = box.classList.toggle("open");
  more.setAttribute("aria-expanded", String(open));
  const label = more.querySelector("span");
  if (label) label.textContent = open ? "Show less" : `Show all ${box.querySelectorAll(".cx-ln").length} lines`;
}
/** On every element that draws renderMd with v-html. */
export const vMdFolds: Directive<HTMLElement> = { mounted: wireFolds, updated: wireFolds };
