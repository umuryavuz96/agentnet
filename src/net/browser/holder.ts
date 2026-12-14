// The life of one browser: an agent's use wakes it, it sleeps after a time with no agent, and it quits by its process id. The end of
// agentnet ends it with no code here: the control pipe breaks and Chrome ends itself, also when agentnet is killed (chrome.test.ts).
import { logEvent } from "../../core/logger";
import { chromeLauncher } from "./chrome";
import { nativeSignIn } from "./nativeSignin";
import { admit, roomChanged, setPool } from "./room";
import { ensureFolders, getBrowser, mustBrowser, profileDir, updateBrowser } from "./store";
import { BrowserError, type BrowserState, type BrowserView, type Cdp, type Launched, type Launcher, type LaunchOptions, type Lease } from "./types";

/** A browser with no agent sleeps after this time (design.md section 3). */
export const SLEEP_AFTER_MS = 10 * 60_000;
let launcher: Launcher = chromeLauncher, sleepAfterMs = SLEEP_AFTER_MS;
/** Tests, and job 7's closed box, give another launcher; tests a shorter sleep. */
export function configureBrowsers(o: { launcher?: Launcher; sleepAfterMs?: number }): void {
  if (o.launcher) launcher = o.launcher;
  if (o.sleepAfterMs !== undefined) sleepAfterMs = o.sleepAfterMs;
}
const argFns = new Set<(browser: string) => string[]>();
/** More switches for every start of every browser: job 2's way out adds its proxy here. Returns the function that removes them. */
export function startArgs(fn: (browser: string) => string[]): () => void { argFns.add(fn); return () => { argFns.delete(fn); }; }
const kinds = new Map<string, Launcher>();
/** A kind of browser with its own launcher (box.ts: "box"). A browser of that kind always starts with it, whatever `configureBrowsers` says. */
export function kindLauncher(kind: string, l: Launcher): void { kinds.set(kind, l); }
const launcherOf = (browser?: string): Launcher => (browser && kinds.get(getBrowser(browser)?.kind ?? "")) || launcher;
/** The system that this browser's Chrome runs on: the owner's keys follow it (watch.ts keyParams: Cmd or Control, the Mac editing commands). */
export const chromePlatform = (browser: string): NodeJS.Platform => launcherOf(browser).platform ?? process.platform;
/** A Chrome with the launcher of now, outside any holder: the check pages of the sign-in (signin.ts), with the launcher of `browser`'s kind. */
export const startChrome = (o: LaunchOptions, browser?: string): Promise<Launched> => launcherOf(browser).start(o);

/** Native Chrome on a folder outside any holder, whatever kind the record has: the staging folder of a re-sign-in (signin.ts). It opens a
 *  hidden page with a picture and input (nativeSignin.ts). The record's own browser stays as it is. */
export const startNative = (o: LaunchOptions): Promise<Launched> => launcher.start(o);
export async function stagingWindow(profile: string, url: string): Promise<Launched> {
  const run = await launcher.start({ profile, control: true, args: [], open: true });
  try { return await nativeSignIn(run, url, (launcher.platform ?? process.platform) === "darwin"); } catch (e) { await run.quit().catch(() => {}); throw e; }
}

let useTick = 0;
class Holder {
  private state: BrowserState = "asleep";
  private run: Launched | null = null;
  private starting: Promise<Cdp> | null = null;
  private stopping: Promise<void> | null = null;
  private users = new Map<symbol, string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sleepsAt: number | null = null;
  /** A start waits for room: this browser holds no memory yet (room.ts). */
  private admitting = false;
  /** Order of the last use: the browser with the smallest one has been idle longest (room.ts sleeps it first). */
  private usedAt = 0;
  /** set while the owner signs in (signin.ts): wake and use wait for `done` */
  private signIn: { done: Promise<void>; over: () => void } | null = null;
  constructor(readonly name: string) {}

