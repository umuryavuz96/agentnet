#!/usr/bin/env node
// Sidekick's controls on the running service (docs/plans/sidekick-architecture.md 6, acceptance A14-A17, A19, A24).
//
//   node scripts/verify/sidekick-controls.mjs [--url http://127.0.0.1:3096] [--agent NAME] [--shots DIR] [--dist web/dist]
//
// --dist serves a built page from that folder (the service still answers the API), to check a build before it is deployed.
//
// Headless system Chrome at 1920x1080 dark. Every non-GET request is dropped, so the run changes nothing on the service.
// One line per check, PASS or FAIL with the numbers it read:
//   dismiss           the collapse button, Esc and Back each dismiss Sidekick; the address loses `work`
//   resize-kept       a width set on the edge is the width after a reload
//   splitter-keys     the edge is a separator: Left widens 16 px, Home is the smallest, Enter the default, End the largest
//   no-jump           switching what Sidekick shows keeps its box: 5 frames 50 ms apart, the same rect
//   gone              a `work` that names no work shows "This work is gone" with Dismiss, never an empty body
//   questions-inside  `work=questions` shows the chat's Questions inside Sidekick, first in its switcher
// Exit code 1 when any line FAILs. Playwright: set PLAYWRIGHT to the package's folder when it is not installed here.
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { extname, resolve } from "node:path";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");
const BASE = opt("--url", "http://127.0.0.1:3096"), SHOTS = opt("--shots", null), DIST = opt("--dist", null);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };
let AGENT = opt("--agent", null);

const browser = await chromium.launch({ headless: true, channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, colorScheme: "dark" });
const page = await ctx.newPage();
await page.route("**/*", (r) => {
  const req = r.request(), url = new URL(req.url());
  if (req.method() !== "GET") return r.abort();
  if (DIST && url.origin === new URL(BASE).origin && !url.pathname.startsWith("/api/") && !url.pathname.startsWith("/v1/")) {
    const file = resolve(DIST, url.pathname === "/" ? "index.html" : "." + url.pathname);
    if (existsSync(file)) return r.fulfill({ body: readFileSync(file), contentType: TYPES[extname(file)] ?? "application/octet-stream" });
  }
  return r.continue();
});
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let failed = 0;
const line = (ok, name, info) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${name}  ${info}`); };
const SK = "[data-sidekick]";
const hasWork = () => page.evaluate(() => new URLSearchParams(location.hash.split("?")[1] ?? "").has("work"));
const width = () => page.$eval(SK, (el) => Math.round(el.getBoundingClientRect().width));
const shown = async () => (await page.$(SK)) !== null;
/** gone within 2 s: the split's close motion runs before the panel leaves the page */
const goneSoon = async () => { try { await page.waitForSelector(SK, { state: "detached", timeout: 2000 }); return !(await hasWork()); } catch { return false; } };
async function open(work, extra = "") {
  await page.goto(`${BASE}/#/agents?${AGENT ? `chat=${encodeURIComponent(AGENT)}&` : ""}work=${work}${extra}`);
  await page.waitForSelector(SK, { timeout: 15000 });
  await page.waitForTimeout(500); // the split's open motion
}
const check = async (name, fn) => { try { await fn(); } catch (e) { line(false, name, `error: ${String(e.message ?? e).split("\n")[0]}`); } };

// an agent to stand beside: the first one the service lists, when none is named
if (!AGENT) {
  try { const r = await (await fetch(`${BASE}/api/v1/agentnet/agents`)).json(); AGENT = r.agents?.[0]?.name ?? null; } catch { AGENT = null; }
}

await check("gone", async () => {
  await open("999999999");
  const st = await page.$eval(SK, (el) => ({ text: el.querySelector(".wp-in")?.textContent ?? "", dismiss: [...el.querySelectorAll(".wp-state button")].some((b) => b.textContent.trim() === "Dismiss"), shape: el.querySelector(".wp-in")?.getAttribute("data-shape") }));
  line(st.shape === "gone" && st.text.includes("This work is gone") && st.dismiss, "gone", `shape=${st.shape} dismiss=${st.dismiss}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sidekick-gone.png` });
});

