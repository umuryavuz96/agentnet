// The sign-in window (AGENT-1113 job 3): the owner signs in once in a normal Chrome window on the agents' browser folder. The window has
// no control line: nothing of agentnet looks into the page. agentnet knows the end in three ways, with no product name in the code:
// the API consent returns (one press), Chrome's history file shows the service's check page or a refused address, or the owner presses
// Done or Cancel or closes the window. Then the window quits by its process id, and the check page opens in this folder and in an empty
// one: different end addresses mean signed in. The empty one's end address also shows a lost sign-in later (noticeAddress).
import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { logEvent } from "../../core/logger";
import { signInEnd, startSignIn } from "../connections/oauth";
import { browserService, getConnection, onConnection } from "../connections/store";
import { publicAddress } from "../linkMeta";
import { holderOf, startChrome } from "./holder";
import { addBrowser, browsersDir, getBrowser, mustBrowser, profileDir, quietFolder, updateBrowser } from "./store";
import { hostIn } from "./wayout";
import { BrowserError, type BrowserEntry, type BrowserRecord, type Cdp, type Launched, type Screen, type ServiceSignIn, type SignInState, type SignInView } from "./types";

const OPEN_MS = 15 * 60_000, POLL_MS = 1000, PAGE_MS = 20_000, STILL_MS = 1000;
/** After a sign-in agentnet also opens the first page of the service's exact site hosts, to learn the hosts that its pages load from. */
const FIRST_PAGES = 8, FIRST_MS = 8000;
/** Chrome's mark of the last visit of a navigation (ui::PAGE_TRANSITION_CHAIN_END): a page that redirected on is not one. */
const CHAIN_END = 0x20000000;
/** The core type of a reload (ui::PAGE_TRANSITION_RELOAD, the low byte). Chrome gives it to each tab that `--restore-last-session` brings
 *  back, so the last window's page is no new step of the owner. */
const RELOAD = 8;

// ---- this computer ------------------------------------------------------------------------------------------------------------

/** A screen for a window: a desktop session on macOS, a display on the others. */
function screenHere(): boolean {
  if (process.platform === "darwin") return Bun.spawnSync(["/bin/launchctl", "managername"]).stdout.toString().trim() === "Aqua";
  return !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
}
let computerName: string | null = null;
/** The name that the owner knows the computer by. */
function computer(): string {
  if (computerName === null) {
    const own = process.platform === "darwin" ? Bun.spawnSync(["/usr/sbin/scutil", "--get", "ComputerName"]).stdout.toString().trim() : "";
    computerName = own || hostname();
  }
  return computerName;
}
/** macOS keeps Chrome running when its last window closes: count the normal windows of this one process (no screen recording right is
 *  needed for the count). null elsewhere, where Chrome ends with its last window, and when the count fails. */
export async function windowCount(pid: number): Promise<number | null> {
  if (process.platform !== "darwin") return null;
  const p = Bun.spawn(["/usr/bin/osascript", "-l", "JavaScript", "-e",
    `ObjC.import('CoreGraphics'); const a = ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, 0)); let n = 0;
     for (let i = 0; i < a.count; i++) { const w = a.objectAtIndex(i); if (w.objectForKey('kCGWindowOwnerPID').intValue === ${pid} && w.objectForKey('kCGWindowLayer').intValue === 0
       && w.objectForKey('kCGWindowBounds').objectForKey('Height').intValue > 100) n++; } n`], { stdout: "pipe", stderr: "ignore", timeout: 5000 });
  const n = Number((await new Response(p.stdout).text()).trim() || NaN);
  return (await p.exited) === 0 && Number.isInteger(n) ? n : null;
}

// ---- addresses ----------------------------------------------------------------------------------------------------------------

/** Scheme, host and path: what two end addresses are compared by. A query differs from one visit to the next. */
const key = (url: string): string => { const u = new URL(url); return `${u.protocol}//${u.host}${u.pathname}`; };
const isWeb = (url: string) => /^https?:\/\//.test(url) && URL.canParse(url);
/** A pattern of `refused` or `asks`: host and path, `*` at the end matches the rest. */
export function matches(pattern: string, url: string): boolean {
  const u = new URL(url), at = u.hostname + u.pathname + u.search;
  return pattern.endsWith("*") ? at.startsWith(pattern.slice(0, -1)) : at === pattern || u.hostname + u.pathname === pattern;
}
const atCheck = (entry: BrowserEntry, url: string) => { const c = new URL(entry.check), u = new URL(url); return u.origin === c.origin && u.pathname.startsWith(c.pathname); };

