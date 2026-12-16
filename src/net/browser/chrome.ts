// How a browser starts on this computer: Chrome in its own folder, controlled through a pipe. Only the owner's sign-in window uses a local port
// (SIGNIN_PORT_SWITCH), because with the pipe a sign-in page sees navigator.webdriver true. It is the one part that the closed box (job 7) replaces: types.ts `Launcher`.
// No disguise: no switch here changes the automation mark or the browser's name.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readlinkSync, realpathSync, rmSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { logEvent } from "../../core/logger";
import { browsersDir } from "./store";
import { BrowserError, CdpError, type Cdp, type CdpMessage, type Launched, type Launcher } from "./types";

const MAC = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const LINUX = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"];
/** The Chrome program: AGENTNET_CHROME, else the usual place on this system. null when there is none. */
export function findChrome(): string | null {
  const own = process.env.AGENTNET_CHROME;
  if (own) return existsSync(own) ? own : null;
  if (process.platform === "darwin") return existsSync(MAC) ? MAC : null;
  for (const n of LINUX) { const p = Bun.which(n); if (p) return p; }
  return null;
}

/** Chrome DevTools Protocol over the pipe: one JSON message per NUL byte. */
export function pipeCdp(write: Writable, read: Readable): Cdp & { closed: Promise<void> } {
  let id = 0, buf = Buffer.alloc(0), open = true;
  const wait = new Map<number, [(r: Record<string, unknown>) => void, (e: Error) => void, string]>(), subs = new Set<(m: CdpMessage) => void>();
  read.on("data", (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    for (let i; (i = buf.indexOf(0)) >= 0;) {
      let m: CdpMessage; try { m = JSON.parse(buf.subarray(0, i).toString()); } catch { m = {}; }
      buf = buf.subarray(i + 1);
      const w = m.id !== undefined && wait.get(m.id);
      if (w) { wait.delete(m.id!); if (m.error) w[1](new CdpError(w[2], m.error)); else w[0](m.result ?? {}); }
      else for (const f of subs) try { f(m); } catch { /* one listener never stops the others */ }
    }
  });
  const closed = new Promise<void>((r) => { const end = () => { if (!open) return; open = false; for (const [, no, method] of wait.values()) no(new Error(`${method}: the browser has ended`)); wait.clear(); r(); }; read.on("close", end); read.on("error", end); write.on("error", end); });
  return {
    closed,
    send: (method, params = {}, sessionId) => new Promise((ok, no) => {
      if (!open) return no(new Error(`${method}: the browser has ended`));
      const n = ++id; wait.set(n, [ok, no, method]);
      write.write(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0");
    }),
    on: (f) => { subs.add(f); return () => { subs.delete(f); }; },
  };
}

/** Chrome DevTools Protocol over a websocket (the sign-in window's line, see `SIGNIN_PORT_SWITCH`). */
export function socketCdp(url: string): Promise<Cdp & { closed: Promise<void> }> {
  return new Promise((up, down) => {
    const ws = new WebSocket(url);
    let id = 0, open = false;
    const wait = new Map<number, [(r: Record<string, unknown>) => void, (e: Error) => void, string]>(), subs = new Set<(m: CdpMessage) => void>();
    let end = () => {}; const closed = new Promise<void>((r) => { end = r; });
    const stop = () => { open = false; for (const [, no, method] of wait.values()) no(new Error(`${method}: the browser has ended`)); wait.clear(); end(); };
    ws.onmessage = (e) => {
      let m: CdpMessage; try { m = JSON.parse(String(e.data)); } catch { m = {}; }
      const w = m.id !== undefined && wait.get(m.id);
      if (w) { wait.delete(m.id!); if (m.error) w[1](new CdpError(w[2], m.error)); else w[0](m.result ?? {}); }
      else for (const f of subs) try { f(m); } catch { /* one listener never stops the others */ }
    };
    ws.onclose = () => { if (open) stop(); else { end(); down(new Error("the control port closed before it opened")); } };
    ws.onerror = () => { if (!open) down(new Error("the control port did not open")); };
    ws.onopen = () => {
      open = true;
      up({ closed, send: (method, params = {}, sessionId) => new Promise((ok, no) => {
        if (!open) return no(new Error(`${method}: the browser has ended`));
        const n = ++id; wait.set(n, [ok, no, method]);
        ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
      }), on: (f) => { subs.add(f); return () => { subs.delete(f); }; } });
    };
  });
}
/** The sign-in window's switch: a free port on 127.0.0.1 that agentnet picks. With `--remote-debugging-pipe`, and also with port 0 (Chrome 159,
 *  measured G1152), Chrome sets navigator.webdriver to true and a sign-in page refuses Next; with a named port it is false. No other switch
 *  changes the mark. */
export const SIGNIN_PORT_SWITCH = "--remote-debugging-port=";
export function freePort(): number { const s = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const n = s.port; s.stop(true); return n; }
/** The websocket address of Chrome's browser line, asked of its port until it answers (a named port writes no DevToolsActivePort file). */
async function portAddress(port: number, exited: Promise<void>, ms: number): Promise<string> {
  let gone = false; void exited.then(() => { gone = true; });
  for (const end = Date.now() + ms; !gone && Date.now() < end; await Bun.sleep(50)) {
    try { const v = (await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) })).json()) as { webSocketDebuggerUrl?: string }; if (v.webSocketDebuggerUrl) return v.webSocketDebuggerUrl; } catch { /* not open yet */ }
  }
  throw new Error(gone ? "ended at once" : "its port did not open");
}

