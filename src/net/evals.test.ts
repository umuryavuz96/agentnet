import { expect, test } from "bun:test";
import { armStat, evalsSummary, examGrid, noiseBand, pairedOf, systemView, type EvalRun } from "./evals";
const r = (o: Partial<EvalRun>): EvalRun => ({ task_id: "t1", brain: "b", version: "b@v1", lessons_hash: "x", arm: "A", repeat: 1, pass: 1, cost_usd: 1, tokens_in: 0, tokens_out: 0, wall_ms: 1000, at: 1, ...o });
test("cost per passed task counts failed tries", () => {
  const a = armStat([r({ repeat: 1 }), r({ repeat: 2 }), r({ repeat: 3, pass: 0, cost_usd: 2 })]);
  expect(a.passRate).toBeCloseTo(2 / 3); expect(a.reliability).toBe(0); expect(a.costPerPassed).toBe(2);
});
test("nothing passed gives null cost per passed", () => {
  expect(armStat([r({ pass: 0 }), r({ repeat: 2, pass: 0 })]).costPerPassed).toBeNull();
});
test("noise band is the odd-vs-even gap", () => {
  expect(noiseBand([r({ repeat: 1, cost_usd: 1 }), r({ repeat: 2, cost_usd: 1.2 })])).toBeCloseTo(0.2 / 1.1);
  expect(noiseBand([r({})])).toBeNull();
});
test("arms: base first, then lessons, whatever the time order", () => {
  const s = evalsSummary([r({ arm: "all", lessons_hash: "n", at: 1 }), r({ arm: "base", at: 5 })]);
  expect(s.brains[0]!.arms.map((a) => a.arm)).toEqual(["base", "all"]);
});
test("smoke tasks stay out; a smoke-only brain has no verdict", () => {
  const s = evalsSummary([r({ task_id: "seed" })], new Set(["seed"]));
  expect(s.brains[0]!.smoke).toBe(true); expect(s.brains[0]!.arms).toEqual([]);
});
test("paired compares only tasks both arms ran and waits below 3", () => {
  const two = [r({ arm: "base", task_id: "a" }), r({ arm: "all", task_id: "a" }), r({ arm: "base", task_id: "b" }), r({ arm: "all", task_id: "b" }), r({ arm: "all", task_id: "c" })];
  expect(pairedOf(two).ready).toBe(false); expect(pairedOf(two).tasks).toBe(2);
  const three = [...two, r({ arm: "base", task_id: "c", cost_usd: 3 })];
  const p = pairedOf(three); expect(p.ready).toBe(true); expect(p.base!.tries).toBe(3); expect(p.lessons!.tries).toBe(3); expect(p.savedPerJob).toBeCloseTo(5 / 3 - 1, 5);
});
// 8 tasks, 3 arms; each arm is [quality, cost, minutes] for every task, or a function of the task number
type Of = [number, number, number?] | ((n: number) => [number, number, number?]);
const arms = (o: Record<string, Of>, n = 8) => Object.entries(o).flatMap(([arm, of]) => Array.from({ length: n }, (_, i) => { const [quality, cost_usd, min = 4] = typeof of === "function" ? of(i) : of; return r({ arm, task_id: `t${i}`, cost_usd, quality, wall_ms: min * 60_000, finished: 1, cap_ms: 20 * 60_000 }); }));
const verdictOf = (o: Record<string, Of>) => pairedOf(arms(o)).effect.verdict;
test("an effect no bigger than base against base (AA) is no effect", () => {
  const same = pairedOf(arms({ base: [0, 1], AA: [1, 0.5, 2], all: [1, 0.5, 2] })).effect;
  expect(same.verdict).toBe("no effect"); expect(same.quality!.mean).toBe(1); expect(same.quality!.floor).toBe(1); expect(same.cost!.floor).toBeCloseTo(Math.LN2); expect(same.time!.floor).toBeCloseTo(Math.LN2);
});
test("beating the floor on one number, the others not worse, is better: time, cost or quality", () => {
  expect(verdictOf({ base: [0.5, 1], AA: [0.5, 1], all: [0.5, 1, 2] })).toBe("better");
  expect(verdictOf({ base: [0.5, 1], AA: [0.5, 1], all: [0.5, 0.5] })).toBe("better");
  expect(verdictOf({ base: [0.5, 1], AA: [0.5, 1], all: [1, 1] })).toBe("better");
});
test("worse beyond the floor on any number is worse, even when another number is better", () => {
  expect(verdictOf({ base: [1, 1], AA: [1, 1], all: [0.5, 1] })).toBe("worse");
  expect(verdictOf({ base: [0.5, 1], AA: [0.5, 1], all: [1, 2] })).toBe("worse");
  expect(verdictOf({ base: [0.5, 1], AA: [0.5, 1], all: [1, 0.5, 8] })).toBe("worse");
});
test("a gain with another number past the floor the wrong way, even on a few tasks, is not better", () => {
  expect(verdictOf({ base: [0.5, 1], AA: [0.5, 1], all: (i) => [1, 1, i < 1 ? 8 : 4] })).toBe("no effect");
});
test("a run that did not finish counts at the cap, however early it stopped", () => {
  const rows = arms({ base: [0.5, 1], AA: [0.5, 1], all: [0.5, 1] }).map((x) => (x.arm === "all" ? { ...x, finished: 0, quality: 0, wall_ms: 1000 } : x));
  const e = pairedOf(rows).effect;
  expect(e.time!.mean).toBeCloseTo(Math.log(5)); expect(e.verdict).toBe("worse");
  expect(armStat(rows.filter((x) => x.arm === "all"))).toMatchObject({ measured: 8, finished: 0, medianTimeMs: 20 * 60_000, medianCost: 1, meanQuality: 0 });
});
test("rows from before time was capped and quality scored are shown but not compared", () => {
  const old = arms({ base: [0.5, 1], AA: [0.5, 1], all: [1, 1] }).map(({ finished, cap_ms, quality, ...x }) => x as EvalRun);
  expect(pairedOf(old).effect).toMatchObject({ verdict: "underpowered", tasks: [] });
  expect(armStat(old)).toMatchObject({ tries: 24, measured: 0, medianTimeMs: null, medianCost: null, meanQuality: null });
});
test("no AA runs means no verdict, and under 8 paired tasks is underpowered", () => {
  expect(verdictOf({ base: [0, 1], all: [1, 0.5] })).toBe("no noise floor");
  expect(pairedOf(arms({ base: [0, 1], AA: [0, 1], all: [1, 0.5] }, 7)).effect.verdict).toBe("underpowered");
});
test("a gain on only some tasks keeps zero inside the interval", () => {
  expect(verdictOf({ base: [0, 1], AA: [0, 1], all: (i) => [i < 1 ? 1 : 0, 1] })).toBe("no effect");
});
test("two projects that agree do not narrow the interval below the per-task one", () => {
  const rows = arms({ base: [0, 1], AA: [0, 1], all: (i) => [i % 4 === 0 ? 1 : 0, 1] });
  const e = pairedOf(rows, (t) => (Number(t.slice(1)) < 4 ? "p" : "q")).effect;
  expect(e.quality!.lo).toBe(0); expect(e.verdict).toBe("no effect");
});
test("grid counts passed tries per task and arm", () => {
  const g = examGrid([r({ repeat: 1 }), r({ repeat: 2, pass: 0, cost_usd: 3 })]);
  expect(g).toEqual([{ brain: "b", task: "t1", arm: "v1 A +L", tries: 2, pass: 1, costMean: 2, costMedian: null, timeMs: null, quality: null }]);
  const m = examGrid([r({ finished: 1, wall_ms: 60_000, quality: 1 }), r({ repeat: 2, finished: 0, cap_ms: 180_000, quality: 0 })]);
  expect(m[0]).toMatchObject({ timeMs: 120_000, costMedian: 1, quality: 0.5 });
});
test("system saving is (base - lessons) x jobs and goes negative when lessons cost more", () => {
  const mk = (lessonsCost: number) => evalsSummary(["a", "b", "c"].flatMap((t) => [r({ arm: "base", task_id: t, cost_usd: 2 }), r({ arm: "all", task_id: t, cost_usd: lessonsCost })]));
  expect(systemView(mk(1).brains, { b: 10 }).savedUsdEstimate).toBe(10);
  expect(systemView(mk(3).brains, { b: 10 }).savedUsdEstimate).toBe(-10);
  expect(systemView(evalsSummary([r({ arm: "base" })]).brains, { b: 10 }).savedUsdEstimate).toBeNull();
});