/** An address that the owner typed: https, no user name, not this computer or the home network. null when it is fine, else why not. */
export function siteRule(u: URL): string | null {
  if (u.protocol !== "https:") return "the address must start with https://";
  if (u.username || u.password) return "the address must not hold a user name or a password";
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const ip = /^[\d.]+$/.test(host) || host.includes(":");
  if (ip ? !publicAddress(host) : !host.includes(".") || /\.(?:local|localhost|localdomain|home|lan|internal|intranet|corp|arpa|test|invalid)$/.test(host))
    return "the address must be a site on the internet, not this computer or the home network";
  return null;
}

// ---- configuration ------------------------------------------------------------------------------------------------------------

type WindowCount = (pid: number) => number | null | Promise<number | null>;
let hasScreen = screenHere, openMs = OPEN_MS, pollMs = POLL_MS, windowsOf: WindowCount = windowCount, addressRule = siteRule;
/** Tests: a computer with or without a screen, a shorter time, a window count, a rule for typed addresses. A key with undefined puts back the default. */
export function configureSignIn(o: { hasScreen?: () => boolean; openMs?: number; pollMs?: number; windows?: WindowCount; addressRule?: (u: URL) => string | null }): void {
  if ("hasScreen" in o) hasScreen = o.hasScreen ?? screenHere;
  if ("openMs" in o) openMs = o.openMs ?? OPEN_MS;
  if ("pollMs" in o) pollMs = o.pollMs ?? POLL_MS;
  if ("windows" in o) windowsOf = o.windows ?? windowCount;
  if ("addressRule" in o) addressRule = o.addressRule ?? siteRule;
}

// ---- what is signed in to -----------------------------------------------------------------------------------------------------

/** What a sign-in is for. `typed`: a site that the owner typed the address of; its entry lives in browser.json. */
interface Target { service: string; label: string; entry: BrowserEntry; connection: string | null; typed: boolean; /** an asked address: the window's first page */ at?: string }

function targetOf(body: Record<string, unknown>): Target {
  const given = (["service", "connection", "address"] as const).filter((k) => body[k] !== undefined);
  if (given.length !== 1 || typeof body[given[0]!] !== "string") throw new BrowserError("give one of service, connection or address", 422);
  if (body.address !== undefined) {
    const a = body.address as string;
    if (!URL.canParse(a)) throw new BrowserError("address must be a whole web address", 422);
    const u = new URL(a), no = addressRule(u);
    if (no) throw new BrowserError(no, 422);
    u.hash = "";
    return { service: u.hostname, label: u.hostname, entry: { start: u.href, check: u.href, sites: [u.hostname] }, connection: null, typed: true };
  }
  let id = body.service as string, connection: string | null = null;
  if (body.connection !== undefined) {
    const c = getConnection(body.connection as string);
    if (!c) throw new BrowserError(`no connection ${body.connection as string}`, 404);
    id = c.service; connection = c.name;
  }
  const s = browserService(id);
  if (!s) throw new BrowserError(`no service ${id}`, 404);
  if (!s.browser) throw new BrowserError(`the service ${id} has no browser sign-in`, 422);
  const at = body.at;
  if (at !== undefined && !(typeof at === "string" && isWeb(at) && s.browser.asks?.some((p) => matches(p, at)))) throw new BrowserError(`at must be an address on the asks list of ${id}`, 422);
  return { service: id, label: s.label, entry: s.browser, connection: connection && s.url ? connection : null, typed: false, ...(at ? { at: at as string } : {}) };
}
/** The entry of a service in this browser: the library's, else the one of a typed address. */
function entryOf(b: BrowserRecord, service: string): BrowserEntry | null {
  return browserService(service)?.browser ?? b.addresses?.[service] ?? null;
}
const labelOf = (service: string) => browserService(service)?.label ?? service;

