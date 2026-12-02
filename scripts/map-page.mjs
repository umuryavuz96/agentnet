// The 2D map on the running service's real data, in headless Chrome, for scripts that measure it (map-perf, map-draw).
// The page is the service's own page (or a build in DIST, served in its place). Its event stream is replaced by one the
// caller drives: the first frame is the service's real snapshot (cloned up to N agents). Every non-GET request is dropped,
// so a run changes nothing on the service.
// Playwright: set PLAYWRIGHT to the package's folder when it is not installed here.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, extname } from "node:path";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };

/** The real snapshot and teams; with `n` over the live count, cloned into teams of 20 under the director. With `grow`
 *  over the live count the real shape is kept instead: each copy joins its source's boss and teams. With `file` the data
 *  is kept there and read back on the next run. */
export async function snapshot(base, n = 0, grow = 0, file = null) {
  // `file`: the data of an earlier run, so two builds are measured on the same agents
  if (file && existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const data = await fresh(base, n, grow);
  if (file) writeFileSync(file, JSON.stringify(data));
  return data;
}
async function fresh(base, n, grow) {
  const stream = (await fetch(`${base}/v1/panel/stream`, { signal: AbortSignal.timeout(5000) })).body.getReader();
  let head = "";
  while (!/event: hello\ndata: .*\n/.test(head)) { const { value, done } = await stream.read(); if (done) break; head += new TextDecoder().decode(value); }
  await stream.cancel();
  const hello = JSON.parse(/event: hello\ndata: (.*)\n/.exec(head)[1]);
  let teams = (await (await fetch(`${base}/v1/panel/teams`)).json()).teams;
  const real = Object.values(hello.agents).filter((a) => a.life === "live");
  if (n > real.length) {
    const root = real.find((a) => a.name === "root"), pool = real.filter((a) => a !== root);
    const agents = root ? { [root.id]: root } : {}, made = [];
    const total = n - (root ? 1 : 0), per = 20;
    for (let i = 0; i < total; i++) {
      const src = structuredClone(pool[i % pool.length] ?? root), g = Math.floor(i / per), name = `agent-${g + 1}-${(i % per) + 1}`;
      const state = ["working", "idle", "working", "waiting", "idle"][i % 5];
      Object.assign(src, { id: "perf" + i, name, life: "live", state, boss: i % per === 0 ? "root" : `agent-${g + 1}-1`, bg: [] });
      agents[src.id] = src; made.push({ g, name });
    }
    hello.agents = agents;
    teams = [...new Set(made.map((m) => m.g))].map((g) => ({ id: "team-" + g, name: `Team ${g + 1}`, goal: "Measured copy of a real team.", lead: `agent-${g + 1}-1`, project: null, created: 0, state: "active", members: made.filter((m) => m.g === g).map((m) => m.name) }));
  }
  if (grow > real.length) {
    const pool = real.filter((a) => a.name !== "root");
    for (let i = 0; pool.length && real.length + i < grow; i++) {
      const src = pool[i % pool.length], name = `${src.name}-copy${i + 1}`;
      hello.agents["grow" + i] = { ...structuredClone(src), id: "grow" + i, name, bg: [] };
      for (const t of teams) if (t.members.includes(src.name)) t.members.push(name);
    }
  }
  return { hello, teams, live: Object.values(hello.agents).filter((a) => a.life === "live").length };
}

/** Runs in the page before its scripts: the map view is chosen and the event stream is one the script drives (window.__es). */
export function fakeStream(snap) {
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
}

/** A 1920x1080 dark context whose page gets `data` (from snapshot()) and, with `dist`, that build instead of the service's.
 *  `unpaced` lets Chrome draw as fast as it can: a headless Chrome on a Mac whose display is off draws about 15 frames a
 *  second otherwise, too few to see a 200 ms animation. */
export async function openContext({ data, dist = null, reduce = false, unpaced = false }) {
  const require = createRequire(import.meta.url);
  const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");
  const browser = await chromium.launch({ headless: true, channel: "chrome", args: unpaced ? ["--disable-gpu-vsync", "--disable-frame-rate-limit"] : [] });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, colorScheme: "dark", reducedMotion: reduce ? "reduce" : "no-preference" });
  await ctx.addInitScript(fakeStream, data.hello);
  await ctx.route("**/*", async (route) => {
    const r = route.request(), u = new URL(r.url());
    if (r.method() !== "GET") return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    if (u.pathname.endsWith("/v1/panel/teams")) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ teams: data.teams }) });
    if (dist && (u.pathname === "/" || u.pathname.startsWith("/assets/"))) {
      const f = resolve(dist, "." + (u.pathname === "/" ? "/index.html" : u.pathname));
      if (existsSync(f)) return route.fulfill({ body: readFileSync(f), contentType: TYPES[extname(f)] ?? "application/octet-stream" });
    }
    return route.continue();
  });
  return { browser, ctx };
}
