import { expect, test } from "bun:test";
import { band, blockText, fmtTokens, kindOf, pctText, popoverModel, treemap } from "./ctxMap";

const parts = [{ id: "system_prompt", name: "System prompt", tokens: 6000 }, { id: "system_tools", name: "System tools", tokens: 12000 }, { id: "memory_files", name: "Memory files", tokens: 2000 },
  { id: "msg_tool_results", name: "Tool results", tokens: 40000 }, { id: "msg_assistant", name: "Assistant text", tokens: 14000 }, { id: "msg_user", name: "Your messages", tokens: 9000 }];
test("ring bands: quiet under 60, colour from 85, red from 95", () => {
  expect([0, 59.9, 60, 84.9, 85, 94.9, 95, 120].map(band)).toEqual(["quiet", "quiet", "mid", "mid", "near", "near", "full", "full"]);
});
test("figures", () => {
  expect([840, 6200, 14800, 116000, 1_250_000, 100000].map(fmtTokens)).toEqual(["840", "6.2k", "14.8k", "116k", "1.3M", "100k"]);
  expect([0.2, 0.6, 61.4].map(pctText)).toEqual(["<1%", "1%", "61%"]);
});
test("kinds: tools from the engine and from MCP read as tools; unknown ids as messages", () => {
  expect([kindOf("mcp_tools"), kindOf("msg_tool_calls"), kindOf("zzz")]).toEqual(["tools", "res", "msg"]);
});
test("treemap: area follows tokens, blocks stay inside the box and keep their order", () => {
  const m = popoverModel(parts, 83000, 300000, 528, 212);
  const area = m.blocks.reduce((s, b) => s + (b.w + 3) * (b.h + 3), 0);
  expect(Math.round(area)).toBe(528 * 212);
  for (const b of m.blocks) { expect(b.x).toBeGreaterThanOrEqual(0); expect(b.y).toBeGreaterThanOrEqual(0); expect(b.x + b.w).toBeLessThanOrEqual(528.01); expect(b.y + b.h).toBeLessThanOrEqual(212.01); }
  const free = m.blocks.find((b) => b.kind === "free")!;
  expect(Math.round(((free.w + 3) * (free.h + 3)) / (528 * 212) * 100)).toBe(72); // 217k of 300k
  expect(m.blocks.map((b) => b.key)).toEqual([...parts.map((p) => p.id), "free"]);
});
test("used + free = window; free never goes below 0", () => {
  const m = popoverModel(parts, 83000, 300000, 528, 212);
  expect(m.sum + m.free).toBe(300000);
  expect(popoverModel(parts, 320000, 300000, 528, 212).free).toBe(0);
});
test("legend sums the parts of a kind; no empty kinds", () => {
  const m = popoverModel(parts, 83000, 300000, 528, 212);
  expect(m.legend.map((l) => [l.label, l.tokens])).toEqual([["System", 6000], ["Tools", 12000], ["Memory", 2000], ["Results", 40000], ["Messages", 23000]]);
});
test("block text: the name when it fits, else a short label, else none; the figure by height", () => {
  expect(blockText({ w: 40, h: 80 }, "Memory files", "memory_files")).toEqual({ label: "", tokens: false });
  expect(blockText({ w: 80, h: 30 }, "Tools")).toEqual({ label: "Tools", tokens: false });
  expect(blockText({ w: 80, h: 60 }, "Tool results", "msg_tool_results")).toEqual({ label: "Results", tokens: true });
  expect(blockText({ w: 140, h: 60 }, "Tool results", "msg_tool_results")).toEqual({ label: "Tool results", tokens: true });
});
test("treemap with one item fills the box", () => {
  const [b] = treemap([{ key: "a", id: "a", name: "A", tokens: 5, kind: "sys" }], 100, 50);
  expect([b!.x, b!.y, b!.w, b!.h]).toEqual([1.5, 1.5, 97, 47]);
});
