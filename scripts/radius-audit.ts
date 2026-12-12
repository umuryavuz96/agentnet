#!/usr/bin/env bun
// radius-audit: finds nested rounded boxes whose inner corner breaks the concentric rule (web/src/radiusRule.ts).
// Usage: bun scripts/radius-audit.ts [--url http://localhost:3096] [--json out.json] [--page agents] [--dark|--light] [--fast]
// Measures the live build: for every visible rounded element and its nearest visible rounded ancestor, per corner,
// outer radius, distance to the edge (border + padding), inner radius, expected radius. Exit 1 when any pair is flagged.
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { PAGES } from "../web/src/router";
import { expectedInner, violates, type Corner } from "../web/src/radiusRule";

const args = process.argv.slice(2);
const opt = (k: string, d: string | null) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const base = opt("--url", "http://localhost:3096")!;
const out = opt("--json", null);
const only = opt("--page", null);
const fast = args.includes("--fast"); // skip opening folds and menus: pages and scenes only
const scheme = args.includes("--light") ? "light" : "dark";
const req = createRequire(process.env.PLAYWRIGHT_DIR ?? homedir() + "/scripts/");
const { chromium } = req("playwright");

export interface Row { page: string; el: string; parent: string; corner: string; outer: number; gap: number; inner: number; expected: number }

/** Runs in the page: one record per rounded corner that sits inside a rounded, visible ancestor. */
function collect() {
  const px = (v: string) => parseFloat(v) || 0;
  const visible = (cs: CSSStyleDeclaration) => {
    const m = cs.backgroundColor.match(/[\d.]+/g);
    const a = m && m.length > 3 ? Number(m[3]) : m ? 1 : 0;
    return a > 0.02 || cs.backgroundImage !== "none" || (px(cs.borderTopWidth) > 0 && cs.borderTopStyle !== "none") || (px(cs.borderLeftWidth) > 0 && cs.borderLeftStyle !== "none");
  };
  // a % radius is a share of the box side; a radius above half the box side draws as half
  const radii = (cs: CSSStyleDeclaration, el: Element) => {
    const b = el.getBoundingClientRect(), half = Math.min(b.width, b.height) / 2;
    return [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map((v) => {
      const x = v.endsWith("%") ? (parseFloat(v) / 100) * Math.min(b.width, b.height) : px(v);
      return Math.min(x, half);
    });
  };
  const name = (e: Element) => {
    const c = typeof e.className === "string" ? e.className.trim().split(/\s+/).filter((x) => !x.startsWith("v-")).slice(0, 2).join(".") : "";
    return e.tagName.toLowerCase() + (c ? "." + c : "");
  };
  const path = (e: Element) => { const p: string[] = []; for (let n: Element | null = e; n && p.length < 3 && n !== document.body; n = n.parentElement) p.unshift(name(n)); return p.join(" > "); };
  const res: any[] = [];
  const all = document.body.querySelectorAll("*");
  for (const e of all) {
    const cs = getComputedStyle(e);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.display === "contents") continue;
    const r = e.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    const rr = radii(cs, e);
    if (!rr.some((x) => x > 0) || !visible(cs) || e.hasAttribute("data-own-radius") || cs.transform !== "none") continue; // data-own-radius: a glyph (stop square, dot) that is a shape, not a box
    let a: Element | null = e.parentElement;
    let acs: CSSStyleDeclaration | null = null;
    while (a && a !== document.body) { acs = getComputedStyle(a); if (radii(acs, a).some((x) => x > 0) && visible(acs)) break; a = a.parentElement; acs = null; }
    if (!a || !acs) continue;
    const ar = a.getBoundingClientRect();
    if (ar.width < 4 || ar.height < 4) continue;
    const ao = radii(acs, a);
    // Inside a zoomed part (the map) a box is measured as drawn, but its radius is not: take the zoom out of the gaps.
    const drawn = ar.width / ((a as HTMLElement).offsetWidth || ar.width), zoom = Math.abs(drawn - 1) > 0.02 ? drawn : 1;
    const gx = [r.left - ar.left, ar.right - r.right, ar.right - r.right, r.left - ar.left].map((g) => g / zoom);
    const gy = [r.top - ar.top, r.top - ar.top, ar.bottom - r.bottom, ar.bottom - r.bottom].map((g) => g / zoom);
    ["tl", "tr", "br", "bl"].forEach((k, i) => {
      if (rr[i] <= 0 && ao[i] <= 0) return;
      if (ao[i] <= 0 || gx[i] < -0.5 || gy[i] < -0.5) return;
      res.push({ el: path(e), parent: path(a!), corner: k, outer: ao[i], gx: gx[i], gy: gy[i], inner: rr[i], innerMin: Math.min(r.width, r.height) / zoom });
    });
  }
  return res;
}

