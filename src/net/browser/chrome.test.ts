// AGENT-1113 job 1 with a real Chrome and a made-up site (shop.test, on a local port): the sign-in stays after sleep, after a restart of
// agentnet and after a crash of agentnet; no open port; the folder stays 0700; Chrome ends by its process id. Skipped with no Chrome, and on
// Linux with no screen: this Chrome has a window, and it ends at once there.
import { afterAll, expect, spyOn, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import { join } from "node:path";
import type { Cdp } from "./types";

const { ROOT } = await import("../../core/config");
const s = await import("./store");
const h = await import("./holder");
import { realChrome } from "../../../test/real-chrome";
const { chromeLauncher, waitForFolder } = await import("./chrome");
const { BrowserError } = await import("./types");

/** shop.test: /login?hand=1 signs in by itself (the stand-in for the owner's hand); /account knows the sign-in by its cookie. */
function site() {
  const sess = new Set<string>(), hits: { path: string; signedIn: boolean; plain: boolean }[] = [];
  const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(q) {
    const u = new URL(q.url), sid = /(?:^|; )sid=([a-f0-9]+)/.exec(q.headers.get("cookie") ?? "")?.[1], signedIn = !!sid && sess.has(sid);
    hits.push({ path: u.pathname + u.search, signedIn, plain: /(?:^|; )plain=1(?:;|$)/.test(q.headers.get("cookie") ?? "") });
    if (u.pathname === "/plain") return new Response(`<!doctype html><title>plain</title>`, { headers: { "content-type": "text/html", "set-cookie": "plain=1; Path=/" } }); // no end date
    const html = (b: string) => new Response(`<!doctype html><title>shop</title>${b}`, { headers: { "content-type": "text/html" } });
    if (u.pathname === "/login" && q.method === "POST") {
      const id = crypto.getRandomValues(new Uint8Array(8)).reduce((a, x) => a + x.toString(16).padStart(2, "0"), ""); sess.add(id);
      return new Response(null, { status: 302, headers: { location: "/account", "set-cookie": `sid=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400` } });
    }
    if (u.pathname === "/login") return html(`<form method=post><button>Sign in</button></form>${u.searchParams.get("hand") ? "<script>setTimeout(()=>document.forms[0].submit(),300)</script>" : ""}`);
    if (!signedIn) return new Response(null, { status: 302, headers: { location: "/login" } });
    return html("<h1>Signed in as tester</h1>");
  } });
  return { port: srv.port, hits, signOutAll: () => sess.clear(), stop: () => srv.stop(true) };
}

const chrome = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY ? null : realChrome();
const w = site(), RULES = `--host-resolver-rules=MAP *.test 127.0.0.1:${w.port}`;
const until = async (ok: () => boolean, ms: number, what: string) => { const t = Date.now(); while (!ok()) { if (Date.now() - t > ms) throw new Error(`no ${what} in ${ms} ms`); await Bun.sleep(50); } };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
let n = 0;
/** Opens a page in a tab of its own and waits until the site has seen it. */
async function visit(cdp: Cdp, path: string) {
  const mark = `${path}${path.includes("?") ? "&" : "?"}n=${++n}`, from = w.hits.length;
  const { targetId } = await cdp.send("Target.createTarget", { url: `http://shop.test${mark}`, background: true });
  await until(() => w.hits.slice(from).some((x) => x.path === mark), 10_000, `visit of ${mark}`);
  return { targetId, hit: w.hits.slice(from).find((x) => x.path === mark)! };
}
async function signIn(cdp: Cdp) {
  const from = w.hits.length;
  const { targetId } = await visit(cdp, "/login?hand=1");
  await until(() => w.hits.slice(from).some((x) => x.path === "/account" && x.signedIn), 10_000, "sign-in");
  await cdp.send("Target.closeTarget", { targetId });
}
async function signedIn(cdp: Cdp) { const { targetId, hit } = await visit(cdp, "/account"); await cdp.send("Target.closeTarget", { targetId }); return hit.signedIn; }
/** The process and all its children. */
function tree(pid: number): number[] {
  const all = Bun.spawnSync(["ps", "-A", "-o", "pid=,ppid="]).stdout.toString().trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
  const ids = new Set([pid]); for (let k = 0; k !== ids.size;) { k = ids.size; for (const [p, pp] of all) if (ids.has(pp)) ids.add(p); }
  return [...ids];
}
const started: number[] = [];
let offRules = () => {}; // also after a failed test: the switches would reach the next test file
afterAll(async () => { offRules(); await h.endBrowsers(); for (const p of started) if (alive(p)) process.kill(p, "SIGKILL"); w.stop(); });

