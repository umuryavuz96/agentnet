// AGENT-1113 job 7: a browser of the kind "box". Google Chrome in a closed container box; the owner signs in through the picture of its
// screen inside agentnet; then an agent works in it, still signed in after sleep and after a restart of agentnet. Made-up sites only
// (*.test on a local port). The box tests skip with one line where no container service runs (the public CI). The Playwright part also
// needs PLAYWRIGHT_MCP: the cli.js of @playwright/mcp. BOX_TESTS=0 skips them all: a run that must not depend on how full this computer's
// container machine is (scripts/sync-public.sh). BOX_COST=1 measures the delay from a key to the picture and the bytes of a minute.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, rootToken } from "../../../test/helpers";
import type { BrowserGrants } from "./gate";
import type { BrowserView, Launcher, SignInView } from "./types";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { ROOT } = await import("../../core/config");
const { agentByToken, createAgent } = await import("../routes");
const s = await import("./store"), h = await import("./holder"), si = await import("./signin"), w = await import("./wayout"), g = await import("./gate");
const box = await import("./box");
import { realChrome } from "../../../test/real-chrome";
const { chromeLauncher } = await import("./chrome");
const { buildApp, makeFetch } = await import("../../server");

const docker = (...a: string[]) => { const p = Bun.spawnSync(["docker", ...a], { stdout: "pipe", stderr: "pipe" }); return { ok: p.exitCode === 0, out: p.stdout.toString().trim() }; };
const OFF = process.env.BOX_TESTS === "0" || !realChrome(), READY = !OFF && (await box.boxStatus()).ready, it = READY ? test : test.skip;
if (!READY) console.log(`box.test: ${OFF ? "BOX_TESTS=0 or no AGENTNET_REAL_CHROME=1" : "no container service runs here"}; the box tests are skipped`);
const PW = process.env.PLAYWRIGHT_MCP ?? "", pwIt = READY && PW && existsSync(PW) ? test : test.skip;
if (READY && !(PW && existsSync(PW))) console.log("box.test: the Playwright part is skipped; set PLAYWRIGHT_MCP to the cli.js of @playwright/mcp to run it");
const costIt = READY && process.env.BOX_COST ? test : test.skip;
const T = 240_000;
const SECRET = `made-up-${crypto.randomUUID().slice(0, 8)}-value`; // what the owner types: it may show nowhere but in the site

// ---- the made-up sites: every *.test name on one local port, told apart by the Host header ----
const hits: { host: string; path: string; plain: boolean }[] = [], sess = new Set<string>(); let typed: { user: string; pass: string } | null = null, broken = false;
const page = (b: string) => new Response(`<!doctype html><meta charset=utf-8><title>shop</title><body style="margin:0">${b}`, { headers: { "content-type": "text/html" } });
const go = (l: string, cookie?: string) => new Response(null, { status: 302, headers: { location: l, ...(cookie ? { "set-cookie": cookie } : {}) } });
const site = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(q) {
  const host = (q.headers.get("host") ?? "").split(":")[0]!, u = new URL(q.url), sid = /(?:^|; )sid=([a-f0-9]+)/.exec(q.headers.get("cookie") ?? "")?.[1];
  hits.push({ host, path: u.pathname, plain: /(?:^|; )plain=1(?:;|$)/.test(q.headers.get("cookie") ?? "") });
  if (broken) return new Response("down", { status: 503 });
  if (host !== "shop.test") return page(`<h1>${host}</h1>`);
  if (u.pathname === "/login" && q.method === "POST") {
    const f = new URLSearchParams(await q.text()); typed = { user: f.get("user") ?? "", pass: f.get("pass") ?? "" };
    if (typed.user !== "tester") return go("/login");
    const id = [...crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16).padStart(2, "0")).join(""); sess.add(id);
    return go("/account", `sid=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`);
  }
  if (u.pathname === "/login") return page(u.searchParams.get("go") === "refuse" ? "<script>setTimeout(()=>location='/rejected',300)</script>"
    : `<form method=post><input name=user autofocus autocomplete=off style="position:fixed;left:0;top:0;width:100%;height:40%;font-size:60px">
       <input name=pass type=password autocomplete=off style="position:fixed;left:0;top:50%;width:100%;height:40%;font-size:60px"><button style="position:fixed;left:-99px">go</button></form>`);
  if (u.pathname === "/rejected") return page("<h1>This browser may not be secure</h1>");
  if (u.pathname === "/still") return page("<h1>A page that does not move</h1>");
  if (u.pathname === "/plain") return new Response("<!doctype html><title>plain</title><h1>plain</h1>", { headers: { "content-type": "text/html", "set-cookie": "plain=1; Path=/" } }); // no end date
  if (u.pathname === "/second") return new Response("<!doctype html><title>second try</title><h1>second</h1>", { headers: { "content-type": "text/html" } });
  if (u.pathname === "/inside") return page("<script>setTimeout(()=>location='http://inside.test/',300)</script>");
  if (u.pathname === "/opens") return page(`<button style="position:fixed;inset:0;width:100%;height:100%" onclick="window.open('/second','w','width=500,height=400')">open</button>`);
  if (u.pathname === "/heavy") return page(`<script>window.data=${JSON.stringify(Array.from({ length: 60_000 }, (_, i) => ({ i, t: "x".repeat(30) })))}</script>${"<div><input><button>b</button><span>text of a field</span></div>".repeat(4000)}`);
  if (!sid || !sess.has(sid)) return go("/login");
  return page("<h1>Signed in as tester</h1>");
} });
const hostHits = (host: string) => hits.filter((x) => x.host === host).length;
/** *.test goes to the made-up site; inside.test stands for a name that points at the home network; every other name has no address. */
const resolve = async (host: string, port: number) => host === "inside.test" ? w.publicAddress(host, port, async () => ["192.168.1.5"]) : /\.test$/.test(host) ? { host: "127.0.0.1", port: site.port! } : null;

