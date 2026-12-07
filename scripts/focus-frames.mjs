#!/usr/bin/env node
// A tap on a map card and a team's fold, on the running service's real data in headless Chrome at 1920x1080 dark.
//
//   node scripts/focus-frames.mjs [--url http://127.0.0.1:3096] [--dist DIR] [--out DIR] [--data FILE]
//
// tap      a card far from the middle is tapped: its chat opens beside the map, and the camera brings the card to the middle of
//          the map area left of the chat. Every 50 ms it reads each node's place on the stage and the tapped card's box on screen.
// tap2     with the chat open, another card is tapped: the same.
// team     a team's name card folds its members away and back.
// It fails (exit 1) when
//   - a node's place on the stage changes in any frame of a tap (only the camera may move: max delta must be 0 px),
//   - the tapped card does not end within 2 px of the free area's middle, or goes away from it on its way there (not one motion),
//   - a card outside the folded team moves or resizes on screen in any frame of the fold (max delta must be 0 px),
//   - the team's fold key is gone while folded, does not flip aria-expanded, or the members do not come back.
// Every non-GET request is dropped, so the run changes nothing on the service. Playwright: set PLAYWRIGHT to the package's folder.
import { snapshot, openContext } from "./map-page.mjs";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const BASE = opt("--url", "http://127.0.0.1:3096"), DIST = opt("--dist", null), OUT = opt("--out", null);

const data = await snapshot(BASE, 0, 0, opt("--data", null)); // --data: the snapshot is kept there and read back on the next run
// a team to fold: the snapshot's own when one has a live lead, else three live agents made one (a lead and two members)
const live = Object.values(data.hello.agents).filter((a) => a.life === "live" && a.name !== "root");
if (!data.teams.some((t) => live.some((a) => a.name === t.lead)) && live.length >= 3) {
  const [lead, ...rest] = live.slice(0, 3);
  for (const a of rest) a.boss = lead.name;
  data.teams.push({ id: "team-fold", name: "Fold check", goal: "Measured copy of three live agents.", lead: lead.name, project: null, created: 0, state: "active", members: [lead.name, ...rest.map((a) => a.name)] });
}
let { browser, ctx } = await openContext({ data, dist: DIST });
const fails = [];
const check = (ok, msg) => { console.log((ok ? "PASS " : "FAIL ") + msg); if (!ok) fails.push(msg); };

async function open() {
  const page = await ctx.newPage();
  await page.goto(BASE + "/");
  await page.waitForSelector(".vue-flow__node", { timeout: 20000 });
  await page.waitForTimeout(3000);
  return page;
}
/** Each node's place on the stage (Vue Flow's translate), and the screen box of `id`'s card. */
const read = (page, id) => page.evaluate((id) => {
  const at = {};
  for (const n of document.querySelectorAll(".vue-flow__node")) { const m = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(n.style.transform); if (m) at[n.dataset.id] = [+m[1], +m[2]]; }
  const host = document.querySelector(".fm").getBoundingClientRect(), cs = getComputedStyle(document.querySelector(".fm"));
  const card = document.querySelector(`.vue-flow__node[data-id="${CSS.escape(id)}"] .fcard`)?.getBoundingClientRect();
  const cover = parseFloat(cs.getPropertyValue("--cover")) || 0, bleed = parseFloat(cs.getPropertyValue("--bleed")) || 0;
  // the free area as the map works it out: from the bleed to the cover, under the 60 px header band
  const mid = [host.left + (bleed + host.width - cover) / 2, host.top + (60 + host.height) / 2];
  return { at, card: card && [card.x + card.width / 2, card.y + card.height / 2], mid, pane: !!document.querySelector(".cd > .cd-pane") };
}, id);
/** The card the furthest from where the free area's middle will be: the leftmost or rightmost agent card. */
const farCard = (page, not) => page.evaluate((not) => {
  const cards = [...document.querySelectorAll(".vue-flow__node")].filter((n) => n.querySelector(".fcard") && !n.querySelector(".fcard.dir") && !not.includes(n.dataset.id));
  const x = (n) => n.getBoundingClientRect().x, seen = (n) => { const r = n.getBoundingClientRect(); return r.x >= 80 && r.right <= innerWidth - 20 && r.y >= 60 && r.bottom <= innerHeight; };
  return cards.filter(seen).sort((a, b) => x(b) - x(a))[0]?.dataset.id ?? null;
}, not);