function setService(browser: string, service: string, v: Omit<ServiceSignIn, "at">) {
  const b = getBrowser(browser); if (!b) return; // removed meanwhile
  updateBrowser(browser, { services: { ...b.services, [service]: { ...v, at: Date.now() } } });
}

// ---- the check ----------------------------------------------------------------------------------------------------------------

/** Opens `url` in a new background tab and answers where it ends: the address after the last redirect, once the page is loaded and the
 *  address has stayed for a moment (a script can send it on). Throws when the page did not load (no answer, or an error status): Chrome then
 *  still names the address that was asked for, and that would look like a sign-in. */
async function endAddress(cdp: Cdp, url: string, o: { ms?: number; hosts?: Set<string> } = {}): Promise<string> {
  const { targetId } = await cdp.send("Target.createTarget", { url, background: true }) as { targetId: string };
  try {
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
    let last = "", since = Date.now(), loaded = false;
    for (const t = Date.now(); Date.now() - t < (o.ms ?? PAGE_MS);) {
      await Bun.sleep(200);
      const { targetInfo } = await cdp.send("Target.getTargetInfo", { targetId }) as { targetInfo: { url: string } };
      const page = await cdp.send("Runtime.evaluate", { expression: "({ ready: document.readyState, at: location.href, status: performance.getEntriesByType('navigation')[0]?.responseStatus ?? 0 })", returnByValue: true }, sessionId)
        .then((r) => (r.result as { value?: { ready: string; at: string; status: number } } | undefined)?.value, () => undefined); // a navigation ends the old page
      const ready = page?.ready === "complete";
      loaded = !!page && isWeb(page.at) && page.status < 400; // Chrome's own error page is at chrome-error:
      if (targetInfo.url !== last) { last = targetInfo.url; since = Date.now(); }
      else if (ready && isWeb(last) && Date.now() - since >= STILL_MS) break;
    }
    if (!loaded || !isWeb(last)) throw new BrowserError("the check page did not load", 502);
    if (o.hosts) { // the hosts that this page loaded from: its own and each resource's (pictures, scripts, styles, frames, fetches)
      const r = await cdp.send("Runtime.evaluate", { expression: "[location.href, ...performance.getEntriesByType('resource').map((e) => e.name)]", returnByValue: true }, sessionId).catch(() => null);
      for (const u of ((r?.result as { value?: unknown } | undefined)?.value as unknown[] | undefined) ?? []) if (typeof u === "string" && isWeb(u)) o.hosts.add(new URL(u).hostname.toLowerCase());
    }
    return last;
  } finally { await cdp.send("Target.closeTarget", { targetId }).catch(() => {}); }
}
/** The check page in a new empty folder, never kept: where it ends with no sign-in. */
async function emptyEnd(browser: string, url: string): Promise<string> {
  const dir = join(browsersDir(), `.check-${randomBytes(6).toString("hex")}`), profile = join(dir, "profile");
  mkdirSync(profile, { recursive: true, mode: 0o700 }); quietFolder(profile);
  let run: Launched | null = null;
  try { run = await startChrome({ profile, control: true, args: [], open: true }, browser); return await endAddress(run.cdp!, url); }
  finally { await run?.quit().catch(() => {}); rmSync(dir, { recursive: true, force: true }); }
}
/** The first page of each exact host of the service's sites, at most FIRST_PAGES, on the scheme and port of its start page. */
function firstPages(entry: BrowserEntry): string[] {
  const s = new URL(entry.start);
  return entry.sites.filter((h) => /^[a-z0-9.-]+$/i.test(h)).slice(0, FIRST_PAGES).map((h) => `${s.protocol}//${h}${s.port ? `:${s.port}` : ""}/`);
}
/** The check page in the agents' browser. A lease keeps it awake meanwhile: its sleep timer can be short. */
async function ownEnd(browser: string, url: string): Promise<string> {
  const lease = await holderOf(browser).use("agentnet");
  try { return await endAddress(lease.cdp, url); } finally { lease.release(); }
}
/** This folder against an empty one. `alike`: both end at the same address. Throws a plain error when a page does not load.
 *  The check in this folder runs right after the window, in a Chrome of its own, before the agents come back. Like the window it goes
 *  direct, not through the agents' way out (wayout.ts): a sign-in can pass hosts that are on no agent's list. There agentnet also learns
 *  the hosts that the service's pages load from: the check page's, and when signed in the first pages of its sites. A first page that
 *  does not load changes nothing. No page of an agent is ever read for this. */
