// A chat in its own window (decision: window.open on the chat-only route, one window name per agent). A browser opens a
// tab or window; Electron's window-open handler sizes it 660 x 800, min 520 x 420 (desktop/src/chat-windows.js).
import { nextHash } from "../router";
import { shell } from "../shell/state";
import { openTabs } from "./openTabs";
/** The chat in the main window, over the page, with its tabs and Back. */
export const openMainChat = (agent: string) => { shell.chat = { agent, beside: false }; };
/** Full chat and beside the page, switched; the tab on screen stays. */
export function toggleFull() {
  const c = shell.chat;
  if (c) shell.chat = { agent: openTabs.value.open ?? c.agent, beside: !c.beside };
}
export const chatWindowName = (agent: string) => "agentnet-chat-" + agent.replace(/[^a-zA-Z0-9_-]/g, "_");
export function chatWindowUrl(agent: string, base: string = location.href) {
  const u = new URL(base); u.hash = nextHash({ kind: "chat", agent, query: {} }); return u.toString();
}
/** The windows this page opened, so a second open raises the one on screen without loading it again. */
const opened = new Map<string, Window>();
export function openChatWindow(agent: string) {
  // The desktop app keeps one window per agent and raises it itself (desktop/src/chat-windows.js). It only hears of an
  // open that has no window name, and a page's focus() does not raise a window there.
  if (/\bElectron\//.test(navigator.userAgent)) { window.open(chatWindowUrl(agent), "_blank"); return; }
  const name = chatWindowName(agent), have = opened.get(name);
  if (have && !have.closed) { have.focus(); return; }
  const made = window.open(chatWindowUrl(agent), name, "popup,width=660,height=800");
  if (made) { opened.set(name, made); made.focus(); }
}
