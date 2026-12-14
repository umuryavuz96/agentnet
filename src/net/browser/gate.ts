// The gate of an agents' browser (AGENT-1113 job 2, design.md section 4): /browsers/<name>/cdp, a WebSocket with the Chrome DevTools
// Protocol. Each agent comes in with its own token and gets only the sites of its grant. The gate holds the browser's only control line:
// it sees every new tab first, holds it still, sets its guard and then hands it to the agent that opened it (or whose page opened it).
// What an agent may call is a short list of named methods; every other call is refused, also one that Chrome adds later. Cookie values never reach an
// agent. The way out (wayout.ts) holds for what a page does by itself. No disguise: no call that hides the automation or changes the
// browser's name passes, and the gate adds none.
import { isIP } from "node:net";
import type { Server, ServerWebSocket, WebSocketHandler } from "bun";
import { logEvent } from "../../core/logger";
import { agentByToken } from "../routes";
import { holderOf } from "./holder";
import { BROWSER_NAME, getBrowser } from "./store";
import { BrowserError, CdpError, type Cdp, type CdpMessage, type Lease } from "./types";
import { hostIn, isPublic, markOpenPage, useWayOut, type BrowserReach } from "./wayout";
import { loadStopped, saveStopped, TabWatch, useGateControl, type GateControl } from "./watch";

/** Who may use which browser, and for which sites. Job 5 answers it from the setups; `noBrowserGrants` lets nobody in. */
export interface BrowserGrants {
  /** null: this agent may not use this browser. Else the hosts that it may open as a page (`*.x` for every host under x).
   *  `agentId` is the id of its row (`name#gen`). */
  sites(agentId: string, browser: string): string[] | null;
  /** The browser's whole list: the way out passes only these hosts, and an agent's page loads only from its sites and the helpers. */
  reach(browser: string): BrowserReach;
  /** An agent's tab reached an address of `reach().asks` and was stopped there: the owner gets the question (job 5). */
  ask?(agentId: string, browser: string, address: string, url?: string): void;
  /** An agent's page loaded from a host that is on no list of the browser (not a page of its own): the owner gets one line (job 5). */
  missing?(agentId: string, browser: string, url: string, referer?: string): void;
  /** May this request of the agent's tab pass a host that is no site of it: a sign-in page of its own services (job 5)? Never opened by it. */
  passes?(agentId: string, browser: string, url: string): boolean;
  /** The agent's tab stayed on such a page for HOP_MS: the gate blanks it, job 5 checks the sign-in and tells the agent. */
  lingered?(agentId: string, browser: string, url: string): void;
}
/** How long an agent's tab may stay on a page that it may only pass. */
export const HOP_MS = 3000;
export const noBrowserGrants: BrowserGrants = { sites: () => null, reach: () => ({ sites: [], helpers: [], asks: [] }) };

/** What an agent may call in its own tab, by name: what the Playwright tools use, and what a tool plainly needs to read a page, act on
 *  it and see it. Every other method is refused, also a new one that Chrome adds to one of these domains later. Left out on purpose:
 *  anything that hides the automation or changes the browser's name, downloads, uploads from this computer (DOM.setFileInputFiles),
 *  cookies, the end of a tab past the gate (Page.close, Page.crash), payment and handler modes, debuggers and profilers. */
const TAB = new Set(Object.entries({
  Page: "enable disable navigate reload stopLoading getFrameTree getNavigationHistory navigateToHistoryEntry getLayoutMetrics captureScreenshot printToPDF startScreencast stopScreencast screencastFrameAck setLifecycleEventsEnabled setInterceptFileChooserDialog handleJavaScriptDialog addScriptToEvaluateOnNewDocument removeScriptToEvaluateOnNewDocument createIsolatedWorld bringToFront setBypassCSP getResourceTree getResourceContent",
  Runtime: "enable disable evaluate callFunctionOn getProperties releaseObject releaseObjectGroup runIfWaitingForDebugger addBinding removeBinding awaitPromise discardConsoleEntries",
  DOM: "enable disable getDocument describeNode resolveNode requestNode getFrameOwner getContentQuads getBoxModel scrollIntoViewIfNeeded querySelector querySelectorAll getOuterHTML getAttributes focus getNodeForLocation",
  Input: "dispatchMouseEvent dispatchKeyEvent insertText dispatchTouchEvent dispatchDragEvent setInterceptDrags imeSetComposition",
  Emulation: "setDeviceMetricsOverride clearDeviceMetricsOverride setEmulatedMedia setTouchEmulationEnabled setFocusEmulationEnabled setDefaultBackgroundColorOverride setGeolocationOverride clearGeolocationOverride setTimezoneOverride setLocaleOverride setScriptExecutionDisabled setScrollbarsHidden",
  Accessibility: "enable disable getFullAXTree getPartialAXTree queryAXTree getChildAXNodes",
  Log: "enable disable clear",
  CSS: "enable disable startRuleUsageTracking stopRuleUsageTracking",
  Overlay: "enable disable highlightNode hideHighlight",
  Performance: "enable disable getMetrics",
  IO: "read close",
  Fetch: "enable disable continueRequest failRequest fulfillRequest continueWithAuth continueResponse getResponseBody takeResponseBodyAsStream",
  Network: "enable disable getResponseBody getRequestPostData setCacheDisabled setExtraHTTPHeaders setBypassServiceWorker emulateNetworkConditions overrideNetworkState",
  Target: "setAutoAttach detachFromTarget",
  Browser: "getWindowForTarget",
}).flatMap(([d, ms]) => ms.split(" ").map((m) => `${d}.${m}`)));
/** Keys and headers that carry cookies, taken out of every network event and answer that an agent gets. */
const COOKIE = /^(cookie|set-cookie|associatedCookies|blockedCookies|exemptedCookies|includedCookies|headersText|requestHeadersText|cookiePartitionKey)$/i;
function scrub(o: unknown, depth = 0): unknown {
  if (depth > 64) return null; // Chrome's answers are flat; nothing this deep is a cookie's place, and the stack stays small
  if (Array.isArray(o)) return o.filter((x) => !(x && typeof x === "object" && /^(cookie|set-cookie)$/i.test(String((x as { name?: unknown }).name ?? "")))).map((x) => scrub(x, depth + 1));
  if (!o || typeof o !== "object") return o;
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (!COOKIE.test(k)) r[k] = scrub(v, depth + 1); else if (Array.isArray(v)) r[k] = [];
  return r;
}
const scrubbed = (method: string, v: unknown) => (/^(Network|Fetch)\./.test(method) ? scrub(v) : v);

