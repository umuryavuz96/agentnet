// G810: the Works page drew "2 active, 26 done" from the works alone, then "18 active, 754 done" when the goals came. The header
// count and the list wait for both first reads.
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp, h, type Component } from "vue";
import { renderToString } from "vue/server-renderer";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
(globalThis as { matchMedia?: unknown }).matchMedia ??= () => ({ matches: false, addEventListener() {} });
(globalThis as { addEventListener?: unknown }).addEventListener ??= () => {};
const { works, resetWorks } = await import("./store");
const { goals } = await import("./goals");

// BasePage is the frame: a stand-in that draws its slots, so the header count shows.
(globalThis as { __BasePage?: unknown }).__BasePage = (_p: unknown, { slots }: { slots: Record<string, (() => unknown) | undefined> }) => h("div", [slots.head?.(), slots.actions?.(), slots.default?.()] as never);
// The page alone: its child components draw nothing, and no global loader changes what other test files import.
const page = join(import.meta.dir, "../pages");
const compiled = compileScript(parse(readFileSync(join(page, "Works.vue"), "utf8")).descriptor, { id: "t", inlineTemplate: true, templateOptions: { ssr: true, ssrCssVars: [] } }).content
  .replace(/^import BasePage from ["'][^"']+\.vue["'];?$/gm, "const BasePage = globalThis.__BasePage;")
  .replace(/^import (\w+) from ["'][^"']+\.vue["'];?$/gm, "const $1 = () => null;")
  .replace(/from (["'])([^"']+)\1/g, (_, _q, spec: string) => `from ${JSON.stringify(Bun.resolveSync(spec, page))}`);
const file = join(mkdtempSync(join(tmpdir(), "an-workshead-")), "Works.ts");
writeFileSync(file, compiled);
const Works = ((await import(file)) as { default: Component }).default;

const draw = () => renderToString(createSSRApp(Works));
const goal = { id: 3, title: "A goal", text: "a goal", status: "doing", source: "telegram", created_at: 1, updated_at: 1, counts: { owner: 1, files: 0, features: 0, designs: 0, jobs: 0 }, jobs: [] } as never;
const COUNT = /\d+ active, \d+ paused, \d+ done/;

describe("the Works page waits for both first reads", () => {
  beforeEach(() => { resetWorks(); goals.enabled = null; goals.list = []; });
  test("no count, no group and no empty text before both reads answer", async () => {
    for (const [w, g] of [[null, null], [true, null], [null, true]] as const) {
      works.enabled = w; goals.enabled = g; goals.list = g ? [goal] : [];
      const html = await draw();
      expect(html, `${w}/${g}`).not.toMatch(COUNT);
      expect(html, `${w}/${g}`).not.toContain('class="wk-sec"');
      expect(html, `${w}/${g}`).not.toContain("None match.");
      expect(html, `${w}/${g}`).not.toContain("No works yet.");
    }
  });
  test("both answered: the count and the group draw", async () => {
    works.enabled = true; goals.enabled = true; goals.list = [goal];
    const html = await draw();
    expect(html).toContain("1 active, 0 paused, 0 done");
    expect(html).toContain('class="wk-sec"');
  });
  test("both answered with nothing: the empty text; a service with no goal route still draws", async () => {
    works.enabled = true; goals.enabled = false;
    const html = await draw();
    expect(html).toContain("0 active, 0 paused, 0 done");
    expect(html).toContain("No works yet.");
  });
  test("a service with no works routes says so, also while the goals are not read", async () => {
    works.enabled = false;
    expect(await draw()).toContain("Works are not available.");
  });
});
