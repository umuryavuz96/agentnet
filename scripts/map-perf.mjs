#!/usr/bin/env node
// Render counts and main-thread cost of the 2D map, on the running service's real data.
//
//   node scripts/map-perf.mjs build <outDir>            a prod build with Vue's devtools events on (for render counts)
//   node scripts/map-perf.mjs [--dist DIR] [--agents N] [--counts] [--url http://127.0.0.1:3096]
//
// The page is the service's own page (or DIST, served in its place) in headless Chrome. Its event stream is replaced by one
// this script drives: the first frame is the service's real snapshot (cloned up to N agents), so a state change or a message
// can be sent on demand. Every non-GET request is dropped, so the run changes nothing on the service.
// Inputs go one per drawn frame, so a machine whose display is off (headless Chrome then draws 7 to 30 frames a second)
// gives the same work per frame; msPerFrame is main-thread time over the frames the main thread committed.
// Playwright: set PLAYWRIGHT to the package's folder when it is not installed here.
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { resolve, extname } from "node:path";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };

if (args[0] === "build") {
  const { build } = await import("vite"), vue = (await import("@vitejs/plugin-vue")).default;
  await build({ configFile: false, root: resolve("web"), base: "./", logLevel: "warn", plugins: [vue({ features: { prodDevtools: true } })], build: { outDir: resolve(args[1]), emptyOutDir: true, assetsDir: "assets" } });
  process.exit(0);
}

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");
const BASE = opt("--url", "http://127.0.0.1:3096"), DIST = opt("--dist", null), N = Number(opt("--agents", 0)), COUNTS = args.includes("--counts");

// ---------- data: the real snapshot and teams, cloned up to N agents ----------
const stream = (await fetch(`${BASE}/v1/panel/stream`, { signal: AbortSignal.timeout(5000) })).body.getReader();
let head = "";
while (!/event: hello\ndata: .*\n/.test(head)) { const { value, done } = await stream.read(); if (done) break; head += new TextDecoder().decode(value); }
await stream.cancel();
const hello = JSON.parse(/event: hello\ndata: (.*)\n/.exec(head)[1]);
let teams = (await (await fetch(`${BASE}/v1/panel/teams`)).json()).teams;
const real = Object.values(hello.agents).filter((a) => a.life === "live");
if (N > real.length) {
  const root = real.find((a) => a.name === "root"), pool = real.filter((a) => a !== root);
  const agents = root ? { [root.id]: root } : {}, made = [];
  const total = N - (root ? 1 : 0), per = 20;
  for (let i = 0; i < total; i++) {
    const src = structuredClone(pool[i % pool.length] ?? root), g = Math.floor(i / per), name = `agent-${g + 1}-${(i % per) + 1}`;
    const state = ["working", "idle", "working", "waiting", "idle"][i % 5];
    Object.assign(src, { id: "perf" + i, name, life: "live", state, boss: i % per === 0 ? "root" : `agent-${g + 1}-1`, bg: [] });
    agents[src.id] = src; made.push({ g, name });
  }
  hello.agents = agents;
  teams = [...new Set(made.map((m) => m.g))].map((g) => ({ id: "team-" + g, name: `Team ${g + 1}`, goal: "Measured copy of a real team.", lead: `agent-${g + 1}-1`, project: null, created: 0, state: "active", members: made.filter((m) => m.g === g).map((m) => m.name) }));
}