class Refused extends Error {}
type Params = Record<string, unknown>;
type TargetInfo = { targetId: string; type: string; url: string; openerId?: string; browserContextId?: string };
/** One tab of the browser. `owner` null: agentnet's own tab (job 3's check page), never an agent's. */
interface Tab { id: string; guard: string; owner: Conn | null; worker?: string; agentSession?: string; go?: () => void; watch?: TabWatch; /** its main page's address */ at?: string;
  /** the agent's cookie-less context when the tab lives there; undefined: the browser's shared profile */ ctx?: string;
  /** the off-list host this blank shared tab opened: its cookies go when the tab leaves it (cleanOpen) */ openHost?: string;
  /** since when the tab is off the agent's sites */ away?: { since: number; timer?: ReturnType<typeof setTimeout>; told: boolean } }
type Sess = { kind: "guard"; tab: Tab } | { kind: "agent"; conn: Conn; tab: Tab };
interface Conn { agentId: string; name: string; sites: string[]; ws: ServerWebSocket<GateData>; roots: Set<string>; lease: Lease; closed: boolean;
  /** the cookie-less context of this agent, made on its first off-list page (root, msg 18908); disposed with the line */ ctx?: string; ctxMaking?: Promise<string> }
export interface GateData { browser: string; agentId: string; name: string; sites: string[]; lease: Lease; run: Run; conn?: Conn }

/** A tab that holds an open page (an off-list host, root msgs 18922 and 18924): its own cookie-less context or the blank shared start tab's page. */
const openTab = (t: Tab) => t.ctx !== undefined || t.openHost !== undefined;
const pageUrl = (u: unknown): URL | null => { try { const x = new URL(String(u ?? "")); return /^https?:$/.test(x.protocol) ? x : null; } catch { return null; } };
/** While the owner holds a tab (watch.ts), the agent still hears that its frames load, land and close, so its tool keeps track; nothing
 *  else: no picture, no console, no binding, no network event, no dialog. An address keeps no query: it can hold what the owner typed. */
/** Targets that may run when their own guard fails: Chrome sends their requests through their tab's guard, and a service or shared worker
 *  also has the browser-wide guard of newTarget. A worker left stopped (AGENT-1192) stalls the page that waits for it. */
const UNGUARDED_OK = new Set(["worker", "service_worker", "shared_worker"]);
const HELD_PASS = new Set(["Target.attachedToTarget", "Target.detachedFromTarget", "Target.targetInfoChanged", "Inspector.detached", "Inspector.targetCrashed",
  "Page.frameAttached", "Page.frameDetached", "Page.frameNavigated", "Page.navigatedWithinDocument", "Page.frameStartedLoading", "Page.frameStoppedLoading",
  "Page.lifecycleEvent", "Page.loadEventFired", "Page.domContentEventFired", "Runtime.executionContextCreated", "Runtime.executionContextDestroyed", "Runtime.executionContextsCleared"]);
