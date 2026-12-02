#!/usr/bin/env node
// Measures how the agent globe changes state (REQUIREMENTS.md "agent marks change state by size"), frame by frame.
//
//   node scripts/globe-frames.mjs [--out DIR]
//
// The page is web/dev/globe-scratch.html on a dev server this script starts: one agent's card with its globe at a tile's
// size (34) and at four times that, at 1920x1080, dark, in headless system Chrome. The page's animations are held and
// moved on by hand (Web Animations: pause, set currentTime, finish), so a frame is read at exactly 0, 50, 100 ... ms of
// the motion whatever the machine's frame rate is; one more pass lets them run and times each change on the page's own
// animation clock. Every frame gives the globe's scale and opacity (computed style), the boxes of the slot, the card and the name beside
// it, and a picture. It checks the size per state, the direction of every change, that no box moves, that only
// transform and opacity are animated, that a new state half way takes over without a jump, and Reduce Motion (a fade,
// no scale). It writes frames.json and strip.png to DIR and prints one PASS or FAIL line per check.
// Playwright: set PLAYWRIGHT to the package's folder when it is not installed here.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createServer } from "vite";

const args = process.argv.slice(2);
const OUT = resolve(args.includes("--out") ? args[args.indexOf("--out") + 1] : "globe-frames");
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const STEP = 50, FRAMES = 11; // 0..500 ms of the motion
const CENTRE = 140; // where a change through the centre is at size 0 (the collapse's length): read as one more frame
const SIZE = { running: 1, idle: 0.85, stopped: 0.7 }; // what the owner sees; globeMotion.test.ts holds the code to it
const LENGTH = { shrink: 200, through: 140 + 350, born: 350 }; // ms, from the tokens pop, page + spring, spring

// each change: the state before (null: no card yet), the row that starts it, where it ends, how it moves
const CASES = [
  { id: "working-idle", name: "working to idle", how: "shrink only", from: "running", to: "idle", end: "idle", kind: "shrink" },
  { id: "idle-dead", name: "idle to dead", how: "shrink only", from: "idle", to: "stopped", end: "stopped", kind: "shrink" },
  { id: "idle-working", name: "idle to working", how: "collapse into the centre, expand", from: "idle", to: "running", end: "running", kind: "through" },
  { id: "dead-working", name: "dead to working (restart)", how: "through the centre", from: "stopped", to: "running", end: "running", kind: "through" },
  { id: "birth", name: "card appears (new agent)", how: "expand from the centre", from: null, to: "born", end: "running", kind: "born" },
];

