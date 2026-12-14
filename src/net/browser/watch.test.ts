// AGENT-1113 job 6: watch, last steps, take over and stop. The owner watches an agent's tab live, takes it over and gives it back, and
// stops an agent; the stop holds after a restart. A real Playwright tool and a plain CDP client work as agents through agentnet's gate.
// Made-up sites only (*.test on a local port). Skipped with no Chrome; the Playwright part also with no Playwright MCP: set
// PLAYWRIGHT_MCP to its cli.js (`npm i @playwright/mcp` in a folder of your own). WATCH_COST=1 measures a minute of watching.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import type { BrowserGrants } from "./gate";
import type { Cdp, Launcher } from "./types";
import type { TabView } from "./watch";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { agentByToken, createAgent } = await import("../routes");
const { ROOT } = await import("../../core/config");
const { createSession, SESSION_COOKIE } = await import("../../core/auth");
const s = await import("./store");
const h = await import("./holder");
const w = await import("./wayout");
const g = await import("./gate");
const v = await import("./watch");
import { realChrome } from "../../../test/real-chrome";
const { chromeLauncher } = await import("./chrome");
const { buildApp, makeFetch } = await import("../../server");

const chrome = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY ? null : realChrome(), PW = process.env.PLAYWRIGHT_MCP ?? "", pw = !!chrome && !!PW && existsSync(PW);
if (chrome && !pw) console.log("watch.test: the Playwright part is skipped; set PLAYWRIGHT_MCP to the cli.js of @playwright/mcp to run it");
const T = 60_000;
const until = async (ok: () => boolean, ms: number, what: string) => { const t = Date.now(); while (!ok()) { if (Date.now() - t > ms) throw new Error(`no ${what} in ${ms} ms`); await Bun.sleep(50); } };
const TYPED = "SECRET-typed-123", OWNER = "OWNER-typed-456", PAGE_TEXT = "PAGE-TEXT-789";

// ---- made-up sites ----
const hits: { host: string; path: string }[] = [];
const page = (t: string, b: string) => new Response(`<!doctype html><meta charset=utf-8><title>${t}</title><body>${b}`, { headers: { "content-type": "text/html" } });
const ANIM = `<p>${PAGE_TEXT}</p><p id=n>0</p><input id=q name=q aria-label=Search><button id=b onclick="document.title='clicked'">Go</button>
<form action=/found><input id=f name=f aria-label=Field><button id=s>Send</button></form><a id=away href="http://evil.test/">away</a>
<script>let i=0;setInterval(()=>{document.getElementById('n').textContent=++i;document.body.style.background='hsl('+(i*7%360)+',60%,80%)'},60);
document.addEventListener('keydown',e=>{console.log('key '+e.key);if(window.keyTap)window.keyTap(e.key)})</script>`;
const site = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(q) {
  const host = (q.headers.get("host") ?? "").split(":")[0]!, u = new URL(q.url);
  hits.push({ host, path: u.pathname + u.search });
  if (host !== "shop.test") return page(host, "You should not be here.");
  if (u.pathname === "/anim") return page("Anim", ANIM);
  if (u.pathname === "/found") return page("Found", "found");
  if (u.pathname === "/form") return page("Form", `<form action=/found><input id=u name=u aria-label=Name><input id=p name=p type=password aria-label=Password><button id=go>Go</button></form>`);
  return page("Plain", "plain page");
} });

// ---- agents and their grants ----
let one = { id: "", token: "" }, two = { id: "", token: "" }, boss = { id: "", token: "" };
const LIST = { sites: ["shop.test"], helpers: [], asks: [] };
const grants: BrowserGrants = { sites: (_a, browser) => (browser === "watch" || browser === "fake" ? ["shop.test"] : null), reach: () => LIST };
const gate = g.browserGate(grants);

// ---- a stand-in Chrome for the browser "fake": no process, for the stop after a restart (runs with no Chrome too) ----
const fakeCdp: Cdp = {
  async send(method, params = {}) {
    if (method === "Target.createTarget") return { targetId: "T1" };
    if (method === "Browser.getVersion") return { product: "Stand-in" };
    if (method === "Target.getTargets") return { targetInfos: [] };
    void params; return {};
  },
  on() { return () => {}; },
};
const launcher: Launcher = { async start(o) {
  if (!o.profile.includes(`${sep}fake${sep}`)) return chromeLauncher.start(o);
  let end!: () => void; const exited = new Promise<void>((r) => (end = r));
  return { pid: 999_997, cdp: fakeCdp, exited, quit: async () => end() };
} };
const serve = (gt: typeof gate) => { const mf = makeFetch(buildApp(), gt); return Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (q, sv) => mf(q, sv), websocket: gt.websocket, idleTimeout: 0 }); };
const srv = serve(gate);
const BASE = `http://127.0.0.1:${srv.port}`, CDP = `ws://127.0.0.1:${srv.port}/browsers/watch/cdp`;
const dir = mkdtempSync(join(tmpdir(), "an-watch-"));
let rootToken = "";
const later: (() => unknown)[] = [];

