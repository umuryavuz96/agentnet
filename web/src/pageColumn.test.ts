// One base page (AGENT-1240, G1163): every routed page, and the Home tree view, render through BasePage.vue, which owns the
// frame and the .sx-page column (960 px, one source: sx.css). Only the 2D map on Home keeps its own layout.
// A page that skips BasePage, or sets the column's width, or its own page-level width, fails here.
// The list lives in pageColumn.json: ui-check.mjs (--base-page) reads the same file.
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const src = (p: string) => readFileSync(join(import.meta.dir, p), "utf8");
/** PAGES of router.ts, read as text so the test needs no Vue install. */
const PAGES = [...(src("router.ts").match(/export const PAGES = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/"(\w+)"/g)].map((m) => m[1]!);
const app = src("App.vue");
/** The file of each routed page, read from the COMPONENTS map of App.vue and its imports. */
const map = app.match(/const COMPONENTS: Record<Page, Component> = \{([^}]*)\}/)?.[1] ?? "";
const comp = Object.fromEntries([...map.matchAll(/(\w+): (\w+)/g)].map((m) => [m[1]!, m[2]!]));
const file = (page: string) => app.match(new RegExp(`import ${comp[page]} from "\\./(pages/[^"]+\\.vue)"`))?.[1] ?? "";

const LIST = JSON.parse(src("pageColumn.json")) as { base: string[]; exceptions: string[] };
/** Pages (and the Home tree view) on the base page. */
const BASE = LIST.base;
/** The only layout that is not on it. Add one only when the owner agrees. */
const EXCEPTIONS = LIST.exceptions;

/** Every .vue and .css file of pages, components and next, except sx.css (the one source of the column). */
function styleFiles(): string[] {
  const files: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(join(import.meta.dir, d), { withFileTypes: true })) { const r = join(d, e.name); if (e.isDirectory()) walk(r); else if (/\.(vue|css)$/.test(e.name) && r !== join("next", "pagekit", "sx.css")) files.push(r); } };
  ["pages", "components", "next"].forEach(walk);
  return files;
}

describe("the base page", () => {
  test("the exceptions are only the 2D map", () => {
    expect(EXCEPTIONS).toEqual(["home map"]);
  });
  test("every routed page is on the base list", () => {
    expect([...BASE].sort()).toEqual([...PAGES].sort());
  });
  test("every base page file uses BasePage", () => {
    for (const p of BASE) {
      const f = file(p);
      expect([p, f !== ""]).toEqual([p, true]);
      expect([p, /<BasePage\b/.test(src(f))]).toEqual([p, true]);
    }
  });
  test("a page does not build its own .sx frame or .sx-page column", () => {
    for (const p of BASE) {
      const tpl = src(file(p)).match(/<template>([\s\S]*?)\n<\/template>/)?.[1] ?? "";
      expect([p, /class="[^"]*\bsx-(page|top)\b/.test(tpl)]).toEqual([p, false]);
      // a root div or section of the page itself may not be an .sx frame (a sheet inside may: it is not the page)
      expect([p, /^ {2}<(div|section) class="[^"]*\bsx\b/m.test(tpl)]).toEqual([p, false]);
    }
  });
  test("Home keeps a main.anv only for the map", () => {
    const home = src("pages/Home.vue");
    expect(/<main\b[^>]*v-else[^>]*key="map"/.test(home)).toBe(true);
    expect(/<BasePage\b[^>]*v-if="mode === 'tree'"/.test(home)).toBe(true);
  });
  test("no page or component restyles .sx-page: its width has one source, sx.css", () => {
    expect(styleFiles().filter((f) => /\.sx-page\s*\{/.test(src(f)))).toEqual([]);
  });
  test("a page does not set a width on its root element", () => {
    const bad: string[] = [];
    for (const p of BASE) {
      const f = file(p), text = src(f);
      const cls = text.match(/<BasePage\b[^>]*?\bclass="([^"]*)"/)?.[1]?.split(/\s+/) ?? [];
      const style = text.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? "";
      for (const c of cls) if (new RegExp(`(^|\\n)\\.${c}\\s*\\{[^}]*(max-width|[^-]width|min-width)\\s*:`).test(style)) bad.push(`${p}: .${c}`);
    }
    expect(bad).toEqual([]);
  });
});