/** Only a `profile` (or a re-sign-in's `profile.next`) folder in agentnet's browsers: never the user's own Chrome folder, never one that a link moves out. */
function checkProfile(profile: string) {
  const real = (p: string) => { try { return realpathSync(p); } catch { return ""; } };
  const at = real(profile), base = real(browsersDir());
  if (!at || !base || dirname(dirname(at)) !== base || !["profile", "profile.next"].includes(basename(at))) throw new BrowserError(`refusing a browser folder outside ${browsersDir()}: ${profile}`, 422);
}
/** HELD_MS bounds only the wait for an old Chrome that never ends; the wait itself ends when the process is gone. An old Chrome whose
 *  agentnet ended ends by itself: in under 0.1 s, but in 10.3 s on a computer at load 140 (6 of 6 tries). The bound was 5 s, and a start
 *  after a restart on a busy computer then failed: "Chrome did not answer on its control line: ended at once". */
const HELD_MS = 30_000;
/** QUIT_MS bounds only the wait for a Chrome that does not end after the quit request: then it is ended hard, which can lose the newest
 *  cookies. A Chrome on a busy computer (load 60) took up to 7.8 s with the control line (31 quits) and up to 15.3 s as a window (17 quits)
 *  to end by itself. The bound was 10 s, and such a Chrome was ended hard 0.3 s before its own end (10.3 s at load 140). */
export const QUIT_MS = 30_000;
/** Chrome's lock in its folder names the host and process that holds it: `<host>-<pid>`. After a restart of agentnet the old Chrome can
 *  still end for a while; a new one on the same folder would then hand its start to the old one and end at once. So wait until that
 *  process is gone, up to `ms`, and never end it. After the time the start goes on: Chrome clears a lock that a dead process left. */
export async function waitForFolder(profile: string, ms: number): Promise<void> {
  let target = ""; try { target = readlinkSync(join(profile, "SingletonLock")); } catch { return; }
  const i = target.lastIndexOf("-"), pid = Number(target.slice(i + 1));
  if (target.slice(0, i) !== hostname() || !Number.isInteger(pid) || pid <= 0 || pid === process.pid) return;
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (const end = Date.now() + ms; alive() && Date.now() < end;) await Bun.sleep(50);
  if (alive()) logEvent("warn", "browser folder still held by another process", { pid });
}
/** macOS: the app's own quit request to this one process id; Chrome writes its files first. macOS drops the request while it does not
 *  know the new Chrome as an app yet (a quit right after the start: 4 of 4 tries ended hard), so it goes again each second until the
 *  process is gone, up to `ms`. Elsewhere SIGINT once, which keeps a sign-in too: a second SIGINT would end Chrome hard. */
async function askToQuit(pid: number, exited: Promise<void>, ms: number) {
  if (process.platform !== "darwin") { try { process.kill(pid, "SIGINT"); } catch { /* ended already */ } return; }
  let gone = false; void exited.then(() => { gone = true; });
  for (const end = Date.now() + ms; !gone && Date.now() < end;) {
    const p = Bun.spawn(["/usr/bin/osascript", "-l", "JavaScript", "-e", `ObjC.import('AppKit'); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid}).terminate`], { stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 5000 });
    await p.exited;
    await Promise.race([exited, Bun.sleep(1000)]);
  }
}

/** Chrome keeps the tabs of its last windows in the folders of the profile that start with this (Sessions, Sessions_Encrypted). The
 *  cookies are elsewhere: --restore-last-session keeps those with no end date (findings.md 5), and it brings the old tabs back too. */
export const SAVED_TABS = "Default/Sessions";
/** The control line's switches beside the pipe: no window of the last session opens, and a hidden page still runs. */
export const NO_WINDOW = "--no-startup-window";
export const CONTROL_SWITCHES = [NO_WINDOW, "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"];
/** A window shows only the pages it is given: the tabs of earlier windows go, the cookies stay. */
export function forgetTabs(profile: string): void {
  const dir = join(profile, dirname(SAVED_TABS)), start = basename(SAVED_TABS);
  let names: string[] = []; try { names = readdirSync(dir); } catch { return; } // a new profile
  for (const f of names) if (f.startsWith(start)) rmSync(join(dir, f), { recursive: true, force: true });
}

