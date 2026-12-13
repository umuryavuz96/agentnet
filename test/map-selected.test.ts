import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { selectedNodeId } from "../web/src/mapSelect";

test("the director selected by name selects its row-id node on the map", () => {
  expect(selectedNodeId("root", "root", "a-1")).toBe("a-1");
  expect(selectedNodeId("w-2", "root", "a-1")).toBe("w-2");
  expect(selectedNodeId(null, "root", "a-1")).toBeNull();
  expect(selectedNodeId("root", "root", undefined)).toBe("root");
});

test("the map and the tree ring the row of the open chat, director included", () => {
  const map = readFileSync("web/src/components/AgentnetFiberMap.vue", "utf8");
  expect(map).not.toMatch(/props\.selected(?!,\s*directorName)/);
  const home = readFileSync("web/src/pages/Home.vue", "utf8");
  expect(home).toMatch(/<HomeTree[^>]*:selected="ringed"/);
  const tree = readFileSync("web/src/components/HomeTree.vue", "utf8");
  expect(tree).toContain('props.selected === directorName()');
  expect(tree).toContain('props.selected === r.node.id');
});