async function twoPages(browser: string, entry: BrowserEntry): Promise<{ alike: boolean; signedOutAt: string; hosts: string[] }> {
  const empty = await emptyEnd(browser, entry.check), hosts = new Set<string>();
  const run = await startChrome({ profile: profileDir(browser), control: true, args: [], open: true }, browser);
  try {
    const alike = key(await endAddress(run.cdp!, entry.check, { hosts })) === key(empty);
    if (!alike) for (const u of firstPages(entry)) await endAddress(run.cdp!, u, { ms: FIRST_MS, hosts }).catch(() => "");
    return { alike, signedOutAt: key(empty), hosts: [...hosts] };
  } finally { await run.quit().catch(() => {}); }
}
/** Keep the learned hosts as helpers of the service in this browser: not its own sites, the registry's helpers or its sign-in pages. */
function learn(browser: string, service: string, entry: BrowserEntry, hosts: string[], signedOutAt: string | null) {
  const b = getBrowser(browser); if (!b) return;
  const own = [...entry.sites, ...(entry.helpers ?? []), ...[entry.start, entry.check, signedOutAt].flatMap((u) => (u && isWeb(u) ? [new URL(u).hostname.toLowerCase()] : []))];
  const had = b.helpers?.[service] ?? [], add = hosts.filter((h) => !hostIn(own, h) && !had.includes(h));
  if (!add.length) return;
  const q = b.missing?.[service], left = q?.hosts.filter((h) => !add.includes(h)) ?? [];
  const { [service]: _, ...rest } = b.missing ?? {};
  updateBrowser(browser, { helpers: { ...b.helpers, [service]: [...had, ...add].sort() }, ...(q ? { missing: left.length ? { ...rest, [service]: { ...q, hosts: left } } : rest } : {}) });
  logEvent("info", "browser helper hosts learned", { browser, service, hosts: add.length });
}

// ---- Chrome's history file ----------------------------------------------------------------------------------------------------

/** The visits since `since` (epoch ms), with Chrome's transition marks. Chrome holds its file open, so a copy is read, in the browser's
 *  own folder (0700). Chrome writes it 4 to 10 s late. */
