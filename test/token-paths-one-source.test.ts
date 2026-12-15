// run/root.token and run/panel.token are built in one place: src/core/layout.ts. The plugin hook and the desktop shell cannot import src,
// so each keeps its own copy of the path; this test reads their source text and fails when it differs from layout.ts.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { panelTokenFile, rootTokenFile } from "../src/core/layout";
import { read } from "./helpers-read";

const REPO = join(import.meta.dir, "..");
const walk = (d: string, out: string[] = []): string[] => {
  for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|js|mjs)$/.test(n) && !/\.test\./.test(n)) out.push(p); }
  return out;
};
test("the two token files are built from the home by layout.ts", () => {
  expect(rootTokenFile("/h")).toBe("/h/run/root.token");
  expect(panelTokenFile("/h")).toBe("/h/run/panel.token");
});
test("no file under src names a token file name outside layout.ts", () => {
  const hits = walk(join(REPO, "src")).filter((f) => /"(root|panel)\.token"/.test(readFileSync(f, "utf8"))).map((f) => relative(REPO, f)).sort();
  expect(hits).toEqual(["src/core/layout.ts"]);
});
test("the plugin hook and the desktop shell keep the same path as layout.ts", () => {
  const layout = read("src/core/layout.ts");
  expect(layout).toContain('"run", "root.token"');
  expect(layout).toContain('"run", "panel.token"');
  expect(read("plugin/claude/hooks/register.ts")).toContain("/run/root.token");
  expect(read("desktop/src/main.js")).toContain('"run", "panel.token"');
});