const server = await createServer({ configFile: resolve("web/vite.config.ts"), logLevel: "error", server: { port: 5198, strictPort: false, proxy: {} } });
await server.listen();
const URL_ = `http://localhost:${server.config.server.port}/dev/globe-scratch.html`;
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`); };
const near = (a, b, by = 0.006) => Math.abs(a - b) <= by;

async function open(reducedMotion) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, colorScheme: "dark", reducedMotion });
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL_);
  await page.waitForFunction(() => "globe" in window);
  await page.evaluate(hold);
  return { page, errors, close: () => ctx.close() };
}

/** One reading of the page: every globe's slot and canvases, the card, the name, what is being animated. */
const read = () => {
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => +n.toFixed(2)).join(","); };
  return {
    now: performance.now(),
    state: document.querySelector(".gl")?.dataset.state,
    card: box(document.querySelector("#card")), label: box(document.querySelector("#label")),
    globes: [...document.querySelectorAll(".gl")].map((g) => ({
      slot: box(g),
      canvases: [...g.querySelectorAll("canvas")].map((c) => { const s = getComputedStyle(c); return { scale: +new DOMMatrixReadOnly(s.transform).a.toFixed(4), opacity: +(+s.opacity).toFixed(3) }; }),
    })),
    animated: [...new Set(document.getAnimations().flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k))).filter((k) => !["offset", "computedOffset", "easing", "composite"].includes(k)))],
  };
};
/** In the page: the motion's clock in this script's hands. `motion.begin(change)` makes the change and holds what it
 *  starts at 0 ms; `motion.to(t)` moves the motion to `t` ms after the change, a beat that ends before `t` is finished
 *  so the component starts its next one; `motion.end()` lets it all finish. */
const hold = () => {
  let clock = 0, at = new WeakMap();
  const tick = () => new Promise((done) => setTimeout(done, 0));
  const held = () => { const all = document.getAnimations(); for (const a of all) { a.pause(); if (!at.has(a)) at.set(a, 0); a.currentTime = at.get(a); } return all; };
  window.motion = {
    async begin(change) { change(); await tick(); clock = 0; at = new WeakMap(); held(); },
    async to(t) {
      for (;;) {
        const all = held();
        if (!all.length) { clock = t; return; }
        const left = Math.max(...all.map((a) => a.effect.getComputedTiming().endTime - at.get(a)));
        if (t - clock < left) { for (const a of all) { at.set(a, at.get(a) + t - clock); a.currentTime = at.get(a); } clock = t; return; }
        for (const a of all) a.finish();
        clock += left;
        await tick();
      }
    },
    end() { return this.to(1e9); },
  };
};
/** The card as it is before a change: at rest in `state`, or not on the page. */
async function stage(page, state) {
  await page.evaluate(async (s) => { await motion.end(); globe.card(false); if (s) globe.set(s); await new Promise((done) => setTimeout(done, 30)); if (s) globe.card(true); }, state);
  await page.waitForTimeout(150);
}
const begin = (page, to) => page.evaluate((to) => motion.begin(() => { globe.set(to); globe.card(true); }), to);

/** The frames of one change, STEP ms of the motion apart, each with its picture. */
async function frames(page, c) {
  await stage(page, c.from);
  await begin(page, c.to);
  const list = [], times = Array.from({ length: FRAMES }, (_, k) => k * STEP);
  if (c.kind === "through" && page === slow.page) times.push(CENTRE);
  for (const t of times.sort((a, b) => a - b)) {
    await page.evaluate((t) => motion.to(t), t);
    await page.waitForTimeout(90); // the canvas worker draws the globe's new look
    list.push({ ...(await page.evaluate(read)), t, shot: (await page.locator("#card").screenshot()).toString("base64") });
  }
  await page.evaluate(() => motion.end());
  return list;
}
const scales = (list, globe = 0) => list.map((f) => f.globes[globe].canvases.at(-1).scale);
const sameBoxes = (list) => new Set(list.map((f) => [f.card, f.label, ...f.globes.map((g) => g.slot)].join("|"))).size === 1;
const onlyTransformOpacity = (list) => list.flatMap((f) => f.animated).every((p) => p === "transform" || p === "opacity");

mkdirSync(OUT, { recursive: true });
const report = { url: URL_, viewport: "1920x1080 dark", step: STEP, cases: {} };

// ---------- the five changes, a frame every 50 ms of the motion ----------
const slow = await open("no-preference");
for (const c of CASES) {
  const list = await frames(slow.page, c), s = scales(list), big = scales(list, 1), last = list.at(-1);
  report.cases[c.id] = { label: `${c.name}: ${c.how}`, frames: list.map((f, i) => ({ t: f.t, scale: s[i], state: f.state })) };
  console.log(`\n${c.name}: ${c.how}\n  t ms   ${list.map((f) => String(f.t).padStart(5)).join(" ")}\n  scale  ${s.map((v) => v.toFixed(3).padStart(5)).join(" ")}`);
  const down = s.every((v, i) => i === 0 || v <= s[i - 1] + 0.001), low = s.indexOf(Math.min(...s));
  if (c.kind === "shrink") check(`${c.id} only shrinks`, near(s[0], SIZE[c.from]) && down && Math.min(...s) >= SIZE[c.end] - 0.001, `${s[0]} down to ${s.at(-1)}, never under ${SIZE[c.end]}`);
  if (c.kind === "through") check(`${c.id} collapses into the centre, then expands`, near(s[0], SIZE[c.from]) && s[low] === 0 && list[low].t === CENTRE && s.slice(0, low + 1).every((v, i) => i === 0 || v <= s[i - 1] + 0.001) && s.slice(low).every((v, i, a) => i === 0 || v >= a[i - 1] - 0.012), `${s[0]} to ${s[low]} at ${list[low].t} ms, then up to ${s.at(-1)}`);
  if (c.kind === "born") check(`${c.id} expands from the centre`, s[0] === 0 && s.every((v, i) => i === 0 || v >= s[i - 1] - 0.012), `${s[0]} up to ${s.at(-1)}`);
  check(`${c.id} ends at the ${c.end} size`, near(s.at(-1), SIZE[c.end]) && near(big.at(-1), SIZE[c.end]) && last.state === c.end && last.animated.length === 0, `scale ${s.at(-1)}, state ${last.state}`);
  check(`${c.id} never passes the slot`, Math.max(...s, ...big) <= 1.012, `largest ${Math.max(...s, ...big)}`);
  check(`${c.id} both sizes move as one`, s.every((v, i) => near(v, big[i], 0.03)));
  check(`${c.id} slot, card and name boxes identical in all ${list.length} frames`, sameBoxes(list), `slot ${list[0].globes[0].slot}`);
  check(`${c.id} animates transform and opacity only`, onlyTransformOpacity(list), [...new Set(list.flatMap((f) => f.animated))].join(" ") || "nothing left to animate");
  report.cases[c.id].shots = list.map((f) => f.shot);
}

// ---------- a new state half way takes over from where the globe is ----------
for (const [id, at] of [["collapse", 70], ["expand", 240]]) {
  await stage(slow.page, "idle");
  await begin(slow.page, "running");
  await slow.page.evaluate((t) => motion.to(t), at);
  const a = (await slow.page.evaluate(read)).globes[0].canvases[0].scale;
  await begin(slow.page, "idle"); // the new state's motion, held at its first frame
  const b = (await slow.page.evaluate(read)).globes[0].canvases[0].scale;
  await slow.page.evaluate((t) => motion.to(t), 50);
  const c = (await slow.page.evaluate(read)).globes[0].canvases[0].scale;
  await slow.page.evaluate(() => motion.end());
  const end = await slow.page.evaluate(read);
  check(`a change back at ${at} ms (during the ${id}) takes over without a jump`, a > 0.05 && a < 0.95 && near(a, b, 0.002) && Math.abs(c - SIZE.idle) < Math.abs(b - SIZE.idle) && near(end.globes[0].canvases[0].scale, SIZE.idle) && end.state === "idle" && end.globes[0].canvases.length === 1, `scale ${a}, the new motion starts at ${b}, ${c} after 50 ms, rests at ${end.globes[0].canvases[0].scale}`);
}
// ---------- a card that comes in 100 ms later (the map): its globe waits in the centre, then is born with the card ----------
for (const state of ["running", "idle"]) {
  await stage(slow.page, state);
  await slow.page.evaluate(() => motion.begin(() => globe.enter(100)));
  const got = [];
  for (const t of [0, 100, 150, 450, 500, 700]) { await slow.page.evaluate((t) => motion.to(t), t); got.push([t, (await slow.page.evaluate(read)).globes[0].canvases[0].scale]); }
  await slow.page.evaluate(() => motion.end());
  const s = Object.fromEntries(got), rest = (await slow.page.evaluate(read)).globes[0].canvases[0].scale;
  // out of the centre it is the working globe (size 1 at 450 ms); an idle agent's then only shrinks
  check(`a ${state} agent's card that comes in after 100 ms: its globe is born with it, as the working globe`, s[0] === 0 && s[100] === 0 && s[150] > 0.3 && s[150] < 0.7 && near(s[450], 1) && near(rest, SIZE[state]) && s[700] <= s[500] + 0.001, got.map(([t, v]) => `${t} ms ${v}`).join(", ") + `, rests at ${rest}`);
}
check("console clean", slow.errors.length === 0, slow.errors.join(" | "));
await slow.close();