beforeAll(async () => {
  const make = (name: string, director = false) => { const a = createAgent({ name, boss: "root", job: "t", goal: "g", by: "test", ...(director ? { director: true } : {}) }); return { id: agentByToken(a.token)!.id, token: a.token }; };
  one = make("watch-one"); two = make("watch-two"); boss = make("watch-boss", true);
  rootToken = readFileSync(join(ROOT, "run", "root.token"), "utf8").trim();
  w.configureWayOut({ resolve: async (host) => (/\.test$/.test(host) ? { host: "127.0.0.1", port: site.port! } : null as never) });
  h.configureBrowsers({ launcher });
  rmSync(s.browsersDir(), { recursive: true, force: true });
  s.addBrowser({ name: "watch" }); s.addBrowser({ name: "fake" });
});
afterAll(async () => {
  for (const f of [...agents.map((a) => () => a.stop()), ...later, () => h.endBrowsers(), () => gate.close(), () => h.configureBrowsers({ launcher: chromeLauncher }), () => w.configureWayOut({ resolve: w.publicAddress }), () => w.closeWayOut(),
    () => v.configureWatch({ takeWaitMs: 60_000, handBackMs: 120_000 }), () => srv.stop(true), () => site.stop(true), () => rmSync(dir, { recursive: true, force: true })]) try { await f(); } catch { /* the next step still runs */ }
});

// ---- the owner's routes ----
const owner = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { authorization: `Bearer ${rootToken}` }) => {
  const r = await fetch(`${BASE}/v1/panel/browsers/${path}`, { method, headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* no body */ }
  return { status: r.status, json };
};
const tabsNow = async () => (await owner("GET", "watch/tabs")).json as { tabs: TabView[]; stopped: string[] };
/** Reads a live picture: each JPEG part. */
async function picture(tab: string, headers: Record<string, string> = { authorization: `Bearer ${rootToken}` }) {
  const ctl = new AbortController(), frames: Uint8Array[] = []; let ended = false;
  const r = await fetch(`${BASE}/v1/panel/browsers/watch/tabs/${tab}/picture`, { headers, signal: ctl.signal });
  if (r.ok) void (async () => {
    const rd = r.body!.getReader(); let buf = Buffer.alloc(0);
    try { for (;;) {
      const { value, done } = await rd.read(); if (done) break;
      buf = Buffer.concat([buf, value]);
      for (;;) {
        // a part runs from the end of its headers to the next boundary (the next part's headers come at once: no content-length)
        const head = buf.indexOf("\r\n\r\n"); if (head < 0) break;
        const end = buf.indexOf("\r\n--frame\r\n", head + 4); if (end < 0) break;
        frames.push(buf.subarray(head + 4, end)); buf = buf.subarray(end + 2);
      }
    } } catch { /* aborted */ }
    ended = true;
  })(); else await r.text().catch(() => "");
  return { status: r.status, type: r.headers.get("content-type") ?? "", frames, ended: () => ended, close: () => ctl.abort() };
}
const distinct = (fs: Uint8Array[]) => new Set(fs.map((f) => Bun.hash(f).toString())).size;
const isJpeg = (f: Uint8Array) => f[0] === 0xff && f[1] === 0xd8 && f[2] === 0xff;

// ---- a plain CDP client, as any program with the agent's token would be ----
type Answer = { result?: Record<string, any>; error?: { message: string } };
async function raw(token: string, url = CDP) {
  const ws = new WebSocket(url, { headers: { authorization: `Bearer ${token}` } } as unknown as string[]);
  const wait = new Map<number, (a: Answer) => void>(), events: { method: string; params: any; sessionId?: string; at: number }[] = [];
  let n = 0, closed: { code: number } | null = null;
  ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id !== undefined) return wait.get(m.id)?.(m); events.push({ ...m, at: Date.now() }); };
  ws.onclose = (e) => { closed = { code: e.code }; for (const f of wait.values()) f({ error: { message: "closed" } }); };
  await new Promise<void>((ok, no) => { ws.onopen = () => ok(); ws.onerror = () => no(new Error("no connection")); });
  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) => new Promise<Answer>((ok) => { const id = ++n; wait.set(id, ok); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
  const tab = async (url: string) => {
    const r = await send("Target.createTarget", { url: "about:blank" }); if (r.error) throw new Error(r.error.message);
    const targetId = r.result!.targetId as string;
    await until(() => events.some((e) => e.method === "Target.attachedToTarget" && e.params.targetInfo.targetId === targetId), 5000, "attached");
    const sessionId = events.find((e) => e.method === "Target.attachedToTarget" && e.params.targetInfo.targetId === targetId)!.params.sessionId as string;
    await send("Page.enable", {}, sessionId); await send("Runtime.enable", {}, sessionId); await send("Network.enable", {}, sessionId); await send("Runtime.runIfWaitingForDebugger", {}, sessionId);
    await send("Page.navigate", { url }, sessionId); await Bun.sleep(500);
    return { targetId, sessionId };
  };
  const js = async (sessionId: string, expression: string) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId)).result?.result?.value;
  return { ws, send, tab, js, events, closed: () => closed, close: () => ws.close() };
}
const upgradeStatus = (port: number, path: string, auth?: string) => new Promise<number>((ok) => {
  const q = request({ host: "127.0.0.1", port, path, headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", ...(auth ? { authorization: auth } : {}) } }, (r) => { r.resume(); ok(r.statusCode!); });
  q.on("upgrade", (r, sock) => { sock.destroy(); ok(r.statusCode!); }); q.on("error", () => ok(0)); q.end();
});

// ---- the agent's Playwright tool (MCP over stdio) ----
const agents: { stop(): Promise<void> }[] = [];
async function agent(name: string, token: string) {
  const cfg = join(dir, `${name}.json`), cwd = join(dir, name);
  writeFileSync(cfg, JSON.stringify({ browser: { cdpEndpoint: CDP, cdpHeaders: { Authorization: `Bearer ${token}` } } }), { mode: 0o600 });
  const p = Bun.spawn(["node", PW, "--config", cfg, "--output-dir", cwd], { cwd: dir, stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env, PLAYWRIGHT_MCP_NO_USAGE_STATISTICS: "1" } });
  const wait = new Map<number, (m: any) => void>(); let id = 0;
  void (async () => { let b = ""; for await (const c of p.stdout) { b += new TextDecoder().decode(c); for (let i; (i = b.indexOf("\n")) >= 0;) { const l = b.slice(0, i); b = b.slice(i + 1); if (!l.trim()) continue; const m = JSON.parse(l);
    if (m.id !== undefined && m.method) { p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: m.method === "roots/list" ? { roots: [] } : {} }) + "\n"); continue; } wait.get(m.id)?.(m); } } })();
  const rpc = (method: string, params: unknown) => new Promise<any>((r) => { const n = ++id; wait.set(n, r); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name, version: "1" } }); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  const call = async (tool: string, args: Record<string, unknown> = {}) => { const m = await rpc("tools/call", { name: tool, arguments: args }); const text = (m.result?.content ?? []).map((c: any) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n") || JSON.stringify(m.error); return { ok: !m.error && !m.result?.isError, text }; };
  const ref = async (label: string) => new RegExp(`(?:textbox|button) "${label}"[^\\n]*\\[ref=(\\w+)\\]`).exec((await call("browser_snapshot")).text)?.[1];
  /** A tool on the element with this name: this tool names it both as ref and as target. */
  const on = async (tool: string, label: string, more: Record<string, unknown> = {}) => { const r = await ref(label); return call(tool, { element: label, ref: r, target: r, ...more }); };
  const a = { call, ref, on, stop: async () => { p.stdin.end(); await Promise.race([p.exited, Bun.sleep(3000)]); p.kill(); await p.exited; } };
  agents.push(a); return a;
}
/** Every file that agentnet wrote under its home, but Chrome's own folder (it holds the page, as any browser does). */
const homeFiles = (d = ROOT): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = join(d, e.name);
  if (e.isDirectory()) return p.endsWith(`${sep}profile`) ? [] : homeFiles(p);
  return e.isFile() ? [p] : [];
});
const homeHas = (needle: string) => homeFiles().filter((f) => { try { return statSync(f).size < 50e6 && readFileSync(f).includes(needle); } catch { return false; } });

