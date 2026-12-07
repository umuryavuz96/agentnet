#!/usr/bin/env node
// The map's fold button, on the running service's real data in headless Chrome at 1920x1080 dark.
//
//   node scripts/fold-frames.mjs [--url http://127.0.0.1:3096] [--dist DIR] [--out DIR]
//
// Three of the snapshot's agents report to a fourth, so the map has a parent besides the director. For the director and for that
// parent it presses the card's fold button, then the same button again, and samples every card's box every 50 ms. It fails (exit 1) when
//   - the button is gone while folded, or does not flip aria-expanded,
//   - a click on the same button does not bring the reports back,
//   - a card outside the fold moves or resizes in any frame (max delta must be 0 px),
//   - the folded card itself moves.
// Every non-GET request is dropped, so the run changes nothing on the service. Playwright: set PLAYWRIGHT to the package's folder.
import { snapshot, openContext } from "./map-page.mjs";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const BASE = opt("--url", "http://127.0.0.1:3096"), DIST = opt("--dist", null), OUT = opt("--out", null);

const data = await snapshot(BASE);
const ag = Object.values(data.hello.agents).filter((a) => a.life === "live" && a.name !== "root");
if (ag.length < 4) { console.log("FAIL needs 4 live agents besides root, has " + ag.length); process.exit(1); }
for (const a of ag.slice(1, 4)) a.boss = ag[0].name;
const { browser, ctx } = await openContext({ data, dist: DIST });
const page = await ctx.newPage();
await page.goto(BASE + "/");
await page.waitForSelector(".vue-flow__node", { timeout: 20000 });
await page.waitForTimeout(3000);
const boxes = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".vue-flow__node")].map((n) => { const r = n.getBoundingClientRect(); return [n.dataset.id, [r.x, r.y, r.width, r.height].map((v) => +v.toFixed(2))]; })));
const button = (id) => page.locator(`.vue-flow__node[data-id="${id}"] .fkid`);
const fails = [];
const check = (ok, msg) => { console.log((ok ? "PASS " : "FAIL ") + msg); if (!ok) fails.push(msg); };

async function run(label, id) {
  const before = await boxes(), kids = (await page.locator(".vue-flow__node").count());
  const frames = []; let stop = false;
  const sampler = (async () => { while (!stop) { frames.push(await boxes()); await page.waitForTimeout(50); } })();
  const b = button(id);
  check((await b.count()) === 1 && (await b.getAttribute("aria-expanded")) === "true", `${label}: button shown, expanded`);
  await b.click(); await page.waitForTimeout(1500);
  const folded = await boxes(), same = button(id);
  check((await same.count()) === 1, `${label}: button still there while folded`);
  check((await same.count()) === 1 && (await same.getAttribute("aria-expanded")) === "false", `${label}: aria-expanded is false while folded`);
  if (OUT) await page.screenshot({ path: `${OUT}/${label}-folded.png` });
  if ((await same.count()) === 1) { await same.click(); await page.waitForTimeout(1500); }
  stop = true; await sampler;
  const after = await boxes();
  check((await page.locator(".vue-flow__node").count()) === kids, `${label}: cards back after unfold (${kids})`);
  if (OUT) await page.screenshot({ path: `${OUT}/${label}-after.png` });
  const keep = Object.keys(folded).filter((k) => k !== id && before[k]);
  let max = 0;
  for (const f of [...frames, after]) for (const k of keep) if (f[k]) for (let i = 0; i < 4; i++) max = Math.max(max, Math.abs(f[k][i] - before[k][i]));
  check(max === 0, `${label}: ${keep.length} cards outside the fold, ${frames.length} frames at 50 ms, max delta ${max} px`);
  const own = JSON.stringify([before[id], folded[id], after[id]]);
  check(JSON.stringify([before[id], before[id], before[id]]) === own, `${label}: the folded card itself stays put`);
}
const dirId = await page.locator(".vue-flow__node:has(.fkid)").first().getAttribute("data-id");
await run("director", dirId);
const parentId = await page.evaluate((n) => [...document.querySelectorAll(".vue-flow__node")].find((x) => x.querySelector(".fkid") && x.dataset.id !== n)?.dataset.id ?? null, dirId);
if (!parentId) check(false, "no parent card besides the director shows a fold button"); else await run("parent", parentId);
await browser.close();
process.exit(fails.length ? 1 : 0);
