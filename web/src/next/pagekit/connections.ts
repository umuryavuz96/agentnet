// The words of the Connections page: what a connection's state says to the owner. Types: src/net/connections/types.ts.
import type { Room } from "../../../../src/net/browser/room";
import type { BrowserView, ServiceSignIn, SignInView } from "../../../../src/net/browser/types";
import type { ConnectionView, Rights, Service, ServiceView } from "../../../../src/net/connections/types";

export const RIGHTS: readonly (readonly [Rights, string])[] = [["read", "Read only"], ["all", "Everything"]];
export const rightsText = (r: Rights) => RIGHTS.find(([k]) => k === r)![1];

/** A sentence from the server's short reason text. */
/** A server's reason as a sentence. A web address at its start stays as it is: hosts are lower case. */
export const sentence = (s: string) => (s ? (/^\S+\.\S/.test(s.split(" ")[0]!) ? s[0] : s[0]!.toUpperCase()) + s.slice(1) + (/[.!?]$/.test(s) ? "" : ".") : "");

export function toolsText(c: Pick<ConnectionView, "tools" | "rights">): string {
  const all = c.tools.length, read = c.tools.filter((t) => t.readOnly).length;
  if (!all) return "No tool list yet";
  if (noneReads(c)) return `None of its ${all} tools says that it only reads, so agents get none of them`;
  // the same words in the window at the end of connecting and on the row: the rights first, then what they give
  return c.rights === "read" ? `Read only: ${read} of ${all} tools` : `Everything: ${all} tool${all === 1 ? "" : "s"}`;
}
/** Read rights, and the service marks no tool as one that only reads: agents get no tool. The page offers to allow all. */
export const noneReads = (c: Pick<ConnectionView, "tools" | "rights">) => c.rights === "read" && c.tools.length > 0 && !c.tools.some((t) => t.readOnly);

/** What comes after Connect, in one line, from the service's kind of sign-in. */
export function whatComes(s: Pick<Service, "label" | "auth" | "keyFrom">): string {
  switch (s.auth) {
    case "none": return "No sign-in: agentnet reads its tools at once.";
    case "key": return s.keyFrom?.found ? `Next: agentnet can take the key ${s.keyFrom.name} from your env file.` : `Next: you paste an API key of ${s.label}.`;
    case "oauth-client": return `Next: you make a client ID on the site of ${s.label}, then sign in.`;
    default: return `Next: the sign-in page of ${s.label} opens in your browser.`;
  }
}

/** The status chip, the line under it and whether the owner can repair it with a sign-in. */
export interface Status { tone: "" | "ok" | "warn" | "bad" | "info"; word: string; note: string; signIn: boolean }
/** `auth` is the service's kind of sign-in (ServiceView.auth): a service that takes an API key says key, not sign-in, and only a sign-in
 *  service says Signed in. `label`: the service's name, for a key that it has not checked yet. */
export function statusOf(c: Pick<ConnectionView, "state" | "reason" | "tools" | "rights"> & { unproven?: boolean }, auth?: string, label = "The service"): Status {
  const why = sentence(c.reason ?? ""), key = auth === "key", signs = !key && auth !== "none";
  switch (c.state) {
    case "new": return key ? { tone: "", word: "No key yet", note: "Agents can use it after you enter its API key.", signIn: true } : { tone: "", word: "Not signed in", note: "Agents can use it after you sign in.", signIn: true };
    // signed in, but it ends soon and cannot be refreshed
    case "ready": return why ? { tone: "warn", word: "Ends soon", note: why, signIn: true }
      : c.unproven ? { tone: "info", word: "Key saved", note: `${label} only checks it at the first use.`, signIn: false }
      : { tone: "ok", word: signs ? "Signed in" : "Connected", note: toolsText(c), signIn: false };
    case "needs-sign-in": return { tone: "warn", word: "Needs you", note: why || (key ? "Enter the API key again." : "Sign in again."), signIn: true };
    case "error": return { tone: "bad", word: "Error", note: why || "The service gives a wrong answer.", signIn: true };
  }
}