// ======================= with no Chrome =======================

test("a step is the kind of an agent's call, never its text; an address keeps no query", () => {
  expect(v.stepOf("Page.navigate", { url: "https://shop.test/a/b?q=secret#x" })).toEqual({ did: "opened", address: "https://shop.test/a/b" });
  expect(v.stepOf("Input.dispatchMouseEvent", { type: "mousePressed", clickCount: 1 })).toEqual({ did: "clicked" });
  expect(v.stepOf("Input.dispatchMouseEvent", { type: "mousePressed", clickCount: 2 })).toBeNull(); // the second press of a double click
  expect(v.stepOf("Input.dispatchMouseEvent", { type: "mouseMoved" })).toBeNull();
  expect(v.stepOf("Input.dispatchMouseEvent", { type: "mouseWheel" })).toEqual({ did: "scrolled" });
  expect(v.stepOf("Input.insertText", { text: TYPED })).toEqual({ did: "typed" });
  expect(v.stepOf("Input.dispatchKeyEvent", { type: "keyDown", text: "a" })).toEqual({ did: "typed" });
  expect(v.stepOf("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", text: "\r" })).toEqual({ did: "pressed" });
  expect(v.stepOf("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowDown" })).toEqual({ did: "pressed" });
  expect(v.stepOf("Input.dispatchKeyEvent", { type: "keyUp", key: "a" })).toBeNull();
  expect(v.stepOf("Runtime.evaluate", { expression: TYPED })).toBeNull();
  expect(v.shortAddress("file:///etc/hosts")).toBe("");
  expect(JSON.stringify(["Page.navigate", "Input.insertText", "Input.dispatchKeyEvent"].map((m) => v.stepOf(m, { url: `http://shop.test/?q=${TYPED}`, text: TYPED, type: "keyDown" })))).not.toContain(TYPED);
});

test("the owner's input is checked: kinds, places from 0 to 1, lengths, at most 100 events", () => {
  expect(v.ownerEvents({ events: [{ kind: "mouse", action: "down", x: 0.5, y: 0.25 }, { kind: "key", action: "down", key: "Enter", text: "\r" }, { kind: "text", text: OWNER }] })).toHaveLength(3);
  for (const bad of [null, {}, { events: [] }, { events: [{ kind: "mouse", action: "down", x: 2, y: 0 }] }, { events: [{ kind: "mouse", action: "drag", x: 0, y: 0 }] },
    { events: [{ kind: "key", action: "down", key: "" }] }, { events: [{ kind: "text", text: "x".repeat(2001) }] }, { events: [{ kind: "run", text: "x" }] },
    { events: Array.from({ length: 101 }, () => ({ kind: "text", text: "a" })) }]) expect(v.ownerEvents(bad)).toBeNull();
});

test("every route of job 6 is the owner's: no credential, an agent's token and the director's token get no answer", async () => {
  const paths: [string, string][] = [["GET", "watch/tabs"], ["GET", "watch/tabs/T1/picture"], ["POST", "watch/tabs/T1/take"], ["POST", "watch/tabs/T1/hand-back"],
    ["POST", "watch/tabs/T1/input"], ["POST", "watch/agents/watch-one/stop"], ["POST", "watch/agents/watch-one/allow"]];
  for (const [m, p] of paths) {
    expect([m, p, (await owner(m, p, undefined, {})).status]).toEqual([m, p, 401]);
    expect([m, p, (await owner(m, p, undefined, { authorization: `Bearer ${one.token}` })).status]).toEqual([m, p, 403]);
    expect([m, p, (await owner(m, p, undefined, { authorization: `Bearer ${boss.token}` })).status]).toEqual([m, p, 403]);
  }
  expect((await owner("GET", "watch/tabs")).json).toEqual({ tabs: [], stopped: [] }); // asleep: no tabs, and nothing woke it
  expect(h.holderOf("watch").view().state).toBe("asleep");
});

