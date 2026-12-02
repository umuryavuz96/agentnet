#!/usr/bin/env node
// Frame-by-frame numbers of the split's open and close (web/src/next/split, components/ChatDock.vue), on the running
// service's page or a built one.
//
//   node scripts/split-frames.mjs [--url http://127.0.0.1:3096] [--dist DIR] [--out DIR] [--reduced] [--only chat,panel,beside]
//
// It opens the Agents page at 1920x1080 dark in headless system Chrome and opens and closes the split three ways:
//   chat    a map card's chat beside the map,
//   panel   a card's details panel beside the map,
//   beside  the details panel right of an open chat.
// The split's container is the box a pane brings (`.cd > .cd-pane`, `.cd > .cd-insp`); its contents are what stands in
// it (the chat, the panel). In every frame it reads three edges as they are drawn (a view transition's pictures, or the
// boxes themselves): the container's left edge, the contents' left edge and the right edge of what stands left of the
// container (the page, or the chat beside a panel). It counts the frames with
//   gap    the container's left edge away from its neighbour's right edge (bare ground between them, or one over the other),
//   ride   the contents somewhere else in the container than where they rest,
//   empty  the container on screen without its contents.
// Each way runs twice: in real time, one sample per drawn frame (the frames are recorded with --out), and with the motion
// paused and set to every 16 ms (--step). `travel` is how far the container's left edge went and `fade` the lowest
// opacity it had: under --reduced nothing may travel.
// With --out it saves samples.json, summary.json and, per phase, the recorded frames, a contact sheet (<phase>.jpg, one
// frame per 60 ms of the motion) and <phase>.mp4 (real time, then four times slower; needs ffmpeg).
// Exit code 1 when a count is not 0. Every non-GET request is dropped, so the run changes nothing on the service.
// Playwright: set PLAYWRIGHT to the package's folder when it is not installed here.
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname, resolve } from "node:path";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");
const BASE = opt("--url", "http://127.0.0.1:3096"), DIST = opt("--dist", null), OUT = opt("--out", null);
const REDUCED = args.includes("--reduced"), ONLY = opt("--only", "chat,panel,beside").split(",");
const W = Number(opt("--width", 1920)), H = Number(opt("--height", 1080)), STEP = Number(opt("--step", 16));

