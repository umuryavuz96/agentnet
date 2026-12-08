import { expect, test } from "bun:test";
import { band, blockPad, blockText, countText, fmtTokens, kindOf, lerpNums, pctText, popoverModel, treemap } from "./ctxMap";
import { closesOnScroll } from "../ui/popoverScroll";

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

// AGENT-1000: a small block drew larger than its slot (its padding was a floor on its size) and covered its neighbours.
test("AGENT-1000: drawn blocks never overlap", () => {
  const p = (id: string, tokens: number) => ({ id, name: id, tokens });
  const parts = [p("system_prompt", 1500), p("system_tools", 6000), p("mcp_tools", 9100), p("memory_files", 2600), p("skills", 3600),
    p("msg_tool_results", 145000), p("msg_tool_calls", 3000), p("msg_attachments", 43400), p("msg_assistant", 6000), p("msg_user", 2600)];
  const drawn = popoverModel(parts, 222800, 1_000_000, 528, 212).blocks.map((b) => {
    const pad = blockPad(b, b.name, b.id);
    return { x: b.x, y: b.y, w: Math.max(b.w, 2 * pad.x), h: Math.max(b.h, 2 * pad.y) };
  });
  const hits = drawn.flatMap((a, i) => drawn.slice(i + 1).filter((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h));
  expect(hits).toEqual([]);
});

// AGENT-1000: a context update scrolls the chat feed; that scroll closed the panel.
test("AGENT-1000: only a scroll that moves the anchor closes a popover", () => {
  const node = (...inside: object[]) => { const n = { contains: (x: unknown) => x === n || inside.includes(x as object) }; return n; };
  const anchor = node(), feed = node(), page = node(anchor, feed);
  expect(closesOnScroll(feed as never, anchor as never)).toBe(false);
  expect(closesOnScroll(page as never, anchor as never)).toBe(true);
  expect(closesOnScroll(feed as never, null)).toBe(true);
});

test("AGENT-1000: counted numbers go from the old value to the new one in the new value's format", () => {
  expect(lerpNums({ a: 10 }, { a: 20, b: 8 }, 0)).toEqual({ a: 10, b: 0 });
  expect(lerpNums({ a: 10 }, { a: 20, b: 8 }, 0.5)).toEqual({ a: 15, b: 4 });
  expect(lerpNums({ a: 10 }, { a: 20 }, 1)).toEqual({ a: 20 });
  expect(countText(0, 223_000)).toBe("0k");
  expect(countText(0, 43_400)).toBe("0.0k");
  expect(countText(223_000, 223_000)).toBe(fmtTokens(223_000));
  expect(countText(2_600, 2_600)).toBe(fmtTokens(2_600));
  expect(countText(500, 840)).toBe("500");
});