test("the panel stream sends the frame tab when a tab opens, changes hands and closes; a stream with an agent's token gets none", async () => {
  const { startTopic } = await import("../topics");
  const got: [string, any][] = [], agentGot: unknown[] = [];
  const run = startTopic("browsers", { cid: "c1", auth: "session", write: (e, d) => { if (e === "tab") got.push([e, d]); } });
  const run2 = startTopic("browsers", { cid: "c2", auth: "agent", write: (e, d) => { if (e === "tab") agentGot.push(d); } });
  const t = new v.TabWatch("fake", "TT", "watch-one", fakeCdp, "S");
  t.step("Input.insertText", { text: TYPED }); t.take(); t.handBack(); t.close();
  for (const r of [run, run2]) if ("stop" in r) r.stop();
  expect(got.map(([, d]) => [d.browser, d.tab.id, d.tab.held, d.tab.steps.length, !!d.tab.closed])).toEqual([["fake", "TT", "agent", 0, false], ["fake", "TT", "agent", 1, false],
    ["fake", "TT", "owner", 1, false], ["fake", "TT", "agent", 1, false], ["fake", "TT", "agent", 1, true]]);
  expect(JSON.stringify(got)).not.toContain(TYPED);
  expect(agentGot).toEqual([]);
});

test("a slow reader ends with the last picture: a frame it had no room for waits and goes when it reads again", async () => {
  let send: (jpeg: Uint8Array) => void = () => {};
  const tab = { watch: (frame: (jpeg: Uint8Array) => void) => { send = frame; return () => {}; } } as unknown as Parameters<typeof v.pictureResponse>[0];
  const ab = new AbortController(), res = v.pictureResponse(tab, ab.signal), reader = res.body!.getReader();
  for (let i = 1; i <= 20; i++) send(new TextEncoder().encode(`picture ${i}`)); // the page moves, the reader reads nothing; then the page stands still
  const dec = new TextDecoder(); let got = "";
  for (;;) { // read all there is, until nothing comes for 200 ms
    const r = await Promise.race([reader.read(), Bun.sleep(200).then(() => null)]);
    if (!r || r.done) break;
    got += dec.decode(r.value, { stream: true });
  }
  ab.abort();
  const pictures = [...got.matchAll(/picture \d+/g)].map((m) => m[0]);
  expect(pictures.at(-1)).toBe("picture 20");
  expect(pictures.length).toBeLessThan(20); // and it still skips: a slow reader gets no pile of old pictures
  expect(got.endsWith("picture 20\r\n--frame\r\ncontent-type: image/jpeg\r\n\r\n")).toBe(true);
});

// ======================= with a real Chrome =======================
const NEXT_PART = "\r\n--frame\r\ncontent-type: image/jpeg\r\n\r\n";

test.skipIf(!chrome)("a real <img> shows a picture of exactly one frame: the next part's headers come with it", async () => {
  const dir = join(s.browsersDir(), "img-one"); mkdirSync(join(dir, "profile"), { recursive: true, mode: 0o700 });
  const run = await chromeLauncher.start({ profile: join(dir, "profile"), control: true, args: ["--headless=new"] });
  let sent = 0;
  const srv1 = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (q) => new URL(q.url).pathname === "/pic"
    ? v.pictureResponse({ watch: (frame) => { setTimeout(() => { sent++; frame(one); }, 50); return () => {}; } }, q.signal) // ONE frame, then a still page
    : new Response("<!doctype html><img id=i src=/pic>", { headers: { "content-type": "text/html" } }) });
  let one = new Uint8Array(0);
  try {
    const at = async (url: string) => {
      const { targetId } = await run.cdp!.send("Target.createTarget", { url }) as { targetId: string };
      return (await run.cdp!.send("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string }).sessionId;
    };
    const shot = await at("about:blank");
    one = Buffer.from(((await run.cdp!.send("Page.captureScreenshot", { format: "jpeg", quality: 60 }, shot)) as { data: string }).data, "base64");
    const pg = await at(`http://127.0.0.1:${srv1.port}/`);
    await until(() => sent === 1, 5000, "the one frame"); await Bun.sleep(1500);
    const width = ((await run.cdp!.send("Runtime.evaluate", { expression: "document.getElementById('i').naturalWidth", returnByValue: true }, pg)).result as { value: number }).value;
    expect(sent).toBe(1);
    expect(width).toBeGreaterThan(0);
  } finally { await run.quit().catch(() => {}); srv1.stop(true); rmSync(dir, { recursive: true, force: true }); }
}, T);

test.skipIf(!chrome)("the picture opens for the owner's login and a paired device the same way as other panel pictures; no token in the address", async () => {
  const c = await raw(one.token), t = await c.tab("http://shop.test/anim");
  const sid = createSession("test"), cookie = `${SESSION_COOKIE}=${sid}`;
  const same = await picture(t.targetId, { cookie, "sec-fetch-site": "same-origin" }); // what an <img> on agentnet's page sends
  expect(same.status).toBe(200); expect(same.type).toBe("multipart/x-mixed-replace; boundary=frame");
  await until(() => same.frames.length > 0, 5000, "a frame"); same.close();
  expect((await picture(t.targetId, { cookie, "sec-fetch-site": "cross-site" })).status).toBe(403); // another site's <img>
  // a paired device: its app sends the device token as a header
  const start = await (await fetch(`${BASE}/v1/pair/start`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "phone" }) })).json() as { device_code: string; user_code: string };
  expect((await fetch(`${BASE}/v1/panel/pair/approve`, { method: "POST", headers: { authorization: `Bearer ${rootToken}`, "content-type": "application/json" }, body: JSON.stringify({ user_code: start.user_code }) })).status).toBe(200);
  const dev = await (await fetch(`${BASE}/v1/pair/poll`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device_code: start.device_code }) })).json() as { access_token: string };
  const device = await picture(t.targetId, { authorization: `Bearer ${dev.access_token}` });
  expect(device.status).toBe(200); await until(() => device.frames.length > 0, 5000, "a frame"); device.close();
  process.env.AGENTNET_PANEL_LOGIN = "off"; // panel login off: this computer opens it with no credential
  try { const here = await picture(t.targetId, {}); expect(here.status).toBe(200); here.close(); } finally { delete process.env.AGENTNET_PANEL_LOGIN; }
  expect((await picture(t.targetId, {})).status).toBe(401);
  c.close();
}, T);

