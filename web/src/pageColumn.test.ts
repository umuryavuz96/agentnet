// The centred page column (AGENT-1175, G1153): every routed page is in the shared .sx-page column or on the full-width list below.
// A new page, or an edit that drops the class or overrides its width, fails here.
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const src = (p: string) => readFileSync(join(import.meta.dir, p), "utf8");
type Page = string;
/** PAGES of router.ts, read as text so the test needs no Vue install. */
const PAGES = [...(src("router.ts").match(/export const PAGES = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/"(\w+)"/g)].map((m) => m[1]!);
const app = src("App.vue");
/** The file of each routed page, read from the COMPONENTS map of App.vue and its imports. */
const map = app.match(/const COMPONENTS: Record<Page, Component> = \{([^}]*)\}/)?.[1] ?? "";
const comp = Object.fromEntries([...map.matchAll(/(\w+): (\w+)/g)].map((m) => [m[1]!, m[2]!]));
const file = (page: string) => app.match(new RegExp(`import ${comp[page]} from "\\./(pages/[^"]+\\.vue)"`))?.[1] ?? "";

/** Pages that are centred in the shared .sx-page column (one list or form that reads in 960 px). */
const CENTRED: Page[] = ["hooks", "agents", "connections", "settings"];
/** Pages that are full width on purpose. Add a page here only when the owner agrees. */
const FULL_WIDTH: Page[] = ["home", "reviews", "works", "usage", "scores", "trails", "lines", "search", "activity", "routing", "library", "evals", "commit"];

describe("the centred page column", () => {
  test("every routed page is on exactly one list", () => {
    for (const p of PAGES) expect([p, CENTRED.includes(p) !== FULL_WIDTH.includes(p)]).toEqual([p, true]);
    expect([...CENTRED, ...FULL_WIDTH].sort()).toEqual([...PAGES].sort());
  });
  test("a centred page uses the shared .sx-page class in its template", () => {
    for (const p of CENTRED) {
      const f = file(p);
      expect([p, f !== ""]).toEqual([p, true]);
      expect([p, /class="[^"]*\bsx-page\b/.test(src(f))]).toEqual([p, true]);
    }
  });
  test("a full-width page does not use it", () => {
    for (const p of FULL_WIDTH) expect([p, /class="[^"]*\bsx-page\b/.test(src(file(p)))]).toEqual([p, false]);
  });
  test("no page or component restyles .sx-page: its width has one source, sx.css", () => {
    const dirs = ["pages", "components", "next"];
    const files: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(join(import.meta.dir, d), { withFileTypes: true })) { const r = join(d, e.name); if (e.isDirectory()) walk(r); else if (/\.(vue|css)$/.test(e.name) && r !== join("next", "pagekit", "sx.css")) files.push(r); } };
    dirs.forEach(walk);
    expect(files.filter((f) => /\.sx-page\s*\{[^}]*(max-width|width)\s*:/.test(src(f)) || /\.sx-page\s*\{/.test(src(f)))).toEqual([]);
  });
});
