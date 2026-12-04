// Drag the left edge of a side panel to change its width. One listener for every panel: a panel names its resize key in
// `data-resize` (agent "ap", team "tp", Sidekick "sidekick") and may name its default width in `data-resize-default` and its widest in `data-resize-max`. A
// pointer within EDGE px of the left edge shows the resize cursor; a drag sets --sp-w on the panel (side-panel.css reads it).
// The width is kept per key in localStorage and applied to the next panel with that key. Double-click the edge to go back to
// the default. A panel that draws its own splitter (role="separator", Sidekick) drives the same width with the keys through
// `stepWidth`, `setWidth` and `resetWidth`. Not on the phone sheet or the chat's large view.
const EDGE = 8, KEY = "agentnet.panelWidth.";
export const MIN = 360;
export const DEFAULT_W = 440;

const keyOf = (el: Element): string | null => (el as HTMLElement).dataset?.resize || null;
const live = (el: Element | null): el is HTMLElement => !!el && el.classList.contains("side-panel") && !el.classList.contains("sheet") && !el.classList.contains("wide") && !!keyOf(el);
export const defaultOf = (el: HTMLElement): number => Number(el.dataset.resizeDefault) || DEFAULT_W;
// a docked panel's box is only as wide as the panel, so that box names the widest it may be (data-max, ChatDock.vue); a panel
// may also name its own cap in `data-resize-max` (Sidekick). The stored width and every drag are clamped to the smaller of the two.
export const maxOf = (el: HTMLElement) => Math.max(MIN, Math.min(Number(el.dataset.resizeMax) || Infinity, Number(el.parentElement?.dataset.max) || (el.parentElement?.clientWidth ?? innerWidth) - 24));
const read = (k: string) => { try { const v = Number(localStorage.getItem(KEY + k)); return v >= MIN ? v : null; } catch { return null; } };
const write = (k: string, v: number | null) => { try { v == null ? localStorage.removeItem(KEY + k) : localStorage.setItem(KEY + k, String(Math.round(v))); } catch { /* private mode */ } };
const clamp = (el: HTMLElement, w: number) => Math.round(Math.min(maxOf(el), Math.max(MIN, w)));
const set = (el: HTMLElement, w: number | null) => (w == null ? el.style.removeProperty("--sp-w") : el.style.setProperty("--sp-w", `${clamp(el, w)}px`));
/** The panel's own width when it is not in the large view: the narrow width the chat returns to. */
export const narrowWidth = (el: HTMLElement) => { const k = keyOf(el); return Math.min((k ? read(k) : null) ?? defaultOf(el), maxOf(el)); };
/** The width kept for a key, or null. */
export const keptWidth = (key: string): number | null => read(key);

/** Sets and keeps a panel's width (clamped to MIN and the dock's limit). */
export function setWidth(el: HTMLElement, w: number) { set(el, w); const k = keyOf(el); if (k) write(k, clamp(el, w)); }
/** Moves the left edge by `dx` px (positive widens). */
export const stepWidth = (el: HTMLElement, dx: number) => setWidth(el, el.getBoundingClientRect().width + dx);
/** Back to the panel's default width; the kept width is forgotten. */
export function resetWidth(el: HTMLElement) { set(el, null); const k = keyOf(el); if (k) write(k, null); }

const panelAt = (e: PointerEvent | MouseEvent): HTMLElement | null => {
  const t = e.target as Element | null;
  // a panel's own splitter element is its edge
  const own = t?.closest?.("[data-resize-edge]")?.closest(".side-panel") ?? null;
  if (live(own)) return own;
  const el = t?.closest?.(".side-panel") ?? null;
  if (!live(el)) return null;
  return e.clientX - el.getBoundingClientRect().left <= EDGE ? el : null;
};

export function installPanelResize() {
  // a new panel takes the width kept for its key
  const apply = (root: ParentNode) => root.querySelectorAll?.(".side-panel").forEach((el) => { const k = keyOf(el); if (k && !(el as HTMLElement).style.getPropertyValue("--sp-w")) set(el as HTMLElement, read(k)); });
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n instanceof Element) { if (n.classList.contains("side-panel")) apply(n.parentElement ?? n); else apply(n); } }).observe(document.body, { childList: true, subtree: true });
  apply(document);

  let drag: { el: HTMLElement; right: number; id: number } | null = null, hot: HTMLElement | null = null;
  const cursor = (el: HTMLElement | null) => { if (hot === el) return; hot?.classList.remove("sp-edge"); hot = el; hot?.classList.add("sp-edge"); };
  document.addEventListener("pointermove", (e) => {
    if (drag) { set(drag.el, drag.right - e.clientX); return; }
    cursor(e.pointerType === "mouse" ? panelAt(e) : null);
  }, { passive: true });
  document.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const el = panelAt(e); if (!el) return;
    e.preventDefault();
    drag = { el, right: el.getBoundingClientRect().right, id: e.pointerId };
    el.classList.add("sp-drag"); document.documentElement.classList.add("sp-resizing");
    try { el.setPointerCapture(e.pointerId); } catch { /* fine */ }
  });
  const end = () => {
    if (!drag) return;
    const { el } = drag; drag = null;
    el.classList.remove("sp-drag"); document.documentElement.classList.remove("sp-resizing");
    const k = keyOf(el); if (k) write(k, el.getBoundingClientRect().width);
  };
  document.addEventListener("pointerup", end); document.addEventListener("pointercancel", end);
  document.addEventListener("dblclick", (e) => { const el = panelAt(e); if (el) resetWidth(el); });
}
