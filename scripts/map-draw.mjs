#!/usr/bin/env node
// The 2D map's draw, measured frame by frame on the running service's real data (see map-page.mjs).
//
//   node scripts/map-draw.mjs [--dist DIR] [--agents N | --grow N] [--data FILE] [--join] [--reduce] [--lines] [--out DIR] [--url http://127.0.0.1:3096]
//
// Every 16 ms the page writes down each node's box and opacity and each line's ends and how far it is drawn.
// The check (exit 1 when it fails):
//   moved      nodes that change place on screen after they first show            must be 0
//   offCard    lines whose end is not on its card (or start not on its boss) while drawn   must be 0
//   early      lines fully drawn while the card they reach is still unseen        must be 0
//   overlap    most pairs of cards that overlap in one frame, where both stand still or one is coming in   must be 0
//   crossing   most pairs that overlap while one of them moves to its new place (told, not checked: cards that
//              change rows pass each other)
//   lenFlat    1 when the longest line is over twice the shortest and is set to no more time   must be 0
//   lenOrder   pairs of lines where the one a quarter longer is set to less time   must be 0
//   drawMs     from the first thing shown to the last change                       must be at most CAP
// --data FILE keeps the agents of this run in FILE, and a later run reads them from it (the same data for two builds).
// --join adds one agent after the draw and checks the same for the change (cards move first, the new card draws after).
// --lines also prints each line that drew, shortest first: length, the time it is set to, when it is seen to start and end.
// --out DIR also saves the screen every 33 ms (frames/*.jpg), a contact sheet and an mp4 (needs ffmpeg).
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { snapshot, openContext } from "./map-page.mjs";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const BASE = opt("--url", "http://127.0.0.1:3096"), DIST = opt("--dist", null), OUT = opt("--out", null);
const JOIN = args.includes("--join"), REDUCE = args.includes("--reduce"), LINES = args.includes("--lines");
const CAP = 800, STEP = 33;

const data = await snapshot(BASE, Number(opt("--agents", 0)), Number(opt("--grow", 0)), opt("--data", null));
const { browser, ctx } = await openContext({ data, dist: DIST, reduce: REDUCE, unpaced: true });

/** In the page: one sample per drawn frame (16 ms apart at least), from the first frame on. */
await ctx.addInitScript(() => {
  const S = (window.__draw = { on: true, samples: [] });
  const num = (v) => Math.round(v * 10) / 10;
  let lastT = -100;
  function sample(t) {
    if (!S.on) return;
    requestAnimationFrame(sample);
    if (t - lastT < 16) return;
    lastT = t;
    const host = document.querySelector(".fm-fiber"); if (!host) return;
    const pre = host.classList.contains("pre"), nodes = [], lines = [];
    for (const n of host.querySelectorAll(".vue-flow__node")) {
      const el = n.firstElementChild; if (!el) continue;
      const r = n.getBoundingClientRect(), cs = getComputedStyle(el);
      nodes.push({ id: n.dataset.id, x: num(r.x), y: num(r.y), w: num(r.width), h: num(r.height), o: pre ? 0 : +(+cs.opacity).toFixed(3), grow: parseFloat(el.style.getPropertyValue("--mgrow")) || 0, gone: n.classList.contains("fm-gone") });
    }
    for (const p of host.querySelectorAll(".fb[data-k]")) {
      const cs = getComputedStyle(p), L = p.getTotalLength(), m = p.getScreenCTM(); if (!L || !m) continue;
      const dashed = cs.strokeDasharray !== "none", f = dashed ? Math.max(0, Math.min(1, 1 - parseFloat(cs.strokeDashoffset))) : 1;
      const at = (d) => { const q = p.getPointAtLength(d).matrixTransform(m); return [num(q.x), num(q.y)]; };
      // its length on the map (before zoom) and how long its draw is set to take, read from the running animation
      const an = p.getAnimations().find((x) => x.effect?.getKeyframes().some((kf) => kf.strokeDashoffset != null));
      lines.push({ k: p.dataset.k, up: p.dataset.up, f: +f.toFixed(3), o: pre ? 0 : +(+cs.opacity).toFixed(3), a: at(0), b: at(L), len: num(L), ms: an ? num(+an.effect.getComputedTiming().duration) : null });
    }
    S.samples.push({ t: num(t), pre, zoom: +(document.querySelector(".vue-flow__transformationpane")?.style.transform.match(/scale\(([\d.]+)\)/)?.[1] ?? 1), nodes, lines });
  }
  requestAnimationFrame(sample);
});