test.skipIf(!chrome)("the picture comes only while the owner watches, moves, ends with its reader, and is in no file", async () => {
  const peek = await h.holderOf("watch").use("test-peek"); let made = 0;
  const off = peek.cdp.on((m) => { if (m.method === "Page.screencastFrame") made++; });
  try {
    const c = await raw(two.token), t = await c.tab("http://shop.test/anim?who=" + TYPED);
    const list = await tabsNow();
    expect(list.tabs.map((x) => [x.agent, x.address, x.held, x.watchers])).toContainEqual(["watch-two", "http://shop.test/anim", "agent", 0]);
    await Bun.sleep(800); expect(made).toBe(0); // nobody watches: no pictures are made
    const p = await picture(t.targetId);
    await until(() => p.frames.length >= 8, 8000, "8 frames");
    expect(p.frames.every(isJpeg)).toBe(true); expect(distinct(p.frames)).toBeGreaterThanOrEqual(5); // it moves
    expect((await tabsNow()).tabs.find((x) => x.id === t.targetId)!.watchers).toBe(1);
    expect(c.events.some((e) => e.method === "Page.screencastFrame")).toBe(false); // the agent sees none of the owner's pictures
    p.close(); await Bun.sleep(500); const after = made; await Bun.sleep(800);
    expect(made).toBe(after); // the reader went: no more pictures
    expect(homeHas("/9j/")).toEqual([]); // no JPEG (base64) in agentnet's files: logs, database, browser.json
    c.close();
  } finally { off(); peek.release(); }
}, T);

test.skipIf(!chrome)("a still page's one picture ends with the next boundary: a browser shows a part only when that comes", async () => {
  const c = await raw(two.token), t = await c.tab("http://shop.test/found");
  const ctl = new AbortController(); let text = "";
  try {
    const r = await fetch(`${BASE}/v1/panel/browsers/watch/tabs/${t.targetId}/picture`, { headers: { authorization: `Bearer ${rootToken}` }, signal: ctl.signal });
    const rd = r.body!.getReader(), dec = new TextDecoder("latin1");
    void (async () => { try { for (;;) { const { value, done } = await rd.read(); if (done) break; text += dec.decode(value); } } catch { /* aborted */ } })();
    await until(() => text.length > 200 && text.endsWith(NEXT_PART), 8000, "a picture");
    // a still page: wait until nothing more comes, then the last part on the wire must be closed already
    for (let n = -1, k = 0; n !== text.length && k < 10; k++) { n = text.length; await Bun.sleep(1500); }
    expect(text.startsWith("--frame\r\ncontent-type: image/jpeg\r\n\r\n\xff\xd8")).toBe(true);
    expect(text.endsWith(NEXT_PART)).toBe(true);
  } finally { ctl.abort(); c.close(); }
}, T);

test.skipIf(!chrome)("the picture moves while the agent's window is minimised, and while it is behind another window", async () => {
  const c = await raw(one.token), t = await c.tab("http://shop.test/anim");
  const peek = await h.holderOf("watch").use("test-peek");
  try {
    const { windowId } = await peek.cdp.send("Browser.getWindowForTarget", { targetId: t.targetId });
    await peek.cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "minimized" } }); await Bun.sleep(500);
    const p = await picture(t.targetId); const from = Date.now();
    await until(() => p.frames.length >= 6, 10_000, "6 frames while minimised"); // one still each second (watch.ts QUIET_MS)
    expect(distinct(p.frames)).toBeGreaterThanOrEqual(5);
    console.log(`watch.test: minimised window, ${p.frames.length} frames in ${Date.now() - from} ms`);
    p.close();
    await peek.cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } }); await Bun.sleep(300);
    // behind another window: Chrome still paints it
    const cover = await peek.cdp.send("Target.createTarget", { url: "about:blank", newWindow: true }), cw = await peek.cdp.send("Browser.getWindowForTarget", { targetId: cover.targetId });
    const b = (await peek.cdp.send("Browser.getWindowBounds", { windowId })).bounds as { left: number; top: number; width: number; height: number };
    await peek.cdp.send("Browser.setWindowBounds", { windowId: cw.windowId, bounds: { left: b.left - 20, top: Math.max(0, b.top - 20), width: b.width + 40, height: b.height + 40 } });
    await peek.cdp.send("Target.activateTarget", { targetId: cover.targetId }); await Bun.sleep(500);
    const q = await picture(t.targetId), at = Date.now();
    await until(() => q.frames.length >= 15, 5000, "15 frames behind another window");
    console.log(`watch.test: window behind another, ${q.frames.length} frames in ${Date.now() - at} ms`);
    q.close(); await peek.cdp.send("Target.closeTarget", { targetId: cover.targetId });
  } finally { peek.release(); c.close(); }
}, T);

