// AGENT-993: the exam table's task cell was 46px wide live, because a later, stronger rule reset its min-width.
// This resolves the desktop cascade (global sx.css + the page's scoped rules) for the cells of one exam row.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

type El = { tag: string; cls: string[]; first?: boolean; up?: El };
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const rules = (css: string, scoped: number) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@[^{]+\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .flatMap(([, sels, body]) => sels!.split(",").map((sel) => ({ sel: sel.trim(), body: body!, scoped })));
const all = [...rules(read("./sx.css"), 0), ...rules(read("../../pages/Evals.vue").split("<style scoped>")[1]!.split("</style>")[0]!, 1)];

// classes, tags, :first-child, descendant and child combinators; any other selector does not match
function matches(el: El, parts: string[]): boolean {
  const last = parts.at(-1)!;
  if (!/^([a-z]+|\*)?(\.[\w-]+|:first-child)*$/.test(last)) return false;
  const tag = last.match(/^[a-z]+/)?.[0];
  if (tag && tag !== el.tag) return false;
  if ([...last.matchAll(/\.([\w-]+)/g)].some((m) => !el.cls.includes(m[1]!))) return false;
  if (last.includes(":first-child") && !el.first) return false;
  if (parts.length === 1) return true;
  const child = parts.at(-2) === ">";
  const rest = parts.slice(0, child ? -2 : -1);
  for (let up = el.up; up; up = child ? undefined : up.up) if (matches(up, rest)) return true;
  return false;
}
function value(el: El, prop: string): string | undefined {
  let best: { weight: number; v: string } | undefined;
  for (const r of all) {
    const v = r.body.match(new RegExp(`(?:^|;)\\s*${prop}:([^;]+)`))?.[1];
    if (!v || !matches(el, r.sel.replace(/>/g, " > ").split(/\s+/))) continue;
    const weight = ((r.sel.match(/\.[\w-]+|:first-child/g)?.length ?? 0) + r.scoped) * 100 + (r.sel.match(/(^|[\s>])[a-z]+/g)?.length ?? 0);
    if (!best || weight >= best.weight) best = { weight, v: v.trim() };
  }
  return best?.v;
}

const row: El = { tag: "button", cls: ["sx-r", "pg-r", "ev-r"], up: { tag: "li", cls: [] } };
const task: El = { tag: "span", cls: ["tx"], first: true, up: row };
const text: El = { tag: "span", cls: ["s"], up: task };

test("the exam task column keeps at least 320px", () => {
  expect(value(task, "min-width")).toBe("320px");
});
test("the exam task text does not break inside a word", () => {
  expect(value(text, "overflow-wrap")).toBe("break-word");
});
