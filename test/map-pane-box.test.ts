import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// G759: the camera moves and scales the transformation pane. A pane of 100% x 100% makes the map viewport overflow.
test("the map's empty pane box takes no size", () => {
  const map = readFileSync(join(import.meta.dir, "../web/src/components/AgentnetFiberMap.vue"), "utf8");
  const rules = [...map.matchAll(/\.fst :deep\(\.vue-flow__transformationpane\)\{([^}]*)\}/g)].map((m) => m[1]).join(";");
  expect(rules).toContain("width:0");
  expect(rules).toContain("height:0");
});