// ---- agentnet, with the gate for the Playwright part ----
const agentsDir = mkdtempSync(join(tmpdir(), "an-box-")), sites: Record<string, string[]> = {};
const grants: BrowserGrants = { sites: (agent) => sites[agent] ?? null, reach: () => ({ sites: ["shop.test"], helpers: [], asks: [] }) };
const gate = g.browserGate(grants);
const mf = makeFetch(buildApp(), gate);
let probes = 0; // requests that reach agentnet itself on a probe path: a box may never reach agentnet
const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (q, sv) => { if (new URL(q.url).pathname.startsWith("/probe")) probes++; return mf(q, sv); }, websocket: gate.websocket, idleTimeout: 0 });
let root = "", agentTok = "", agentId = "";
const call = async (method: string, path: string, body?: unknown, token = root) => {
  const r = await fetch(`http://127.0.0.1:${srv.port}${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json: Record<string, unknown> = {}; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, text, json };
};
void LOOP;
const view = async (name: string) => (await call("GET", `/v1/panel/browsers/${name}/sign-in`)).json.signIn as SignInView | null;
async function until(name: string, states: string[], ms = 90_000): Promise<SignInView> {
  const t = Date.now();
  for (;;) { const v = await view(name); if (v && states.includes(v.state)) return v; if (Date.now() - t > ms) throw new Error(`state ${v?.state} after ${ms} ms, not ${states}`); await Bun.sleep(250); }
}
const input = (name: string, events: unknown[]) => call("POST", `/v1/panel/browsers/${name}/sign-in/input`, { events });
/** The first JPEG of a picture route, and the bytes read until then. */
async function firstPicture(name: string, ms = 20_000): Promise<Uint8Array> {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(`http://127.0.0.1:${srv.port}/v1/panel/browsers/${name}/sign-in/picture`, { headers: { authorization: `Bearer ${root}` }, signal: ac.signal });
    if (!r.headers.get("content-type")?.includes("multipart/x-mixed-replace")) throw new Error(`picture: ${r.status} ${await r.text()}`);
    let buf = new Uint8Array(0);
    for await (const c of r.body!) {
      const n = new Uint8Array(buf.length + c.length); n.set(buf); n.set(c, buf.length); buf = n;
      const a = buf.indexOf(0xff), j = Buffer.from(buf);
      const start = j.indexOf(Buffer.from([0xff, 0xd8])), end = j.indexOf(Buffer.from([0xff, 0xd9]), start + 2);
      if (a >= 0 && start >= 0 && end > start) return buf.slice(start, end + 2);
    }
    throw new Error("no picture");
  } finally { clearTimeout(t); setTimeout(() => ac.abort(), 0); }
}
/** The free memory of the container machine: below 300 MB a box test stops and says so (root's limit). */
function machineFree(): number { const r = docker("run", "--rm", "--memory", "16m", "alpine:latest", "grep", "MemAvailable", "/proc/meminfo"); return Math.round(Number(/(\d+)/.exec(r.out)?.[1] ?? 0) / 1024); }
let lowest = Infinity, low = "";
const enoughMemory = () => { if (low) throw new Error(low); const f = machineFree(); if (f < 300) throw new Error(`the container machine has ${f} MB free, under 300 MB: stopped`); return f; };
/** Root's limit: while a box runs, the machine's free memory is read every 5 s (the box's /proc/meminfo is the machine's). Under 300 MB
 *  every box of this test ends at once, and every later test stops with the number. */
const guard = setInterval(() => {
  const id = [...box.liveBoxes][0]; if (!id || low) return;
  const kb = Number(/MemAvailable:\s+(\d+)/.exec(docker("exec", id, "cat", "/proc/meminfo").out)?.[1] ?? NaN); if (!kb) return;
  const mb = Math.round(kb / 1024); lowest = Math.min(lowest, mb);
  if (mb < 300) { low = `the container machine had ${mb} MB free while a box ran, under 300 MB: the boxes were stopped`; console.log(`box.test: ${low}`); void si.endSignIns(); void h.endBrowsers(); }
}, 5000);
const inspect = (id: string) => JSON.parse(docker("inspect", id).out || "[]")[0];
const files = (dir: string): string[] => { try { return readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(join(dir, f)).isFile()); } catch { return []; } };

beforeAll(async () => {
  root = await rootToken();
  const a = createAgent({ name: "box-agent", boss: "root", job: "t", goal: "g", by: "test" }); agentTok = a.token; agentId = agentByToken(a.token)!.id; sites[agentId] = ["shop.test"];
  mkdirSync(join(agentsDir, "library"), { recursive: true });
  const entry = (start: string) => ({ start, check: "http://shop.test/account", sites: ["shop.test"], refused: ["shop.test/rejected*"] });
  writeFileSync(join(agentsDir, "library", "servers.json"), JSON.stringify({ shop: { label: "Shop", browser: entry("http://shop.test/login") }, "shop-refuses": { browser: entry("http://shop.test/login?go=refuse") }, still: { browser: entry("http://shop.test/still") }, plain: { browser: entry("http://shop.test/plain") }, second: { browser: entry("http://shop.test/second") }, inside: { browser: entry("http://shop.test/inside") }, opens: { browser: entry("http://shop.test/opens") } }));
  process.env.AGENTNET_AGENTS_DIR = agentsDir;
  w.configureWayOut({ resolve });
  if (READY) { enoughMemory(); await box.ensureBoxImage(); }
}, 30 * 60_000);
/** A test that fails leaves no sign-in open: the next test starts clean. */
afterEach(async () => { if (READY) await si.endSignIns().catch(() => {}); }, 60_000);
afterAll(async () => {
  clearInterval(guard);
  if (lowest < Infinity) console.log(`box.test: the lowest free memory of the container machine while a box ran: ${lowest} MB`);
  for (const f of [() => si.endSignIns(), () => h.endBrowsers(), () => gate.close(), () => w.configureWayOut({ resolve: w.publicAddress }), () => w.closeWayOut(), () => srv.stop(true), () => site.stop(true),
    async () => { for (const b of s.listBrowsers()) await box.removeBoxVolume(b.name); }, () => { delete process.env.AGENTNET_AGENTS_DIR; }]) try { await f(); } catch { /* the next step still runs */ }
}, 120_000);

