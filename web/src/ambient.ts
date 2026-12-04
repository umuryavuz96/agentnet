// One rule for all endless motion: it runs only while the window shows and has focus. A window that is hidden, minimised,
// or behind another one keeps its pixels and draws no frames. The page says so on <html data-ambient="on|off">; CSS
// animations pause from that (ui/ambient.css), and canvas or rAF loops read `ambient` or call `onAmbient`.
import { ref } from "vue";
import "./ui/ambient.css";

/** Pure: motion runs when the page is shown and focused. */
export const ambientOf = (hidden: boolean, focused: boolean) => !hidden && focused;

export const ambient = ref(true);
const hooks = new Set<(on: boolean) => void>();

/** Calls `fn` when ambient motion turns on or off. Returns the call that takes it off. */
export function onAmbient(fn: (on: boolean) => void) { hooks.add(fn); return () => { hooks.delete(fn); }; }

function sync() {
  const on = ambientOf(document.hidden, document.hasFocus());
  if (on === ambient.value) return;
  ambient.value = on;
  document.documentElement.dataset.ambient = on ? "on" : "off";
  for (const fn of hooks) fn(on);
}

if (typeof document !== "undefined") {
  ambient.value = ambientOf(document.hidden, document.hasFocus());
  document.documentElement.dataset.ambient = ambient.value ? "on" : "off";
  document.addEventListener("visibilitychange", sync);
  addEventListener("focus", sync);
  addEventListener("blur", sync);
}