test("a launcher never starts in a folder outside agentnet's browsers, such as the user's own Chrome folder", async () => {
  for (const profile of [join(homedir(), "Library", "Application Support", "Google", "Chrome"), join(ROOT, "connections"), join(ROOT, "browsers", "..", "x"), "/tmp"]) {
    await expect(chromeLauncher.start({ profile, control: true, args: [] })).rejects.toThrow("outside");
  }
});

test("a Chrome program that cannot start is a 502, and the server lives", async () => {
  if (!s.getBrowser("bad")) s.addBrowser({ name: "bad" });
  const dir = mkdtempSync(join(tmpdir(), "an-chrome-bad-")), file = join(dir, "chrome");
  writeFileSync(file, "not a program", { mode: 0o644 }); // no execute right
  const was = process.env.AGENTNET_CHROME;
  try {
    for (const bin of [file, dir]) {
      process.env.AGENTNET_CHROME = bin;
      const e = await chromeLauncher.start({ profile: s.profileDir("bad"), control: true, args: [] }).catch((x) => x);
      expect(e).toBeInstanceOf(BrowserError);
      expect(e.status).toBe(502);
    }
  } finally { if (was === undefined) delete process.env.AGENTNET_CHROME; else process.env.AGENTNET_CHROME = was; }
  await Bun.sleep(50); // an "error" event with no listener would end this process here
});

test("a start waits while an old Chrome still holds the folder, and never ends it", async () => {
  if (!s.getBrowser("held")) s.addBrowser({ name: "held" });
  const old = Bun.spawn(["sleep", "30"]), lock = join(s.profileDir("held"), "SingletonLock");
  symlinkSync(`${hostname()}-${old.pid}`, lock);
  setTimeout(() => old.kill("SIGINT"), 400);
  const t = Date.now(); await waitForFolder(s.profileDir("held"), 5000);
  expect(Date.now() - t).toBeGreaterThanOrEqual(350); // it waited for the old one
  expect(old.signalCode).toBe("SIGINT"); // ended by this test, not by the wait
  // a lock of a process that never ends: the wait gives up after its time and leaves the process alone
  const stay = Bun.spawn(["sleep", "30"]); rmSync(lock); symlinkSync(`${hostname()}-${stay.pid}`, lock);
  await waitForFolder(s.profileDir("held"), 300);
  expect(alive(stay.pid)).toBe(true);
  stay.kill("SIGKILL"); rmSync(lock);
});

test("the quit goes to one process id, never to a name", () => {
  const src = readFileSync(join(import.meta.dir, "chrome.ts"), "utf8");
  expect(src).not.toMatch(/killall|pkill|tell application|--remote-debugging-port/);
  expect(src).toContain("runningApplicationWithProcessIdentifier");
});