/** The end view of the connect window, from the same status as the row and the sheet: "<Service> is connected." only when it is. */
export function endOf(st: Status, label: string): { tone: Status["tone"]; word: string; line: string } {
  return { tone: st.tone, word: st.word, line: st.tone === "ok" ? `${label} is ${st.word.toLowerCase()}.` : `${st.word}. ${st.note}` };
}

export const usedText = (u: ConnectionView["usedBy"][number]) => (u.agents > 1 ? `${u.type} (${u.agents} agents)` : u.type);

/** The first free name for a service: its id, then id-2, id-3. */
export function freeName(service: Pick<Service, "id">, taken: readonly string[]): string {
  const base = service.id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28) || "service";
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base}-${n}`;
  return name;
}

/** The sign-in page of the service opens in a new tab: only a web address may. */
export const isWeb = (url: string) => URL.canParse(url) && /^https?:$/.test(new URL(url).protocol);

// ---- accounts: one row per account, its Tools part (a connection) and its Browser part (a service in a browser) ----------------

/** Websites share one browser, `main`. An account that other sites let you sign in with has a browser of its own from the first one on,
 *  with the service's name, so no website is bound to it. The connection of a first account has the service's own name; each next account
 *  is a browser of its own, `<service>-<name>`, and its connection has that name too. */
export const MAIN = "main";
/** The connection name of a service's first account. */
export const firstName = (service: string) => freeName({ id: service }, []);
/** A shared browser holds the first account of each service in it: main, and the browsers that the choice of kind adds (`page`,
 *  `window`). A next account's own browser has the account's name as its label. */
export const isShared = (b: Pick<BrowserView, "name" | "label">) => b.name === MAIN || !b.label;
/** Other sites let you sign in with this account: the service's entry names their pages (`asks`). */
export const hasOwnBrowser = (s: Pick<ServiceView, "browser"> | undefined) => !!s?.browser?.asks?.length;
const holds = (b: Pick<BrowserView, "services" | "addresses">, service: string) => !!(b.services?.[service] || b.addresses?.[service]);
/** The shared browser that holds a service, or null. */
export const homeOf = (service: string, browsers: readonly BrowserView[]) => (browsers.find((b) => b.name === firstName(service) && holds(b, service)) ?? browsers.find((b) => isShared(b) && holds(b, service)))?.name ?? null;
/** The browser that a connection's account uses. */
export const browserFor = (c: Pick<ConnectionView, "name" | "service">, browsers: readonly BrowserView[] = []) => (c.name === firstName(c.service) ? homeOf(c.service, browsers) ?? MAIN : c.name);
/** The connection that belongs to a service in a browser. */
export function connectionFor(browser: string, service: string, browsers: readonly BrowserView[]): string {
  const b = browsers.find((x) => x.name === browser);
  return browser === MAIN || (b && isShared(b)) ? firstName(service) : browser;
}

/** Where a browser signs in (docs/api.md "Browser in a box"): a window on agentnet's computer, or a box whose screen shows in this page.
 *  A browser's kind never changes. */
export type Kind = "window" | "box";
export const kindOf = (b: Pick<BrowserView, "kind">): Kind => b.kind ?? "window";
/** The browser of a service's first account, of the given kind. A website: main when it has that kind or does not exist yet, else the first
 *  other shared browser of that kind without this service, else a new one, `page` for a box and `window` for a window. An account of
 *  `hasOwnBrowser`: the browser with its name, never a shared one, and no website goes there. A taken name gets a number. `add`: the kind
 *  to send when the sign-in adds the browser. */
export function browserForKind(kind: Kind, service: string, browsers: readonly BrowserView[], services: readonly ServiceView[]): { name: string; add: Kind | null } {
  const free = (base: string) => { let name = base; for (let n = 2; browsers.some((x) => x.name === name); n++) name = `${base}-${n}`; return { name, add: kind }; };
  const own = firstName(service), at = browsers.find((b) => b.name === own);
  if (hasOwnBrowser(services.find((s) => s.id === service))) return at && kindOf(at) === kind ? { name: own, add: null } : free(own);
  const main = browsers.find((b) => b.name === MAIN);
  if (!main) return { name: MAIN, add: kind };
  if (kindOf(main) === kind) return { name: MAIN, add: null };
  const kept = services.filter(hasOwnBrowser).map((s) => firstName(s.id));
  const b = browsers.find((x) => x.name !== MAIN && isShared(x) && !kept.some((k) => x.name === k || x.name.startsWith(`${k}-`)) && kindOf(x) === kind && !holds(x, service));
  return b ? { name: b.name, add: null } : free(kind === "box" ? "page" : "window");
}
/** A free name for a next account: `<service>-<label>`, never one that a browser or a connection has. */
export function nextName(service: string, label: string, taken: readonly string[]): string {
  const base = `${firstName(service)}-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "2"}`.slice(0, 29).replace(/-$/, "");
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base}-${n}`;
  return name;
}