const noQuery = (u: unknown) => String(u ?? "").replace(/[?#].*$/s, "");
function heldParams(method: string, p: Params | undefined): Params | undefined {
  if (!p) return p;
  if (method === "Page.navigatedWithinDocument") return { ...p, url: noQuery(p.url) };
  if (method === "Page.frameNavigated") { const f = p.frame as Params; return { ...p, frame: { ...f, url: noQuery(f.url), ...(f.urlFragment !== undefined ? { urlFragment: "" } : {}) } }; }
  if (method === "Target.targetInfoChanged" || method === "Target.attachedToTarget") { const t = p.targetInfo as Params; return { ...p, targetInfo: { ...t, url: noQuery(t.url), title: "" } }; }
  return p;
}
const matches = (asks: string[], u: URL) => asks.some((p) => { const a = u.hostname + u.pathname; return p.endsWith("*") ? a.startsWith(p.slice(0, -1)) : a === p; });

/** Job 5: the first line of an agent's new-document script. On a web page off the agent's sites (a sign-in page that it passes) it throws,
 *  so the rest never runs there; the script's own top-level names keep their scope. Same match as hostIn. */
const onlyOnSites = (sites: string[]) => `{const h=location.hostname.toLowerCase(),l=${JSON.stringify(sites.map((x) => x.toLowerCase()))};` +
  `if(/^https?:$/.test(location.protocol)&&!l.some((p)=>p.startsWith("*.")?h.endsWith(p.slice(1))&&h.length>p.length-1:h===p))throw new Error("agentnet: no agent script on a page off its sites")}\n`;

/** The guard's rule for one request of an agent's tab (`sites`) or of a worker that no agent drives (`worker`: its own host). Pages: the
 *  agent's own sites; an address of the asks list: "ask". Pictures, scripts and the rest: those and the helpers. data:, blob: and about:
 *  leave nothing to the network; every other address that is not http(s) (file:, chrome:, view-source: ...) stops. */
export function guardRule(url: string, page: boolean, who: { sites: string[] } | { worker: string }, reach: BrowserReach): "go" | "stop" | "ask" | "open" {
  if (/^(data|blob|about):/i.test(url)) return "go";
  const u = pageUrl(url);
  if (!u) return "stop";
  if ("worker" in who) return u.hostname === who.worker || hostIn(reach.helpers, u.hostname) ? "go" : "stop";
  if (page && matches(reach.asks, u)) return "ask";
  if (hostIn(who.sites, u.hostname)) return "go";
  if (!page) return hostIn(reach.helpers, u.hostname) ? "go" : "stop";
  // A page on a host that no list names opens in a cookie-less context (root, msg 18908); a host of the browser's list stays gated.
  return hostIn(reach.sites, u.hostname) || hostIn(reach.helpers, u.hostname) || !openable(u) ? "stop" : "open";
}

/** A public https page that carries no login and names no address of this computer or the home network. The way out checks the address
 *  again when the page loads (wayout.ts publicAddress). */
/** Root (msg 18924): an open page loads public hosts: not a listed host, not a helper, a public address (the way out checks the address). */
export function openAllowed(url: string, reach: BrowserReach): boolean {
  const u = pageUrl(url);
  return !!u && openable(u) && !hostIn(reach.sites, u.hostname) && !hostIn(reach.helpers, u.hostname);
}
export function openable(u: URL): boolean {
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || /\.(local|home|lan)$/.test(h)) return false;
  const ip = h.replace(/^\[|\]$/g, "");
  return isIP(ip) ? isPublic(ip) : true;
}

/** The gate of one run of one browser: it lives as long as that Chrome. */
class Run {
  private sessions = new Map<string, Sess>();
  private tabs = new Map<string, Tab>();
  private seen = new Set<string>();
  private pending = new Set<Promise<unknown>>();
  private owners = new Map<string, Conn>();
  private told = new Map<string, () => void>();
  readonly conns = new Set<Conn>();
  readonly ready: Promise<void>;
  private off: () => void;
  ended = false;
  constructor(readonly browser: string, private cdp: Cdp, private grants: BrowserGrants, private landed: () => ((browser: string, url: string) => void) | null) {
    this.off = cdp.on((m) => this.event(m));
    this.ready = (async () => {
      // Every tab, popup and worker waits for the gate before it runs.
      await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
      await cdp.send("Browser.setDownloadBehavior", { behavior: "deny", eventsEnabled: true }); // downloads are off in the first version
    })();
  }

  end(): void {
    if (this.ended) return; this.ended = true; this.off();
    for (const t of this.tabs.values()) t.watch?.close();
    for (const c of this.conns) c.ws.close(1012, "the browser has ended");
  }

  // ---- what Chrome says ----
  private event(m: CdpMessage) {
    const p = (m.params ?? {}) as Params, sid = m.sessionId;
    if (!sid) {
      if (m.method === "Target.targetDestroyed" || m.method === "Target.targetCrashed") { const t = this.tabs.get(String(p.targetId)); if (t) void this.cleanOpen(t); } // root msg 18937: a crashed tab leaves nothing behind
      if (m.method === "Target.attachedToTarget") void this.newTarget(p.sessionId as string, p.targetInfo as TargetInfo).catch((e) => logEvent("warn", "browser tab not guarded", { browser: this.browser, error: (e as Error).message.slice(0, 120) }));
      else if (m.method === "Target.detachedFromTarget") this.detached(p.sessionId as string);
      return;
    }
    const s = this.sessions.get(sid);
    if (!s) return;
    if (s.kind === "guard") {
      if (m.method === "Fetch.requestPaused") this.guard(sid, s.tab, p);
      else if (m.method === "Inspector.targetCrashed") void this.cleanOpen(s.tab, sid); // root msg 18937: a crashed open page leaves no cookie
      else if (m.method === "Target.attachedToTarget") void this.child(p.sessionId as string, s.tab, (p.targetInfo as TargetInfo | undefined)?.type ?? "").catch(() => {});
      else if (m.method === "Target.detachedFromTarget") this.sessions.delete(p.sessionId as string);
      else if (m.method === "Page.screencastFrame") s.tab.watch?.frame(p);
      else if (m.method === "Page.navigatedWithinDocument" && p.frameId === s.tab.id) s.tab.watch?.landed(p.url);
      else if (m.method === "Page.frameNavigated" && s.tab.owner && !(p.frame as { parentId?: string }).parentId) {
        s.tab.watch?.landed((p.frame as { url?: string }).url);
        const f = this.landed(); if (f) try { f(this.browser, String((p.frame as { url?: string }).url ?? "")); } catch (e) { logEvent("warn", "browser landed hook failed", { error: (e as Error).name }); }
        this.hop(s.tab, String((p.frame as { url?: string }).url ?? ""));
      }
      return;
    }
    if (m.method === "Fetch.requestPaused" && !this.allowed(s.tab, p, false)) { // the agent's own interception never hears of a request that the gate refuses
      void this.cdp.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }, sid).catch(() => {});
      return;
    }
    if (m.method === "Target.attachedToTarget") this.sessions.set(p.sessionId as string, { kind: "agent", conn: s.conn, tab: s.tab }); // its frames and workers
    if (m.method === "Target.detachedFromTarget") this.sessions.delete(p.sessionId as string);
    if (s.tab.watch?.held === "owner") { // the owner has the tab: the page goes on, the agent hears only that frames load and close
      if (m.method === "Fetch.requestPaused") void this.cdp.send("Fetch.continueRequest", { requestId: p.requestId }, sid).catch(() => {});
      else if (m.method === "Fetch.authRequired") void this.cdp.send("Fetch.continueWithAuth", { requestId: p.requestId, authChallengeResponse: { response: "CancelAuth" } }, sid).catch(() => {});
      if (!HELD_PASS.has(m.method ?? "")) return;
      return this.tell(s.conn, { method: m.method, params: heldParams(m.method!, m.params), sessionId: sid });
    }
    this.tell(s.conn, { method: m.method, params: scrubbed(m.method ?? "", m.params), sessionId: sid });
  }

  /** A new tab, popup or worker. It waits until the gate has set its guard. */
  private async newTarget(guard: string, ti: TargetInfo) {
    if (this.seen.has(ti.targetId)) return; // Chrome tells again when the gate opens the agent's own session on a tab
    this.seen.add(ti.targetId);
    const run = () => this.cdp.send("Runtime.runIfWaitingForDebugger", {}, guard).catch(() => {});
    if (ti.type === "service_worker" || ti.type === "shared_worker") { // no agent drives it: it may reach its own host and the helpers
      const tab: Tab = { id: ti.targetId, guard, owner: null, worker: pageUrl(ti.url)?.hostname ?? "" };
      this.sessions.set(guard, { kind: "guard", tab });
      await this.cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, guard).catch(() => {});
      return void run();
    }
    if (ti.type !== "page") return void run();
    // A popup belongs to the owner of the page that opened it; a tab that an agent asked for, to that agent. A popup whose opener the gate
    // does not know (it closed first) has no owner to guard it: it closes, never runs. No opener at all: agentnet's own tab (job 3's check).
    let owner: Conn | null = null;
    if (ti.openerId) {
      const opener = this.tabs.get(ti.openerId);
      if (!opener) { void this.cdp.send("Target.closeTarget", { targetId: ti.targetId }).catch(() => {}); return; }
      owner = opener.owner;
    } else { await Promise.allSettled([...this.pending]); owner = this.owners.get(ti.targetId) ?? null; }
    const tab: Tab = { id: ti.targetId, guard, owner, ...(owner?.ctx && ti.browserContextId === owner.ctx ? { ctx: owner.ctx } : {}) };
    this.tabs.set(tab.id, tab); this.sessions.set(guard, { kind: "guard", tab });
    if (!owner) return void run();
    if (owner.closed) { void this.cdp.send("Target.closeTarget", { targetId: tab.id }).catch(() => {}); return; }
    await this.guardOn(guard);
    await this.cdp.send("Page.enable", {}, guard); // the address where the tab lands (onLanded)
    const r = await this.cdp.send("Target.attachToTarget", { targetId: tab.id, flatten: true });
    tab.agentSession = r.sessionId as string; tab.go = run;
    tab.watch = new TabWatch(this.browser, tab.id, owner.name, this.cdp, guard); // the owner's picture, last steps and hold, on the gate's own session
    this.sessions.set(tab.agentSession, { kind: "agent", conn: owner, tab });
    this.tell(owner, { method: "Target.attachedToTarget", params: { sessionId: tab.agentSession, targetInfo: { ...ti, attached: true }, waitingForDebugger: true } });
    this.told.get(tab.id)?.(); this.told.delete(tab.id);
  }
  /** Every request of an agent's tab, its frames and its workers stops here first. */
  private async guardOn(session: string) {
    await this.cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, session);
    await this.cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, session);
  }
  /** A frame of another site or a worker inside a guarded tab: the same guard, then it runs. A frame whose guard Chrome refuses stays
   *  stopped. A dedicated worker ("worker") can run without its own guard: Chrome sends its requests through the Fetch guard of its tab
   *  (the test "a dedicated worker in an agent's tab ..." shows it), and the way out holds for the browser's list. */
  private async child(session: string, tab: Tab, type: string) {
    this.sessions.set(session, { kind: "guard", tab });
    if (tab.owner) try { await this.guardOn(session); } catch (e) {
      if (!UNGUARDED_OK.has(type)) return logEvent("warn", "browser frame not guarded: it stays stopped", { browser: this.browser, type: type.slice(0, 40), error: (e as Error).message.slice(0, 120) });
    }
    await this.cdp.send("Runtime.runIfWaitingForDebugger", {}, session).catch(() => {});
  }
  private detached(session: string) {
    const s = this.sessions.get(session);
    if (!s) return;
    this.sessions.delete(session);
    const t = s.tab;
    if (s.kind === "guard" && t.guard === session && t.openHost) void this.cleanOpen(t); // the tab closes: its off-list cookies go
    if (s.kind === "agent") return this.tell(s.conn, { method: "Target.detachedFromTarget", params: { sessionId: session, targetId: t.id } });
    if (t.guard !== session) return;
    this.tabs.delete(t.id); t.watch?.close();
    if (t.agentSession) { this.sessions.delete(t.agentSession); if (t.owner) this.tell(t.owner, { method: "Target.detachedFromTarget", params: { sessionId: t.agentSession, targetId: t.id } }); }
  }

  /** May this paused request go on (guardRule)? `ask`: the gate's own guard, which asks the owner and logs; else the agent's session. */
  private allowed(tab: Tab, p: Params, ask: boolean): boolean {
    if (!tab.owner && tab.worker === undefined) return true;
    const url = String((p.request as { url?: unknown } | undefined)?.url ?? "");
    const reach = this.grants.reach(this.browser);
    let r = guardRule(url, p.resourceType === "Document", tab.worker !== undefined ? { worker: tab.worker } : { sites: tab.owner!.sites }, reach);
    if (r === "stop" && tab.owner && this.grants.passes?.(tab.owner.agentId, this.browser, url)) r = "go";
    // root (msg 18924): a tab that holds an open page loads the public hosts of its page (scripts, pictures, XHR), never a listed host
    if (r === "stop" && p.resourceType !== "Document" && (tab.ctx !== undefined || tab.openHost !== undefined) && openAllowed(url, reach)) r = "open";
    if (r !== "go" && ask && tab.owner) {
      const u = pageUrl(url), where = u ? u.hostname + u.pathname : url.slice(0, url.indexOf(":") + 1);
      if (r === "ask") { const a = this.grants.ask; if (a) try { a(tab.owner.agentId, this.browser, where, url); } catch { /* the question is job 5's */ } }
      if (r === "stop" && p.resourceType !== "Document" && u && this.grants.missing) try { const hd = (p.request as { headers?: Record<string, string> }).headers ?? {}; this.grants.missing(tab.owner.agentId, this.browser, url, hd.Referer ?? hd.referer); } catch { /* the line is job 5's */ }
      logEvent("info", "browser request refused", { browser: this.browser, agent: tab.owner.name, host: (u?.hostname ?? where).slice(0, 120), asked: r === "ask" });
    }
    return r === "go" || (r === "open" && (tab.ctx !== undefined || tab.openHost !== undefined));
  }
  private guard(session: string, tab: Tab, p: Params) {
    const ok = this.allowed(tab, p, true);
    void this.cdp.send(ok ? "Fetch.continueRequest" : "Fetch.failRequest", { requestId: p.requestId, ...(ok ? {} : { errorReason: "BlockedByClient" }) }, session).catch(() => {});
  }

  // ---- what an agent says ----
  join(ws: ServerWebSocket<GateData>, d: GateData): Conn {
    const c: Conn = { agentId: d.agentId, name: d.name, sites: d.sites, ws, roots: new Set(), lease: d.lease, closed: false };
    this.conns.add(c);
    if (this.ended) ws.close(1012, "the browser has ended");
    return c;
  }
  /** The agent's line closed: its tabs close and its lease ends. */
  drop(c: Conn) {
    if (c.closed) return;
    c.closed = true; this.conns.delete(c);
    for (const t of this.tabs.values()) if (t.owner === c) { t.watch?.close(); void this.cleanOpen(t); void this.cdp.send("Target.closeTarget", { targetId: t.id }).catch(() => {}); } // its pictures end at once; its off-list cookies go
    for (const [k, s] of this.sessions) if (s.kind === "agent" && s.conn === c) this.sessions.delete(k);
    if (c.ctx) void this.cdp.send("Target.disposeBrowserContext", { browserContextId: c.ctx }).catch(() => {}); // its cookies end with its line
    c.lease.release();
  }
  private tell(c: Conn, m: unknown) { if (!c.closed && c.ws.readyState === 1) c.ws.send(JSON.stringify(m)); }
  private mine(c: Conn, targetId: unknown): Tab | null { const t = this.tabs.get(String(targetId)); return t?.owner === c ? t : null; }
  /** An address of an agent's own call: "blank", "grant" (its sites, the shared profile) or "open" (public, no list: its cookie-less context). */
  private checkUrl(c: Conn, url: unknown): "blank" | "grant" | "open" {
    const s = String(url ?? "");
    if (s === "" || s === "about:blank") return "blank";
    const u = pageUrl(s);
    if (!u) throw new Refused("only web addresses");
    if (hostIn(c.sites, u.hostname)) return "grant";
    if (guardRule(s, true, { sites: [] }, this.grants.reach(this.browser)) === "open") return "open";
    throw new Refused(`${u.hostname} is not on the list of this agent`);
  }
  /** The agent's cookie-less context: one per line, made by the gate itself (an agent never names a context). */
  private contextOf(c: Conn): Promise<string> {
    c.ctxMaking ??= this.cdp.send("Target.createBrowserContext", {}).then((r) => (c.ctx = r.browserContextId as string));
    return c.ctxMaking;
  }

  async message(c: Conn, raw: string) {
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { return; } // also a text too deep to read
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return; // null, a list, a number, a text: no call
    const m = parsed as { id?: unknown; method?: unknown; params?: unknown; sessionId?: unknown };
    const id = m.id, method = typeof m.method === "string" ? m.method : "", sessionId = typeof m.sessionId === "string" ? m.sessionId : undefined;
    const params = (m.params && typeof m.params === "object" && !Array.isArray(m.params) ? m.params : {}) as Params;
    if (typeof id !== "number" || !method) return;
    try {
      if (!sessionId || c.roots.has(sessionId)) return this.tell(c, { id, sessionId, result: await this.root(c, method, params) });
      const s = this.sessions.get(sessionId);
      if (!s || s.kind !== "agent" || s.conn !== c) throw new Refused("no such tab");
      if (!TAB.has(method)) throw new Refused(`${method} is not allowed`);
      if (method === "Input.dispatchDragEvent") { const f = (params.data as { files?: unknown } | undefined)?.files; if (f !== undefined && !(Array.isArray(f) && f.length === 0)) throw new Refused("a drag with files from this computer is not allowed"); }
      if (method === "Page.navigate") {
        const kind = this.checkUrl(c, params.url);
        if (kind === "open" && s.tab.ctx === undefined) {
          // root (msg 18922, 18924): a blank shared tab, or one that holds an open page, may open another off-list page. Never when the
          // profile holds a cookie for that address. The cookies of the page it leaves go first (cleanOpen).
          const blank = s.tab.at === undefined || s.tab.at === "about:blank";
          if (!blank && s.tab.openHost === undefined) throw new Refused("a tab with a page does not move to a site outside the list; open a new tab");
          // root msg 18937: a cookie of an off-list host is a left-over of an open page, never an owner login (those are on listed hosts)
          const host = pageUrl(String(params.url))?.hostname;
          if (s.tab.openHost !== host) await this.cleanOpen(s.tab, sessionId);
          if (host) await this.cleanHost(host, sessionId);
          s.tab.openHost = host; markOpenPage(this.browser, s.tab.id, true);
        } else if (kind === "grant" && s.tab.ctx === undefined && s.tab.openHost !== undefined) {
          throw new Refused("a tab with an open page does not move to a listed site; open a new tab");
        } else if (kind !== "blank" && (kind === "open") !== (s.tab.ctx !== undefined)) throw new Refused("a tab does not move between the shared profile and a site outside the list; open a new tab");
      }
      if (method === "Page.addScriptToEvaluateOnNewDocument" && typeof params.source === "string") params.source = openTab(s.tab) ? params.source : onlyOnSites(c.sites) + params.source; // an open page is no owner sign-in page: its script runs
      if (method === "Fetch.continueRequest" && params.url !== undefined) throw new Refused("a paused request keeps its address");
      if (method === "Runtime.runIfWaitingForDebugger" && s.tab.agentSession === sessionId) s.tab.go?.();
      const held = method === "Runtime.runIfWaitingForDebugger" ? null : s.tab.watch?.wait(); // a new frame never stays stopped while the owner holds the tab
      if (held) await held; // the owner has the tab: wait for hand back, in order, or end with a plain sentence
      if (c.closed) return; // stopped while it waited: nothing of it reaches the page
      if ((method.startsWith("Input.") || method === "Runtime.evaluate" || method === "Runtime.callFunctionOn") && !this.onSite(c, s.tab)) throw new Refused("the owner signs in here, not an agent"); // after the wait: the owner can hand it back on a sign-in page
      s.tab.watch?.step(method, params);
      const r = await this.cdp.send(method, params, sessionId); // sent before any await above (but the owner's hold): the agent's order stays
      this.tell(c, { id, sessionId, result: scrubbed(method, r) });
    } catch (e) {
      if (e instanceof CdpError) return this.tell(c, { id, sessionId, error: e.cdp });
      const why = e instanceof Refused ? e.message : (e as Error).message;
      if (e instanceof Refused) logEvent("info", "browser call refused", { browser: this.browser, agent: c.name, method: method.slice(0, 80) });
      this.tell(c, { id, sessionId, error: { code: -32000, message: `agentnet: ${why}` } });
    }
  }

  /** The browser-wide calls. A tool expects them; each answers only about the agent's own tabs. */
  private async root(c: Conn, method: string, p: Params): Promise<unknown> {
    switch (method) {
      case "Browser.getVersion": return this.cdp.send(method);
      case "Target.setAutoAttach": case "Target.setDiscoverTargets": case "Browser.setDownloadBehavior": return {}; // the gate does these itself
      case "Target.getBrowserContexts": return { browserContextIds: [] };
      case "Target.attachToBrowserTarget": { const s = `agentnet-root-${crypto.randomUUID()}`; c.roots.add(s); return { sessionId: s }; }
      case "Target.getTargets": return { targetInfos: ((await this.cdp.send(method)).targetInfos as TargetInfo[]).filter((t) => this.mine(c, t.targetId)) };
      case "Target.getTargetInfo":
        if (!p.targetId) return { targetInfo: { targetId: "agentnet", type: "browser", title: "", url: "", attached: true, canAccessOpener: false } };
        if (this.mine(c, p.targetId)) return this.cdp.send(method, { targetId: p.targetId });
        break;
      case "Target.createTarget":
        if (p.browserContextId !== undefined) throw new Refused("a new empty profile is not allowed");
        const kind = this.checkUrl(c, p.url);
        return { targetId: await this.create(c, String(p.url || "about:blank"), kind === "open" ? await this.contextOf(c) : undefined) };
      case "Target.closeTarget": case "Target.activateTarget":
        if (this.mine(c, p.targetId)) return this.cdp.send(method, { targetId: p.targetId });
        break;
      case "Target.attachToTarget": {
        const t = this.mine(c, p.targetId);
        if (!t) break;
        const r = await this.cdp.send(method, { targetId: t.id, flatten: true });
        this.sessions.set(r.sessionId as string, { kind: "agent", conn: c, tab: t });
        return r;
      }
      case "Target.detachFromTarget": {
        const s = String(p.sessionId ?? ""), own = this.sessions.get(s);
        if (c.roots.delete(s)) return {};
        if (own?.kind === "agent" && own.conn === c) return this.cdp.send(method, { sessionId: s });
        break;
      }
      default: throw new Refused(`${method} is not allowed`);
    }
    throw new Refused("no such tab");
  }
  /** Job 5: the tab's main page is on the agent's own sites (or on no web page). Elsewhere it only passes: no input. */
  private onSite(c: Conn, tab: Tab): boolean { const u = pageUrl(tab.at); return !u || hostIn(c.sites, u.hostname) || openTab(tab); }
  /** Job 5: the tab landed on a page that it may only pass. HOP_MS after it left the agent's sites, when it has not come back (the steps of
   *  a sign-in do not count again), the tab goes blank, and so does each next page off its sites (a page's own script can win against one
   *  blank). The grants hear of it once. Only its own sites or a page that is not on the web (about:blank, not agentnet's blank) end it. */
  /** Root (msg 18922): the cookies that an off-list page set in the shared profile go when its tab leaves that host (or closes). */
  private async cleanOpen(tab: Tab, session?: string) {
    const host = tab.openHost; if (!host) return;
    tab.openHost = undefined; markOpenPage(this.browser, tab.id, false);
    await this.cleanHost(host, session);
  }
  /** The cookies and storage of one off-list host, in the shared profile. Only that host's own cookies: a parent domain's cookie may be a
   *  listed site's login. */
  private async cleanHost(host: string, session?: string) {
    const r = await this.cdp.send("Network.getCookies", { urls: [`https://${host}/`] }, session).catch(() => ({ cookies: [] }));
    for (const k of (r.cookies as { name: string; domain: string; path: string }[] | undefined) ?? [])
      if (k.domain.replace(/^\./, "").toLowerCase() === host.toLowerCase()) await this.cdp.send("Network.deleteCookies", { name: k.name, domain: k.domain, path: k.path }, session).catch(() => {});
    await this.cdp.send("Storage.clearDataForOrigin", { origin: `https://${host}`, storageTypes: "all" }).catch(() => {});
  }
  private hop(tab: Tab, url: string) {
    if (tab.openHost && pageUrl(url)?.hostname !== tab.openHost) void this.cleanOpen(tab, tab.guard);
    tab.at = url;
    const o = tab.owner;
    // root (msg 18927): a tab that holds an open page is not off the agent's sites: no away timer, no blank for it
    if (tab.ctx !== undefined || tab.openHost !== undefined) { clearTimeout(tab.away?.timer); tab.away = undefined; return; }
    // the blank that agentnet itself made does not end it: the sign-in page's own script can still win the race with it
    if (tab.away?.told && url === "about:blank") return;
    if (!o || this.onSite(o, tab)) { clearTimeout(tab.away?.timer); tab.away = undefined; return; }
    const away = (tab.away ??= { since: Date.now(), told: false });
    if (away.timer) return;
    away.timer = setTimeout(() => {
      away.timer = undefined;
      if (this.ended || o.closed || this.onSite(o, tab) || !this.tabs.has(tab.id)) return;
      void this.cdp.send("Page.navigate", { url: "about:blank" }, tab.guard).catch(() => {});
      if (!away.told) { away.told = true; try { this.grants.lingered?.(o.agentId, this.browser, tab.at ?? url); } catch { /* the sentence is job 5's */ } }
    }, Math.max(0, away.since + HOP_MS - Date.now()));
  }
  /** A tool expects to hear of the new tab before the answer to its call, as Chrome does it. */
  private async create(c: Conn, url: string, ctx?: string): Promise<string> {
    const p = this.cdp.send("Target.createTarget", { url, newWindow: true, background: true, ...(ctx ? { browserContextId: ctx } : {}) }).then((r) => { this.owners.set(r.targetId as string, c); return r.targetId as string; });
    this.pending.add(p);
    const id = await p.finally(() => this.pending.delete(p));
    if (!this.tabs.get(id)?.agentSession) await Promise.race([new Promise<void>((r) => this.told.set(id, r)), Bun.sleep(5000)]);
    this.owners.delete(id);
    return id;
  }
}