// ---------- in the page: the three edges of one frame ----------
function sampler() {
  const CONTAINERS = { chat: "cd-pane", panel: "cd-insp" };
  const num = (s) => parseFloat(s) || 0;
  const shift = (t) => (!t || t === "none" ? 0 : new DOMMatrixReadOnly(t).m41);
  const shown = (el) => !!el && el.getClientRects().length > 0;
  /** the split's direct boxes by what they are: the page, and each container */
  const boxes = () => {
    const cd = document.querySelector(".cd"), out = { page: cd?.querySelector(":scope > .cd-page") ?? null };
    for (const [kind, cls] of Object.entries(CONTAINERS)) out[kind] = cd?.querySelector(`:scope > .${cls}`) ?? null;
    return out;
  };
  // a view transition names the boxes it moves; a box that leaves keeps its name's old picture after it is gone
  let names = {}, inTransition = 0;
  const learn = () => { for (const [what, el] of Object.entries(boxes())) { const n = el && getComputedStyle(el).viewTransitionName; if (n && n !== "none") names[what] = n; } };
  const pictures = () => document.getAnimations().filter((a) => a.effect?.pseudoElement?.startsWith("::view-transition"));
  /** the motion of the split itself: a view transition's pictures, and whatever runs on the split's own boxes */
  const runs = () => [...pictures(), ...Object.values(boxes()).flatMap((el) => el?.getAnimations() ?? [])];
  /** a name's picture as drawn: the new one, else the old one; its group may clip it */
  function picture(name, live) {
    const grp = `::view-transition-group(${name})`;
    if (![...live].some((p) => p.endsWith(`(${name})`))) return null;
    const root = document.documentElement, g = getComputedStyle(root, grp), gl = shift(g.transform), gr = gl + num(g.width), clips = g.overflow !== "visible";
    // a picture with a run of its own is there; where neither has one (the page's stand still), both are
    const has = (side) => live.has(`::view-transition-${side}(${name})`);
    for (const side of ["new", "old"].filter((s) => has(s) || (!has("new") && !has("old")))) {
      const i = getComputedStyle(root, `::view-transition-${side}(${name})`);
      if (i.display === "none" || !num(i.width)) continue;
      const l = gl + shift(i.transform), r = l + num(i.width);
      return { l: clips ? Math.max(l, gl) : l, r: clips ? Math.min(r, gr) : r, at: l, opacity: num(g.opacity) * num(i.opacity), side };
    }
    return null;
  }
  const opacity = (el, stop) => { let o = 1; for (let e = el; e && e !== stop; e = e.parentElement) o *= num(getComputedStyle(e).opacity); return o; };
  function read() {
    const live = new Set(pictures().map((a) => a.effect.pseudoElement));
    if (live.size) learn(); else if (!inTransition) names = {};
    const els = boxes(), cd = document.querySelector(".cd"), out = { t: performance.now(), vt: live.size > 0, moving: runs().length > 0, rest: cd?.getBoundingClientRect().right ?? 0, view: innerWidth };
    for (const [what, el] of Object.entries(els)) {
      const pic = names[what] ? picture(names[what], live) : null, r = shown(el) ? el.getBoundingClientRect() : null;
      if (!pic && !r) continue;
      // the box's own left edge as drawn (`at`): a clipped picture still stands where its box stands
      const o = out[what] = pic ? { l: pic.at, r: pic.r, opacity: pic.opacity, pictured: pic.side } : { l: r.left, r: r.right, opacity: opacity(el, cd.parentElement) };
      // the contents: what stands in the container (after the divider, where it has one)
      const inner = what !== "page" && r ? el.lastElementChild : null;
      if (inner && shown(inner)) { const ir = inner.getBoundingClientRect(); o.inner = { l: ir.left - r.left + o.l, opacity: opacity(inner, el) }; }
      else if (what !== "page" && !r) o.inner = "pictured"; // an old picture holds its contents as they were
    }
    return out;
  }
  // the stepped pass: the motion is paused as it starts, then set to one time after another
  const held = { on: false, runs: null };
  const watch = () => { if (!held.on || held.runs) return; const now = runs(); if (now.length) { held.runs = now; for (const a of now) { a.pause(); a.currentTime = 0; } } else requestAnimationFrame(watch); };
  const start = document.startViewTransition?.bind(document);
  if (start) document.startViewTransition = (cb) => {
    learn(); inTransition++;
    const t = start(async () => { await cb(); learn(); });
    void t.finished.catch(() => {}).finally(() => { inTransition--; });
    return t;
  };
  const state = { run: 0, samples: [] };
  const tick = (run) => { if (run !== state.run) return; state.samples.push(read()); requestAnimationFrame(() => tick(run)); };
  window.__split = {
    hold() { held.on = true; held.runs = null; requestAnimationFrame(watch); },
    held: () => !!held.runs,
    length: () => Math.max(...held.runs.map((a) => Number(a.effect.getComputedTiming().endTime))),
    seek(ms) { for (const a of held.runs) a.currentTime = ms; return read(); },
    release() { for (const a of held.runs ?? []) { try { a.finish(); } catch { /* a transition that has gone */ } } held.runs = null; held.on = false; },
    start() { state.samples = []; const run = ++state.run; requestAnimationFrame(() => tick(run)); },
    stop() { state.run++; return { origin: performance.timeOrigin, samples: state.samples }; },
    /** true once nothing of the split moves */
    still: () => !runs().length && !document.documentElement.className.includes("an-vt-") && !document.querySelector(".cd [data-leaving]"),
    read,
  };
}