  view(): BrowserView { return { ...mustBrowser(this.name), state: this.state, agents: [...new Set(this.users.values())].sort(), sleepsAt: this.sleepsAt }; }
  pid(): number | null { return this.run?.pid ?? null; }
  live(): boolean { return this.state !== "asleep"; }
  signingIn(): boolean { return !!this.signIn; }
  /** Awake with no agent and no sign-in: it may sleep now and lose nothing. */
  idleAwake(): boolean { return this.state === "awake" && !this.users.size && !this.signIn; }
  /** It holds memory: running, starting with room, or a sign-in's Chrome. */
  holdsMemory(): boolean { return this.live() && !this.admitting; }
  agents(): string[] { return [...this.users.values(), ...(this.signIn ? ["a sign-in"] : [])]; }
  lastUsed(): number { return this.usedAt; }
  admitted(): void { this.admitting = false; }

  /** Start the browser if it sleeps; one start at a time. With no agent it sleeps again after the time. While the owner signs in, it
   *  waits until the sign-in has ended. */
  async wake(): Promise<Cdp> {
    for (;;) { // after each wait the other can have begun: a sign-in during a quit, a quit at the end of a sign-in
      if (this.signIn) await this.signIn.done;
      else if (this.stopping) await this.stopping;
      else break;
    }
    if (this.run?.cdp && this.state === "awake") { this.idle(); return this.run.cdp; }
    return this.starting ??= this.up().finally(() => { this.starting = null; });
  }
  private async up(): Promise<Cdp> {
    mustBrowser(this.name); ensureFolders(this.name);
    this.state = "starting"; this.admitting = true;
    let r: Launched;
    try { await admit(this.name); } catch (e) { this.admitting = false; this.state = "asleep"; throw e; }
    try { r = await launcherOf(this.name).start({ profile: profileDir(this.name), control: true, args: [...argFns].flatMap((f) => f(this.name)) }); } catch (e) { this.state = "asleep"; roomChanged(); throw e; }
    if (!r.cdp) { await r.quit(); this.state = "asleep"; roomChanged(); throw new BrowserError("the browser started with no control line", 502); }
    this.run = r; this.state = "awake"; this.usedAt = ++useTick;
    void r.exited.then(() => { // ended by itself: a crash, or the user closed it
      if (this.run !== r) return;
      this.run = null; this.state = "asleep"; this.users.clear(); this.idle(); roomChanged();
      logEvent("warn", "browser ended by itself", { name: this.name, pid: r.pid });
    });
    this.idle();
    logEvent("info", "browser awake", { name: this.name, pid: r.pid });
    try { updateBrowser(this.name, { lastWake: Date.now() }); } catch (e) { logEvent("warn", "browser.json not written", { name: this.name, error: (e as Error).name }); } // after the handler and the timer: a failed write changes no state
    return r.cdp;
  }

  /** An agent uses the browser until it releases the lease. `ended` (in the lease) tells job 2 when this run of the browser ends. */
  async use(agent: string): Promise<Lease> {
    const key = Symbol(agent);
    this.users.set(key, agent); this.usedAt = ++useTick; this.idle();
    let cdp: Cdp;
    try { cdp = await this.wake(); } catch (e) { this.users.delete(key); this.idle(); throw e; }
    this.users.set(key, agent); this.idle(); // a sign-in meanwhile ended the old run and its users
    const ended = this.run?.exited ?? Promise.resolve();
    return { agent, cdp, ended, release: () => { if (this.users.delete(key)) { this.usedAt = ++useTick; this.idle(); roomChanged(); } } };
  }

  /** Quit now, by the process id. Agents that use it lose their line (job 2 closes their connections on `ended`). */
  async sleep(): Promise<void> {
    if (this.starting) await this.starting.catch(() => {});
    this.clearTimer();
    const r = this.run;
    if (!r) return this.stopping ?? undefined;
    return this.stopping ??= (async () => {
      this.state = "stopping"; this.run = null; this.users.clear();
      try { await r.quit(); } finally { this.state = "asleep"; this.stopping = null; logEvent("info", "browser asleep", { name: this.name }); roomChanged(); }
    })();
  }

