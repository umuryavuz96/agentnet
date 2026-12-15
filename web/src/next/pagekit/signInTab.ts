// A browser sign-in opens its tab from the click, in the browser of the person who clicked. A tab opened inside the click is allowed
// (MDN window.open: popup blocking needs a user activation); the server `open` may reach another browser on the machine.
// The blank tab waits; when the link arrives its location is set; when the sign-in fails or ends, the tab closes.
import type { ProviderView } from "./providers";

type Login = NonNullable<ProviderView["login"]>;
export interface Tab { w: Window; set: boolean }
/** Call inside the click handler, before any await. Null when the browser blocked the tab: the Open button stays the fallback. */
export function openBlank(open: (url: string, target: string) => Window | null = (u, t) => window.open(u, t)): Tab | null {
  let w: Window | null = null;
  try { w = open("", "_blank"); } catch { w = null; }
  return w ? { w, set: false } : null;
}
/** Move the tab with the login: set its location once the link is there; close it when the login failed, ran out or was cancelled. */
export function followLogin(tab: Tab, login: Login | null): "wait" | "set" | "closed" | "done" {
  const end = !login || login.state === "failed" || login.state === "timeout" || login.state === "cancelled";
  if (end) { try { tab.w.close(); } catch { /* gone */ } return "closed"; }
  if (login.state === "done") return "done";
  if (login.url && !tab.set) { try { tab.w.location.href = login.url; tab.set = true; } catch { /* gone */ } return "set"; }
  return "wait";
}
/** After the tab got the link, a sign-in that waits keeps it; one that ends leaves it open when it finished well. */
export const keepTab = (r: ReturnType<typeof followLogin>): boolean => r === "wait" || r === "set";
