// Two starts behind one page; landing.ts says which one an address opens: the web app, or a chat's own window. The start
// is fixed for the life of the page: an address that crosses to the other one reloads, so each starts clean.
import { landing, startMode } from "./landing";
import "./ambient";
import "./ui/titlebar.css";
import { markWindowButtons } from "./titlebar";
import { keptAddress } from "./afterLogin";

markWindowButtons(); // before the first paint, in both starts
const mode = startMode(location.hash);

/** Rewrites the address to the form the running app reads, or reloads into the other app. */
function settle(e?: Event) {
  const to = landing(location.hash, mode);
  if (to.app !== mode) { e?.stopImmediatePropagation(); location.reload(); }
  else if (to.hash !== location.hash) history.replaceState(history.state, "", to.hash);
}
addEventListener("hashchange", settle, true); // capture: the routers' own listeners then read the rewritten address
settle(); // an old "#/next/<page>" link is rewritten before anything reads it

const kept = keptAddress(location.hash);
if (kept) location.replace(kept); // after a sign-in: the router follows the hashchange

if (mode === "chat") void import("./next/main").then((m) => m.start());
else void import("./oldMain").then((m) => m.start());