test.skipIf(!pw)("a real Playwright tool at work: the picture moves, last steps say opened, clicked, typed, pressed; never the text", async () => {
  const A = await agent("watch-one", one.token);
  expect((await A.call("browser_navigate", { url: "http://shop.test/anim?who=" + TYPED })).text).toContain("Page Title: Anim");
  const tab = (await tabsNow()).tabs.find((x) => x.agent === "watch-one" && x.address === "http://shop.test/anim")!;
  const p = await picture(tab.id);
  expect((await A.on("browser_click", "Go")).ok).toBe(true);
  expect((await A.on("browser_type", "Search", { text: TYPED })).ok).toBe(true);
  expect((await A.call("browser_press_key", { key: "Enter" })).ok).toBe(true);
  await until(() => p.frames.length >= 5, 5000, "frames"); expect(distinct(p.frames)).toBeGreaterThanOrEqual(3); p.close();
  const steps = (await tabsNow()).tabs.find((x) => x.id === tab.id)!.steps;
  expect(steps.map((x) => x.did)).toEqual(expect.arrayContaining(["opened", "clicked", "typed", "pressed"]));
  expect(steps.every((x) => x.address === "http://shop.test/anim")).toBe(true);
  const all = JSON.stringify(await tabsNow());
  for (const no of [TYPED, PAGE_TEXT, "?who"]) expect([no, all.includes(no)]).toEqual([no, false]);
}, T);

test.skipIf(!pw)("take over: the Playwright tool's call waits and goes on after hand back", async () => {
  const A = await agent("watch-two", two.token);
  await A.call("browser_navigate", { url: "http://shop.test/anim" });
  const tab = (await tabsNow()).tabs.find((x) => x.agent === "watch-two")!;
  const ref = await A.ref("Go");
  expect((await owner("POST", `watch/tabs/${tab.id}/take`)).json.tab.held).toBe("owner");
  let done = 0; const click = A.call("browser_click", { element: "Go", ref, target: ref }).then((r) => { done = Date.now(); return r; });
  await Bun.sleep(2500); expect(done).toBe(0); // it waits while the owner holds the tab
  const back = Date.now(); expect((await owner("POST", `watch/tabs/${tab.id}/hand-back`)).json.tab.held).toBe("agent");
  const r = await click; expect(r.ok).toBe(true); expect(done).toBeGreaterThanOrEqual(back);
  expect((await tabsNow()).tabs.find((x) => x.id === tab.id)!.steps.at(-1)!.did).toBe("clicked");
}, T);

test.skipIf(!chrome)("take over: the owner's clicks and keys reach the page only; the agent gets no picture, no text, no key, and waits", async () => {
  const c = await raw(one.token), t = await c.tab("http://shop.test/anim");
  await c.send("Runtime.addBinding", { name: "keyTap" }, t.sessionId); // a binding that the agent put in the page before
  const box = await c.js(t.sessionId, "(()=>{const r=document.getElementById('f').getBoundingClientRect(),a=document.getElementById('away').getBoundingClientRect();return {x:(r.x+r.width/2)/innerWidth,y:(r.y+r.height/2)/innerHeight,ax:(a.x+a.width/2)/innerWidth,ay:(a.y+a.height/2)/innerHeight}})()");
  const p = await picture(t.targetId);
  expect((await owner("POST", `watch/tabs/${t.targetId}/take`)).status).toBe(200);
  const from = c.events.length, sentAt = Date.now();
  const text = c.js(t.sessionId, "document.body.innerText"), shot = c.send("Page.captureScreenshot", {}, t.sessionId);
  let answered = 0; void text.then(() => { answered = Date.now(); }); void shot.then(() => { answered = Date.now(); });
  const click = (x: number, y: number) => [{ kind: "mouse", action: "down", x, y }, { kind: "mouse", action: "up", x, y }];
  expect((await owner("POST", `watch/tabs/${t.targetId}/input`, { events: [...click(box.x, box.y), { kind: "text", text: OWNER }, { kind: "key", action: "down", key: "Enter", code: "Enter", text: "\r" }, { kind: "key", action: "up", key: "Enter", code: "Enter" }] })).status).toBe(204);
  await until(() => hits.some((x) => x.path === `/found?f=${OWNER}`), 5000, "the owner's form at the site"); // it reached the page
  await Bun.sleep(300);
  expect(answered).toBe(0); // no page text and no picture while the owner holds it
  const held = JSON.stringify(c.events.slice(from));
  for (const no of [OWNER, "consoleAPICalled", "bindingCalled", "Network.", "screencastFrame"]) expect([no, held.includes(no)]).toEqual([no, false]);
  expect((await owner("POST", `watch/tabs/${t.targetId}/hand-back`)).status).toBe(200);
  await text; await shot; expect(answered).toBeGreaterThanOrEqual(sentAt);
  expect(homeHas(OWNER)).toEqual([]); // not in a log, not in the database
  p.close(); c.close();
}, T);