const browser = await chromium.launch({ headless: true, channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, colorScheme: "dark" });
await ctx.addInitScript((snap) => {
  localStorage.setItem("anv-mode", "map"); localStorage.setItem("anv-dim", "2d");
  const Real = window.EventSource;
  window.EventSource = class extends EventTarget {
    static CLOSED = 2;
    constructor(u) {
      if (!String(u).includes("panel/stream")) return new Real(u);
      super(); this.readyState = 1; window.__es = this;
      setTimeout(() => { this.dispatchEvent(new Event("open")); this.send("hello", snap); }, 20);
      this.ping = setInterval(() => this.send("ping", {}), 10000);
    }
    send(ev, data) { this.dispatchEvent(new MessageEvent(ev, { data: JSON.stringify(data) })); }
    close() { clearInterval(this.ping); }
  };
  window.__renders = {};
  // Vue also reports "updated" for a component each time one of its slot functions is called, so an update counts only when
  // the instance holds a new rendered tree.
  const seen = new WeakMap();
  window.__VUE_DEVTOOLS_GLOBAL_HOOK__ = { enabled: true, on() {}, once() {}, off() {}, appRecords: [], emit(ev, ...a) {
    if (ev !== "component:updated" && ev !== "component:added") return;
    const c = a[3]; if (!c || seen.get(c) === c.subTree) return;
    seen.set(c, c.subTree);
    const t = c.type, name = typeof t === "function" ? "(node slot)" : t.__name || t.name || "(anonymous)";
    const k = ev === "component:added" ? "+" + name : name;
    window.__renders[k] = (window.__renders[k] || 0) + 1;
  } };
}, hello);
await ctx.route("**/*", async (route) => {
  const r = route.request(), u = new URL(r.url());
  if (r.method() !== "GET") return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  if (u.pathname.endsWith("/v1/panel/teams")) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ teams }) });
  if (DIST && (u.pathname === "/" || u.pathname.startsWith("/assets/"))) {
    const f = resolve(DIST, "." + (u.pathname === "/" ? "/index.html" : u.pathname));
    if (existsSync(f)) return route.fulfill({ body: readFileSync(f), contentType: { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" }[extname(f)] ?? "application/octet-stream" });
  }
  return route.continue();
});
const page = await ctx.newPage(), errors = [];
page.on("pageerror", (e) => errors.push(String(e))); page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(`${BASE}/#/agents?view=2d`);
await page.waitForSelector(".fcard"); await page.waitForTimeout(4000);
const cdp = await ctx.newCDPSession(page);

// ---------- trace helpers ----------
async function trace(run) {
  const events = [];
  const on = (m) => events.push(...m.value);
  cdp.on("Tracing.dataCollected", on);
  await cdp.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.frame", "toplevel", "__metadata"] } });
  await page.evaluate(() => { window.__renders = {}; console.timeStamp("perf-start"); });
  await run();
  await page.evaluate(() => console.timeStamp("perf-end"));
  const renders = await page.evaluate(() => window.__renders);
  const done = new Promise((ok) => cdp.once("Tracing.tracingComplete", ok));
  await cdp.send("Tracing.end"); await done; cdp.off("Tracing.dataCollected", on);
  const stamp = (s) => events.find((e) => e.name === "TimeStamp" && e.args?.data?.message === s);
  const a = stamp("perf-start"), b = stamp("perf-end");
  const main = events.filter((e) => e.pid === a.pid && e.tid === a.tid && e.ph === "X" && e.ts >= a.ts && e.ts <= b.ts);
  const tasks = main.filter((e) => /RunTask$/.test(e.name)).sort((x, y) => x.ts - y.ts);
  // nested run loops would count twice: keep only tasks that are not inside an earlier one
  let end = 0; const top = tasks.filter((t) => { if (t.ts < end) return false; end = t.ts + t.dur; return true; });
  const busy = top.reduce((s, t) => s + t.dur, 0) / 1000;
  const frames = Math.max(1, main.filter((e) => e.name === "Commit").length);
  const part = (n) => +(main.filter((e) => e.name === n).reduce((s, e) => s + e.dur, 0) / 1000 / frames).toFixed(2);
  // script time: the union of the intervals in which JavaScript runs (they nest)
  let to = 0, js = 0;
  for (const e of main.filter((x) => /^(FunctionCall|EventDispatch|FireAnimationFrame|TimerFire|RunMicrotasks|v8\.callFunction)$/.test(x.name)).sort((x, y) => x.ts - y.ts)) { const s0 = Math.max(e.ts, to), s1 = e.ts + e.dur; if (s1 > s0) { js += s1 - s0; to = s1; } }
  // --long: what each task over 16 ms spent its time on
  if (args.includes("--long")) for (const t of top.filter((x) => x.dur > 16000).slice(0, 6)) {
    const by = {}; for (const e of main) if (e !== t && e.ts >= t.ts && e.ts < t.ts + t.dur) by[e.name] = (by[e.name] || 0) + (e.dur ?? 0) / 1000;
    console.error("long", (t.dur / 1000).toFixed(1), "ms at", ((t.ts - a.ts) / 1000).toFixed(0), Object.entries(by).filter(([, v]) => v > 1).sort((x, y) => y[1] - x[1]).slice(0, 7).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(", "));
  }
  return { frames, busyMs: +busy.toFixed(1), msPerFrame: +(busy / frames).toFixed(2), longestMs: +(Math.max(0, ...top.map((t) => t.dur)) / 1000).toFixed(1), over16: top.filter((t) => t.dur > 16000).length,
    perFrame: { script: +(js / 1000 / frames).toFixed(2), style: part("UpdateLayoutTree"), layout: part("Layout"), paint: part("Paint"), prepaint: part("PrePaint"), layerize: part("Layerize") },
    ...(COUNTS ? { cardRenders: renders.AgentCard ?? 0, renders } : {}) };
}
const view = () => page.evaluate(() => document.querySelector(".vue-flow__transformationpane").style.transform);
/** Sends `n` input events, one per drawn frame, as a hand on a 60 Hz screen would. */
async function paced(n, send) {
  const sent = [];
  for (let i = 0; i < n; i++) {
    sent.push(send(i));
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => ok())));
  }
  await Promise.all(sent);
  await page.waitForTimeout(400);
}
/** A camera scenario: its trace, and how many of ten views taken along the way differ (0 or 1: the camera never moved). */
async function camera(n, send) {
  const views = new Set();
  const r = await trace(() => paced(n, async (i) => { await send(i); if (i % (n / 10) === 0) views.add(await view()); }));
  return { inputs: n, viewsSeen: views.size, ...r };
}
/** Waits until the camera has been still for a second. */
async function rest() {
  for (let was = await view(), still = 0; still < 4; ) { await page.waitForTimeout(250); const now = await view(); still = now === was ? still + 1 : 0; was = now; }
}
const mouse = (type, x, y, extra = {}) => cdp.send("Input.dispatchMouseEvent", { type, x, y, ...extra });
const wave = (i) => Math.sin((i / 60) * Math.PI); // 2 s there and back
const results = { agents: Object.values(hello.agents).filter((a) => a.life === "live").length, cards: await page.locator(".fcard").count() };