export interface Account {
  /** stable for the list: `<browser or "">/<service>` */
  key: string;
  service: string;
  /** the service's label, or the host of a typed site */
  label: string;
  /** the owner's name of a next account ("Work") and its purpose; null for the first account */
  account: string | null;
  purpose: string | null;
  /** the browser of this account: the one that holds the service, else the one it would get */
  browser: string;
  /** the Tools part; null when there is no connection */
  tools: ConnectionView | null;
  /** the Browser part: the last check of the service in its browser; null before the first check or with no browser */
  web: ServiceSignIn | null;
  /** the browser holds this service (checked, typed or being signed in) */
  inBrowser: boolean;
  typed: boolean;
  /** the open or last sign-in window of this service in its browser, since agentnet started */
  signIn: SignInView | null;
  /** what the service offers: tools (an API address) and a browser (a `browser` field or a typed site) */
  hasTools: boolean;
  hasBrowser: boolean;
  /** the browser record is a box (its profile is a container volume): it offers "Sign in again on this computer" (G940 spec 8) */
  box: boolean;
}

/** The service of a browser that `nextName` named: the longest service id that the name starts with. */
export function serviceOfBrowser(browser: string, services: readonly { id: string }[]): string | null {
  return services.filter((s) => browser.startsWith(`${s.id}-`)).sort((x, y) => y.id.length - x.id.length)[0]?.id ?? null;
}

/** Every account: the services of each browser, then each connection with no browser part yet. Sorted by label, the first account first. */
export function accountsOf(list: readonly ConnectionView[], services: readonly ServiceView[], browsers: readonly BrowserView[], signIns: Readonly<Record<string, SignInView>>): Account[] {
  const svc = (id: string) => services.find((s) => s.id === id);
  const out = new Map<string, Account>();
  const add = (browser: string, service: string, b: BrowserView | null) => {
    const key = `${browser}/${service}`, s = svc(service), typed = !s && !!b?.addresses?.[service];
    if (!out.has(key)) out.set(key, {
      key, service, label: s?.label ?? service, account: browser === MAIN ? null : b?.label ?? null, purpose: browser === MAIN ? null : b?.purpose ?? null,
      browser, tools: null, web: b?.services?.[service] ?? null, inBrowser: !!b, typed, signIn: null,
      hasTools: !!s?.url, hasBrowser: !!s?.browser || typed, box: b?.kind === "box",
    });
    return out.get(key)!;
  };
  for (const b of browsers) {
    const ids = new Set([...Object.keys(b.services ?? {}), ...Object.keys(b.addresses ?? {})]);
    const run = signIns[b.name];
    if (run && (run.state === "open" || run.state === "checking")) ids.add(run.service);
    // A browser of its own holds one account: it keeps its row after a first try that failed, and after a restart that forgot the try.
    if (!isShared(b) && !ids.size) { const id = run?.service ?? serviceOfBrowser(b.name, services); if (id) ids.add(id); }
    for (const id of ids) add(b.name, id, b);
  }
  for (const c of list) {
    const browser = browserFor(c, browsers), b = browsers.find((x) => x.name === browser) ?? null;
    const a = out.get(`${browser}/${c.service}`) ?? add(browser, c.service, b && (b.services?.[c.service] || b.addresses?.[c.service]) ? b : null);
    a.tools = c;
    if (!a.inBrowser) { a.web = null; if (browser !== MAIN && b) { a.account = b.label ?? null; a.purpose = b.purpose ?? null; } }
  }
  for (const a of out.values()) { const r = signIns[a.browser]; a.signIn = r && r.service === a.service ? r : null; }
  return [...out.values()].sort((x, y) => x.label.localeCompare(y.label) || Number(x.browser !== MAIN) - Number(y.browser !== MAIN) || x.browser.localeCompare(y.browser));
}

