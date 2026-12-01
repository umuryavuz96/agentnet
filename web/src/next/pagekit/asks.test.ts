import { describe, expect, test } from "bun:test";
import { askRows, counts, preview, questionsFirst, rowSub, startGroup, stepsDone, tagTone, tileFoot, type Goal } from "./asks";

const goal = (id: number, status: Goal["status"], created = id): Goal => ({ id, source: "s", msg_id: "1", text: "goal " + id, status, created_at: created, note: null, coverage: [], items: [], links: [] });
const check = (id: number, at: number) => ({ id, agent: "a", question: "Is it there?", createdAt: at }) as never;
const msg = (id: number, at: number, subject: string | null, body: string) => ({ id, from: "b", to: "root", kind: "report", body, at, subject }) as never;

describe("asks", () => {
  const rows = askRows([check(1, 10), check(2, 20)], [msg(5, 15, "Done", "Done: all good.")], [goal(1, "done"), goal(2, "open"), goal(3, "stuck")]);
  test("order and groups", () => {
    expect(rows.map((r) => r.key)).toEqual(["c2", "c1", "m5", "g3", "g2", "g1"]);
    expect(counts(rows)).toEqual({ answer: 3, agent: 2, done: 1 });
    expect(startGroup(counts(rows))).toBe("answer");
    expect(startGroup({ answer: 0, agent: 0, done: 4 })).toBe("agent");
    expect(questionsFirst([rows[2], rows[0]]).map((r) => r.key)).toEqual(["c2", "m5"]);
  });
  test("preview drops the subject", () => {
    expect(preview(rows[2])).toBe("all good");
    expect(preview(rows[0])).toBe("");
    expect(preview({ ...rows[2], line: "Picker code", msg: msg(1, 1, null, "Picker coded: rows") })).toBe("rows");
  });
  test("steps and tones", () => {
    const g = goal(1, "doing"); g.items = [{ status: "done" }, { status: "open" }, { status: "dropped" }] as never;
    expect(stepsDone(g)).toBe("1 of 2 steps done");
    expect(tagTone("Stuck")).toBe("bad");
    expect(tagTone("Report")).toBe("neutral");
  });
  test("pairing requests sit with the reports, dropped goals after the open ones", () => {
    const pair = { user_code: "AB-12", name: "mac", created: 18, expires: 99 };
    const all = askRows([check(1, 10)], [msg(5, 15, "S", "B")], [goal(1, "dropped"), goal(2, "open"), goal(3, "done")], [pair]);
    expect(all.map((r) => r.key)).toEqual(["c1", "pAB-12", "m5", "g2", "g1", "g3"]);
    expect(all[4]).toMatchObject({ group: "agent", tag: "Dropped" });
  });
  test("row line and tile foot", () => {
    const min = 60_000, now = 100 * min;
    const list = askRows([], [], [{ ...goal(1, "open", 85 * min), source: "telegram", msg_id: "42" }]);
    expect(rowSub(list[0], now)).toBe("15 min ago, telegram message 42");
    expect(tileFoot("answer", list, false, now)).toEqual({ state: "ok", word: "All answered", note: "" });
    expect(tileFoot("agent", list, true, now)).toEqual({ state: "warn", word: "Showing", note: "newest 15 min ago" });
    expect(tileFoot("done", [{ ...list[0], group: "done" }], false, now).note).toBe("Answered and closed");
  });
});