test.skipIf(!chrome)("signed in after sleep, a restart and a crash of agentnet; no open port; folder 0700", async () => {
  await h.endBrowsers(); rmSync(s.browsersDir(), { recursive: true, force: true }); // another test file can run before this one in the same home
  h.configureBrowsers({ launcher: chromeLauncher, sleepAfterMs: 1500 });
  offRules = h.startArgs(() => [RULES]);
  s.addBrowser({ name: "main" });
  const b = h.holderOf("main"), profile = join(s.browsersDir(), "main", "profile");

  // 1. Start through a pipe and sign in.
  const lease = await b.use("agent-a");
  const pid = b.pid()!; started.push(pid);
  await signIn(lease.cdp);
  const args = Bun.spawnSync(["ps", "-o", "args=", "-p", String(pid)]).stdout.toString();
  expect(args).toContain("--remote-debugging-pipe");
  expect(args).toContain(`--user-data-dir=${profile}`);
  expect(args).not.toContain("--remote-debugging-port");
  // No process of this Chrome listens on a port (lsof: one line per listening socket).
  const listen = Bun.spawnSync(["lsof", "-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-p", tree(pid).join(",")]).stdout.toString().trim();
  expect(listen).toBe("");
  expect([statSync(join(s.browsersDir(), "main")).mode & 0o777, statSync(profile).mode & 0o777, statSync(join(s.browsersDir(), "main", "browser.json")).mode & 0o777]).toEqual([0o700, 0o700, 0o600]);

  // 2. No agent: it sleeps by itself and the process is gone. The next agent wakes it, signed in.
  lease.release();
  await until(() => b.view().state === "asleep", 15_000, "sleep");
  expect(alive(pid)).toBe(false);
  const t0 = Date.now(), lease2 = await b.use("agent-b"), wakeMs = Date.now() - t0;
  started.push(b.pid()!);
  expect(await signedIn(lease2.cdp)).toBe(true);
  console.log(`wake to a running browser: ${wakeMs} ms`);
  expect(wakeMs).toBeLessThan(5000);

  // 3. agentnet stops: every browser ends; the next start is signed in.
  const pid2 = b.pid()!;
  await h.endBrowsers();
  expect(alive(pid2)).toBe(false);
  const lease3 = await b.use("agent-c"); started.push(b.pid()!);
  expect(await signedIn(lease3.cdp)).toBe(true);
  await h.endBrowsers();

  // 4. agentnet ends with no goodbye (SIGKILL) or is stopped (SIGTERM), 1 s after a fresh sign-in: Chrome ends with it, and a
  //    start at once after it is signed in.
  for (const signal of ["SIGKILL", "SIGTERM"] as const) {
    w.signOutAll();
    const from = w.hits.length;
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "crash.fixture.ts"), RULES], { env: { ...process.env, AGENTNET_HOME: ROOT }, stdout: "pipe", stderr: "inherit" });
    const out = child.stdout.getReader(), line = new TextDecoder().decode((await out.read()).value);
    const cpid = Number(line.trim()); started.push(cpid);
    expect(cpid).toBeGreaterThan(0);
    await until(() => w.hits.slice(from).some((x) => x.path === "/account" && x.signedIn), 15_000, `sign-in in the child (${signal})`);
    await Bun.sleep(1000);
    child.kill(signal); await child.exited;
    const lease4 = await b.use("agent-d"); started.push(b.pid()!); // at once, as after a deploy: the old Chrome can still hold the folder
    expect(alive(cpid)).toBe(false);
    expect({ signal, signedIn: await signedIn(lease4.cdp) }).toEqual({ signal, signedIn: true });
    await h.endBrowsers();
  }
}, 120_000);

