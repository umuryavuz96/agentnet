import { describe, expect, test } from "bun:test";
import { armColumns, armLabel, armName, armTime, cellMeasured, cellMoney, cellNumbers, compare, current, duration, floors, score, gridArms, money, pairArms, plot, signed, state, verdict, type Evals } from "./evals";

const arm = (arm: string, lessons = "e3b0c442") => ({ version: "web@3", arm, lessons } as never);
const d = {
  brains: [
    { name: "a", smoke: true, paired: { ready: true, tasks: 1, needed: 3, base: arm("x"), lessons: arm("y") } },
    { name: "b", smoke: false, paired: { ready: true, tasks: 4, needed: 3, base: arm("base00xx"), lessons: arm("less00xx", "abc"), effect: { verdict: "cheaper" } } },
    { name: "c", smoke: false, paired: { ready: false, tasks: 1, needed: 3 } },
  ],
  grid: [{ brain: "b", arm: "v2 lessons" }, { brain: "b", arm: "v2 base" }],
} as unknown as Evals;

describe("evals", () => {
  test("money", () => { expect([money(0), money(0.5), money(2), signed(-0.25), signed(null)]).toEqual(["$0", "$0.500", "$2.00", "−$0.250", "–"]); });
  test("brains", () => {
    expect(current(d, null)!.name).toBe("a");
    expect(current(d, "c")!.name).toBe("c");
    expect(d.brains.map(state)).toEqual(["Smoke only, no verdict", "Cheaper · 4 paired tasks", "1 of 3 paired tasks"]);
    expect(pairArms(d.brains[0]!)).toEqual([]);
    expect(pairArms(d.brains[1]!).map(armLabel)).toEqual(["3 base00", "3 less00 +L"]);
    expect(gridArms(d, "b")).toEqual(["v2 base", "v2 lessons"]);
  });
  test("plot: values on a fixed scale with the noise band", () => {
    const p = plot([1, null, 0], ["a", "b", "c"], 1, String, 372, 136, 0.5);
    expect(p.points.map((q) => [q.x, q.y])).toEqual([[98, 18], [298, 118]]);
    expect(p.band).toEqual({ y: 18, h: 50 });
  });
  const side = (arm: string, medianTimeMs: number | null, medianCost: number | null, meanQuality: number | null) => ({ version: "web@3", arm, lessons: "e3b0c442", measured: medianTimeMs == null ? 0 : 2, medianTimeMs, medianCost, meanQuality } as never);
  const effect = { verdict: "better", time: { mean: Math.log(0.5), floor: Math.log(1.1) }, cost: { mean: Math.log(1.05), floor: Math.log(1.2) }, quality: { mean: -0.1, floor: 0.02 } };
  test("tiles: the three numbers, lessons against base, coloured only past the noise floor", () => {
    const b = { smoke: false, paired: { ready: true, base: side("base", 240_000, 1, 0.8), lessons: side("all", 120_000, 1.05, 0.7), effect } } as never;
    const c = compare(b)!;
    expect(c.time).toEqual({ n: "2.0 min", was: "was 4.0 min", change: "50% faster", good: true, noise: "noise floor ±10%" });
    expect(c.cost).toEqual({ n: "$1.05", was: "was $1.00", change: "5% dearer", good: null, noise: "noise floor ±20%" });
    expect(c.quality).toEqual({ n: "70%", was: "was 80%", change: "−10 points", good: false, noise: "noise floor ±2 points" });
    expect(compare(d.brains[0]!)).toBeNull();
    expect(compare({ smoke: false, paired: { ready: true, base: side("base", null, null, null), lessons: side("all", null, null, null) } } as never)).toBeNull();
    const noFloor = compare({ smoke: false, paired: { ready: true, base: side("base", 240_000, 1, 0.8), lessons: side("all", 120_000, 1.05, 0.7), effect: { verdict: "underpowered" } } } as never)!;
    expect([noFloor.time.good, noFloor.cost.good, noFloor.quality.good]).toEqual([null, null, null]); // nothing is past a floor that does not exist
    expect([verdict("no effect"), verdict("mixed")]).toEqual(["No clear effect", "Mixed"]);
  });
  test("numbers per arm and per exam cell", () => {
    expect([duration(45_000), duration(240_000), duration(null), score(0.834), score(null)]).toEqual(["45 s", "4.0 min", "–", "83%", "–"]);
    expect(floors(effect as never)).toBe("Noise floor: time ±10% · cost ±20% · quality ±2 points");
    expect(floors({ verdict: "underpowered", time: null, cost: null, quality: null } as never)).toBe("");
    expect(cellNumbers({ costMean: 9, costMedian: 0.5, timeMs: 90_000, quality: 0.75 } as never)).toBe("75% · 1.5 min · $0.500");
    expect(cellNumbers({ costMean: 0.25, costMedian: null, timeMs: null, quality: null } as never)).toBe("$0.250");
    expect([cellMoney({ costMean: 9, costMedian: 0.5, timeMs: 90_000 } as never), cellMeasured({ timeMs: 90_000, quality: 0.75 } as never), cellMeasured({ timeMs: null } as never)]).toEqual(["$0.500", "75% · 1.5 min", ""]);
  });
  test("an arm from before the cap keeps its old time, marked", () => {
    expect([armTime({ measured: 2, medianTimeMs: 120_000, medianWallMs: 9 } as never), armTime({ measured: 0, medianTimeMs: null, medianWallMs: 129_100 } as never)]).toEqual(["2.0 min", "~2.2 min"]);
  });
  test("two lesson sets of one version are told apart by their hash", () => {
    const a = { version: "web@v7", arm: "all", lessons: "ad2c61a8" } as never, b = { version: "web@v7", arm: "all", lessons: "0f0f0f0f" } as never, base = { version: "web@v7", arm: "base", lessons: "e3b0c442" } as never;
    expect([a, b, base].map((x) => armName(x, [a, b, base]))).toEqual(["v7 all +L ad2c", "v7 all +L 0f0f", "v7 base"]);
  });
  test("arm columns in plain words", () => {
    const g = (arms: string[]) => armColumns({ brains: [], grid: arms.map((arm) => ({ brain: "b", arm })) } as never, "b").map((c) => c.label);
    expect(g(["v5 all +L", "v5 AA", "v5 base"])).toEqual(["Base", "Base again", "With lessons"]);
    expect(g(["v4 base", "v5 base", "v5 odd"])).toEqual(["v4 base", "v5 base", "v5 odd"]);
  });
});
