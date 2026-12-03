// Runs scripts/radius-audit.ts (fast mode) on the live build and fails on any nested rounded pair that breaks the
// concentric rule. Skipped when the server or the browser is not there. Deep run (opens every fold and menu): `bun scripts/radius-audit.ts`.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";

const url = process.env.RADIUS_AUDIT_URL ?? "http://localhost:3096";
const up = await fetch(url, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
const browser = existsSync(homedir() + "/scripts/node_modules/playwright") || !!process.env.PLAYWRIGHT_DIR;

test("the mechanism tokens exist in tokens.css", () => {
  const css = readFileSync(new URL("./next/tokens.css", import.meta.url), "utf8");
  expect(css).toContain("--an-r-in:max(calc(var(--an-r) - var(--an-inset,0px)),calc(var(--an-r) / 2))");
});

test.skipIf(!up || !browser)("no nested rounded pair on the live pages breaks the concentric rule", async () => {
  const p = Bun.spawn(["bun", "scripts/radius-audit.ts", "--fast", "--url", url], { cwd: new URL("../../", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" });
  const out = await new Response(p.stdout).text();
  await p.exited;
  expect(out).toContain("PASS radius-audit");
}, 240000);