const page = await ctx.newPage(), errors = [];
page.on("pageerror", (e) => errors.push(String(e))); page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const cdp = await ctx.newCDPSession(page), shots = [];
if (OUT) {
  cdp.on("Page.screencastFrame", (f) => { shots.push({ t: f.metadata.timestamp * 1000, data: f.data }); void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 80, everyNthFrame: 2 });
}
await page.goto(`${BASE}/#/agents?view=2d`);
await page.waitForSelector(".fm-fiber:not(.pre) .fcard");
await page.waitForTimeout(3500);
const take = () => page.evaluate(() => { const s = window.__draw.samples; window.__draw.samples = []; return s; });
const runs = [{ name: "load", samples: await take() }];
if (JOIN) {
  // one more agent in the team with the most agents on the map, under the boss of its first one, so that team's cards change places
  const live = Object.values(data.hello.agents).filter((a) => a.life === "live"), on = (t) => live.filter((a) => t.members.includes(a.name));
  const team = data.teams.filter((t) => t.state === "active").sort((x, y) => on(y).length - on(x).length)[0], src = (team && on(team)[0]) ?? live.find((a) => a.name !== "root") ?? live[0];
  if (team) team.members.push("draw-join");
  await page.evaluate((src) => window.__es.send("agent", { id: "draw-join", patch: { ...src, id: "draw-join", name: "draw-join", state: "working" } }), src);
  await page.waitForTimeout(3500);
  runs.push({ name: "join", samples: await take() });
}
await page.evaluate(() => { window.__draw.on = false; });
if (OUT) await cdp.send("Page.stopScreencast");
await browser.close();

// ---------- the numbers ----------
const isCard = (id) => !id.startsWith("f:");
const dist = (p, r) => Math.hypot(Math.max(r.x - p[0], 0, p[0] - (r.x + r.w)), Math.max(r.y - p[1], 0, p[1] - (r.y + r.h)));
function measure(samples, before = new Map()) {
  const seen = new Map(before), moved = new Map(), off = new Set(), early = new Set();
  let first = null, last = null, overlap = 0, overlapFrames = 0, crossing = 0, crossingFrames = 0, prev = null;
  for (const s of samples) {
    const vis = s.nodes.filter((n) => n.o > 0.05), byId = new Map(s.nodes.map((n) => [n.id, n]));
    if (first == null && (vis.some((n) => !before.has(n.id)) || (before.size && prev && changed(prev, s)))) first = s.t;
    for (const n of vis) {
      const at = seen.get(n.id);
      if (!at) { seen.set(n.id, { x: n.x, y: n.y, t: s.t, old: false }); continue; }
      // a node that was there before this run may move (that is the FLIP); one that came in during it may not
      if (at.old) continue;
      const d = Math.hypot(n.x - at.x, n.y - at.y); if (d > 0.5) moved.set(n.id, Math.max(moved.get(n.id) ?? 0, d));
    }
    for (const l of s.lines) {
      if (l.o <= 0.05 || l.f <= 0.02) continue;
      const kid = byId.get(l.k), up = byId.get(l.up), tol = 3 * Math.max(1, s.zoom);
      if (kid && dist(l.b, kid) > tol) off.add(l.k);
      if (up && dist(l.a, { ...up, h: up.h + up.grow * s.zoom }) > tol) off.add(l.k);
      if (kid && l.f >= 0.99 && l.o >= 0.5 && kid.o < 0.05) early.add(l.k);
    }
    const cards = vis.filter((n) => isCard(n.id) && !n.gone), was = new Map(prev?.nodes.map((n) => [n.id, n])); let pairs = 0, cross = 0;
    const moving = (n) => { const p = was.get(n.id); return !!p && (Math.abs(p.x - n.x) > 0.5 || Math.abs(p.y - n.y) > 0.5); }, fresh = (n) => !seen.get(n.id)?.old;
    for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
      const a = cards[i], b = cards[j];
      if (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) <= 2 || Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) <= 2) continue;
      if ((moving(a) || moving(b)) && !fresh(a) && !fresh(b)) cross++; else pairs++;
    }
    if (pairs) overlapFrames++; overlap = Math.max(overlap, pairs);
    if (cross) crossingFrames++; crossing = Math.max(crossing, cross);
    if (prev && first != null && changed(prev, s)) last = s.t;
    prev = s;
  }
  const end = new Map([...seen].map(([id, v]) => [id, { ...v, old: true }]));
  return { result: { nodes: prev ? prev.nodes.length : 0, lines: prev ? prev.lines.length : 0, frames: samples.length, moved: moved.size, movedMaxPx: Math.round(Math.max(0, ...moved.values())), offCard: off.size, early: early.size, overlap, overlapFrames, crossing, crossingFrames, drawMs: first == null || last == null ? 0 : Math.round(last - first) }, first, end };
}
/** Whether anything of the draw differs between two frames (place, opacity, how far a line is drawn). */
function changed(a, b) {
  if (a.pre !== b.pre || a.nodes.length !== b.nodes.length || a.lines.length !== b.lines.length) return true;
  const an = new Map(a.nodes.map((n) => [n.id, n])), al = new Map(a.lines.map((l) => [l.k, l]));
  return b.nodes.some((n) => { const p = an.get(n.id); return !p || Math.abs(p.x - n.x) > 0.5 || Math.abs(p.y - n.y) > 0.5 || Math.abs(p.o - n.o) > 0.01 || Math.abs(p.grow - n.grow) > 0.5; })
    || b.lines.some((l) => { const p = al.get(l.k); return !p || Math.abs(p.f - l.f) > 0.005 || Math.abs(p.o - l.o) > 0.01 || Math.hypot(p.a[0] - l.a[0], p.a[1] - l.a[1]) > 0.5 || Math.hypot(p.b[0] - l.b[0], p.b[1] - l.b[1]) > 0.5; });
}

