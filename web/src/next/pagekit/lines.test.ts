import { describe, expect, test } from "bun:test";
import { headFigures, opsFor, ordered, roleNote, baselineTone, halves } from "./lines";
import type { LineRow } from "../../lines";

const r = (line: string, role: string, status: LineRow["status"], baseline: number | null, jobs = 1): LineRow => ({ line, role, status, baseline, jobs, current: 1, parent: null, lastReward: null, lastPick: null });
const rows = [r("b-10", "b", "active", 3), r("b-2", "b", "retired", 5), r("a", "a", "probation", null)];

describe("lines", () => {
  test("orders", () => {
    expect(ordered(rows, "role").map((l) => l.line)).toEqual(["a", "b-2", "b-10"]);
    expect(ordered(rows, "best").map((l) => l.line)).toEqual(["b-2", "b-10", "a"]);
  });
  test("figures", () => {
    expect(headFigures(rows)).toEqual({ live: 2, all: 3, roles: 2, probation: 1 });
    expect(roleNote(rows, "b")).toBe("1 live · best 5.0");
    expect(roleNote(rows, "a")).toBe("1 live");
  });
  test("operations by state", () => {
    expect(opsFor("active")).not.toContain("activate");
    expect(opsFor("retired")).not.toContain("retire");
  });
});

test("a baseline's bar is green from 4, amber from 3, red under it", () => {
  expect([5, 4, 3.9, 3, 2.9, null].map(baselineTone)).toEqual(["ok", "ok", "warn", "warn", "bad", ""]);
});
test("two cards: down the left, then the right", () => {
  expect(halves([1, 2, 3, 4, 5])).toEqual([[1, 2, 3], [4, 5]]);
  expect(halves([1])).toEqual([[1]]);
  expect(halves([])).toEqual([]);
});