async function tap(page, label, id) {
  const frames = []; let stop = false;
  const sampler = (async () => { while (!stop) { frames.push(await read(page, id)); await page.waitForTimeout(50); } })();
  await page.waitForTimeout(100);
  await page.locator(`.vue-flow__node[data-id="${id}"] .fcard`).click({ position: { x: 150, y: 14 } }); // the name row, clear of the details and fold keys
  await page.waitForTimeout(3000);
  stop = true; await sampler;
  const end = await read(page, id), first = frames[0];
  check(end.pane, `${label}: the chat is open beside the map`);
  let max = 0;
  for (const f of [...frames, end]) for (const [k, p] of Object.entries(f.at)) if (first.at[k]) max = Math.max(max, Math.abs(p[0] - first.at[k][0]), Math.abs(p[1] - first.at[k][1]));
  check(max === 0, `${label}: ${Object.keys(first.at).length} nodes, ${frames.length} frames at 50 ms, max delta on the stage ${max} px`);
  const off = [Math.abs(end.card[0] - end.mid[0]), Math.abs(end.card[1] - end.mid[1])].map((v) => +v.toFixed(2));
  check(off[0] <= 2 && off[1] <= 2, `${label}: tapped card's middle ${end.card.map((v) => v.toFixed(1))} vs free area's middle ${end.mid.map((v) => v.toFixed(1))} (off ${off} px)`);
  // one motion: the distance to the end place never grows again once it has started to shrink
  const dist = frames.map((f) => Math.hypot(f.card[0] - end.card[0], f.card[1] - end.card[1]));
  let back = 0; for (let i = 1; i < dist.length; i++) if (dist[i] > dist[i - 1] + 0.5) back = Math.max(back, dist[i] - dist[i - 1]);
  check(back === 0, `${label}: the card travels ${dist[0].toFixed(0)} px to the middle in one motion (largest step back ${back.toFixed(1)} px)`);
  if (OUT) await page.screenshot({ path: `${OUT}/${label}.png` });
  return { label, frames: frames.length, max, off, travel: +dist[0].toFixed(1) };
}

// ---------- tap, then a second tap with the chat open ----------
let page = await open();
if (OUT) await page.screenshot({ path: `${OUT}/before.png` });
const a = await farCard(page, []);
if (!a) check(false, "no agent card on the map"); else {
  await tap(page, "tap", a);
  const b = await page.evaluate((a) => { const cs = [...document.querySelectorAll(".vue-flow__node")].filter((n) => n.querySelector(".fcard") && !n.querySelector(".fcard.dir") && n.dataset.id !== a && (() => { const r = n.querySelector(".fcard").getBoundingClientRect(), h = document.querySelector(".fm").getBoundingClientRect(); return r.x + 150 >= h.x + 80 && r.x + 150 <= h.right - 20 && r.y >= h.y + 60 && r.y + 40 <= h.bottom; })()); return cs.sort((p, q) => p.getBoundingClientRect().x - q.getBoundingClientRect().x)[0]?.dataset.id ?? null; }, a);
  if (b) await tap(page, "tap2", b); else check(false, "no second agent card");
}
await browser.close();

// ---------- a team folds and unfolds (a fresh context: nothing of the taps is left in it) ----------
({ browser, ctx } = await openContext({ data, dist: DIST }));
page = await open();
const boxes = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".vue-flow__node")].map((n) => { const r = n.getBoundingClientRect(); return [n.dataset.id, [r.x, r.y, r.width, r.height].map((v) => +v.toFixed(2))]; })));
const team = await page.evaluate(() => [...document.querySelectorAll('.vue-flow__node[data-id^="rg:"]')].find((n) => n.querySelector(".fkid"))?.dataset.id ?? null);
if (!team) check(false, "no team name card with a fold key"); else {
  const key = page.locator(`.vue-flow__node[data-id="${team}"] .fkid`);
  const before = await boxes(), n0 = Object.keys(before).length;
  check((await key.getAttribute("aria-expanded")) === "true", `team ${team}: fold key shown, expanded (${await key.getAttribute("aria-label")})`);
  const frames = []; let stop = false;
  const sampler = (async () => { while (!stop) { frames.push(await boxes()); await page.waitForTimeout(50); } })();
  await key.click(); await page.waitForTimeout(1500);
  const folded = await boxes();
  check((await key.count()) === 1 && (await key.getAttribute("aria-expanded")) === "false", `team ${team}: key still there and aria-expanded false while folded`);
  if (OUT) await page.screenshot({ path: `${OUT}/team-folded.png` });
  const gone = Object.keys(before).filter((k) => !folded[k]);
  check(gone.length > 0, `team ${team}: ${gone.length} member nodes folded away`);
  await key.click(); await page.waitForTimeout(1500);
  stop = true; await sampler;
  const after = await boxes();
  check(Object.keys(after).length === n0, `team ${team}: nodes back after unfold (${Object.keys(after).length} of ${n0})`);
  // outside the fold: every node but the team's members and its field (which shrinks with it, its corner kept)
  const keep = Object.keys(folded).filter((k) => k !== "f:" + team.slice(3) && before[k]);
  let max = 0;
  for (const f of [...frames, after]) for (const k of keep) if (f[k]) for (let i = 0; i < 4; i++) max = Math.max(max, Math.abs(f[k][i] - before[k][i]));
  check(max === 0, `team ${team}: ${keep.length} nodes outside the fold (the name card included), ${frames.length} frames at 50 ms, max delta ${max} px`);
  const fb = before["f:" + team.slice(3)], ff = folded["f:" + team.slice(3)];
  if (fb && ff) check(fb[0] === ff[0] && fb[1] === ff[1] && ff[3] < fb[3], `team ${team}: its field keeps its corner and shrinks (${fb[3]} -> ${ff[3]} px high)`);
  if (OUT) await page.screenshot({ path: `${OUT}/team-after.png` });
}
await browser.close();
process.exit(fails.length ? 1 : 0);
