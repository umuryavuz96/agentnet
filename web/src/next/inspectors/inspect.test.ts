import { describe, expect, test } from "bun:test";
import { agentMessages, mcpLine, mcpSorted, mcpTone, peerText, peopleOrder, taskOps, taskWord, type McpRow } from "./inspect";
import type { Msg } from "../../net";

const msg = (id: number, from: string, to: string, at: number): Msg => ({ id, from, to, at, kind: "info", body: `m${id}` });

describe("agent messages", () => {
  const all = [msg(3, "reef", "root", 30), msg(1, "root", "lighthouse", 10), msg(4, "lighthouse", "reef", 40), msg(2, "lighthouse", "root", 20)];
  test("keeps only what the agent sent or got, newest last", () => {
    expect(agentMessages(all, "lighthouse").map((m) => m.id)).toEqual([1, 2, 4]);
  });
  test("cuts the oldest over the limit", () => {
    expect(agentMessages(all, "lighthouse", 2).map((m) => m.id)).toEqual([2, 4]);
  });
  test("names the other side", () => {
    expect(peerText(all[1], "lighthouse")).toBe("from root");
    expect(peerText(all[2], "lighthouse")).toBe("to reef");
  });
});

describe("mcp rows", () => {
  const s = (name: string, status: string, more: Partial<McpRow> = {}): McpRow => ({ name, status, on: true, ...more });
  test("connected first, then by name, whatever the switch says", () => {
    expect(mcpSorted([s("zeta", "failed"), s("Beta", "connected", { on: false }), s("alpha", "auth"), s("gamma", "connected")]).map((x) => x.name))
      .toEqual(["Beta", "gamma", "alpha", "zeta"]);
  });
  test("the line says status and tools", () => {
    expect(mcpLine(s("a", "connected", { tools: 4 }))).toBe("Connected · 4 tools");
    expect(mcpLine(s("a", "connected", { tools: 1, on: false }))).toBe("Off for this session · 1 tool");
    expect(mcpLine(s("a", "auth", { on: false }))).toBe("Off for this session · Needs sign-in");
    expect(mcpLine(s("a", "failed"))).toBe("Failed to connect");
    expect(mcpLine(s("a", "odd"))).toBe("Status unknown");
  });
  test("a switch not yet applied says so and stays muted", () => {
    expect(mcpLine(s("a", "connected", { on: false, pending: true }))).toBe("Switching off…");
    expect(mcpLine(s("a", "failed", { pending: true }))).toBe("Switching on…");
    expect(mcpTone(s("a", "failed", { pending: true }))).toBe("muted");
    expect(mcpTone(s("a", "failed"))).toBe("bad");
    expect(mcpTone(s("a", "auth"))).toBe("pend");
  });
});

describe("team tasks", () => {
  test("an open task offers claim, start and done", () => {
    expect(taskOps({ status: "pending", owner: null })).toEqual(["claim", "start", "done"]);
  });
  test("claim leaves once someone owns it; start and done stay until it is done", () => {
    expect(taskOps({ status: "pending", owner: "reef" })).toEqual(["start", "done"]);
    expect(taskOps({ status: "in_progress", owner: "reef" })).toEqual(["start", "done"]);
    expect(taskOps({ status: "in_progress", owner: null })).toEqual(["claim", "start", "done"]);
  });
  test("a done task takes no move", () => {
    expect(taskOps({ status: "done", owner: "reef" })).toEqual([]);
    expect(taskWord("done")).toBe("Done");
  });
  test("the lead is listed first", () => {
    expect(peopleOrder(["reef", "atlas", "mole"], "mole")).toEqual(["mole", "atlas", "reef"]);
    expect(peopleOrder(["reef", "atlas"], null)).toEqual(["atlas", "reef"]);
  });
});