// ---------- full speed: how long each change takes ----------
// on the document's animation clock: from the first beat's start to the last beat's end, and the gap between two beats
const fast = await open("no-preference");
for (const c of CASES) {
  await stage(fast.page, c.from);
  const m = await fast.page.evaluate((to) => new Promise((done) => {
    globe.set(to); globe.card(true);
    const seen = new Map(); // each beat's animation: when it started and how long it is
    let n = 0, f0 = 0;
    const tick = (now) => {
      const all = document.getAnimations(), small = document.querySelector(".gl"); // the tile-size globe's beats
      for (const a of all) if (a.startTime != null && small.contains(a.effect.target)) seen.set(a, [Number(a.startTime), Number(a.effect.getComputedTiming().endTime)]);
      if (seen.size && !n++) f0 = now;
      if (seen.size && !all.length) {
        const beats = [...seen.values()].sort((x, y) => x[0] - y[0]);
        return done({ ms: Math.round(beats.at(-1)[0] + beats.at(-1)[1] - beats[0][0]), beats: beats.map((b) => Math.round(b[1])), gap: Math.max(0, ...beats.slice(1).map((b, i) => Math.round(b[0] - beats[i][0] - beats[i][1]))), seenFor: Math.round(document.timeline.currentTime - beats[0][0]), frame: +((now - f0) / (n - 1)).toFixed(1) });
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), c.to);
  Object.assign(report.cases[c.id], { ms: m.ms, beats: m.beats, pageFrame: m.frame });
  check(`${c.id} takes ${LENGTH[c.kind]} ms at full speed`, m.ms === LENGTH[c.kind] && m.gap === 0, `beats ${m.beats.join(" + ")} ms, ${m.gap} ms between beats; the page drew a frame every ${m.frame} ms and showed the last one ${m.seenFor} ms after the start`);
}
await fast.close();

// ---------- Reduce Motion: a fade, no scale ----------
const calm = await open("reduce");
for (const c of [CASES[0], CASES[2], CASES[4]]) {
  const list = await frames(calm.page, c), sizes = new Set(list.flatMap((f) => f.globes[0].canvases.map((v) => v.scale))), last = list.at(-1).globes[0].canvases;
  const mid = list.find((f) => f.globes[0].canvases.length === 2 && f.globes[0].canvases[0].opacity < 0.95 && f.globes[0].canvases[0].opacity > 0.05);
  const fade = list.map((f) => f.globes[0].canvases.map((v) => v.opacity).join("/")).slice(0, 5).join("  ");
  report.cases[`calm-${c.id}`] = { label: `Reduce Motion, ${c.name}: ${c.id === "birth" ? "the globe fades in" : "the old globe fades out over the new one"}, nothing scales`, frames: list.map((f) => ({ t: f.t, canvases: f.globes[0].canvases })), shots: list.map((f) => f.shot) };
  const want = c.from ? [SIZE[c.from], SIZE[c.end]] : [SIZE[c.end]];
  check(`Reduce Motion ${c.id}: no scale is animated`, list.every((f) => f.animated.every((p) => p === "opacity")) && [...sizes].every((v) => want.some((w) => near(v, w))), `sizes seen ${[...sizes].join(", ")}`);
  check(`Reduce Motion ${c.id}: a fade of ${150} ms ends on one globe at the ${c.end} size`, (c.from ? !!mid : list[0].globes[0].canvases[0].opacity < 0.2) && last.length === 1 && last[0].opacity === 1 && near(last[0].scale, SIZE[c.end]) && list.find((f) => f.animated.length === 0).t === 150, `opacity old/new per frame: ${fade}`);
  check(`Reduce Motion ${c.id}: boxes identical in all ${list.length} frames`, sameBoxes(list));
}
check("Reduce Motion console clean", calm.errors.length === 0, calm.errors.join(" | "));
await calm.close();

// ---------- the strip: one row per change, one frame per 50 ms ----------
const rows = Object.values(report.cases).map((c) => `<section><h2>${c.label}${c.ms ? ` <i>${c.beats.join(" + ")} ms at full speed</i>` : ""}</h2><div>${c.shots.map((s, i) => `<figure><img src="data:image/png;base64,${s}"><figcaption>${c.frames[i].t} ms${c.frames[i].scale === undefined ? "" : ` · ${c.frames[i].scale.toFixed(2)}`}</figcaption></figure>`).join("")}</div></section>`).join("");
const sheet = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, colorScheme: "dark" })).newPage();
await sheet.setContent(`<style>body{margin:0;padding:18px 14px;background:#0d0d0f;color:#f2f2f3;font:12px system-ui}h1{font-size:16px;margin:0 0 12px}h2{font-size:13px;margin:14px 0 6px}i{color:#9a9aa1;font-style:normal;font-weight:400}div{display:flex;gap:4px}figure{margin:0;flex:1;min-width:0}img{display:block;width:100%}figcaption{color:#9a9aa1;padding-top:3px;font-variant-numeric:tabular-nums}</style><h1>Agent globe: state changes by size, one frame per ${STEP} ms (time · scale of the globe in its slot)</h1>${rows}`);
await sheet.screenshot({ path: resolve(OUT, "strip.png"), fullPage: true });
for (const c of Object.values(report.cases)) delete c.shots;
writeFileSync(resolve(OUT, "frames.json"), JSON.stringify(report, null, 1));

await browser.close();
await server.close();
const failed = results.filter((ok) => !ok).length;
console.log(`\n${failed ? "FAIL" : "PASS"} globe-frames: ${results.length - failed}/${results.length} checks, strip ${resolve(OUT, "strip.png")}`);
process.exit(failed ? 1 : 0);