// ---------- the numbers of one phase ----------
const EPS = 0.75;
const max = (a) => Math.round(Math.max(0, ...a) * 10) / 10;
/** `kind`: the container that comes or goes; `left`: what stands left of it; `opens`: it comes. */
function judge(frames, kind, left, opens) {
  const there = frames.filter((f) => f[kind]?.inner?.l !== undefined), rest = (opens ? there.at(-1) : there[0])?.[kind];
  const off = rest ? rest.inner.l - rest.l : 0;
  const gaps = [], rides = [], lefts = [], fades = [];
  let empty = 0, moving = 0;
  for (const f of frames) {
    if (f.moving) moving++;
    const box = f[kind], side = f[left];
    // a container that is not there takes no room: the page then ends at the split's right edge
    if (side && (box || left === "page")) gaps.push(Math.abs((box ? box.l : f.rest) - side.r));
    if (!box) continue;
    lefts.push(box.l); fades.push(box.opacity);
    if (box.l >= f.view - 1 || box.opacity < 0.01) continue; // not on screen
    if (!box.inner || (box.inner !== "pictured" && box.inner.opacity < 0.99)) empty++;
    else if (box.inner !== "pictured") rides.push(Math.abs(box.inner.l - box.l - off));
  }
  const over = (a) => a.filter((v) => v > EPS).length;
  return { frames: frames.length, moving, gap: over(gaps), gapMax: max(gaps), ride: over(rides), rideMax: max(rides), empty,
    travel: lefts.length ? Math.round(Math.max(...lefts) - Math.min(...lefts)) : 0, fade: fades.length ? Math.round(Math.min(...fades) * 100) / 100 : 1 };
}

// ---------- the page ----------
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const context = await browser.newContext({ viewport: { width: W, height: H }, colorScheme: "dark", reducedMotion: REDUCED ? "reduce" : "no-preference" });
const page = await context.newPage();
await page.route("**/*", (route) => {
  const req = route.request(), url = new URL(req.url());
  if (req.method() !== "GET") return route.abort();
  if (DIST && url.origin === new URL(BASE).origin && !url.pathname.startsWith("/v1/")) {
    const file = resolve(DIST, url.pathname === "/" ? "index.html" : "." + url.pathname);
    if (existsSync(file)) return route.fulfill({ body: readFileSync(file), contentType: TYPES[extname(file)] ?? "application/octet-stream" });
  }
  return route.continue();
});
await page.addInitScript(sampler);
const CARD = ".cd-page .fcard[data-id]";
const load = async () => {
  await page.goto(`${BASE}/#/agents`);
  await page.waitForSelector(CARD, { timeout: 15000 });
  await page.waitForTimeout(2500); // the map's own entrance
};
await load();
// an idle agent's card first: its chat stays as it is while the run goes on
// (a notice may lie over the map's top: a card whose Details button it covers is left out)
const card = await page.evaluate((sel) => [...document.querySelectorAll(sel)].filter((c) => { const d = c.querySelector(".fdet")?.getBoundingClientRect(); return d && c.contains(document.elementFromPoint(d.left + d.width / 2, d.top + d.height / 2)); })
  .sort((a, b) => Number(b.getAttribute("data-s") === "idle") - Number(a.getAttribute("data-s") === "idle"))[0]?.getAttribute("data-id"), CARD);