// A scene is a route plus steps (clicks); the page is measured after the load and after every step.
const click = (sel: string) => async (p: any) => { await p.locator(sel).first().click({ timeout: 2500 }); await p.waitForTimeout(500); };
const agentsOpen = (process.env.AUDIT_AGENTS ?? "root,web-dev-2,backend-1").split(",");
const scenes: { name: string; hash: string; steps?: ((p: any) => Promise<void>)[] }[] = [
  ...PAGES.map((p) => ({ name: p, hash: `#/${p}` })),
  ...agentsOpen.map((a) => ({
    name: "chat/" + a,
    hash: `#/next/chat/${a}`,
    steps: [click("text=Show more"), click("[aria-label='More']"), click("button:has-text('sonnet')"), click("[class*=tool] >> nth=0"), click("[aria-expanded='false']:has-text('Tool calls')")],
  })),
  { name: "agents+panel", hash: "#/agents", steps: [click("[aria-label*='anel']"), click("text=New team")] },
  { name: "works+sidekick", hash: "#/works", steps: [click("button >> nth=2"), click("button >> nth=4")] },
  { name: "settings+dialogs", hash: "#/settings", steps: [click("button:has-text('Add')"), click("button >> nth=6")] },
  { name: "hooks+sheet", hash: "#/hooks", steps: [click("button:has-text('Add')")] },
];

const browser = await chromium.launch({ headless: true, channel: "chrome" });
const rows: Row[] = [];
let n = 0;
for (const s of scenes) {
  if (only && s.name !== only) continue;
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, colorScheme: scheme });
  const page = await ctx.newPage();
  await page.goto(base + "/" + s.hash, { waitUntil: "domcontentloaded", timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1200);
  // every foldable or menu-opening control is opened in turn (Escape between), so open boxes, menus and dialogs are measured
  const expanders = async (pg: any) => {
    const sel = "[aria-expanded='false'], [aria-haspopup]:not([aria-haspopup='false']), [role='tab'][aria-selected='false'], summary";
    const total = Math.min(await pg.locator(sel).count(), 24);
    for (let i = 0; i < total; i++) {
      const el = pg.locator(sel).nth(i);
      const label = ((await el.getAttribute("aria-label").catch(() => "")) ?? "") + ((await el.innerText({ timeout: 300 }).catch(() => "")) ?? "");
      if (/stop|send|delete|remove|close|despawn|kill|restart|approve|deny|reject|clear|sign out|log ?out/i.test(label)) continue;
      await el.click({ timeout: 800, trial: false }).catch(() => {});
      await pg.waitForTimeout(350);
      deepSteps.push(`${label.trim().slice(0, 24)}`);
      await measure(pg, s.name + " > " + (label.trim().slice(0, 24) || "?"));
      await pg.keyboard.press("Escape").catch(() => {});
    }
  };
  const deepSteps: string[] = [];
  const measure = async (pg: any, name: string) => {
    const recs: (Corner & { el: string; parent: string; corner: string })[] = await pg.evaluate(collect);
    n += recs.length;
    for (const c of recs) {
      if (!violates(c)) continue;
      rows.push({ page: name, el: c.el, parent: c.parent, corner: c.corner, outer: c.outer, gap: Math.max(c.gx, c.gy), inner: c.inner, expected: expectedInner(c)! });
    }
  };
  for (const step of [async () => {}, ...(s.steps ?? []), ...(fast ? [] : [expanders])]) {
    await step(page).catch(() => {});
    if (step === expanders) continue;
    await measure(page, s.name);
  }
  await ctx.close();
}
await browser.close();
// one row per element and parent: the worst corner stays, the others are listed in the count
const seen = new Map<string, Row & { corners: number }>();
for (const r of rows) { const k = r.page + "|" + r.el + "|" + r.parent; const o = seen.get(k); if (o) o.corners++; else seen.set(k, { ...r, corners: 1 }); }
const list = [...seen.values()];
if (out) writeFileSync(out, JSON.stringify(list, null, 1));
console.log(`radius-audit: ${scenes.length} scenes, ${n} corner pairs measured, ${rows.length} corners flagged, ${list.length} element pairs flagged`);
for (const r of list.slice(0, 400)) console.log(`${r.page}\t${r.el}\tin ${r.parent}\t${r.corner}\touter ${r.outer}\tgap ${r.gap.toFixed(1)}\tinner ${r.inner}\texpected ${r.expected.toFixed(1)}`);
console.log(list.length ? "FAIL" : "PASS radius-audit: 0 flagged");
process.exit(list.length ? 1 : 0);
