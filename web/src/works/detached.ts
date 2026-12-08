// The Sidekick in its own window ("#/next/sidekick", next/SidekickWindow.vue). The windows talk on one channel: "open" shows a
// work there, "here" and "gone" say whether that window exists, "who" asks for "here" after a reload, and "refer" hands a
// reference to the main window, which has the chat. While it exists the main window draws no pane (works/panel.ts `away`).
import { HOME, away, dismiss, openWork, shownKey } from "./panel";
import { elsewhere, refer } from "./refer";
import { openChat } from "../next/pagekit/open";
import { toast } from "../ui/api";
import type { RefMake } from "../../../src/net/works/api";

type Msg = { type: "open"; key: string } | { type: "who" } | { type: "here" } | { type: "gone"; /** "Dock back": the key the pane opens */ dock?: string } | { type: "refer"; make: RefMake; agent: string | null };
let channel: BroadcastChannel | null = null;
const post = (m: Msg) => channel?.postMessage(m);
function listen(on: (m: Msg) => void) {
  if (typeof BroadcastChannel === "undefined") return;
  channel = new BroadcastChannel("agentnet-sidekick");
  channel.onmessage = (e) => on(e.data as Msg);
}

let made: Window | null = null;
/** One window: the desktop app raises the one it has (desktop/src/chat-windows.js), a browser reuses the named one. */
export function openSidekickWindow(key: string) {
  const u = new URL(location.href); u.hash = `#/next/sidekick?work=${encodeURIComponent(key)}`;
  post({ type: "open", key });
  if (/\bElectron\//.test(navigator.userAgent)) { window.open(u.toString(), "_blank"); return; }
  if (made && !made.closed) { made.focus(); return; }
  made = window.open(u.toString(), "agentnet-sidekick", "popup,width=640,height=900");
  made?.focus();
}
/** Move the pane to its own window. */
export function detach() {
  openSidekickWindow(shownKey.value ?? HOME);
  dismiss();
  away.on = true;
}

/** The main window. */
export function startMain() {
  away.open = openSidekickWindow;
  listen((m) => {
    if (m.type === "here") { dismiss(); away.on = true; }
    else if (m.type === "gone") { away.on = false; if (m.dock) openWork(m.dock); }
    else if (m.type === "refer") { if (!m.agent) toast("Open a chat first, then refer to this in it."); else { openChat(m.agent); void refer(m.make, m.agent); } }
  });
  post({ type: "who" });
}
/** A chat's own window: it has no pane, so a work chip opens the Sidekick window. */
export function startChatWindow() {
  away.open = openSidekickWindow;
  away.on = true;
  listen(() => {});
}
let docking = false;
/** The Sidekick window itself. */
export function startPaneWindow() {
  elsewhere.refer = (make, agent) => { post({ type: "refer", make, agent }); toast(agent ? `Added to ${agent}'s chat in the main window.` : "Open a chat first, then refer to this in it."); };
  listen((m) => {
    if (m.type === "open") { openWork(m.key); window.focus(); }
    else if (m.type === "who") post({ type: "here" });
  });
  post({ type: "here" });
  addEventListener("pagehide", () => { if (!docking) post({ type: "gone" }); });
}
export function dockBack() {
  docking = true;
  post({ type: "gone", dock: shownKey.value ?? HOME });
  window.close();
}