if (!card) { console.error("split-frames: needs a map card"); process.exit(2); }
const onCard = (pick) => page.evaluate(([sel, id, pick]) => {
  const c = [...document.querySelectorAll(sel)].find((e) => e.getAttribute("data-id") === id);
  if (!c) return null;
  if (pick) { const r = c.querySelector(pick).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  // a point on the card that nothing covers and no button takes
  const r = c.getBoundingClientRect();
  for (const fy of [0.6, 0.8, 0.4]) for (const fx of [0.15, 0.3, 0.5]) { const x = r.left + r.width * fx, y = r.top + r.height * fy, hit = document.elementFromPoint(x, y); if (hit && c.contains(hit) && !hit.closest("button,a")) return { x, y }; }
  return null;
}, [CARD, card, pick ?? null]).then((at) => {
  // the map is the service's own: an agent that ended while the run went on takes its card with it
  if (!at) { console.error(`split-frames: the card of ${card} left the map or is covered; run again`); process.exit(2); }
  return at;
});
const click = async (pick) => { const at = await onCard(pick); await page.mouse.click(at.x, at.y); };
// each way: its container, what stands left of it, and the clicks that open and close it
const WAYS = {
  chat: { kind: "chat", left: "page", open: () => click(), close: () => page.locator(".cd-pane .tabs button").first().click() },
  panel: { kind: "panel", left: "page", open: () => click(".fdet"), close: () => page.locator(".cd-insp [data-close]").click() },
  beside: { kind: "panel", left: "chat", before: () => click(), open: () => page.locator('.cd-pane button[aria-label*="etails"]').first().click(), close: () => page.locator(".cd-insp [data-close]").click(), after: () => page.locator(".cd-pane .tabs button").first().click() },
};
const settle = async () => {
  await page.waitForTimeout(250);
  await page.waitForFunction(() => window.__split.still(), null, { timeout: 5000 }).catch(() => {});
};
const quiet = async (fn) => { if (!fn) return; await fn(); await settle(); await page.waitForTimeout(700); };

if (OUT) { rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true }); }
const cdp = await context.newCDPSession(page);
// the recorded frames are the window's: a window as small as the page has its own bar cut the page short
if (OUT) { const { windowId } = await cdp.send("Browser.getWindowForTarget"); await cdp.send("Browser.setWindowBounds", { windowId, bounds: { width: W, height: H + 200 } }); }
let shots = null;
cdp.on("Page.screencastFrame", (f) => { shots?.push({ at: f.metadata.timestamp * 1000, data: f.data }); void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
/** The recorded frames of one phase as files, a contact sheet and a film: real time, then four times slower. */
function film(phase, frames, t0, t1) {
  const dir = resolve(OUT, phase); mkdirSync(dir, { recursive: true });
  const kept = frames.filter((f) => f.at >= t0 - 200 && f.at <= t1 + 500);
  if (kept.length < 2) return 0;
  kept.forEach((f, i) => writeFileSync(resolve(dir, `${String(i).padStart(3, "0")}.jpg`), Buffer.from(f.data, "base64")));
  const list = kept.map((f, i) => `file '${resolve(dir, `${String(i).padStart(3, "0")}.jpg`)}'\nduration ${(((kept[i + 1]?.at ?? f.at + 400) - f.at) / 1000).toFixed(4)}`).join("\n");
  writeFileSync(resolve(dir, "frames.txt"), list + `\nfile '${resolve(dir, `${String(kept.length - 1).padStart(3, "0")}.jpg`)}'\n`);
  const CUT = `crop=${W}:min(ih\\,${H}):0:0,pad=${W}:${H}:0:0`; // the page out of the window's frame (a first frame may still be the old window's)
  const ff = (a) => spawnSync("ffmpeg", ["-loglevel", "error", "-y", ...a], { stdio: ["ignore", "ignore", "inherit"] }).status === 0;
  const src = ["-f", "concat", "-safe", "0", "-i", resolve(dir, "frames.txt")];
  ff([...src, ...src, "-filter_complex", `[0:v]${CUT},fps=60[a];[1:v]${CUT},setpts=4*PTS,fps=60[b];[a][b]concat=n=2:v=1,format=yuv420p[v]`, "-map", "[v]", "-movflags", "+faststart", resolve(OUT, `${phase}.mp4`)]);
  // the sheet: the frame nearest to every 60 ms of the motion, ten of them
  const near = (t) => kept.reduce((b, f, i) => (Math.abs(f.at - t) < Math.abs(kept[b].at - t) ? i : b), 0);
  const picks = Array.from({ length: 10 }, (_, k) => near(t0 + k * 60));
  ff([...picks.flatMap((i) => ["-i", resolve(dir, `${String(i).padStart(3, "0")}.jpg`)]), "-filter_complex", `${picks.map((_, i) => `[${i}:v]${CUT},scale=768:-1[s${i}]`).join(";")};${picks.map((_, i) => `[s${i}]`).join("")}xstack=inputs=10:layout=${picks.map((_, i) => `${(i % 5) * 768}_${Math.floor(i / 5) * 432}`).join("|")}`, resolve(OUT, `${phase}.jpg`)]);
  return kept.length;
}

const results = {}, all = { live: {}, step: {} };
// pass 1, in real time: one sample per drawn frame, and the frames themselves
for (const way of ONLY) {
  const w = WAYS[way];
  await quiet(w.before);
  for (const dir of ["open", "close"]) {
    const phase = `${way}-${dir}`;
    if (OUT) { shots = []; await cdp.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 1 }); }
    await page.evaluate(() => window.__split.start());
    await page.waitForTimeout(150); // some still frames first
    await w[dir]();
    await settle();
    await page.waitForTimeout(700); // the page's own answer to its new size counts too
    const { origin, samples } = await page.evaluate(() => window.__split.stop());
    if (OUT) await cdp.send("Page.stopScreencast");
    const moved = samples.filter((s) => s.moving), t0 = moved[0]?.t ?? samples[0].t, t1 = moved.at(-1)?.t ?? t0;
    const recorded = OUT ? film(phase, shots, origin + t0, origin + t1) : 0;
    for (const s of samples) s.t = Math.round((s.t - t0) * 10) / 10;
    all.live[phase] = samples;
    results[phase] = { live: { ...judge(samples, w.kind, w.left, dir === "open"), ms: Math.round(t1 - t0), recorded } };
  }
  await quiet(w.after);
}
shots = null;
// pass 2, on a fresh page: the motion set to every STEP ms
await page.mouse.move(2, 2);
await load();
for (const way of ONLY) {
  const w = WAYS[way];
  await quiet(w.before);
  for (const dir of ["open", "close"]) {
    const phase = `${way}-${dir}`;
    await page.evaluate(() => window.__split.hold());
    await w[dir]();
    const moves = await page.waitForFunction(() => window.__split.held(), null, { timeout: 1500 }).then(() => true, () => false);
    const frames = [], length = moves ? await page.evaluate(() => window.__split.length()) : 0;
    for (let t = 0; ; t += STEP) {
      const at = Math.min(t, length), s = moves ? await page.evaluate((ms) => window.__split.seek(ms), at) : await page.evaluate(() => window.__split.read());
      s.t = Math.round(at); s.moving = moves;
      frames.push(s);
      if (at >= length) break;
    }
    await page.evaluate(() => window.__split.release());
    await settle();
    all.step[phase] = frames;
    results[phase] = { ...judge(frames, w.kind, w.left, dir === "open"), ms: Math.round(length), ...results[phase] };
  }
  await quiet(w.after);
}
if (OUT) {
  writeFileSync(resolve(OUT, "samples.json"), JSON.stringify(all));
  writeFileSync(resolve(OUT, "summary.json"), JSON.stringify(results, null, 2));
}
await browser.close();

let failed = false;
console.log(`card: ${card}${REDUCED ? " (Reduce Motion)" : ""}`);
for (const [phase, r] of Object.entries(results)) {
  const l = r.live, bad = r.gap + r.ride + r.empty + l.gap + l.ride + l.empty + (REDUCED ? r.travel + l.travel : 0) > 0;
  failed ||= bad;
  console.log(`${bad ? "FAIL" : "PASS"} ${phase}: frames=${r.frames} ms=${r.ms} gap=${r.gap} (max ${r.gapMax} px) ride=${r.ride} (max ${r.rideMax} px) empty=${r.empty} travel=${r.travel} fade=${r.fade} | live frames=${l.moving} ms=${l.ms} gap=${l.gap} (max ${l.gapMax} px) ride=${l.ride} (max ${l.rideMax} px) empty=${l.empty} travel=${l.travel} fade=${l.fade}${l.recorded ? ` recorded=${l.recorded}` : ""}`);
}
process.exit(failed ? 1 : 0);
