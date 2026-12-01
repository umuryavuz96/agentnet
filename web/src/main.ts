// Two apps behind one page; landing.ts says which one an address opens. The app is fixed for the life of the page: an
// address that crosses to the other one reloads, so each app starts clean with its own styles.
import { landing, startMode } from "./landing";

const mode = startMode(location.hash);

/** Rewrites the address to the form the running app reads, or reloads into the other app. */
function settle(e?: Event) {
  const to = landing(location.hash, mode);
  if (to.app !== mode) { e?.stopImmediatePropagation(); location.reload(); }
  else if (to.hash !== location.hash) history.replaceState(history.state, "", to.hash);
}
addEventListener("hashchange", settle, true); // capture: the routers' own listeners then read the rewritten address

if (mode === "next") void import("./next/main").then((m) => m.start());
else void import("./oldMain").then((m) => m.start());