// ======================= no container service needed =======================

test("with no container service, a box is refused in one sentence, nothing is added, and the window stays the way", async () => {
  box.configureBox({ docker: join(agentsDir, "no-such-program") });
  try {
    const list = await call("GET", "/v1/panel/browsers");
    expect(list.json.box).toEqual({ ready: false, reason: expect.stringMatching(/^No container service runs on this computer.*\.$/) });
    const r = await call("POST", "/v1/panel/browsers", { name: "box-none", kind: "box" });
    expect(r.status).toBe(501);
    expect(r.json.detail).toMatch(/container service/);
    expect(s.getBrowser("box-none")).toBeNull();
    const win = await call("POST", "/v1/panel/browsers", { name: "plain-window" });
    expect(win.status).toBe(201);
    expect((win.json.browser as BrowserView).kind ?? "window").toBe("window");
  } finally { box.configureBox({ docker: "docker" }); }
});

test("a box starts only with room in the container service: an idle box sleeps first, else one plain sentence", async () => {
  const stand: Launcher = { platform: "linux", async start() { let end = () => {}; const exited = new Promise<void>((r) => { end = r; }); return { pid: 0, cdp: { send: async () => ({}), on: () => () => {} }, exited, quit: async () => end() }; } };
  h.kindLauncher("box", stand);
  try {
    for (const n of ["idle-box", "busy-box", "new-box"]) if (!s.getBrowser(n)) s.addBrowser({ name: n, kind: "box" });
    const lease = await h.holderOf("busy-box").use("agent-a"); // awake, with an agent
    (await h.holderOf("idle-box").use("agent-b")).release(); // awake, with no agent
    box.configureBox({ freeMb: async () => h.liveBrowsers().includes("idle-box") ? 200 : 500 }); // the idle box holds the memory
    await box.roomForBox("new-box");
    expect(h.liveBrowsers().sort()).toEqual(["busy-box"]); // the idle one sleeps; the one with an agent stays
    box.configureBox({ freeMb: async () => 200 });
    await expect(box.roomForBox("new-box")).rejects.toMatchObject({ status: 503, message: `not enough memory in the container service for a browser: 200 MB free, it needs about ${box.BOX_NEEDS_MB} MB` });
    expect(h.liveBrowsers()).toEqual(["busy-box"]);
    lease.release();
  } finally { box.configureBox({ freeMb: null }); h.kindLauncher("box", box.boxLauncher); await h.endBrowsers(); }
});

test("the kind is window or box, and it never changes", async () => {
  expect((await call("POST", "/v1/panel/browsers", { name: "odd-kind", kind: "cloud" })).status).toBe(422);
  if (!s.getBrowser("plain-two")) s.addBrowser({ name: "plain-two" });
  si.configureSignIn({ hasScreen: () => false }); // a window browser: no window opens on this computer in a test
  try { expect((await call("POST", "/v1/panel/browsers/plain-two/sign-in", { service: "shop", kind: "box" })).json.signIn).toMatchObject({ state: "no-screen", picture: false }); }
  finally { si.configureSignIn({ hasScreen: undefined }); }
  expect(s.getBrowser("plain-two")!.kind ?? "window").toBe("window");
});

test("the picture and the input of a sign-in are the owner's only; with no box sign-in open both say 409", async () => {
  if (!s.getBrowser("plain-three")) s.addBrowser({ name: "plain-three" });
  for (const [m, p] of [["GET", "picture"], ["POST", "input"]] as const) {
    expect((await call(m, `/v1/panel/browsers/plain-three/sign-in/${p}`, m === "POST" ? { events: [{ kind: "text", text: "x" }] } : undefined, agentTok)).status).toBe(403);
    expect((await call(m, `/v1/panel/browsers/plain-three/sign-in/${p}`, m === "POST" ? { events: [{ kind: "text", text: "x" }] } : undefined)).status).toBe(409);
  }
});

// ======================= with a container service =======================

let firstId = "";
it("a new box profile starts with Chrome's own questions off", async () => {
  if (!s.getBrowser("quiet-box")) s.addBrowser({ name: "quiet-box", kind: "box" });
  const read = async () => { const p = Bun.spawn(["docker", "exec", [...box.liveBoxes].at(-1)!, "cat", "/profile/Default/Preferences"], { stdout: "pipe" }); return JSON.parse(await new Response(p.stdout).text()); };
  (await h.holderOf("quiet-box").use("agent")).release();
  const first = await read();
  await h.holderOf("quiet-box").sleep();
  expect(first.credentials_enable_service).toBe(false);
  expect(first.signin.allowed_on_next_startup).toBe(false);
  expect(first.profile.password_manager_enabled).toBe(false);
}, 120_000);