// ---- lessons and batch due per brain (spec 15.4 and 15.7), through the route with a temp brains folder and a temp results.db ----
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import type { Env } from "../core/http";
import { evalsRoutes } from "./evals";
import { decide } from "../../scripts/evals/decide";
import { brainLessons, hashOf, lessonsFile, openResults } from "../../scripts/evals/run";

const les = (id: string, o: object = {}) => `  - ${JSON.stringify({ id, text: `lesson ${id}`, theme: "proof", origin_project: "p9", status: "candidate", added: "2026-12-01", ...o })}`;
const brainMd = (version: number, lessons: string[]) => `---\nname: x\nversion: ${version}\n${lessons.length ? `lessons:\n${lessons.join("\n")}\n` : ""}---\nbody\n`;
function home(files: Record<string, string>) {
  const h = mkdtempSync(join(tmpdir(), "evals-sum-home-")), brains = mkdtempSync(join(tmpdir(), "evals-sum-brains-"));
  mkdirSync(join(h, "evals", "bank", "b"), { recursive: true });
  for (let i = 0; i < 8; i++) writeFileSync(join(h, "evals", "bank", "b", `t${i}.json`), JSON.stringify({ id: `t${i}`, brain: "b", status: "ready", kind: "hard", repo: `/r/p${i % 2}`, checks: [] }));
  for (const [n, t] of Object.entries(files)) writeFileSync(join(brains, `${n}.md`), t);
  const db = openResults(h);
  /** One batch of brain b: base, A/A and all on 8 tasks, lessons arm better on quality. */
  const batch = (version: string, at: number) => {
    const hash = hashOf(lessonsFile(brainLessons(files.b!)));
    for (const [arm, q] of [["base", 0], ["AA", 0], ["all", 1]] as const) for (let i = 0; i < 8; i++)
      db.run("INSERT INTO eval_runs (task_id, brain, version, lessons_hash, arm, repeat, model, pass, cost_usd, at, exam_id, exam_version, wall_ms, finished, cap_ms, quality) VALUES (?,'b',?,?,?,1,'m',1,1,?,?,1,60000,1,120000,?)", [`t${i}`, version, arm === "all" ? hash : "e3b0c442", arm, at, `t${i}`, q]);
  };
  const get = async () => {
    const api = new Hono<Env>(); evalsRoutes(api, { home: h, brains });
    return (await (await api.request("/evals/summary")).json()) as { brains: { name: string; lessons: { id: string; text: string; theme: string; origin: string | null; status: string; verdict: string | null; why: string }[]; due: { due: boolean; why: string } }[] };
  };
  return { h, brains, batch, get };
}
const day = Date.parse("2026-12-03T12:00:00Z");