function visitsSince(browser: string, since: number): { url: string; t: number }[] {
  const from = join(profileDir(browser), "Default", "History");
  if (!existsSync(from)) return [];
  const dir = join(browsersDir(), browser, `.history-${randomBytes(4).toString("hex")}`), to = join(dir, "History");
  try {
    mkdirSync(dir, { mode: 0o700 });
    copyFileSync(from, to);
    for (const x of ["-wal", "-journal"]) if (existsSync(from + x)) copyFileSync(from + x, to + x);
    const db = new Database(to);
    try { return db.query("select u.url as url, v.transition as t from visits v join urls u on u.id = v.url where v.visit_time >= ?").all((since + 11_644_473_600_000) * 1000) as { url: string; t: number }[]; }
    finally { db.close(); }
  } catch (e) { logEvent("info", "browser history not read", { browser, error: (e as Error).name }); return []; }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

// ---- one sign-in --------------------------------------------------------------------------------------------------------------

/** How the window ended. */
type End = "consent" | "history" | "refused" | "closed" | "done" | "cancelled" | "timeout";
interface Run { view: SignInView; target: Target; win: Launched | null; /** settles when the window is open, or will not open */ opened: Promise<void>; ending: End | null; finished: Promise<void>; end(how: End): void }
/** The open or the last sign-in of each browser. */
const runs = new Map<string, Run>();
/** The one open sign-in: the owner has one pair of hands. */
let open: Run | null = null;
const subs = new Set<(v: SignInView) => void>();
/** Every change of a sign-in. Returns the function that stops it. */
export function onSignIn(fn: (v: SignInView) => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; }
const emit = (r: Run) => { for (const f of subs) try { f({ ...r.view }); } catch { /* one listener never stops the others */ } };

export function signInOf(browser: string): SignInView | null { const r = runs.get(browser); return r ? { ...r.view } : null; }
/** The box's screen of the sign-in that is open in this browser now; null with none, or for a window. */
export function signInScreen(browser: string): Screen | null { return open?.view.browser === browser && !open.ending ? open.win?.screen ?? null : null; }

/** Open the window. Answers at once with the state `open`, or `no-screen`. */
export async function openSignIn(browser: string, body: Record<string, unknown>): Promise<SignInView> {
  if (open) throw new BrowserError(`a sign-in is open already in the browser ${open.view.browser}: finish or cancel it first`, 409);
  const target = targetOf(body);
  if (!getBrowser(browser)) addBrowser({ name: browser, kind: body.kind });
  const picture = getBrowser(browser)?.kind === "box"; // a box shows its screen as a picture in agentnet: it needs no screen here
  let isOpen = () => {}; const opened = new Promise<void>((r) => { isOpen = r; });
  let settle = () => {}; const finished = new Promise<void>((r) => { settle = r; });
  const run: Run = {
    view: { browser, service: target.service, connection: target.connection, onePress: false, state: "open", reason: null, started: Date.now(), ended: null, computer: computer(), picture },
    target, win: null, opened, ending: null, finished, end: (how) => { if (run.ending) return; run.ending = how; void close(run).finally(settle); },
  };
  if (!picture && !hasScreen()) {
    Object.assign(run.view, { state: "no-screen", ended: Date.now(), reason: `${computer()} has no screen for the sign-in window. Sign in where agentnet runs on a desktop` });
    runs.set(browser, run); settle(); emit(run);
    return { ...run.view };
  }
  open = run; runs.set(browser, run);
  try {
    let first = target.at ?? target.entry.start;
    if (target.connection && !target.at) {
      const r = await startSignIn(target.connection).catch((e) => { logEvent("info", "browser sign-in without the API consent", { connection: target.connection, error: (e as Error).name }); return null; });
      if (r && "url" in r) { first = r.url; run.view.onePress = true; }
    }
    if (target.typed) { const b = getBrowser(browser)!; updateBrowser(browser, { addresses: { ...b.addresses, [target.service]: target.entry } }); }
    run.win = await holderOf(browser).openWindow([first]);
  } catch (e) { open = null; runs.delete(browser); holderOf(browser).signInOver(); settle(); throw e; } finally { isOpen(); }
  watch(run);
  emit(run);
  logEvent("info", "browser sign-in open", { browser, service: target.service, pid: run.win.pid });
  return { ...run.view };
}

/** The three ends, and the time. Each poll runs after the one before. */
function watch(run: Run) {
  const { win, target, view } = run;
  void win!.exited.then(() => run.end("closed"));
  const stop = target.connection ? onConnection((e) => { if (e.name === target.connection && signInEnd(e.name)) run.end("consent"); }) : () => {};
  void run.finished.then(stop);
  const startIsCheck = key(target.entry.start) === key(target.entry.check); // a typed site: its first page is no end
  let seen = false, none = 0;
  void (async () => {
    while (!run.ending) {
      await Bun.sleep(pollMs);
      if (run.ending) return;
      if (Date.now() - view.started >= openMs) return run.end("timeout");
      const n = win!.screen ? null : await windowsOf(win!.pid); // a box: Chrome ends with its last window, and the box with it
      if (run.ending) return;
      if (n) { seen = true; none = 0; } else if (n === 0 && seen && ++none >= 2) return run.end("closed");
      for (const v of win!.visits ? await win!.visits(view.started) : visitsSince(view.browser, view.started)) {
        if (!isWeb(v.url) || (v.t & 0xff) === RELOAD) continue;
        if (target.entry.refused?.some((p) => matches(p, v.url))) return run.end("refused");
        if (!startIsCheck && v.t & CHAIN_END && atCheck(target.entry, v.url)) return run.end("history");
      }
    }
  })();
}

/** The window quits by its process id, then the check decides. A try that is cancelled, refused or fails keeps the service's last state. */
async function close(run: Run): Promise<void> {
  const { view, target } = run, how = run.ending!;
  if (how !== "cancelled" && how !== "refused") { view.state = "checking"; emit(run); }
  await run.opened; // Cancel can come while the window still opens
  try { await run.win?.quit(); } catch (e) { logEvent("warn", "browser sign-in window did not quit", { error: (e as Error).name }); }
  const label = target.label;
  let state: SignInState, reason: string | null = null;
  if (how === "cancelled") { state = "cancelled"; reason = "you cancelled the sign-in. Nothing changed"; }
  else if (how === "refused") { state = "refused"; reason = `${label} did not accept this browser. Your account is safe. Nothing was saved`; }
  else try {
    const { alike, signedOutAt, hosts } = await twoPages(view.browser, target.entry);
    if (!alike) { state = "signed-in"; setService(view.browser, target.service, { state, reason: null, signedOutAt }); learn(view.browser, target.service, target.entry, hosts, signedOutAt); }
    else if (target.typed && how === "done") {
      state = "signed-in"; reason = `${label} looks the same signed in and not, so agentnet takes your Done as the answer`;
      setService(view.browser, target.service, { state, reason, signedOutAt: null }); learn(view.browser, target.service, target.entry, hosts, null);
    } else if (target.typed) { state = "cannot-tell"; reason = `agentnet cannot tell whether you signed in: ${label} looks the same either way. Sign in again and press Done`; }
    else {
      state = how === "timeout" ? "timeout" : "closed";
      reason = how === "timeout" ? `no sign-in after ${Math.round(openMs / 60_000) || 1} minutes, so agentnet closed the window` : `the window closed with no sign-in at ${label}`;
      setService(view.browser, target.service, { state: "needs-sign-in", reason: `not signed in at ${label}`, signedOutAt });
    }
  } catch (e) {
    state = "failed"; reason = `agentnet could not check the sign-in: ${e instanceof BrowserError ? e.message : "the browser did not start"}`;
    logEvent("warn", "browser sign-in check failed", { browser: view.browser, error: (e as Error).name });
  }
  holderOf(view.browser).signInOver(); // the agents come back: the check is over
  Object.assign(view, { state, reason, ended: Date.now() });
  if (open === run) open = null;
  logEvent("info", "browser sign-in ended", { browser: view.browser, service: target.service, how, state });
  emit(run);
}

function openIn(browser: string): Run {
  if (!open || open.view.browser !== browser) throw new BrowserError(`no sign-in is open in the browser ${browser}`, 409);
  return open;
}
/** The owner says the sign-in is done: the window closes and the check runs. Answers at once. */
export function doneSignIn(browser: string): SignInView { const r = openIn(browser); r.end("done"); return { ...r.view }; }
/** The window closes with no check. Answers when it has closed. */
export async function cancelSignIn(browser: string): Promise<SignInView> { const r = openIn(browser); r.end("cancelled"); await r.finished; return { ...r.view }; }
/** Cancel the open sign-in and wait for every end: tests, and before a browser's folder goes. */
export async function endSignIns(browser?: string): Promise<void> {
  if (open && (!browser || open.view.browser === browser)) open.end("cancelled");
  await Promise.all([...runs.values()].filter((r) => !browser || r.view.browser === browser).map((r) => r.finished));
}

// ---- sign out of one service ---------------------------------------------------------------------------------------------------

/** A cookie belongs to a service's sites (hosts and `*.` patterns, as wayout's hostIn reads them) when its host is one of them, when it is
 *  the domain of a pattern (`.x.test` for `*.x.test`: Chrome sends it to every host under it), or when it is a domain cookie that Chrome
 *  sends to one of the hosts (`.x.test` for `app.x.test`). */
export function cookieOf(list: readonly string[], domain: string): boolean {
  const d = domain.replace(/^\./, "").toLowerCase();
  if (hostIn(list, d)) return true;
  return list.some((s) => { const p = s.toLowerCase(); return p.startsWith("*.") ? d === p.slice(2) : domain.startsWith(".") && p.endsWith("." + d); });
}

/** The owner removes one service from a browser that holds others too: agentnet deletes the cookies of its sites (hosts and patterns of
 *  `sites`, and the hosts of `start` and `check`: cookieOf) and their sites' stored data, then forgets the service and its typed address. The other services
 *  of this browser stay signed in, unless they share those cookies (one account on several sites). 409 while a sign-in is open here. */
export async function signOutService(browser: string, service: string): Promise<BrowserRecord> {
  const b = mustBrowser(browser);
  if (!b.services?.[service] && !b.addresses?.[service]) throw new BrowserError(`the browser ${browser} has no service ${service}`, 404);
  if (open?.view.browser === browser) throw new BrowserError(`a sign-in is open in the browser ${browser}: finish or cancel it first`, 409);
  const entry = entryOf(b, service);
  const list = [...new Set(entry ? [...entry.sites, new URL(entry.start).hostname, new URL(entry.check).hostname] : [service])];
  const lease = await holderOf(browser).use("agentnet");
  try {
    const { targetId } = await lease.cdp.send("Target.createTarget", { url: "about:blank", background: true }) as { targetId: string };
    try {
      const { sessionId } = await lease.cdp.send("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
      // every cookie of the browser once: a site may be a pattern (`*.x.test`), and a pattern is no address to ask for
      const { cookies } = await lease.cdp.send("Storage.getCookies", {}) as { cookies: { name: string; domain: string; path: string }[] };
      const mine = cookies.filter((c) => cookieOf(list, c.domain));
      for (const c of mine) await lease.cdp.send("Network.deleteCookies", { name: c.name, domain: c.domain, path: c.path }, sessionId);
      const origins = new Set([...list.filter((h) => !h.startsWith("*.")), ...mine.map((c) => c.domain.replace(/^\./, "")).filter((d) => hostIn(list, d))]);
      for (const h of origins) await lease.cdp.send("Storage.clearDataForOrigin", { origin: `https://${h}`, storageTypes: "local_storage,indexeddb,cache_storage,service_workers" }).catch(() => {});
    } finally { await lease.cdp.send("Target.closeTarget", { targetId }).catch(() => {}); }
  } finally { lease.release(); }
  const now = mustBrowser(browser), { [service]: _s, ...services } = now.services ?? {}, { [service]: _a, ...addresses } = now.addresses ?? {};
  logEvent("info", "browser service signed out", { browser, service });
  return updateBrowser(browser, { services, addresses });
}

// ---- a lost sign-in -----------------------------------------------------------------------------------------------------------

const rechecks = new Map<string, Promise<ServiceSignIn["state"] | null>>();
/** A tab of this browser is at `url`. When that is where a service's check page ends with no sign-in, or its first sign-in page, open the
 *  check page again: `needs-sign-in` when it ends there now. The agents' address calls this; it answers the services it checked, or null. */
export async function noticeAddress(browser: string, url: string): Promise<Record<string, ServiceSignIn["state"]> | null> {
  const b = getBrowser(browser);
  if (!b?.services || !isWeb(url) || open?.view.browser === browser) return null;
  const k = key(url), out: Record<string, ServiceSignIn["state"]> = {};
  for (const [service, s] of Object.entries(b.services)) {
    const entry = entryOf(b, service);
    if (!entry || !s.signedOutAt || (k !== s.signedOutAt && k !== key(entry.start))) continue;
    const id = `${browser} ${service}`;
    let p = rechecks.get(id);
    if (!p) { p = recheck(browser, service, entry, s.signedOutAt).finally(() => rechecks.delete(id)); rechecks.set(id, p); }
    const state = await p;
    if (state) out[service] = state;
  }
  return Object.keys(out).length ? out : null;
}
async function recheck(browser: string, service: string, entry: BrowserEntry, signedOutAt: string): Promise<ServiceSignIn["state"] | null> {
  let at: string;
  try { at = await ownEnd(browser, entry.check); } catch (e) { // also a page that did not load: no new truth
    logEvent("info", "browser sign-in not checked", { browser, service, error: (e as Error).name }); return null; }
  const state = key(at) === signedOutAt ? "needs-sign-in" : "signed-in";
  const was = getBrowser(browser)?.services?.[service]?.state;
  setService(browser, service, { state, reason: state === "needs-sign-in" ? `${labelOf(service)} signed this browser out. Sign in again` : null, signedOutAt });
  if (was !== state) logEvent("info", "browser sign-in state", { browser, service, state, was: was ?? null });
  return state;
}
