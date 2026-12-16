// The providers section of Connections.vue (Providers.vue): each provider's own CLI, drawn from the registry's answer
// (GET /v1/panel/connections/providers). Nothing here names a provider: the label, the methods and the words come from the answer.
// The page never holds a key after it sends it, and never reads one back.
import type { ProviderView } from "../../../../src/net/connections/providers";
import type { Status } from "./connections";

export type { ProviderView };
type Login = NonNullable<ProviderView["login"]>;

/** The badge: connected (with the account word), not connected, or unknown (the CLI could not be asked). */
export function badgeOf(p: Pick<ProviderView, "status"> & Partial<Pick<ProviderView, "install">>): Pick<Status, "tone" | "word" | "note"> {
  const s = p.status;
  if (s.missing && p.install) return { tone: "bad", word: "Not installed", note: "Install it with the command below." };
  if (s.missing) return { tone: "bad", word: "CLI not found", note: `agentnet cannot find ${s.missing}. Install it, or set its path in the service settings.` };
  if (s.connected === true) return { tone: "ok", word: "Connected", note: s.account ?? "" };
  if (s.connected === false) return { tone: "", word: "Not connected", note: "" };
  return { tone: "warn", word: "Unknown", note: "agentnet could not read the sign-in." };
}
/** A sign-in that still waits for the owner: the code is on the page. */
export const waiting = (p: Pick<ProviderView, "login">): Login | null => (p.login && (p.login.state === "waiting" || p.login.state === "waiting-choice" || p.login.state === "starting") ? p.login : null);
/** The reason of a sign-in that ended without a login; null while one waits, or when it worked. */
export const failedWhy = (p: Pick<ProviderView, "login" | "status">): string | null => {
  const l = p.login;
  if (!l || p.status.connected === true || l.state === "waiting" || l.state === "waiting-choice" || l.state === "starting" || l.state === "done" || l.state === "cancelled") return null;
  return l.state === "timeout" ? "The code ran out. Start again." : l.reason ? l.reason.charAt(0).toUpperCase() + l.reason.slice(1) + "." : "The sign-in did not finish.";
};
/** "14:05": the time left until `at`, never below 0:00. */
export function leftText(at: number | null, now: number): string {
  const s = at === null ? 0 : Math.max(0, Math.ceil((at - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
/** True when the list has rows and none of them is signed in: the page shows the empty state above the rows. */
export const noneConnected = (list: readonly Pick<ProviderView, "status">[] | null | undefined): boolean => !!list && list.length > 0 && !list.some((p) => p.status.connected === true);
/** The line under a provider's name: the hint of its one method, else the method's label. */
export const hintOf = (p: Pick<ProviderView, "method"> & Partial<Pick<ProviderView, "localBrowser" | "localBrowserHint">>, host = ""): string =>
  p.localBrowserHint && startFor({ method: p.method, localBrowser: !!p.localBrowser }, host)?.start === "oauth-browser" ? p.localBrowserHint : (p.method.hint ?? p.method.label);
/** The words above the sign-in link of a browser sign-in. A window is claimed only when the server's open answered ok. */
/** The reason a failed request shows in the row: the server's words as a sentence, or a fixed line when there are none (a network error). */
export const failWords = (msg: string | undefined): string => {
  const t = (msg ?? "").trim();
  return t ? (t[0]!.toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? "" : ".")) : "The request failed. Try again.";
};
/** True when the page runs on the machine of the server itself (a loopback host). */
export const isLoopback = (host: string): boolean => /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i.test(host) || /\.localhost$/i.test(host);
/** The sign-in button of a row, from the one declared method (AGENT-1244). `device-code` and `paste-code` start as they are named. A paste-code provider that
 *  declares a local browser starts it (`oauth-browser`, labelled "this Mac only") when the page runs on the machine of the server (a loopback redirect works
 *  there) and the paste-code flow from any other device. `key`, `endpoint`, `redirect-to-server` and a `manual` method have no sign-in button: null. */
export function startFor(p: Pick<ProviderView, "method" | "localBrowser">, host: string): { start: "device-code" | "paste-code" | "oauth-browser"; label: string } | null {
  const m = p.method;
  if (m.manual || (m.kind !== "device-code" && m.kind !== "paste-code")) return null;
  return m.kind === "paste-code" && p.localBrowser && isLoopback(host) ? { start: "oauth-browser", label: `${m.label} (this Mac only)` } : { start: m.kind, label: m.label };
}
/** Words above the link of a paste-code sign-in. */
export const pasteWords = (l: { url: string | null; needsCode?: boolean; state?: string; noun?: string | null }): string =>
  l.state === "waiting-choice" ? `Choose ${l.noun ? `a ${l.noun.toLowerCase()}` : "one"} to go on.` : !l.url ? "Starting the sign-in…" : l.needsCode === false ? "Code sent. Waiting for the sign-in to end…" : "Sign in on the page that opened, then copy the code it shows and paste it here.";
export function browserWords(l: Pick<Login, "url" | "opened"> & { clientOpens?: boolean }): string {
  if (!l.url) return "Starting the sign-in…";
  if (l.clientOpens) return "The sign-in link opened in a new tab of this browser. If no tab opened, use Open below.";
  if (l.opened === true) return "A browser window opened on the machine that runs agentnet. Sign in there, or open the link here.";
  if (l.opened === false) return "agentnet could not open a browser on its machine. Open the link and sign in.";
  return "Opening the sign-in link on the machine that runs agentnet…";
}