// trackpad two-finger pan, the pointer resting over the cards
await mouse("mouseMoved", 960, 540);
await page.waitForTimeout(600);
results.panWheel = await camera(300, (i) => mouse("mouseWheel", 960, 540, { deltaX: 14 * wave(i + 15), deltaY: 9 * wave(i + 45) }));
await rest();
// drag pan from an empty spot
const empty = await page.evaluate(() => { for (let y = 70; y < 1000; y += 23) for (let x = 300; x < 1600; x += 37) { const e = document.elementFromPoint(x, y); if (e?.closest(".vue-flow__pane") && !e.closest(".fcard, .fquiet, .frg-h")) return [x, y]; } return null; });
if (!empty) throw new Error("no empty spot to drag the map from");
await mouse("mouseMoved", empty[0], empty[1]); await page.waitForTimeout(600); // the hover the pointer left ends before the drag is measured
await mouse("mousePressed", empty[0], empty[1], { button: "left", clickCount: 1 });
results.panDrag = await camera(300, (i) => mouse("mouseMoved", empty[0] + 260 * Math.sin(i / 40), empty[1] + 120 * Math.sin(i / 23), { button: "left", buttons: 1 }));
await mouse("mouseReleased", empty[0], empty[1], { button: "left" });
await rest();
// pinch zoom
results.zoom = await camera(240, (i) => mouse("mouseWheel", 960, 540, { deltaX: 0, deltaY: 1.6 * Math.sign(Math.sin((i / 60) * Math.PI) || 1), modifiers: 2 }));
await rest();
await page.locator(".fm .fit").click(); await mouse("mouseMoved", 5, 5); await page.waitForTimeout(1500);

// one agent changes state (working to idle and back), then reports a new line
const pick = Object.values(hello.agents).find((a) => a.life === "live" && a.name !== "root" && a.state === "working") ?? Object.values(hello.agents).find((a) => a.life === "live" && a.name !== "root");
const push = (ev, data) => page.evaluate(([e, d]) => window.__es.send(e, d), [ev, data]);
const one = async (patch) => trace(async () => { await push("agent", { id: pick.id, patch }); await page.waitForTimeout(1000); });
results.stateChange = await one({ state: pick.state === "working" ? "idle" : "working" });
results.stateBack = await one({ state: pick.state });
results.doingChange = await one({ doing: "Running the test suite" });
results.message = await trace(async () => { await push("msg", { id: 9e9, from: pick.name, to: "root", kind: "report", body: "perf", at: Date.now() }); await page.waitForTimeout(2200); });
// nothing happens: the clock tick (2 s) and the team poll (5 s) still run
results.idle5s = await trace(() => page.waitForTimeout(5200));
results.errors = errors.slice(0, 5);
console.log(JSON.stringify(results, null, 1));
await browser.close();