it("the box starts, sleeps, wakes and ends by its id, on its own volume, with no right it does not need", async () => {
  enoughMemory();
  const r = await call("POST", "/v1/panel/browsers", { name: "boxa", kind: "box" });
  expect(r.status).toBe(201);
  expect(r.json.browser).toMatchObject({ name: "boxa", kind: "box", state: "asleep" });
  const vol = s.getBrowser("boxa")!.volume!;
  expect(vol).toMatch(/^agentnet-browser-[a-f0-9]{16}$/);
  expect((await call("POST", "/v1/panel/browsers/boxa/wake")).json.browser).toMatchObject({ state: "awake" });
  expect(box.liveBoxes.size).toBe(1);
  firstId = [...box.liveBoxes][0]!;
  const c = inspect(firstId);
  expect(c.HostConfig.NetworkMode).toBe("none");
  expect(Object.keys(c.HostConfig.PortBindings ?? {})).toEqual([]);
  expect(c.Mounts.map((m: { Type: string; Name?: string; Destination: string }) => [m.Type, m.Name, m.Destination])).toEqual([["volume", vol, "/profile"]]);
  expect(c.HostConfig.CapDrop).toEqual(["ALL"]);
  expect(c.HostConfig.CapAdd ?? []).toEqual([]);
  expect(c.HostConfig.Privileged).toBe(false);
  expect(c.HostConfig.ReadonlyRootfs).toBe(true);
  expect(c.HostConfig.Memory).toBe(700 * 1024 * 1024);
  expect(c.HostConfig.SecurityOpt.join(" ")).toContain("no-new-privileges");
  expect(c.HostConfig.SecurityOpt.join(" ")).toContain("seccomp");
  expect(c.Config.User).toBe("box");
  const lease = await h.holderOf("boxa").use("t");
  expect(String((await lease.cdp.send("Browser.getVersion")).product)).toMatch(/^Chrome\/159\./); // Google Chrome, not "HeadlessChrome"
  lease.release();
  await call("POST", "/v1/panel/browsers/boxa/sleep");
  expect(docker("inspect", firstId).ok).toBe(false); // ended and removed, by its id
  expect(box.liveBoxes.size).toBe(0);
  await call("POST", "/v1/panel/browsers/boxa/wake");
  const second = [...box.liveBoxes][0]!;
  expect(second).not.toBe(firstId);
  expect(inspect(second).Mounts[0].Name).toBe(vol);
  await call("POST", "/v1/panel/browsers/boxa/sleep");
}, T);

it("the way out is the box's only way to the network: the list for the agents, nothing for a name that points home", async () => {
  enoughMemory();
  const lease = await h.holderOf("boxa").use("t");
  try {
    const { targetId } = await lease.cdp.send("Target.createTarget", { url: "about:blank", background: true }) as { targetId: string };
    const { sessionId } = await lease.cdp.send("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
    const js = async (e: string) => ((await lease.cdp.send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }, sessionId)).result as { value: unknown }).value;
    await lease.cdp.send("Page.navigate", { url: "http://shop.test/login" }, sessionId); await Bun.sleep(1500);
    expect(hostHits("shop.test")).toBeGreaterThan(0);
    const before = hits.length;
    // the way out answers a refused host with its own error, so a fetch resolves: what counts is that nothing arrives
    for (const u of ["http://evil.test/x", "http://inside.test/x", `http://127.0.0.1:${site.port}/x`, `http://192.168.5.2:${site.port}/x`, `http://127.0.0.1:${srv.port}/probe`, `https://evil.test:${site.port}/x`])
      await js(`fetch(${JSON.stringify(u)},{mode:'no-cors'}).then(()=>1,()=>0)`);
    expect(hits.length).toBe(before);
    expect(probes).toBe(0);
    // and with no proxy at all: the box itself has no network
    const id = [...box.liveBoxes][0]!;
    expect(docker("exec", id, "python3", "-c", `import socket\ntry:\n socket.create_connection(("192.168.5.2", ${site.port}), 3); print("reached")\nexcept OSError: print("no network")`).out).toBe("no network");
  } finally { lease.release(); await h.holderOf("boxa").sleep(); }
}, T);

it("the owner signs in through the picture: no control line meanwhile, then the agents' browser is signed in", async () => {
  enoughMemory();
  const r = await call("POST", "/v1/panel/browsers/boxa/sign-in", { service: "shop", kind: "box" });
  expect(r.status).toBe(202);
  expect(r.json.signIn).toMatchObject({ browser: "boxa", service: "shop", state: "open", picture: true });
  expect(h.holderOf("boxa").view().state).toBe("sign-in");
  const jpeg = await firstPicture("boxa");
  expect([jpeg[0], jpeg[1]]).toEqual([0xff, 0xd8]);
  await Bun.sleep(1500); // the login page loads
  const id = [...box.liveBoxes][0]!;
  const args = docker("exec", id, "sh", "-c", "cat /proc/[0-9]*/cmdline | tr '\\0' ' '").out;
  expect(args).toContain("--user-data-dir=/profile");
  expect(args).not.toMatch(/remote-debugging|--headless|--no-sandbox|enable-automation/);
  // the owner edits as a person does, from a Mac: arrows, Backspace, Cmd+A (Control+A in the box's Linux), Enter
  const press = (key: string, code = key, modifiers?: number) => [{ kind: "key", action: "down", key, code, ...(modifiers ? { modifiers } : {}) }, { kind: "key", action: "up", key, code, ...(modifiers ? { modifiers } : {}) }];
  expect((await input("boxa", [{ kind: "mouse", action: "down", x: 0.5, y: 0.2 }, { kind: "mouse", action: "up", x: 0.5, y: 0.2 },
    { kind: "text", text: "testr" }, ...press("ArrowLeft"), { kind: "text", text: "e" }, ...press("End"), { kind: "text", text: "zz" }, ...press("Backspace"), ...press("Backspace"),
    ...press("Tab"), { kind: "text", text: "wrong" }, ...press("a", "KeyA", 4), { kind: "text", text: SECRET }, ...press("Enter")])).status).toBe(204);
  const v = await until("boxa", ["signed-in", "closed", "failed", "timeout"]);
  expect(v.state).toBe("signed-in");
  expect(typed).toEqual({ user: "tester", pass: SECRET });
  expect(s.getBrowser("boxa")!.services!.shop!.state).toBe("signed-in");
  // the owner's typing is in no file of agentnet: no log, no event, no record
  for (const f of files(ROOT)) expect(readFileSync(join(ROOT, f)).includes(SECRET)).toBe(false);
  // the agents' browser: same volume, control line, signed in
  const lease = await h.holderOf("boxa").use("t");
  try {
    const { targetId } = await lease.cdp.send("Target.createTarget", { url: "http://shop.test/account", background: true }) as { targetId: string };
    const { sessionId } = await lease.cdp.send("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
    await Bun.sleep(1500);
    expect(((await lease.cdp.send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true }, sessionId)).result as { value: string }).value).toContain("Signed in as tester");
  } finally { lease.release(); }
  expect(w.openWayOuts()).toBe(0); // the open way out closed before the agents came
  // the host's folder of this browser holds no sign-in: the profile lives in the box's volume
  expect(files(s.profileDir("boxa")).filter((f) => /Cookies|History|Login Data/.test(f))).toEqual([]);
}, T);