test.skipIf(!chrome)("a window shows only its own page: the tabs of an earlier window go, a cookie with no end date stays for the window and the agents", async () => {
  h.configureBrowsers({ launcher: chromeLauncher, sleepAfterMs: 1500 }); offRules(); offRules = h.startArgs(() => [RULES]);
  if (!s.getBrowser("tabs")) s.addBrowser({ name: "tabs" });
  /** A sign-in window on the profile, headless; the test reads its tabs and quits it through a port (a real sign-in window has none). */
  const window = async (path: string) => {
    const free = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }), port = free.port; free.stop(true);
    const from = w.hits.length;
    const r = await chromeLauncher.start({ profile: s.profileDir("tabs"), control: false, args: ["--headless=new", `--remote-debugging-port=${port}`, RULES, `http://shop.test${path}`] });
    started.push(r.pid);
    await until(() => w.hits.slice(from).some((x) => x.path === path), 10_000, `the window's page ${path}`);
    await Bun.sleep(1500); // restored tabs come with the first page
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as { type: string; url: string }[];
    const ws = new WebSocket(((await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl);
    await new Promise((ok) => { ws.onopen = ok; }); ws.send(JSON.stringify({ id: 1, method: "Browser.close" })); // a plain quit: Chrome writes its session
    await r.exited;
    return { tabs: list.filter((t) => t.type === "page").map((t) => new URL(t.url).pathname + new URL(t.url).search), hit: w.hits.slice(from).find((x) => x.path === path)! };
  };
  const first = await window("/plain?try=1");
  expect(first.tabs).toEqual(["/plain?try=1"]);
  const second = await window("/login?try=2");
  expect(second.tabs).toEqual(["/login?try=2"]); // the page of the try before is not restored, and not in front
  expect(second.hit.plain).toBe(true); // the cookie with no end date stays: that is what --restore-last-session is for
  const lease = await h.holderOf("tabs").use("agent-a");
  try { expect((await visit(lease.cdp, "/plain-check")).hit.plain).toBe(true); } finally { lease.release(); await h.holderOf("tabs").sleep(); }
}, 60_000);

test.skipIf(!chrome)("a Chrome with no control line (the sign-in window of job 3) quits by its process id, with no hard end", async () => {
  if (!s.getBrowser("window")) s.addBrowser({ name: "window" });
  const r = await chromeLauncher.start({ profile: s.profileDir("window"), control: false, args: ["--app=about:blank"] });
  started.push(r.pid);
  expect(r.cdp).toBeNull();
  await Bun.sleep(1500); // the window is up
  const kills = spyOn(process, "kill");
  try { await r.quit(); expect(kills.mock.calls.filter((c) => c[0] === r.pid && c[1] === "SIGKILL")).toEqual([]); } finally { kills.mockRestore(); } // no hard end
  expect(alive(r.pid)).toBe(false);
}, 60_000);

test.skipIf(!chrome)("a start waits until an old Chrome on the folder is gone, also when it ends late on a busy computer", async () => {
  if (!s.getBrowser("late")) s.addBrowser({ name: "late" });
  // An old Chrome whose agentnet ended ends itself, but on a busy computer it took 10.3 s (6 of 6 tries at load 140). SIGSTOP stands in
  // for that: it holds the folder for 7 s, then quits. A new Chrome started meanwhile hands its start to the old one and ends at once.
  const old = await chromeLauncher.start({ profile: s.profileDir("late"), control: true, args: [] }); started.push(old.pid);
  process.kill(old.pid, "SIGSTOP");
  setTimeout(() => { process.kill(old.pid, "SIGCONT"); void old.quit(); }, 7000);
  const r = await chromeLauncher.start({ profile: s.profileDir("late"), control: true, args: [] }); started.push(r.pid);
  expect(alive(old.pid)).toBe(false);
  expect(await r.cdp!.send("Browser.getVersion")).toHaveProperty("product");
  await r.quit();
}, 60_000);

test.skipIf(!chrome)("a window that quits right after its start quits by the request, with no hard end", async () => {
  if (!s.getBrowser("quick")) s.addBrowser({ name: "quick" });
  // The quit request reaches a Chrome only once macOS knows it as an app: one sent at the start was lost (4 of 4 tries).
  const r = await chromeLauncher.start({ profile: s.profileDir("quick"), control: false, args: [`http://127.0.0.1:${w.port}/plain`] });
  started.push(r.pid);
  const kills = spyOn(process, "kill");
  try { await r.quit(); expect(kills.mock.calls.filter((c) => c[0] === r.pid && c[1] === "SIGKILL")).toEqual([]); } finally { kills.mockRestore(); } // no hard end
  expect(alive(r.pid)).toBe(false);
}, 60_000);