test("summary lists each brain's lessons with theme, origin, status and the decide.ts verdict", async () => {
  const s = home({ b: brainMd(1, [les("l1")]), c: brainMd(2, [les("k1", { status: "kept", theme: "layout", origin_project: undefined })]) });
  s.batch("b@v1", day);
  const out = await s.get(), b = out.brains.find((x) => x.name === "b")!, d = decide(s.h, s.brains).find((x) => x.id === "l1")!;
  expect(b.lessons).toEqual([{ id: "l1", text: "lesson l1", theme: "proof", origin: "p9", status: "candidate", verdict: d.verdict, why: d.why }]);
  expect(d.verdict).toBe("keep");
  // a brain with lessons and no exam runs is listed too; a kept lesson has no verdict
  expect(out.brains.find((x) => x.name === "c")!.lessons).toEqual([{ id: "k1", text: "lesson k1", theme: "layout", origin: null, status: "kept", verdict: null, why: "kept by an earlier batch" }]);
});

test("a batch is due at 5 new candidates since the last batch or when the brain version changed", async () => {
  const five = ["n1", "n2", "n3", "n4", "n5"].map((id) => les(id, { added: "2026-12-05" }));
  const due = home({ b: brainMd(1, five) }); due.batch("b@v1", day);
  expect((await due.get()).brains[0]!.due).toEqual({ due: true, why: "5 new candidates since the last batch (2026-12-03)" });
  const four = home({ b: brainMd(1, [...five.slice(0, 4), les("old", { added: "2026-12-02" })]) }); four.batch("b@v1", day);
  expect((await four.get()).brains[0]!.due).toEqual({ due: false, why: "4 of 5 new candidates since the last batch (2026-12-03)" });
  const bumped = home({ b: brainMd(2, [les("l1")]) }); bumped.batch("b@v1", day);
  expect((await bumped.get()).brains[0]!.due).toEqual({ due: true, why: "brain version changed since the last batch: b@v1 to b@v2" });
  const never = home({ c: brainMd(1, five) });
  expect((await never.get()).brains[0]!.due).toEqual({ due: true, why: "5 new candidates, no batch yet" });
});