it("the open way out: only public addresses, only while the sign-in runs, only for that box with its secret", async () => {
  enoughMemory();
  await call("POST", "/v1/panel/browsers/boxa/sign-in", { service: "inside", kind: "box" });
  await firstPicture("boxa");
  expect(w.openWayOuts()).toBe(1);
  const port = w.openWayOutPorts()[0]!;
  // a program of this computer with no secret gets nothing
  const answer = await new Promise<string>((ok) => { const c = connect(port, "127.0.0.1", () => c.write("GET http://shop.test/raw-probe HTTP/1.1\r\nHost: shop.test\r\n\r\n" + "x".repeat(200))); let b = ""; c.on("data", (d) => { b += d; }); c.on("close", () => ok(b)); c.on("error", () => ok(b)); setTimeout(() => { c.destroy(); ok(b); }, 3000); });
  expect(answer).toBe("");
  expect(hits.filter((x) => x.path === "/raw-probe").length).toBe(0);
  // no command line shows the secret: the box gets none, agentnet keeps it in memory
  const ps = Bun.spawnSync(["ps", "-A", "-o", "args="]).stdout.toString().split("\n").filter((l) => /agentnet-browser|\/opt\/box\//.test(l));
  expect(ps.length).toBeGreaterThan(0);
  for (const l of ps) expect([...box.liveBoxes].reduce((x, id) => x.replaceAll(id, "<box id>"), l)).not.toMatch(/[a-f0-9]{32}/); // a box's id is no secret
  // a name that points at the home network is refused during the sign-in too
  await Bun.sleep(2500);
  expect(hits.some((x) => x.path === "/inside")).toBe(true); // the page that sends the window there
  expect(hostHits("inside.test")).toBe(0);
  expect((await call("POST", "/v1/panel/browsers/boxa/sign-in/cancel")).json.signIn).toMatchObject({ state: "cancelled" });
  expect(w.openWayOuts()).toBe(0);
}, T);

(realChrome() ? it : test.skip)("a still screen of the box shows in a real <img> with exactly one frame (the next part's headers come with it)", async () => {
  enoughMemory();
  await call("POST", "/v1/panel/browsers/boxa/sign-in", { service: "still", kind: "box" });
  await firstPicture("boxa"); await Bun.sleep(3000); // the page has loaded: from now on the screen does not change
  let onePassed = 0;
  // the test stands in for the owner's page: it adds the owner's token, as the page's own session does
  const owner = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (q) => new URL(q.url).pathname === "/pic"
    ? fetch(`http://127.0.0.1:${srv.port}/v1/panel/browsers/boxa/sign-in/picture`, { headers: { authorization: `Bearer ${root}` } }).then((r) => {
      // exactly ONE frame passes: the bytes up to the end of the first part and the next part's headers, then nothing more
      const NEXT = Buffer.from("\r\n--frame\r\ncontent-type: image/jpeg\r\n\r\n"); let seen = Buffer.alloc(0), done = false;
      return new Response(r.body!.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(c, ctl) {
        if (done) return;
        const start = seen.length; seen = Buffer.concat([seen, c]);
        const jpeg = seen.indexOf(Buffer.from([0xff, 0xd8])), end = jpeg < 0 ? -1 : seen.indexOf(NEXT, jpeg);
        if (end < 0) { ctl.enqueue(c); return; }
        done = true; onePassed++; ctl.enqueue(seen.subarray(start, end + NEXT.length));
      } })), { headers: r.headers });
    })
    : new Response("<!doctype html><img id=i src=/pic>", { headers: { "content-type": "text/html" } }) });
  const dir = join(s.browsersDir(), "img-check"); mkdirSync(join(dir, "profile"), { recursive: true, mode: 0o700 });
  const run = await chromeLauncher.start({ profile: join(dir, "profile"), control: true, args: ["--headless=new"] });
  try {
    const { targetId } = await run.cdp!.send("Target.createTarget", { url: `http://127.0.0.1:${owner.port}/` }) as { targetId: string };
    const { sessionId } = await run.cdp!.send("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
    const t0 = Date.now(); while (onePassed < 1 && Date.now() - t0 < 20_000) await Bun.sleep(100);
    await Bun.sleep(1500); // the one frame has passed, and no other comes
    const shown = ((await run.cdp!.send("Runtime.evaluate", { expression: "document.getElementById('i').naturalWidth", returnByValue: true }, sessionId)).result as { value: number }).value;
    expect(onePassed).toBe(1);
    expect(shown).toBe(1280);
  } finally { await run.quit().catch(() => {}); owner.stop(true); rmSync(dir, { recursive: true, force: true }); await call("POST", "/v1/panel/browsers/boxa/sign-in/cancel"); }
}, T);

