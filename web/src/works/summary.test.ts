import { describe, expect, test } from "bun:test";
import { summarize } from "./summary";
import type { ItemsAnswer } from "../../../src/net/works/api";

const base = (over: Partial<ItemsAnswer["status"]> = {}, items: ItemsAnswer["items"] = []): ItemsAnswer => ({
  work: {} as never, drafts: [], now: null, next: null, footer: { todayTokens: 0, calls: 0, note: null, cap: null },
  sections: [{ kind: "decision", label: "Decisions", order: 1, open: [] }, { kind: "question", label: "Questions", order: 2, open: ["open"] }],
  items,
  status: { header: { tracker: "root", trackedAt: 0, stepsDone: 4, stepsTotal: 11, health: "on-track" }, now: [], next: [], team: [], done: [], ...over },
});
const item = (id: number, kind: string, state: string | null): ItemsAnswer["items"][number] => ({ id, kind, text: "t", state, by: "agent", at: 0, replaces: null, data: {}, ref: { id: "r", kind: "feed", source: "chat", label: null, target: {} } });

describe("work summary", () => {
  test("steps, health, first Now line with the rest counted, agents once each", () => {
    const s = summarize(base({
      now: [{ text: "clean room", agent: "a", job: 1, n: 1, since: null }, { text: "score", agent: "b", job: 2, n: 1, since: null }],
      next: [{ text: "report", agent: "c", job: 3, n: 1 }],
      team: [{ agent: "a", state: "x", model: null, boss: null, open: true }, { agent: "a", state: "x", model: null, boss: null, open: true }, { agent: "b", state: "x", model: null, boss: null, open: true }],
    }));
    expect(s.percent).toBe(36);
    expect(s.health?.label).toBe("On track");
    expect(s.now).toEqual({ agent: "a", text: "clean room" });
    expect(s.nowMore).toBe(2);
    expect(s.agents).toEqual(["a", "b"]);
  });
  test("open questions and decisions count apart", () => {
    const s = summarize(base({}, [item(1, "question", "open"), item(2, "question", "answered"), item(3, "decision", null), item(4, "decision", null)]));
    expect(s.needs).toBe(1);
    expect(s.decisions).toBe(2);
  });
  test("no steps: no percent; no health: none", () => {
    const s = summarize(base({ header: { tracker: null, trackedAt: 0, stepsDone: 0, stepsTotal: 0, health: null } }));
    expect(s.percent).toBeNull();
    expect(s.health).toBeNull();
    expect(s.now).toBeNull();
  });
  test("a quiet work names its longest-quiet step; others none (r3 fault 4)", () => {
    const now = [{ text: "a", agent: "x", job: 1, n: 3, since: 5_000 }, { text: "b", agent: "y", job: 2, n: 1, since: 9_000 }];
    expect(summarize(base({ now, header: { tracker: null, trackedAt: 0, stepsDone: 1, stepsTotal: 2, health: "quiet" } })).quiet).toEqual({ agent: "x", job: 1, n: 3, since: 5_000 });
    expect(summarize(base({ now })).quiet).toBeNull();
  });
});
