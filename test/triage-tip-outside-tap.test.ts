import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// G772: a tap in the triage tip is not a tap on the map, so it leaves the work panel open.
const read = (f: string) => readFileSync(join(import.meta.dir, "../web/src", f), "utf8");
const onPUp = read("pages/Agents.vue").split("const onPUp")[1].split("\n};")[0];
const keeps = (onPUp.match(/t\.closest\("([^"]+)"\)/)?.[1] ?? "").split(",").map((s) => s.trim());

describe("outside tap and the triage tip", () => {
  test("the tip root is excluded from the outside tap", () => {
    const root = read("components/TriageTip.vue").match(/<template>\s*<div class="([\w-]+)"/)?.[1];
    expect(root).toBeDefined();
    expect(keeps).toContain(`.${root}`);
  });
});