test.skipIf(!chrome)("take over: typing as a person types: capitals, signs, arrows, Backspace, Delete, select all, composed letters, Tab, paste, Enter submits", async () => {
  const c = await raw(one.token), t = await c.tab("http://shop.test/form");
  const box = await c.js(t.sessionId, "(()=>{const r=document.getElementById('u').getBoundingClientRect();return {x:(r.x+r.width/2)/innerWidth,y:(r.y+r.height/2)/innerHeight}})()");
  const p = await picture(t.targetId);
  expect((await owner("POST", `watch/tabs/${t.targetId}/take`)).status).toBe(200);
  // a key as the panel sends it: modifiers Alt 1, Control 2, Meta 4, Shift 8; the text only for a printed sign, never for Enter
  const k = (key: string, code: string, modifiers = 0) => {
    const text = key.length === 1 && !(modifiers & 6) ? { text: key } : {};
    return [{ kind: "key", action: "down", key, code, modifiers, ...text }, { kind: "key", action: "up", key, code, modifiers }];
  };
  const send = async (events: unknown[]) => { expect((await owner("POST", `watch/tabs/${t.targetId}/input`, { events })).status).toBe(204); await Bun.sleep(150); };
  await send([{ kind: "mouse", action: "down", x: box.x, y: box.y, clicks: 1 }, { kind: "mouse", action: "up", x: box.x, y: box.y, clicks: 1 }]);
  await send([...k("a", "KeyA"), ...k("B", "KeyB", 8), ...k("@", "Digit2", 8), ...k("1", "Digit1")]); // aB@1
  await send([...k("ArrowLeft", "ArrowLeft"), ...k("ArrowLeft", "ArrowLeft"), ...k("Backspace", "Backspace"), ...k("Delete", "Delete")]); // a1
  await send([...k("a", "KeyA", 4), ...k("x", "KeyX")]); // Cmd+A, then x replaces all: x
  await send([{ kind: "text", text: "é ğ" }]); // letters that come by composition
  await send([...k("Tab", "Tab"), { kind: "text", text: OWNER }]); // the password field, pasted
  await send(k("Enter", "Enter"));
  await until(() => hits.some((x) => x.path.startsWith("/found?u=")), 5000, "the form at the site");
  const q = new URLSearchParams(hits.find((x) => x.path.startsWith("/found?u="))!.path.split("?")[1]);
  expect([q.get("u"), q.get("p")]).toEqual(["xé ğ", OWNER]);
  expect(homeHas(OWNER)).toEqual([]);
  expect((await owner("POST", `watch/tabs/${t.targetId}/hand-back`)).status).toBe(200);
  p.close(); c.close();
}, T);