  /** The sign-in page (signin.ts): the browser quits, so each agent's lease ends, and a Chrome opens on the same folder with `args`
   *  (its first page last): a hidden page with a picture and input (nativeSignin.ts), or a box's own screen. Until `signInOver`, the state is `sign-in` and wake and use wait. */
  async openWindow(args: string[]): Promise<Launched> {
    if (this.signIn) throw new BrowserError(`a sign-in is open in ${this.name} already`, 409);
    let over = () => {}; const done = new Promise<void>((r) => { over = r; });
    this.signIn = { done, over };
    try {
      await this.sleep();
      mustBrowser(this.name); ensureFolders(this.name);
      this.state = "sign-in";
      const l = launcherOf(this.name);
      if (l.ownScreen) return await l.start({ profile: profileDir(this.name), control: false, args, open: true });
      // Native Chrome: the control pipe and a hidden page, the picture by screenshots (nativeSignin.ts). The one place that differs by method.
      const run = await l.start({ profile: profileDir(this.name), control: true, args: [], open: true });
      try { return await nativeSignIn(run, args.at(-1)!, chromePlatform(this.name) === "darwin"); } catch (e) { await run.quit().catch(() => {}); throw e; }
    } catch (e) { this.signInOver(); throw e; }
  }
  /** The window has ended: the agents may wake the browser again. */
  signInOver(): void {
    const s = this.signIn; if (!s) return;
    this.signIn = null;
    if (this.state === "sign-in") this.state = "asleep";
    s.over();
  }

  /** With no agent and awake: sleep after the time. Otherwise no timer. */
  private idle() {
    this.clearTimer();
    if (this.users.size || this.state !== "awake") return;
    this.sleepsAt = Date.now() + sleepAfterMs;
    this.timer = setTimeout(() => { this.timer = null; if (!this.users.size) void this.sleep().catch((e) => logEvent("warn", "browser sleep failed", { name: this.name, error: (e as Error).name })); }, sleepAfterMs);
    (this.timer as { unref?: () => void }).unref?.();
  }
  private clearTimer() { if (this.timer) clearTimeout(this.timer); this.timer = null; this.sleepsAt = null; }
}
export type { Holder };

const holders = new Map<string, Holder>();
/** The holder of a browser that has a folder. 404 for an unknown name. */
export function holderOf(name: string): Holder {
  mustBrowser(name);
  let h = holders.get(name);
  if (!h) holders.set(name, (h = new Holder(name)));
  return h;
}
/** Room for another start: each awake browser (of `kind`, or any with null) with no agent and no sign-in sleeps now, except `keep`. Their names. */
export async function sleepIdle(kind: string | null, keep: string): Promise<string[]> {
  const idle = [...holders.values()].filter((h) => h.name !== keep && (kind === null || getBrowser(h.name)?.kind === kind) && h.idleAwake());
  await Promise.all(idle.map((h) => h.sleep()));
  return idle.map((h) => h.name);
}
setPool({
  awake: () => [...holders.values()].filter((h) => h.holdsMemory()).map((h) => h.name),
  users: () => [...holders.values()].flatMap((h) => (h.holdsMemory() ? h.agents() : [])),
  async sleepLongestIdle(keep) {
    const h = [...holders.values()].filter((x) => x.name !== keep && x.idleAwake()).sort((a, b) => a.lastUsed() - b.lastUsed())[0];
    if (!h) return null;
    await h.sleep(); return h.name;
  },
  admitted: (name) => holders.get(name)?.admitted(),
});
/** The names of the browsers that run now. */
export const liveBrowsers = (): string[] => [...holders.values()].filter((h) => h.live()).map((h) => h.name);
/** Quit one browser and forget it: before its folder is removed. */
export async function forgetBrowser(name: string): Promise<void> { const h = holders.get(name); if (!h) return; await h.sleep(); holders.delete(name); }
/** Quit every browser, each by its process id. Tests call it; the server has no stop path, and its end breaks the pipe instead. */
export async function endBrowsers(): Promise<void> { await Promise.all([...holders.values()].map((h) => h.sleep().catch(() => {}))); }