it("with too little memory a box does not start: the owner gets the sentence, and no box runs", async () => {
  box.configureBox({ freeMb: async () => 120 });
  try {
    const r = await call("POST", "/v1/panel/browsers/boxa/sign-in", { service: "shop", kind: "box" });
    expect(r.status).toBe(503);
    expect(r.json.detail).toBe(`not enough memory in the container service for a browser: 120 MB free, it needs about ${box.BOX_NEEDS_MB} MB`);
    expect(box.liveBoxes.size).toBe(0);
  } finally { box.configureBox({ freeMb: null }); }
}, T);

/** The names of Chrome's top windows on the box's screen, from the bottom to the top. */
const windowNames = (id: string) => docker("exec", id, "python3", "-c", "from Xlib import display, X\nd = display.Display(':1')\nfor w in d.screen().root.query_tree().children:\n  n = w.get_full_property(d.intern_atom('_NET_WM_NAME'), 0)\n  if n and n.value and w.get_attributes().map_state == X.IsViewable: print(n.value.decode())").out.split("\n").filter(Boolean);
/** Chrome's files of saved tabs in the box's profile. */
const savedTabs = (id: string) => docker("exec", id, "sh", "-c", "ls -1 /profile/Default/Sessions*/ 2>/dev/null").out.split("\n").filter((f) => /^(Session|Tabs)_/.test(f));

it("a new sign-in shows only its own page in front: the tabs of an earlier try go, a cookie with no end date stays", async () => {
  enoughMemory();
  if (!s.getBrowser("boxb")) expect((await call("POST", "/v1/panel/browsers", { name: "boxb", kind: "box" })).status).toBe(201);
  const box1 = () => [...box.liveBoxes][0]!;
  await call("POST", "/v1/panel/browsers/boxb/sign-in", { service: "plain", kind: "box" });
  await firstPicture("boxb"); await Bun.sleep(4000); // Chrome has written its saved tabs
  const before = savedTabs(box1());
  expect(before.length).toBeGreaterThan(0);
  expect((await call("POST", "/v1/panel/browsers/boxb/sign-in/cancel")).json.signIn).toMatchObject({ state: "cancelled" });
  const from = hits.length;
  await call("POST", "/v1/panel/browsers/boxb/sign-in", { service: "second", kind: "box" });
  await firstPicture("boxb"); await Bun.sleep(3000);
  const id = box1();
  expect(savedTabs(id).filter((f) => before.includes(f))).toEqual([]); // the earlier try's tabs are gone
  const names = windowNames(id);
  expect(names.length).toBe(1);
  expect(names.at(-1)).toContain("second try"); // the sign-in page is the one in front
  expect(hits.slice(from).find((x) => x.path === "/second")?.plain).toBe(true); // the cookie with no end date stays for the window
  expect(hits.slice(from).some((x) => x.path === "/plain")).toBe(false);
  expect((await call("POST", "/v1/panel/browsers/boxb/sign-in/cancel")).json.signIn).toMatchObject({ state: "cancelled" });
  // and for the agents' browser, which has the control line and opens no window of its own
  const lease = await h.holderOf("boxb").use("t"), at = hits.length;
  try {
    expect((await lease.cdp.send("Target.getTargets") as { targetInfos: { type: string }[] }).targetInfos.filter((t) => t.type === "page")).toEqual([]);
    await lease.cdp.send("Target.createTarget", { url: "http://shop.test/plain-check", background: true });
    const t = Date.now(); while (!hits.slice(at).some((x) => x.path === "/plain-check") && Date.now() - t < 10_000) await Bun.sleep(100);
    expect(hits.slice(at).find((x) => x.path === "/plain-check")?.plain).toBe(true);
  } finally { lease.release(); await h.holderOf("boxb").sleep(); }
}, 3 * T);

it("the owner gets the web page alone: no key or click opens another part of Chrome, and a window that the page opens still shows", async () => {
  enoughMemory();
  if (!s.getBrowser("boxb")) expect((await call("POST", "/v1/panel/browsers", { name: "boxb", kind: "box" })).status).toBe(201);
  await call("POST", "/v1/panel/browsers/boxb/sign-in", { service: "second", kind: "box" });
  await firstPicture("boxb"); await Bun.sleep(3000);
  const id = [...box.liveBoxes][0]!, from = hits.length, still = await firstPicture("boxb");
  if (process.env.BOX_SHOT) writeFileSync(process.env.BOX_SHOT, still);
  const press = (key: string, modifiers = 0) => [{ kind: "key", action: "down", key, modifiers }, { kind: "key", action: "up", key, modifiers }];
  const held = (mod: string, key: string) => [{ kind: "key", action: "down", key: mod }, { kind: "key", action: "down", key }, { kind: "key", action: "up", key }, { kind: "key", action: "up", key: mod }];
  const click = (button: string) => [{ kind: "mouse", action: "down", x: 0.5, y: 0.5, button }, { kind: "mouse", action: "up", x: 0.5, y: 0.5, button }];
  for (const keys of [press("t", 2), press("n", 2), press("t", 4), press("l", 2), press("o", 2), press("p", 2), press("w", 2), press("Tab", 2), press("I", 10), press("C", 10), press("N", 10), press("F12"), press("F11"), press("F1"),
    press("Home", 1), press("f", 1), held("Control", "t"), held("Alt", "f"), click("right"), click("middle")]) {
    expect((await input("boxb", keys)).status).toBe(204); await Bun.sleep(400);
    expect({ keys, names: windowNames(id).length }).toEqual({ keys, names: 1 });
  }
  await Bun.sleep(1000);
  expect(windowNames(id)[0]).toContain("second try");
  expect(hits.length).toBe(from);
  expect(Buffer.from(await firstPicture("boxb")).equals(Buffer.from(still))).toBe(true); // not one thing of the picture changed
  await call("POST", "/v1/panel/browsers/boxb/sign-in/cancel");
  // "Sign in with ..." opens a window of its own: it comes in front
  await call("POST", "/v1/panel/browsers/boxb/sign-in", { service: "opens", kind: "box" });
  await firstPicture("boxb"); await Bun.sleep(3000);
  await input("boxb", click("left")); await Bun.sleep(2500);
  if (process.env.BOX_SHOT) writeFileSync(process.env.BOX_SHOT.replace(".jpg", "-opens.jpg"), await firstPicture("boxb"));
  const names = windowNames([...box.liveBoxes][0]!);
  expect(names.length).toBe(2);
  expect(names.at(-1)).toContain("second try");
  await call("POST", "/v1/panel/browsers/boxb/sign-in/cancel");
}, 2 * T);

