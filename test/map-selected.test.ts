import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { selectedNodeId } from "../web/src/mapSelect";

test("the director selected by name selects its row-id node on the map", () => {
  expect(selectedNodeId("root", "root", "a-1")).toBe("a-1");
  expect(selectedNodeId("w-2", "root", "a-1")).toBe("w-2");
  expect(selectedNodeId(null, "root", "a-1")).toBeNull();
  expect(selectedNodeId("root", "root", undefined)).toBe("root");
});

test("the map and the cards view ring the card of the open chat, director included", () => {
  const map = readFileSync("web/src/components/AgentnetFiberMap.vue", "utf8");
  expect(map).not.toMatch(/props\.selected(?!,\s*directorName)/);
  const agents = readFileSync("web/src/pages/Agents.vue", "utf8");
  expect(agents).toContain(':sel="ringed === directorName()"');
  expect(agents).toContain('acts :sel="ringed === id"');
});
