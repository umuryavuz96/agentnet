import { expect, test } from "bun:test";
import type { Row } from "../chatFeed";
import { placeAfter, rowOfItem } from "./feedLink";

const rows = [
  { key: "o:n:abc", at: 1, type: "owner", text: "hi", state: "shown", nonce: "abc", id: "u1" },
  { key: "a:x2", at: 2, type: "assistant", text: "ABC-123 is it" },
  { key: "w:s1", at: 3, type: "work", items: [{ id: "s1" }, { id: "s2" }], steps: 2, thoughts: 0, failed: 0, running: false, ms: 1 },
  { key: "m:7:4", at: 4, type: "msg", m: {} },
] as unknown as Row[];

test("an item is found by its row: owner by id even under a nonce key, assistant by key, a tool call inside its run", () => {
  expect(rowOfItem(rows, "u1")).toEqual({ key: "o:n:abc", item: "u1", inRun: false });
  expect(rowOfItem(rows, "x2")).toEqual({ key: "a:x2", item: "x2", inRun: false });
  expect(rowOfItem(rows, "s2")).toEqual({ key: "w:s1", item: "s2", inRun: true });
  expect(rowOfItem(rows, "7:4")).toBeNull(); // an agent message is not a feed item
  expect(rowOfItem(rows, "zz")).toBeNull();
});

test("suggestion rows go after the row of their item; one whose item is not loaded is not placed", () => {
  const m = placeAfter(rows, [{ id: 1, item: "x2" }, { id: 2, item: "x2" }, { id: 3, item: "gone" }]);
  expect([...m].map(([k, v]) => [k, v.map((s) => s.id)])).toEqual([["a:x2", [1, 2]]]);
});
