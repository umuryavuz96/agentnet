// Hooks that stand in a row between two calls fold into one row of the run box.
import { describe, expect, test } from "bun:test";
import { boxEntries, foldHooks, groupLine } from "./hooks";
import type { HookRow } from "../../chatFeed";
import type { ToolItem } from "./toolText";

const hook = (id: string, event: string, ms: number, state: HookRow["state"] = "ok"): HookRow => ({ id, event, name: `${id}.sh`, state, tool: "Bash", ms });
const call = (id: string, hooks?: HookRow[]): ToolItem => ({ id, ts: 1, kind: "step", status: "ok", title: id, ...(hooks ? { hooks } : {}) });
const shape = (items: ToolItem[], live?: Parameters<typeof boxEntries>[1]) => foldHooks(boxEntries(items, live)).map((e) => (e.kind === "group" ? `g${e.count}` : e.kind === "call" ? e.item.id : e.kind));

describe("foldHooks", () => {
  test("the Post hooks of one call and the Pre hooks of the next are one run", () => {
    const a = call("a", [hook("p1", "PreToolUse", 10), hook("q1", "PostToolUse", 20), hook("q2", "PostToolUse", 90)]);
    const b = call("b", [hook("p2", "PreToolUse", 5), hook("p3", "PreToolUse", 6)]);
    expect(shape([a, b])).toEqual(["hook", "a", "g4", "b"]); // p1 alone stays a row; q1 q2 p2 p3 fold
  });
  test("a lone hook is not folded; no hooks leaves only calls", () => {
    expect(shape([call("a", [hook("p", "PreToolUse", 1)])])).toEqual(["hook", "a"]);
    expect(shape([call("a"), call("b")])).toEqual(["a", "b"]);
  });
  test("the group names its count, total ms and slowest hook", () => {
    const g = foldHooks(boxEntries([call("a", [hook("x", "PostToolUse", 20), hook("y", "PostToolUse", 90)])]))[1]!;
    if (g.kind !== "group") throw new Error("no group");
    expect(g).toMatchObject({ count: 2, ms: 110, slowest: "y.sh", running: null, held: false });
    expect(groupLine(g)).toBe("2 hooks, slowest y.sh");
  });
  test("a running hook joins the run and the row says running <name>", () => {
    const live = { key: "k", since: 0, hook: { event: "PostToolUse", names: ["note-run.sh"], use: "a" } };
    const g = foldHooks(boxEntries([call("a", [hook("x", "PostToolUse", 20)])], live))[1]!;
    if (g.kind !== "group") throw new Error("no group");
    expect(g.count).toBe(2); expect(groupLine(g)).toBe("2 hooks, running note-run.sh");
  });
  test("a blocked or failed hook marks the group held, so it is never hidden", () => {
    for (const state of ["blocked", "error"] as const) {
      const g = foldHooks(boxEntries([call("a", [hook("x", "PostToolUse", 20), hook("y", "PostToolUse", 5, state)])]))[1]!;
      expect(g.kind === "group" && g.held).toBe(true);
    }
  });
});