/** Who gets the row's one Sign in button, and whether the browser gets its own link in its cell: when the tools and the browser both
 *  need a sign-in, the tools keep the button and the browser cell shows its own way in, so neither part is left without one. */
export function rowSignIns(tools: boolean, browser: boolean): { button: "tools" | "browser" | null; browserLink: boolean } {
  return { button: tools ? "tools" : browser ? "browser" : null, browserLink: tools && browser };
}

/** The Browser cell. `again`: the owner can repair it with a new sign-in. */
export function browserStatusOf(a: Account): Status & { again: boolean; add: boolean } {
  const r = a.signIn;
  if (r?.state === "open") return { tone: "info", word: "Signing in", note: "It shows in agentnet: Show the sign-in.", signIn: false, again: false, add: false };
  if (r?.state === "checking") return { tone: "info", word: "Checking", note: "agentnet checks the sign-in.", signIn: false, again: false, add: false };
  if (a.web?.state === "signed-in") return { tone: "ok", word: "Signed in", note: a.web.reason ? sentence(a.web.reason) : a.typed ? "agentnet cannot see which account." : a.account === null && a.browser !== firstName(a.service) ? "In the shared browser." : "In a browser of its own.", signIn: false, again: false, add: false };
  if (a.web?.state === "needs-sign-in") return { tone: "warn", word: "Needs you", note: sentence(a.web.reason ?? "") || "Sign in again.", signIn: true, again: true, add: false };
  if (a.inBrowser) return { tone: "", word: "Not signed in", note: "Agents can use it after you sign in.", signIn: true, again: true, add: false };
  if (a.hasBrowser) return { tone: "", word: "Not connected", note: "", signIn: false, again: false, add: true };
  return { tone: "", word: "", note: "No browser for this service", signIn: false, again: false, add: false };
}

/** What the sign-in window step shows for a state: the chip, a title, one line, and the way on. `tools`: the service has tools as the
 *  other way in. `kept`: the service was signed in before this try, and that sign-in still works. */
export interface WindowLook { tone: "" | "ok" | "warn" | "bad" | "info"; word: string; title: string; note: string; next: "wait" | "done" | "again" | "tools" }
export function windowLook(v: SignInView, label: string, o: { tools: boolean; kept: boolean; typed: boolean }): WindowLook {
  const why = sentence(v.reason ?? "");
  switch (v.state) {
    case "open": return o.typed
      ? { tone: "info", word: "Signing in", title: `Sign in to ${label} in the page.`, note: "agentnet cannot see when you are done on this site. Press Done when you see your account.", next: "wait" }
      : { tone: "info", word: "Signing in", title: `Sign in to ${label} in the page.`, note: "A password with a code, or the prompt on your phone, works. A passkey does not.", next: "wait" };
    case "checking": return { tone: "info", word: "Checking", title: "agentnet checks the sign-in.", note: "The page has closed. This takes a few seconds.", next: "wait" };
    case "signed-in": return v.connection && !v.onePress
      // The window signed the browser in, but the service gave no API consent in it: the tools have their own sign-in.
      ? { tone: "ok", word: "Signed in", title: `${label}'s browser is signed in.`, note: `The tools need their own sign-in: press Sign in on the row of ${label}.`, next: "done" }
      : { tone: "ok", word: "Signed in", title: `${label} is connected.`, note: why || "No agent uses it yet. You choose which agents get it.", next: "done" };
    case "refused": return { tone: "bad", word: "Not signed in", title: `${label} did not accept agentnet's browser.`, note: "Your account is safe. Nothing was saved.", next: o.tools ? "tools" : "again" };
    case "failed": return { tone: "bad", word: "Not checked", title: "agentnet could not check the sign-in.", note: why, next: "again" };
    case "cannot-tell": return { tone: "warn", word: "Cannot tell", title: "agentnet cannot tell whether you signed in.", note: why, next: "again" };
    case "cancelled": if (o.kept) return { tone: "ok", word: "Signed in", title: "You cancelled. Your earlier sign-in still works.", note: "The agents go on with it.", next: "done" };
    // falls through: a cancel with no earlier sign-in
    case "closed": case "timeout": return {
      tone: "", word: "Not signed in", next: "again",
      title: v.state === "timeout" ? "No sign-in after 15 minutes." : v.state === "cancelled" ? "You cancelled." : "The page closed with no sign-in.",
      note: v.state === "timeout" ? "agentnet closed the page. Nothing changed." : v.state === "cancelled" ? "Nothing changed." : "Nothing changed. Sign in before you close the page.",
    };
  }
}