it("every end of a sign-in in the box has its own state: refused, cancelled, closed by Done, closed window, timeout, failed", async () => {
  enoughMemory();
  if (!s.getBrowser("boxb")) expect((await call("POST", "/v1/panel/browsers", { name: "boxb", kind: "box" })).status).toBe(201);
  // refused: the site sends the window to its refused page
  await call("POST", "/v1/panel/browsers/boxb/sign-in", { service: "shop-refuses", kind: "box" });
  expect((await until("boxb", ["refused", "closed", "failed"])).state).toBe("refused");
  // cancelled
  await call("POST", "/v1/panel/browsers/boxb/sign-in", { service: "shop", kind: "box" });
  expect((await call("POST", "/v1/panel/browsers/boxb/sign-in/cancel")).json.signIn).toMatchObject({ state: "cancelled" });
  // Done with no sign-in: the check finds none
  await call("POST", "/v1/panel/browsers/boxb/sign-in", { service: "shop", kind: "box" });
  await Bun.sleep(1000);
  await call("POST", "/v1/panel/browsers/boxb/sign-in/done");
  expect((await until("boxb", ["closed", "signed-in", "failed"])).state).toBe("closed");
  expect(s.getBrowser("boxb")!.services!.shop!.state).toBe("needs-sign-in");
  // the window goes away: Chrome ends, the box ends, the check finds no sign-in
  await call("POST", "/v1/panel/browsers/boxb/sign-in", { service: "shop", kind: "box" });
  await firstPicture("boxb"); await Bun.sleep(1500);
  docker("exec", [...box.liveBoxes][0]!, "python3", "-c", "import glob, os, signal\nfor f in glob.glob('/proc/[0-9]*/cmdline'):\n  a = open(f).read()\n  if '--kiosk' in a and '--type=' not in a and 'box.sh' not in a: os.kill(int(f.split('/')[2]), signal.SIGINT)");
  expect((await until("boxb", ["closed", "signed-in", "failed"])).state).toBe("closed");
  // timeout
  si.configureSignIn({ openMs: 4000 });
  try {
    await call("POST", "/v1/panel/browsers/boxb/sign-in", { service: "shop", kind: "box" });
    expect((await until("boxb", ["timeout", "closed", "failed"])).state).toBe("timeout");
  } finally { si.configureSignIn({ openMs: undefined }); }
  // failed: the check page does not load
  await call("POST", "/v1/panel/browsers/boxb/sign-in", { service: "shop", kind: "box" });
  await Bun.sleep(1000); broken = true;
  try {
    await call("POST", "/v1/panel/browsers/boxb/sign-in/done");
    const v = await until("boxb", ["failed", "closed", "signed-in"]);
    expect(v.state).toBe("failed");
    expect(v.reason).not.toContain(SECRET);
  } finally { broken = false; }
  expect(box.liveBoxes.size).toBe(0);
}, 2 * T);

it("a crash of agentnet leaves no box behind, and the next start is still signed in", async () => {
  enoughMemory();
  // another agentnet process holds the box and is killed hard: the end of its stdin ends the box
  const child = Bun.spawn(["bun", join(import.meta.dir, "box.fixture.ts"), "boxa", String(site.port)], { cwd: import.meta.dir, stdout: "pipe", stderr: "inherit", env: { ...process.env, AGENTNET_HOME: ROOT, AGENTNET_AGENTS_DIR: agentsDir } });
  let out = ""; const rd = child.stdout.getReader();
  for (const t = Date.now(); !/box [a-f0-9]{12,} /.test(out) && Date.now() - t < 120_000;) { const { value, done } = await rd.read(); if (done) break; out += new TextDecoder().decode(value); }
  const childBox = /box ([a-f0-9]{12,}) /.exec(out)?.[1] ?? "";
  expect(childBox).not.toBe("");
  expect(out).toContain("box " + childBox + " signed in");
  child.kill("SIGKILL"); await child.exited;
  let gone = false;
  for (const t = Date.now(); !gone && Date.now() - t < 30_000; await Bun.sleep(500)) gone = !docker("inspect", childBox).ok;
  expect(gone).toBe(true); // in seconds, well under the sleep time
  expect(await accountText()).toContain("Signed in as tester");
  await h.holderOf("boxa").sleep();
}, T);

/** The account page in the agents' browser through a lease, as a page text. */
async function accountText(): Promise<string> {
  const lease = await h.holderOf("boxa").use("t");
  try {
    const { targetId } = await lease.cdp.send("Target.createTarget", { url: "http://shop.test/account", background: true }) as { targetId: string };
    const { sessionId } = await lease.cdp.send("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
    await Bun.sleep(1500);
    return ((await lease.cdp.send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true }, sessionId)).result as { value: string }).value;
  } finally { lease.release(); }
}

