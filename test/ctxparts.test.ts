import { describe, expect, test } from "bun:test";
import { partsOf, readParts } from "../plugin/shared/ctxparts";

const cat = (id: string, name: string, tokens: number, kind = "used") => ({ id, name, tokens, kind });
const bd = {
  categories: [cat("system_prompt", "System prompt", 6000), cat("system_tools", "System tools", 12000), cat("mcp_tools", "MCP tools", 3000),
    cat("memory_files", "Memory files", 2000), cat("skills", "Skills", 1000), cat("messages", "Messages", 76000),
    cat("free_space", "Free space", 150000, "free"), cat("autocompact_buffer", "Autocompact buffer", 45000, "buffer"), cat("mcp_tools_deferred", "MCP tools (deferred)", 9000, "deferred")],
  messageBreakdown: { toolCallTokens: 10000, toolResultTokens: 40000, attachmentTokens: 2000, assistantMessageTokens: 14000, userMessageTokens: 9000, redirectedContextTokens: 0, unattributedTokens: 1000 },
};

describe("partsOf: the context parts of one agent", () => {
  test("keeps used rows only, splits Messages, and adds up to the measured tokens", () => {
    const parts = partsOf(bd, 100000);
    expect(parts.map((p) => p.id)).toEqual(["system_prompt", "system_tools", "mcp_tools", "memory_files", "skills", "msg_tool_results", "msg_tool_calls", "msg_assistant", "msg_user", "msg_attachments", "msg_other"]);
    expect(parts.reduce((s, p) => s + p.tokens, 0)).toBe(100000);
  });
  test("a gap between the estimate and the measured figure goes into one other part, never negative", () => {
    const over = partsOf(bd, 110000);
    expect(over.reduce((s, p) => s + p.tokens, 0)).toBe(110000);
    const under = partsOf(bd, 90000);
    expect(under.reduce((s, p) => s + p.tokens, 0)).toBe(90000);
    expect(under.every((p) => p.tokens > 0)).toBe(true);
  });
  test("without a message split the Messages row stays one part", () => {
    const parts = partsOf({ categories: bd.categories }, 100000);
    expect(parts.find((p) => p.id === "messages")?.tokens).toBe(76000);
    expect(parts.reduce((s, p) => s + p.tokens, 0)).toBe(100000);
  });
  test("a part with no tokens is left out; junk gives an empty list", () => {
    expect(partsOf({ categories: [cat("skills", "Skills", 0), cat("messages", "Messages", 5)] }, 5).map((p) => p.id)).toEqual(["messages"]);
    expect(partsOf(null, 100)).toEqual([]);
    expect(partsOf({ categories: "x" }, 100)).toEqual([]);
  });
});

describe("readParts: the server reads what the plugin posted", () => {
  test("keeps well-formed parts, slices names, caps the count", () => {
    expect(readParts([{ id: "a", name: "A", tokens: 5 }, { id: 3, name: "x", tokens: 1 }, { id: "b", name: "B".repeat(99), tokens: -4 }, { id: "c", name: "C", tokens: 2.6 }]))
      .toEqual([{ id: "a", name: "A", tokens: 5 }, { id: "c", name: "C", tokens: 3 }]);
    expect(readParts(Array.from({ length: 50 }, (_, i) => ({ id: `p${i}`, name: "n", tokens: 1 })))?.length).toBe(24);
    expect(readParts("x")).toBeUndefined();
  });
});
