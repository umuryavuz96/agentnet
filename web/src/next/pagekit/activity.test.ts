import { describe, expect, test } from "bun:test";
import { agentCounts, byAgent, byKind, dayLabel, entries, feed, line, span } from "./activity";

const m = (id: number, from: string, to: string, kind: string, subject: string, at = id) => ({ id, from, to, kind, subject, body: "body " + id, at }) as never;

describe("activity", () => {
  const rows = feed([m(1, "a", "root", "report", "x"), m(2, "a", "team:t1", "info", "post", 5), m(3, "a", "b", "info", "[T] post", 5), m(4, "b", "root", "task", "y", 9)]);
  test("newest first, team copies once", () => {
    expect(rows.map((r) => r.key)).toEqual(["4:b:root", "2:a", "1:a:root"]);
    expect(rows[1]!.team).toBe("t1");
  });
  test("filters and counts", () => {
    expect(byKind(rows, "task")).toHaveLength(1);
    expect(byAgent(rows, "root")).toHaveLength(2);
    expect(agentCounts(rows)[0]).toEqual({ name: "a", count: 2 });
  });
  test("line", () => {
    expect(line("", "\nfirst\nsecond")).toBe("first");
    expect(line("s".repeat(60), "s".repeat(70))).toBe("s".repeat(60) + "…");
    expect(line("short", "short and more")).toBe("short");
  });
  test("day headers start where the day changes", () => {
    const at = (d: number, h: number) => new Date(2026, 10, d, h).getTime(), now = at(30, 12);
    const list = feed([m(1, "a", "b", "info", "x", at(28, 9)), m(2, "a", "b", "info", "y", at(29, 9)), m(3, "a", "b", "info", "z", at(30, 9))]);
    expect(entries(list, now).map((e) => e.day ?? e.row!.subject)).toEqual(["z", "Yesterday, 29 Nov", "y", "28 Nov", "x"]);
    expect(entries(list.slice(1), now)[0]!.day).toBe("Yesterday, 29 Nov");
    expect(dayLabel(at(30, 9), now)).toBe("Today, 30 Nov");
    expect(span(list)).toBe("48 h");
    expect(span(list.slice(0, 1))).toBe("");
  });
});