/** The switch for a profile that is thrown away: Chrome keeps its cookie key in memory and never asks the login keychain (no prompt).
 *  A saved login (an account) never gets it: its cookies stay readable after a restart. */
export const MOCK_KEYCHAIN = "--use-mock-keychain";

/** A saved login (an account) keeps its cookie key in the login keychain. Where that keychain cannot be reached (a service with no login
 *  session: "keychain not found"), Chrome would ask for a password on a screen. So the start fails first, with one plain sentence.
 *  `security show-keychain-info` reads the settings only: it never prompts. Only macOS has the keychain. `run` is a stand-in for tests. */
export function keychainReachable(run: (cmd: string[]) => number = (cmd) => Bun.spawnSync(cmd, { stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 5000 }).exitCode ?? 1): boolean {
  if (process.platform !== "darwin") return true;
  return run(["/usr/bin/security", "show-keychain-info", join(homedir(), "Library", "Keychains", "login.keychain-db")]) === 0;
}
/** The check that a start makes: tests replace `reachable` so no test reads the host keychain. */
export const keychain = { reachable: (): boolean => keychainReachable() };
export const KEYCHAIN_SAID = "the login keychain of this computer is not reachable from agentnet: start agentnet in the owner's login session, then try again";

export const chromeLauncher: Launcher = {
  async start({ profile, control, args, throwaway, window, port }) {
    checkProfile(profile);
    const bin = findChrome();
    if (!bin) throw new BrowserError("no Chrome found on this computer: install Chrome or Chromium, or set AGENTNET_CHROME to its program", 501);
    const mock = throwaway || process.env.AGENTNET_MOCK_KEYCHAIN === "1";
    if (!mock && !keychain.reachable()) throw new BrowserError(KEYCHAIN_SAID, 503);
    await waitForFolder(profile, HELD_MS);
    if (!control) forgetTabs(profile);
    const debugPort = port ? freePort() : 0;
    const p = spawn(bin, [`--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
      ...(mock ? [MOCK_KEYCHAIN] : []),
      ...(control ? [port ? `${SIGNIN_PORT_SWITCH}${debugPort}` : "--remote-debugging-pipe", ...CONTROL_SWITCHES.filter((a) => window !== true || a !== NO_WINDOW)] : []),
      "--restore-last-session", // keeps the cookies that have no end date (findings.md 5)
      ...args], { stdio: ["ignore", "ignore", "ignore", ...(control && !port ? ["pipe", "pipe"] as const : [])] });
    p.on("error", (e) => logEvent("warn", "browser process error", { pid: p.pid ?? null, error: e.name })); // first: an "error" with no listener ends the server
    if (!p.pid) throw new BrowserError("Chrome did not start: AGENTNET_CHROME or the usual place holds no program that runs", 502);
    const pid = p.pid, exited = new Promise<void>((r) => p.once("exit", () => r()));
    let cdp: Cdp | null = null;
    if (control && port) {
      try { cdp = await Promise.race([portAddress(debugPort, exited, HELD_MS).then(socketCdp), exited.then(() => { throw new Error(`ended at once (exit code ${p.exitCode}, signal ${p.signalCode})`); })]); }
      catch (e) { try { p.kill("SIGKILL"); } catch { /* gone */ } throw new BrowserError(`Chrome did not answer on its control port: ${(e as Error).message}`, 502); }
    } else if (control) cdp = pipeCdp(p.stdio[3] as Writable, p.stdio[4] as Readable);
    if (cdp) {
      // The first answer proves the line works; a Chrome that ends first (a held folder, a bad switch) is an error, not a hang.
      const first = cdp.send("Browser.getVersion");
      try { await Promise.race([first, exited.then(() => { throw new Error(`ended at once (exit code ${p.exitCode}, signal ${p.signalCode})`); })]); } catch (e) { try { p.kill("SIGKILL"); } catch { /* gone */ } throw new BrowserError(`Chrome did not answer on its control line: ${(e as Error).message}`, 502); }
    }
    let quitting: Promise<void> | null = null;
    const quit = () => quitting ??= (async () => {
      const gone = () => p.exitCode !== null || p.signalCode !== null;
      if (gone()) return;
      if (cdp) await Promise.race([cdp.send("Browser.close").catch(() => {}), Bun.sleep(QUIT_MS)]);
      else void askToQuit(pid, exited, QUIT_MS);
      if (await Promise.race([exited.then(() => true), Bun.sleep(QUIT_MS).then(() => false)])) return;
      logEvent("warn", "browser did not quit in time, ended hard", { pid }); // the last resort; it can lose the newest cookies
      try { process.kill(pid, "SIGKILL"); } catch { /* ended meanwhile */ }
      await exited;
    })();
    return { pid, cdp, exited, quit } satisfies Launched;
  },
};
