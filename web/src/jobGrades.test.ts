import { describe, expect, test } from "bun:test";
import { RATIO_OVER, RATIO_UNDER } from "../../src/net/gradeRatio";
import { DASH, estimateBasis, fmtDur, fmtUsd, gradeLine, partCells, type JobGradeRow } from "./jobGrades";

const row = (x: Partial<JobGradeRow> = {}): JobGradeRow => ({ agent_id: "a#1", gen: 1, job: 1, outcome: "done", closed_at: 1, grade: 4, auto_grade: 3, points: 72, est_wall_ms: 25 * 60_000, est_cost_usd: 2.1, wall_ms: 41 * 60_000, cost_usd: 3.9, ...x });

describe("the job card line", () => {
  test("the example of the design: grade 4, auto 3 (72 pts), est 25m $2.10, actual 41m $3.90, x1.9 over", () => {
    const g = gradeLine(row());
    expect([g.grade, g.auto, g.points]).toEqual([4, 3, 72]);
    expect([g.est.dur, g.est.cost, g.actual.dur, g.actual.cost]).toEqual(["25m", "$2.10", "41m", "$3.90"]);
    expect(g.ratioText).toBe("x1.9"); expect(g.flag).toBe("over");
  });
  test("flag: over above the limit, under below, else on; the limits are the shared constants", () => {
    const at = (r: number) => gradeLine(row({ cost_usd: 2 * r, est_cost_usd: 2 })).flag;
    expect(at(RATIO_OVER + 0.01)).toBe("over"); expect(at(RATIO_OVER)).toBe("on"); expect(at(1)).toBe("on");
    expect(at(RATIO_UNDER)).toBe("on"); expect(at(RATIO_UNDER - 0.01)).toBe("under");
  });
  test("the ratio is cost_usd / est_cost_usd of the row, whatever parts.cost_ratio says; wall time is the fallback", () => {
    expect(gradeLine(row({ parts: { cost_ratio: 3 } })).ratioText).toBe("x1.9"); // 3.9 / 2.1
    expect(gradeLine(row({ cost_usd: 4.43, est_cost_usd: 0.87, parts: { cost_ratio: 2.4 } })).ratioText).toBe("x5.1");
    expect(gradeLine(row({ cost_usd: null, est_cost_usd: null })).ratio).toBeCloseTo(41 / 25, 5);
  });
  test("a missing value is a dash and never NaN", () => {
    const g = gradeLine(null);
    expect(g).toMatchObject({ grade: null, auto: null, points: null, ratio: null, flag: null, ratioText: DASH });
    expect(JSON.stringify(g)).not.toContain("NaN");
    const bad = gradeLine(row({ est_wall_ms: NaN, wall_ms: Infinity, est_cost_usd: 0, cost_usd: undefined }));
    expect(bad.est.dur).toBe(DASH); expect(bad.actual.dur).toBe(DASH); expect(bad.actual.cost).toBe(DASH); expect(bad.ratioText).toBe(DASH);
  });
  test("the grade of the JobGraded event stays when the row has none", () => {
    expect(gradeLine(null, 5).grade).toBe(5);
    expect(gradeLine(row({ grade: null }), 5).grade).toBe(5);
    expect(gradeLine(row({ grade: 2 }), 5).grade).toBe(2);
  });
  test("an auto grade waiting for review is marked provisional", () => {
    expect(gradeLine(row({ grade_source: "auto" })).provisional).toBe(true);
    expect(gradeLine(row({ grade_source: "root" })).provisional).toBe(false);
  });
});

describe("formats and parts", () => {
  test("durations", () => {
    expect([fmtDur(45_000), fmtDur(25 * 60_000), fmtDur(65 * 60_000), fmtDur(0), fmtDur(null)]).toEqual(["45s", "25m", "1h 05m", DASH, DASH]);
    expect([fmtUsd(2.1), fmtUsd(0), fmtUsd(null), fmtUsd(NaN)]).toEqual(["$2.10", "$0.00", DASH, DASH]);
  });
  test("five part cells in the rubric order, a missing part is null", () => {
    const c = partCells({ proof: 36, checks: 15, outcome: 15, estimate: 10 });
    expect(c.map((x) => [x.k, x.value, x.max])).toEqual([["proof", 36, 40], ["checks", 15, 20], ["outcome", 15, 25], ["estimate", 10, 15], ["rework", null, -15]]);
    expect(partCells(null).every((x) => x.value === null)).toBe(true);
  });
  test("the estimate basis names the reference class", () => {
    expect(estimateBasis({ est_n: 25, est_class: "web-dev+sonnet" })).toBe("25 jobs, web-dev + sonnet");
    expect(estimateBasis({ est_n: 1, est_class: null })).toBe("1 job"); expect(estimateBasis(null)).toBe("");
  });
});
