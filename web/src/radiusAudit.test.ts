// Runs scripts/radius-audit.ts (fast mode) on the live build and fails on any nested rounded pair that breaks the
// concentric rule. Skipped when the server or the browser is not there. Deep run (opens every fold and menu): `bun scripts/radius-audit.ts`.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";

const url = process.env.RADIUS_AUDIT_URL ?? "http://localhost:3096";
const radiusAuditEnabled = process.env.RADIUS_AUDIT === "1";
const up = radiusAuditEnabled && await fetch(url, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
const browser = existsSync(homedir() + "/scripts/node_modules/playwright") || !!process.env.PLAYWRIGHT_DIR;
const radiusAuditTest = radiusAuditEnabled ? test : test.skip;
const liveRadiusAuditTest = radiusAuditEnabled ? test.skipIf(!up || !browser) : test.skip;

radiusAuditTest("the mechanism tokens exist in tokens.css", () => {
  const css = readFileSync(new URL("./next/tokens.css", import.meta.url), "utf8");
  expect(css).toContain("--an-r-in:max(calc(var(--an-r) - var(--an-inset,0px)),calc(var(--an-r) / 2))");
});

liveRadiusAuditTest("no nested rounded pair on the live pages breaks the concentric rule", async () => {
  const p = Bun.spawn(["bun", "scripts/radius-audit.ts", "--fast", "--url", url], { cwd: new URL("../../", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" });
  const out = await new Response(p.stdout).text();
  await p.exited;
  expect(out).toContain("PASS radius-audit");
}, 240000);

radiusAuditTest("work chip pill (cx-ws) takes its corner from the mechanism, chip 6 / gap 7 gives 3", async () => {
  const css = readFileSync(new URL("./components/chat/chatText.css", import.meta.url), "utf8");
  expect(css).toContain(".cx-ref:has(> .cx-ws){--an-r:6px;--an-inset:7px}");
  expect(css).toMatch(/\.cx-ref \.cx-ws\{[^}]*border-radius:var\(--an-r-in\)/);
  const { expectedInner, violates } = await import("./radiusRule");
  const c = { outer: 6, gx: 7, gy: 0, inner: 3, innerMin: 15 };
  expect(expectedInner(c)).toBe(3);
  expect(violates(c)).toBe(false);
  expect(violates({ ...c, inner: 6 })).toBe(true);
});

radiusAuditTest("state pill (cx-st) takes its corner from the mechanism, like the work pill", () => {
  const css = readFileSync(new URL("./components/chat/chatText.css", import.meta.url), "utf8");
  expect(css).toContain(".cx-ref:has(> .cx-st){--an-r:6px;--an-inset:7px}");
  expect(css).toMatch(/\.cx-ref \.cx-st\{border-radius:var\(--an-r-in\)\}/);
});

radiusAuditTest("review pill (rv-hold) with a button at its end: 4 px at the right, 20 - 4 = the button's 16", async () => {
  const vue = readFileSync(new URL("./pages/Reviews.vue", import.meta.url), "utf8");
  expect(vue).toContain(".rv-hold:has(>.rv-btn:last-child){padding-right:4px}");
  const { violates } = await import("./radiusRule");
  const c = { outer: 20, gx: 4, gy: 4, inner: 16, innerMin: 32 };
  expect(violates(c)).toBe(false);
  expect(violates({ ...c, gx: 8 })).toBe(true);
});

radiusAuditTest("a chip in a table corner cell takes all its corners from the mechanism (md-table 10, md-table 14, ub-table 14)", async () => {
  const css = readFileSync(new URL("./components/chat/chatText.css", import.meta.url), "utf8");
  const body = readFileSync(new URL("./components/AgentnetChatBody.vue", import.meta.url), "utf8");
  // each table radius rule also gives --an-r, so the rule that wins sets both
  expect(body).toMatch(/\.ac-md \.md-table\{[^}]*--an-r:10px;border-radius:var\(--an-r\)/);
  expect(css).toMatch(/\.ac-md \.md-table\{[^}]*--an-r:14px;border-radius:var\(--an-r\)/);
  expect(css).toContain(".ub-table{--an-r:14px}");
  expect(css).toContain(":is(.ac-md .md-table,.ub-table){--an-inset:17px}");
  expect(css).toContain(":is(.ac-md .md-table,.ub-table) :is(th,td){--cx-corner:var(--an-r-in)}");
  // all four corners, so a pill chip never has one corner that differs from the other three
  expect(css).toContain(":is(.ac-md .md-table,.ub-table) :is(table > :first-child > tr:first-child,table > :last-child > tr:last-child) > :is(:first-child,:last-child) :is(.cx-chip,.agc){border-radius:var(--cx-corner)}");
  expect(css).not.toMatch(/border-(top|bottom)-(left|right)-radius:var\(--cx-corner\)/);
  const { violates } = await import("./radiusRule");
  const c = { outer: 10, gx: 18, gy: 13, inner: 5, innerMin: 21 };
  expect(violates(c)).toBe(false);
  expect(violates({ ...c, inner: 6 })).toBe(true);
});

radiusAuditTest("every agent chip in a Sidekick tile takes the tile's corner, tile 16 / gap 14 gives 8", async () => {
  const css = readFileSync(new URL("./components/works/tile.css", import.meta.url), "utf8");
  expect(css).toContain("[data-sidekick] .sk-t{--an-r:var(--sk-r);--an-inset:var(--sk-pad)}");
  expect(css).toContain("[data-sidekick] .sk-t .agc{border-radius:var(--an-r-in)}");
  const { violates } = await import("./radiusRule");
  const c = { outer: 16, gx: 14, gy: 21, inner: 8, innerMin: 21 }; // measured at 1920
  expect(violates(c)).toBe(false);
  expect(violates({ ...c, inner: 10.5 })).toBe(true);
});

radiusAuditTest("triage tip buttons take the card's corner, card 14 / border 1 + padding 12 gives 7", async () => {
  const vue = readFileSync(new URL("./components/TriageTip.vue", import.meta.url), "utf8");
  expect(vue).toContain("--an-r:14px;--an-inset:13px;border-radius:var(--an-r)");
  expect(vue).toMatch(/\.tt-b button\{[^}]*border-radius:var\(--an-r-in\)/);
  const { violates } = await import("./radiusRule");
  const c = { outer: 14, gx: 13, gy: 9, inner: 7, innerMin: 36 };
  expect(violates(c)).toBe(false);
  expect(violates({ ...c, inner: 10 })).toBe(true);
});

radiusAuditTest("the footer buttons of every sheet take the sheet's corner, sheet 26 / padding 20 gives 13", async () => {
  const vue = readFileSync(new URL("./next/pagekit/Sheet.vue", import.meta.url), "utf8");
  expect(vue).toContain("--an-r:var(--an-radius-sheet);--an-inset:20px");
  expect(vue).toContain(".an-sheet :deep(> :last-child > .an-btn){border-radius:var(--an-r-in)}");
  const { violates } = await import("./radiusRule");
  const c = { outer: 26, gx: 20, gy: 20, inner: 13, innerMin: 36 };
  expect(violates(c)).toBe(false);
  expect(violates({ ...c, inner: 18 })).toBe(true);
});

radiusAuditTest("a chip in the owner's bubble takes the bubble's corner, bubble 14 / border 1 + padding 12 gives 7, never a pill", async () => {
  const vue = readFileSync(new URL("./next/chat/OwnerBubble.vue", import.meta.url), "utf8");
  expect(vue).toContain(".bub{--an-r:var(--an-radius-card);--an-inset:13px}");
  expect(vue).toContain(".bub :deep(:is(.cx-chip[class],.agc)){border-radius:var(--an-r-in)}");
  const { violates } = await import("./radiusRule");
  const c = { outer: 14, gx: 13, gy: 10, inner: 7, innerMin: 21 }; // measured on chat/root at 1920
  expect(violates(c)).toBe(false);
  expect(violates({ ...c, inner: 10.5 })).toBe(true);
});
