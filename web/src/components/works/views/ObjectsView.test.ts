// Objects tab view: faults seen on the live page (6 Dec). An immediate watch that reads a later const throws in setup and leaves the
// view on its skeleton; a dock's max-width kept the expanded panel at half the window.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const src = (f: string) => readFileSync(join(import.meta.dir, f), "utf8");

describe("ObjectsView", () => {
  test("the selection is declared before the immediate workId watch that clears it", () => {
    const v = src("ObjectsView.vue");
    const decl = v.indexOf("const sel = ref<Selection>"), use = v.indexOf("watch(() => props.workId");
    expect(decl).toBeGreaterThan(-1);
    expect(use).toBeGreaterThan(decl);
  });
  test("a long chain ends in an ellipsis; a step's note keeps its space after the name", () => {
    const v = src("ObjectsView.vue");
    expect(v).toContain('<Icon name="braces" :size="13" /><i :title="chainOf(e.via)">{{ chainOf(e.via) }}</i>');
    expect(v).toMatch(/\.ov-fn i\{[^}]*text-overflow:ellipsis/);
    expect(v).toContain('{{ " " + v.does }}');
    // text that ends in an ellipsis keeps its whole text on hover
    expect(v).toContain('<i :title="chainOf(e.via)">');
    expect(v).toContain('<small :title="e.reading ?? undefined">');
    expect(v).toContain('<code :title="ob.call ?? ob.source">');
  });
  test("the expanded panel is not capped by a dock's max-width", () => {
    expect(src("../WorkPanel.vue")).toMatch(/\.wp\.side-panel\.xl\{[^}]*max-width:none/);
  });
});