/** A real Playwright MCP tool of an agent, on the agents' line of the browser. */
async function playwright() {
  const dir = mkdtempSync(join(tmpdir(), "an-box-pw-")), cfg = join(dir, "pw.json");
  writeFileSync(cfg, JSON.stringify({ browser: { cdpEndpoint: `ws://127.0.0.1:${srv.port}/browsers/boxa/cdp`, cdpHeaders: { Authorization: `Bearer ${agentTok}` } } }), { mode: 0o600 });
  const p = Bun.spawn(["node", PW, "--config", cfg, "--output-dir", dir], { cwd: dir, stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env, PLAYWRIGHT_MCP_NO_USAGE_STATISTICS: "1" } });
  const wait = new Map<number, (m: any) => void>(); let n = 0;
  void (async () => { let b = ""; for await (const c of p.stdout) { b += new TextDecoder().decode(c); for (let i; (i = b.indexOf("\n")) >= 0;) { const l = b.slice(0, i); b = b.slice(i + 1); if (!l.trim()) continue; const m = JSON.parse(l);
    if (m.id !== undefined && m.method) { p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: m.method === "roots/list" ? { roots: [] } : {} }) + "\n"); continue; } wait.get(m.id)?.(m); } } })();
  const rpc = (method: string, params: unknown) => new Promise<any>((r) => { const id = ++n; wait.set(id, r); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "box", version: "1" } }); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  return {
    tool: async (name: string, args: Record<string, unknown> = {}) => { const m = await rpc("tools/call", { name, arguments: args }); return (m.result?.content ?? []).map((c: any) => c.text ?? "").join("\n") || JSON.stringify(m.error); },
    end: async () => { p.stdin.end(); await Promise.race([p.exited, Bun.sleep(3000)]); p.kill(); },
  };
}

pwIt("an agent's real Playwright tool works in the box, and after sleep a new box is still signed in", async () => {
  enoughMemory();
  for (const round of ["awake", "after sleep"]) {
    const pw = await playwright();
    try {
      await pw.tool("browser_navigate", { url: "http://shop.test/account" });
      expect(await pw.tool("browser_evaluate", { function: "() => document.body.innerText" }), round).toContain("Signed in as tester");
      const before = hostHits("evil.test");
      await pw.tool("browser_navigate", { url: "http://evil.test/" });
      expect(hostHits("evil.test"), round).toBe(before);
    } finally { await pw.end(); }
    await h.holderOf("boxa").sleep(); // the box ends; the next round wakes a new one on the same volume
    expect(box.liveBoxes.size).toBe(0);
  }
}, 2 * T);

costIt("cost: the delay from a key to the picture, the bytes of a minute, and the memory of a large page", async () => {
  enoughMemory();
  await call("POST", "/v1/panel/browsers/boxa/sign-in", { service: "shop", kind: "box" });
  const ac = new AbortController();
  const r = await fetch(`http://127.0.0.1:${srv.port}/v1/panel/browsers/boxa/sign-in/picture`, { headers: { authorization: `Bearer ${root}` }, signal: ac.signal });
  let bytes = 0, frames = 0, lastFrameAt = 0;
  void (async () => { try { for await (const c of r.body!) { bytes += c.length; if (Buffer.from(c).includes(Buffer.from("content-type: image/jpeg"))) { frames++; lastFrameAt = performance.now(); } } } catch { /* aborted */ } })();
  await Bun.sleep(3000);
  const delays: number[] = [];
  for (let i = 0; i < 20; i++) {
    const sent = performance.now(); await input("boxa", [{ kind: "text", text: "a" }]);
    for (const t = performance.now(); lastFrameAt < sent && performance.now() - t < 3000;) await Bun.sleep(5);
    delays.push(Math.round(lastFrameAt - sent)); await Bun.sleep(300);
  }
  const b0 = bytes, f0 = frames, t0 = performance.now();
  for (const end = t0 + 60_000; performance.now() < end; await Bun.sleep(250)) await input("boxa", [{ kind: "text", text: "b" }]);
  const typing = { bytes: bytes - b0, frames: frames - f0 };
  const b1 = bytes, f1 = frames; await Bun.sleep(60_000);
  const still = { bytes: bytes - b1, frames: frames - f1 };
  ac.abort(); await call("POST", "/v1/panel/browsers/boxa/sign-in/cancel");
  delays.sort((a, b) => a - b);
  console.log(`BOX COST key to picture ms: median ${delays[10]}, p90 ${delays[18]}, max ${delays[19]}; typing 4 keys a second for 60 s: ${(typing.bytes / 1e6).toFixed(2)} MB, ${typing.frames} frames; a still screen for 60 s: ${(still.bytes / 1e6).toFixed(2)} MB, ${still.frames} frames`);
  // memory: the agents' browser with a large page, as docker counts it (no file cache)
  const lease = await h.holderOf("boxa").use("t");
  try {
    const id = [...box.liveBoxes][0]!;
    const mem = () => { const now = Number(docker("exec", id, "cat", "/sys/fs/cgroup/memory.current").out), file = Number(/^inactive_file (\d+)/m.exec(docker("exec", id, "cat", "/sys/fs/cgroup/memory.stat").out)?.[1] ?? 0); return Math.round((now - file) / 1048576); };
    const idle = mem();
    await lease.cdp.send("Target.createTarget", { url: "http://shop.test/heavy", background: true }); await Bun.sleep(5000);
    console.log(`BOX COST memory: ${idle} MB with no tab, ${mem()} MB with a large page (4 MB of script data, 16000 elements); limit 700 MB; machine free ${machineFree()} MB`);
  } finally { lease.release(); await h.holderOf("boxa").sleep(); }
}, 5 * 60_000);