/** The page runs on the computer where agentnet runs: then the service may return to this page's own address. */
export const isThisComputer = (host: string) => ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);

/** Why the Connect sheet opens. `new`: a service chosen on the discovery page. `site`: another site, with the text the owner typed. `another`: a next account of a service. `tools`: the tools of a connection
 *  sign in (again). `add-tools`: an account with a browser gets its tools. `browser`: the browser part of an account signs in (again, or
 *  for the first time). `resignin`: a box account signs in again on this computer (POST resignin: a native profile replaces the box). `show`: the open window of a browser. */
export type Intent =
  | { kind: "new"; service: string }
  | { kind: "site"; address?: string }
  | { kind: "another"; service: string }
  | { kind: "tools"; name: string }
  | { kind: "add-tools"; service: string; name: string }
  | { kind: "browser"; browser: string; service: string; typed: boolean }
  | { kind: "resignin"; browser: string; service: string; typed: boolean }
  | { kind: "show"; browser: string };

/** An address that the owner typed for another site: https is added when no scheme is given. null when it is no web address. */
export function siteAddress(typed: string): string | null {
  const t = typed.trim();
  if (!t || /\s/.test(t)) return null;
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
  return URL.canParse(full) && new URL(full).hostname.includes(".") ? new URL(full).href : null;
}

/** The disk that a signed-in profile takes (docs/plans/browser-native-2026-12-14.md section 3: 235.8 MB measured). One constant for the room line. */
export const PROFILE_MB = 240;
/** What `GET /v1/panel/browsers` says of room for awake browsers (src/net/browser/room.ts). */
export type RoomView = Room;
/** The line under the name field before Connect: the disk of an account and the room for open browsers. `wait`: no browser can open now,
 *  so Connect waits and says why. null while the room is not read yet. */
export function roomLine(r: RoomView | null): { text: string; wait: boolean } | null {
  if (!r) return null;
  if (r.more <= 0) return { text: `All ${r.max} browsers are in use. The sign-in opens when one closes.`, wait: true };
  return { text: `Uses about ${PROFILE_MB} MB of disk. Room for ${r.more} more open ${r.more === 1 ? "browser" : "browsers"} now.`, wait: false };
}
/** The state word of an account's browser on its row: asleep, in use by agents, or a start that waits for room. null: no word (a sign-in
 *  shows its own chip; a browser that stops has none). */
export function awakeWord(b: Pick<BrowserView, "state" | "agents"> | undefined, r: RoomView | null): { word: string; tone: "" | "ok" | "warn" } | null {
  if (!b) return null;
  if (b.state === "starting" && (r?.waiting ?? 0) > 0) return { word: "Waiting for room", tone: "warn" };
  if (b.state === "awake" || b.state === "starting") return b.agents.length ? { word: `Open for ${b.agents.join(", ")}`, tone: "ok" } : { word: "Open", tone: "ok" };
  if (b.state === "asleep") return { word: "Asleep", tone: "" };
  return null;
}