/** Each line that drew in this run, shortest first: its length (map px), the time its animation is set to (`ms`), and
 *  when it is seen to start (2 % drawn) and to be there (98 %), ms from `t0`. `flat` is 1 when the longest is over twice
 *  the shortest and takes no longer; `order` counts pairs where a line a quarter longer than another is set to less time. */
function byLength(samples, t0) {
  const by = new Map();
  for (const s of samples) for (const l of s.lines) {
    if (l.ms == null && !by.has(l.k)) continue; // it did not draw in this run
    const r = by.get(l.k) ?? { len: l.len, ms: l.ms, start: null, end: null }, f = l.o > 0.05 ? l.f : 0; by.set(l.k, r);
    if (r.start == null && f > 0.02) r.start = Math.round(s.t - t0);
    if (r.end == null && f >= 0.98) r.end = Math.round(s.t - t0);
  }
  const rows = [...by.values()].filter((r) => r.start != null && r.end != null).sort((a, b) => a.len - b.len).map((r) => ({ ...r, seen: r.end - r.start }));
  let order = 0;
  for (const a of rows) for (const b of rows) if (b.len > a.len * 1.25 && b.ms < a.ms - 0.5) order++;
  const lo = rows[0], hi = rows.at(-1), flat = rows.length > 1 && hi.len > lo.len * 2 && hi.ms <= lo.ms + 0.5 ? 1 : 0;
  return { rows, flat, order };
}

const out = { agents: data.live, dist: DIST, reduce: REDUCE, capMs: CAP, errors: errors.slice(0, 5) };
let before = new Map(), t0 = null;
for (const r of runs) {
  const m = measure(r.samples, before); out[r.name] = m.result; before = m.end; if (r.name === "load") t0 = m.first;
  if (!REDUCE && m.first != null) { const l = byLength(r.samples, m.first); Object.assign(out[r.name], { lenFlat: l.flat, lenOrder: l.order }); if (LINES) out[r.name + "Lines"] = l.rows.map((x) => `${String(x.len).padStart(7)} px  set ${String(Math.round(x.ms)).padStart(4)} ms  seen ${String(x.start).padStart(4)} to ${String(x.end).padStart(4)} = ${String(x.seen).padStart(4)} ms`); }
}
const fails = [];
for (const r of runs) { const m = out[r.name]; for (const k of ["moved", "offCard", "early", "overlap", "lenFlat", "lenOrder"]) if (m[k]) fails.push(`${r.name}.${k}=${m[k]}`); if (m.drawMs > CAP) fails.push(`${r.name}.drawMs=${m.drawMs}>${CAP}`); }
out.check = fails.length ? "FAIL " + fails.join(" ") : "PASS";

// ---------- the pictures: the screen every 33 ms from just before the first thing shows ----------
if (OUT && shots.length) {
  const dir = resolve(OUT), fdir = resolve(dir, "frames");
  rmSync(fdir, { recursive: true, force: true }); mkdirSync(fdir, { recursive: true });
  // the page's clock and the screencast's differ: line them up on the first frame that is not the first frame's picture
  const start = shots.find((f) => f.data !== shots[0].data)?.t ?? shots[0].t, from = start - 2 * STEP, n = Math.ceil((CAP + 900) / STEP);
  for (let i = 0; i < n; i++) { const t = from + i * STEP, f = shots.filter((x) => x.t <= t).pop() ?? shots[0]; writeFileSync(resolve(fdir, String(i).padStart(3, "0") + ".jpg"), Buffer.from(f.data, "base64")); }
  const ff = (a) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...a]);
  ff(["-framerate", String(1000 / STEP), "-i", resolve(fdir, "%03d.jpg"), "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-pix_fmt", "yuv420p", "-crf", "20", resolve(dir, "draw.mp4")]);
  ff(["-framerate", String(1000 / STEP), "-i", resolve(fdir, "%03d.jpg"), "-vf", `select='not(mod(n\\,3))',scale=640:-1,tile=4x${Math.ceil(n / 12)}:padding=4`, "-frames:v", "1", "-q:v", "3", resolve(dir, "sheet.jpg")]);
  out.out = dir; out.screenFps = Math.round((shots.length / Math.max(1, shots.at(-1).t - shots[0].t)) * 1000);
}
if (OUT) writeFileSync(resolve(OUT, "draw.json"), JSON.stringify({ ...out, runs }, null, 0));
console.log(JSON.stringify(out, null, 2));
process.exit(fails.length ? 1 : 0);
