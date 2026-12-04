// The Status tab draws each line's text once: the source chip names who said it, never the line again (15.4, check T7).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sourceLabel } from "../../../works/view";

const ref = (label: string) => ({ kind: "msg", source: "chat", label, target: { agent: "root", item: "m1" } });

describe("list view", () => {
  test("text once", () => {
    expect(sourceLabel({ text: "Run one trial first", ref: ref("Run one trial first") })).toBeNull();
    expect(sourceLabel({ text: "Run one trial first because it is cheap", ref: ref("Run one trial first because it is") })).toBeNull();
    expect(sourceLabel({ text: "Run one trial first", ref: ref("you · 16:27") })).toBe("you · 16:27");
    const vue = readFileSync(join(import.meta.dir, "ListView.vue"), "utf8");
    expect(vue).not.toContain("{{ i.ref.label }}");
    expect(vue).toContain("sourceLabel(i)");
  });
});