const PATH = /^\/browsers\/([^/]*)\/cdp$/;
const answer = (status: number, detail: string) => new Response(JSON.stringify({ type: "about:blank", status, detail }), { status, headers: { "content-type": "application/problem+json" } });

/** The gate of all agents' browsers. `fetch` answers null for any other path. Server.ts gives `websocket` to Bun.serve. */
export function browserGate(grants: BrowserGrants) {
  const stopWayOut = useWayOut((b) => grants.reach(b));
  const runs = new Map<Cdp, Run>(), stopped = loadStopped(); // a stop holds after a restart of agentnet
  let landed: ((browser: string, url: string) => void) | null = null;
  const isStopped = (agent: { id: string; name: string }, browser: string) => [agent.id, agent.name].some((who) => stopped.has(`${who} ${browser}`) || stopped.has(`${who} *`));
  const keep = () => { try { saveStopped(stopped); } catch (e) { logEvent("warn", "browser stop list not written", { error: (e as Error).name }); } };
  const runOf = (browser: string, lease: Lease) => {
    let r = runs.get(lease.cdp);
    if (!r) {
      const run = (r = new Run(browser, lease.cdp, grants, () => landed));
      runs.set(lease.cdp, run);
      void lease.ended.then(() => { run.end(); runs.delete(lease.cdp); }); // a sleep, a crash or a sign-in ends the run: every line closes
    }
    return r;
  };

  const control: GateControl = {
    /** The owner takes an agent's access away at once: its lines, tabs and pictures end and it gets no new line until `allowAgent`, also
     *  after a restart. `agent`: its name (every generation) or its row id. All browsers without a name. */
    stopAgent(agent: string, browser?: string) {
      stopped.add(`${agent} ${browser ?? "*"}`); keep();
      for (const r of runs.values()) if (!browser || r.browser === browser) for (const c of [...r.conns]) if (c.agentId === agent || c.name === agent) { c.ws.close(1008, "stopped by the owner"); r.drop(c); } // tabs and lease end at once
    },
    allowAgent(agent: string, browser?: string) { if (stopped.delete(`${agent} ${browser ?? "*"}`)) keep(); },
    /** The agents stopped in this browser (also those stopped in all). */
    stopped: (browser: string) => [...new Set([...stopped].map((k) => k.split(" ")).filter(([, b]) => b === browser || b === "*").map(([who]) => who!))].sort(),
    /** The browser is removed: its stops go too. */
    forget(browser: string) { let n = 0; for (const k of [...stopped]) if (k.endsWith(` ${browser}`)) { stopped.delete(k); n++; } if (n) keep(); },
  };
  useGateControl(control); // the owner's routes (routes.ts) reach the gate through watch.ts

  async function open(req: Request, server: Server<GateData>, name: string): Promise<Response | undefined> {
    const token = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]?.trim(), agent = token ? agentByToken(token) : null;
    const sites = agent && BROWSER_NAME.test(name) && !isStopped(agent, name) ? grants.sites(agent.id, name) : null;
    if (!agent || !sites) return answer(403, "this browser is not in the setup of the calling agent");
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return answer(426, "this address is a WebSocket");
    if (!getBrowser(name)) return answer(404, `no browser ${name}`);
    let lease: Lease;
    try { lease = await holderOf(name).use(agent.name); } catch (e) { return e instanceof BrowserError ? answer(e.status, e.message) : answer(502, "the browser did not start"); }
    const run = runOf(name, lease);
    try { await run.ready; } catch { lease.release(); return answer(502, "the browser did not answer"); }
    if (run.ended || isStopped(agent, name)) { lease.release(); return answer(503, "the browser has ended; try again"); }
    if (!server.upgrade(req, { data: { browser: name, agentId: agent.id, name: agent.name, sites, lease, run } })) { lease.release(); return answer(400, "no WebSocket"); }
    logEvent("info", "browser line opened", { browser: name, agent: agent.name });
    return undefined;
  }

  const websocket: WebSocketHandler<GateData> = {
    open(ws) { ws.data.conn = ws.data.run.join(ws, ws.data); },
    message(ws, msg) {
      const c = ws.data.conn;
      if (c) ws.data.run.message(c, typeof msg === "string" ? msg : Buffer.from(msg).toString()).catch((e) => logEvent("warn", "browser line message failed", { error: (e as Error)?.name ?? "error" })); // one agent never ends agentnet
    },
    close(ws) { const c = ws.data.conn; if (c) ws.data.run.drop(c); else ws.data.lease.release(); },
    maxPayloadLength: 64 * 1024 * 1024,
  };

  return {
    /** The agents' line, or null for any other path: before the legacy rewrite and the routes. */
    fetch(req: Request, server: unknown): Promise<Response | undefined> | null {
      const m = PATH.exec(new URL(req.url).pathname);
      return m ? open(req, server as Server<GateData>, m[1]!) : null;
    },
    websocket,
    ...control,
    /** The one place where the address that an agent's tab lands on is known (job 3 checks the sign-in there). One function; null removes it. */
    onLanded(fn: ((browser: string, url: string) => void) | null) { landed = fn; },
    /** Tests: the way out stops taking new browsers, every line closes. */
    close() { stopWayOut(); useGateControl(null, control); for (const r of runs.values()) r.end(); runs.clear(); },
  };
}
export type BrowserGate = ReturnType<typeof browserGate>;
