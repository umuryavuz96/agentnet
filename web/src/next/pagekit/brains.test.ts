import { describe, expect, test } from "bun:test";
import { baseName, changes, grade, gradeNote, homePath, sentence, shortDate, totalSpawns, version, type BrainRow } from "./brains";

const b = (o: Partial<BrainRow>) => ({ name: "x", version: null, description: "", changelog: [], reads: [], skills: [], lines: 1, roles: [], uses: 0, graded: 0, grade_avg: null, ...o }) as BrainRow;

describe("brains", () => {
  test("labels", () => {
    expect(version(b({}))).toBe("v?");
    expect(version(b({ version: 3 }))).toBe("v3");
    expect(grade(b({ grade_avg: 4 }))).toBe("4.0");
    expect(gradeNote(b({ grade_avg: 4, graded: 1 }))).toBe("of 5, 1 graded job");
    expect(homePath("/Users/someone/.brains")).toBe("~/.brains");
  });
  test("sums and newest change first", () => {
    expect(totalSpawns([b({ uses: 2 }), b({ uses: 3 })])).toBe(5);
    expect(changes(b({ changelog: [{ v: 1, date: null, source: null, change: "a" }, { v: 2, date: null, source: null, change: "b" }] }))[0]!.change).toBe("b");
  });
  test("short words for the pane", () => {
    expect(baseName("~/rules/coding.md")).toBe("coding.md");
    expect(sentence("first version")).toBe("First version");
    expect(shortDate("2026-11-19", Date.parse("2026-11-30"))).toBe("19 Nov");
    expect(shortDate("2025-11-19", Date.parse("2026-11-30"))).toBe("19 Nov 2025");
    expect(shortDate(null)).toBe("undated");
  });
});