await check("questions-inside", async () => {
  await open("questions");
  const title = await page.$eval(`${SK} .wp-nm`, (el) => el.textContent.trim());
  const shape = await page.$eval(`${SK} .wp-in`, (el) => el.getAttribute("data-shape"));
  await page.click(`${SK} .wp-sw-btn`);
  await page.waitForSelector("[role=menu] [role=menuitem]");
  const items = await page.$$eval("[role=menu] [role=menuitem]", (els) => els.map((e) => e.textContent.trim()));
  await page.keyboard.press("Escape"); // closes the switcher only
  await page.waitForTimeout(200);
  const still = await shown();
  const first = items[0] ?? "";
  // the Questions entry shows when the chat has asked something; without a question the switcher still opens Questions by address
  line(title === "Questions" && shape === "questions" && still && (first.startsWith("Questions") || !items.some((t) => t.startsWith("Questions"))), "questions-inside", `agent=${AGENT ?? "none"} title=${title} shape=${shape} first="${first}" esc-closes-menu-first=${still}`);
});

await check("splitter-keys", async () => {
  await open("questions");
  await page.evaluate(() => localStorage.removeItem("agentnet.panelWidth.sidekick"));
  const sep = `${SK} [role=separator]`;
  const aria = await page.$eval(sep, (el) => ({ ctl: el.getAttribute("aria-controls"), min: el.getAttribute("aria-valuemin"), label: el.getAttribute("aria-label") }));
  await page.focus(sep);
  await page.keyboard.press("Enter"); await page.waitForTimeout(80);
  const def = await width();
  await page.keyboard.press("ArrowLeft"); await page.waitForTimeout(80);
  const wider = await width();
  await page.keyboard.press("Home"); await page.waitForTimeout(80);
  const min = await width();
  await page.keyboard.press("End"); await page.waitForTimeout(80);
  const max = await width();
  const now = Number(await page.$eval(sep, (el) => el.getAttribute("aria-valuenow")));
  await page.keyboard.press("Enter"); await page.waitForTimeout(80);
  const back = await width();
  line(def === 560 && wider === 576 && min === 360 && max > 576 && back === 560 && aria.ctl && aria.min === "360" && aria.label === "Resize Sidekick" && Math.abs(now - max) <= 1,
    "splitter-keys", `default=${def} left=${wider} home=${min} end=${max} enter=${back} valuenow=${now}`);
});

await check("resize-kept", async () => {
  await open("questions");
  const sep = `${SK} [role=separator]`;
  const box = await page.$eval(sep, (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.move(box.x, box.y); await page.mouse.down();
  await page.mouse.move(box.x - 120, box.y, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(100);
  const set = await width();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sidekick-resized.png` });
  await page.reload(); await page.waitForSelector(SK); await page.waitForTimeout(600);
  const after = await width();
  line(set >= 670 && set <= 690 && Math.abs(after - set) <= 1, "resize-kept", `dragged=${set} after-reload=${after}`);
  await page.evaluate(() => localStorage.removeItem("agentnet.panelWidth.sidekick"));
  await page.reload(); // back to the default width for the checks after this one
});

await check("no-jump", async () => {
  await open("questions");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sidekick-open.png` });
  const before = await page.$eval(SK, (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(","); });
  // switch in place: the address's work changes, the panel stays
  await page.evaluate(() => { location.hash = location.hash.replace(/work=[^&]*/, "work=999999998"); });
  const rects = [];
  for (let i = 0; i < 5; i++) { await page.waitForTimeout(50); rects.push(await page.$eval(SK, (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(","); })); }
  const shape = await page.$eval(`${SK} .wp-in`, (el) => el.getAttribute("data-shape"));
  const scroll = await page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight);
  line(rects.every((r) => r === before) && shape === "gone" && scroll, "no-jump", `rect=${before} frames=${new Set(rects).size} distinct, now=${shape} body-scroll=${!scroll}`);
});

await check("dismiss", async () => {
  const ways = {};
  await open("questions");
  await page.click(`${SK} [data-sidekick-close]`);
  ways.button = await goneSoon();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sidekick-dismissed.png` });
  await open("questions");
  await page.focus(`${SK} .wp-sw-btn`); await page.keyboard.press("Escape");
  ways.esc = await goneSoon();
  await page.goto(`${BASE}/#/agents${AGENT ? `?chat=${encodeURIComponent(AGENT)}` : ""}`); await page.waitForTimeout(800);
  await page.evaluate(() => { location.hash = location.hash + (location.hash.includes("?") ? "&" : "?") + "work=questions"; });
  await page.waitForSelector(SK); await page.waitForTimeout(400);
  await page.goBack();
  ways.back = await goneSoon();
  await open("questions");
  await page.focus(`${SK} .wp-sw-btn`); await page.keyboard.press("Meta+Shift+K");
  ways.cmdShiftK = await goneSoon();
  line(Object.values(ways).every(Boolean), "dismiss", Object.entries(ways).map(([k, v]) => `${k}=${v}`).join(" "));
});

await browser.close();
process.exit(failed ? 1 : 0);