test("a key as Chrome's keyboard sends it: key code, Enter's \\r, no text with Cmd or Control, a Mac's editing command, Cmd as Control elsewhere", () => {
  const down = (key: string, code: string, modifiers = 0, text?: string) => ({ kind: "key" as const, action: "down" as const, key, code, modifiers, ...(text ? { text } : {}) });
  expect(v.keyParams(down("Enter", "Enter"), false)).toEqual({ type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 0, text: "\r", unmodifiedText: "\r" });
  expect(v.keyParams(down("@", "Digit2", 8, "@"), false)).toMatchObject({ type: "keyDown", windowsVirtualKeyCode: 50, modifiers: 8, text: "@" });
  expect(v.keyParams(down("Backspace", "Backspace"), true)).toEqual({ type: "rawKeyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8, modifiers: 0, commands: ["deleteBackward"] });
  expect(v.keyParams(down("ArrowLeft", "ArrowLeft", 8), true)).toMatchObject({ windowsVirtualKeyCode: 37, commands: ["moveLeftAndModifySelection"] });
  expect(v.keyParams(down("a", "KeyA", 4, "a"), true)).toEqual({ type: "rawKeyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 4, commands: ["selectAll"] });
  expect(v.keyParams(down("a", "KeyA", 4, "a"), false)).toEqual({ type: "rawKeyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 }); // Cmd from a Mac: Control on Linux
  expect(v.keyParams(down("Tab", "Tab"), true)).toEqual({ type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 0 });
  expect(v.keyParams({ kind: "key", action: "up", key: "a", code: "KeyA", text: "a" }, true)).toEqual({ type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 0 });
  expect(v.keyCodeOf(undefined, "ğ")).toBe(0);
});

test("the owner's key takes its modifiers; a wrong one is no input", () => {
  expect(v.ownerEvents({ events: [{ kind: "key", action: "down", key: "a", code: "KeyA", modifiers: 4 }] })).toEqual([{ kind: "key", action: "down", key: "a", code: "KeyA", modifiers: 4 }]);
  for (const modifiers of [-1, 16, 1.5, "4"]) expect(v.ownerEvents({ events: [{ kind: "key", action: "down", key: "a", modifiers }] })).toBeNull();
});

test.skipIf(!chrome)("take over: a page outside the agent's list stops, also for the owner's click", async () => {
  const c = await raw(one.token), t = await c.tab("http://shop.test/anim");
  const a = await c.js(t.sessionId, "(()=>{const r=document.getElementById('away').getBoundingClientRect();return {x:(r.x+r.width/2)/innerWidth,y:(r.y+r.height/2)/innerHeight}})()");
  await owner("POST", `watch/tabs/${t.targetId}/take`);
  const from = hits.length;
  await owner("POST", `watch/tabs/${t.targetId}/input`, { events: [{ kind: "mouse", action: "down", x: a.x, y: a.y }, { kind: "mouse", action: "up", x: a.x, y: a.y }] });
  await Bun.sleep(1000);
  expect(hits.slice(from).filter((x) => x.host === "evil.test")).toEqual([]);
  await owner("POST", `watch/tabs/${t.targetId}/hand-back`); c.close();
}, T);

test.skipIf(!chrome)("take over: a call that waits too long ends with a plain sentence; the input needs the owner's hold; the page gone hands back", async () => {
  v.configureWatch({ takeWaitMs: 800, handBackMs: 1500 });
  try {
    const c = await raw(two.token), t = await c.tab("http://shop.test/anim");
    expect((await owner("POST", `watch/tabs/${t.targetId}/input`, { events: [{ kind: "text", text: "x" }] })).status).toBe(409);
    await owner("POST", `watch/tabs/${t.targetId}/take`);
    const r = await c.send("Runtime.evaluate", { expression: "1+1", returnByValue: true }, t.sessionId);
    expect(r.error?.message).toBe("agentnet: the owner has control of this tab now. Try again later.");
    const p = await picture(t.targetId); await Bun.sleep(1800);
    expect((await tabsNow()).tabs.find((x) => x.id === t.targetId)!.held).toBe("owner"); // a picture is open: the owner is there
    p.close();
    await Bun.sleep(2000);
    expect((await tabsNow()).tabs.find((x) => x.id === t.targetId)!.held).toBe("agent"); // no picture for the time: back by itself
    expect((await c.send("Runtime.evaluate", { expression: "1+1", returnByValue: true }, t.sessionId)).result?.result?.value).toBe(2);
    c.close();
  } finally { v.configureWatch({ takeWaitMs: 60_000, handBackMs: 120_000 }); }
}, T);

test.skipIf(!chrome)("Stop ends the agent's access at once: its line, its tabs and its pictures; Allow gives it back", async () => {
  const c = await raw(two.token), t = await c.tab("http://shop.test/anim"), p = await picture(t.targetId);
  await until(() => p.frames.length > 0, 5000, "a frame");
  const r = await owner("POST", "watch/agents/watch-two/stop");
  expect(r.json.stopped).toContain("watch-two");
  await until(() => !!c.closed(), 2000, "closed line"); expect(c.closed()!.code).toBe(1008);
  await until(() => p.ended(), 2000, "the picture's end");
  expect((await tabsNow()).tabs.filter((x) => x.agent === "watch-two")).toEqual([]);
  expect(await upgradeStatus(srv.port!, "/browsers/watch/cdp", `Bearer ${two.token}`)).toBe(403);
  expect((await owner("POST", "watch/agents/watch-two/allow")).json.stopped).not.toContain("watch-two");
  const d = await raw(two.token); expect((await d.send("Target.getTargets")).error).toBeUndefined(); d.close();
}, T);

test.skipIf(!chrome)("Stop while the owner holds the tab: the agent's waiting calls never reach the browser", async () => {
  const c = await raw(two.token), t = await c.tab("http://shop.test/anim"), lease = await h.holderOf("watch").use("agentnet");
  const real = lease.cdp.send, sent: string[] = [];
  lease.cdp.send = ((m: string, p?: Record<string, unknown>, sid?: string) => { sent.push(`${m} ${JSON.stringify(p ?? {})}`); return real.call(lease.cdp, m, p, sid); }) as typeof real;
  try {
    await owner("POST", `watch/tabs/${t.targetId}/take`);
    void c.send("Runtime.evaluate", { expression: "fetch('/late')" }, t.sessionId); await Bun.sleep(300);
    await owner("POST", "watch/agents/watch-two/stop"); await Bun.sleep(500);
    expect(sent.some((x) => x.startsWith("Target.closeTarget"))).toBe(true);
    expect(sent.filter((x) => x.includes("/late"))).toEqual([]);
  } finally { lease.cdp.send = real; lease.release(); await owner("POST", "watch/agents/watch-two/allow"); c.close(); }
}, T);

test.skipIf(!chrome || !process.env.WATCH_COST)("cost: a minute of watching a page that changes all the time", async () => {
  const c = await raw(one.token), t = await c.tab("http://shop.test/anim");
  const pid = h.holderOf("watch").pid()!;
  const cpu = () => { const out = Bun.spawnSync(["ps", "-A", "-o", "pid=,ppid=,time="]).stdout.toString().trim().split("\n").map((l) => l.trim().split(/\s+/));
    const kids = new Set([String(pid)]); for (let i = 0; i < 3; i++) for (const [p2, pp] of out) if (kids.has(pp!)) kids.add(p2!);
    const sec = (x: string) => x.split(":").reduce((a, b) => a * 60 + Number(b), 0);
    return out.filter(([p2]) => kids.has(p2!)).reduce((a, [, , tm]) => a + sec(tm!), 0) + process.cpuUsage().user / 1e6 + process.cpuUsage().system / 1e6; };
  const c0 = cpu(); await Bun.sleep(60_000); const idle = cpu() - c0;
  const p = await picture(t.targetId); const c1 = cpu(); await Bun.sleep(60_000); const watched = cpu() - c1;
  const bytes = p.frames.reduce((a, f) => a + f.length, 0); p.close();
  console.log(`watch.test COST: 60 s not watched ${idle.toFixed(1)} s CPU; 60 s watched ${watched.toFixed(1)} s CPU, ${p.frames.length} frames, ${(bytes / 1e6).toFixed(1)} MB (Chrome processes + agentnet)`);
  c.close();
}, 200_000);

// ======================= last: a new gate stands for a restart of agentnet =======================

test("a stop holds after a restart of agentnet, until the owner allows the agent again", async () => {
  expect((await owner("POST", "fake/agents/watch-one/stop")).json.stopped).toEqual(["watch-one"]);
  const f = join(s.browsersDir(), ".stopped.json");
  expect(statSync(f).mode & 0o777).toBe(0o600);
  const again = g.browserGate(grants), srv2 = serve(again); later.push(() => srv2.stop(true), () => again.close());
  expect(await upgradeStatus(srv2.port!, "/browsers/fake/cdp", `Bearer ${one.token}`)).toBe(403);
  expect(await upgradeStatus(srv2.port!, "/browsers/fake/cdp", `Bearer ${two.token}`)).toBe(101); // only that agent
  expect((await owner("GET", "fake/tabs")).json.stopped).toEqual(["watch-one"]);
  expect((await owner("POST", "fake/agents/watch-one/allow")).json.stopped).toEqual([]);
  expect(await upgradeStatus(srv2.port!, "/browsers/fake/cdp", `Bearer ${one.token}`)).toBe(101);
  await owner("POST", "fake/agents/watch-one/stop");
  expect((await owner("DELETE", "fake")).status).toBe(200); // the browser goes: its stops go too
  expect(v.loadStopped().size).toBe(0);
}, T);
