// Brain evals summary for the Evals page (read only): turns eval_runs rows (scripts/evals/run.ts, results.db) into one entry per
// brain with its arms in time order. See docs/internal/SPEC-brain-evals.md sections 3, 4 and 8.
import { Database } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { ROOT } from "../core/config";
import type { Env } from "../core/http";
import { brainsDir } from "./brains";
import { decide } from "../../scripts/evals/decide";
import { brainLessons } from "../../scripts/evals/run";

export interface EvalRun { task_id: string; brain: string; version: string; lessons_hash: string; arm: string; repeat: number; pass: number; cost_usd: number | null; tokens_in: number | null; tokens_out: number | null; wall_ms: number | null; at: number; finished?: number | null; cap_ms?: number | null; quality?: number | null }
/** The three numbers are of the measured runs only (capped and quality scored); null when the arm has none. */
export interface ArmStat { version: string; lessons: string; arm: string; tasks: number; tries: number; passRate: number; reliability: number; costPerPassed: number | null; costTotal: number; medianWallMs: number; measured: number; finished: number; medianTimeMs: number | null; medianCost: number | null; meanQuality: number | null; perTask: { task: string; tries: number; pass: number; costMean: number }[] }
export interface Paired { tasks: number; needed: number; ready: boolean; base: ArmStat | null; lessons: ArmStat | null; savedPerJob: number | null; effect: Compared }
/** Paired difference over tasks (arm - base): its mean, 95 % interval and the size base shows against itself (A/A). */
export interface Effect { mean: number; lo: number; hi: number; floor: number | null }
/** `time` and `cost` are the log of the ratio (negative = faster, cheaper); `quality` is a difference on 0..1; `pass` is a
 *  pass-rate difference, shown only: the verdict does not use it. */
export interface Compared { verdict: "better" | "worse" | "no effect" | "underpowered" | "no noise floor"; tasks: string[]; time: Effect | null; cost: Effect | null; quality: Effect | null; pass: Effect | null }
/** One lesson of a brain (spec 15.7): `verdict` and `why` come from decide() (scripts/evals/decide.ts); a kept lesson has none. */
export interface LessonRow { id: string; text: string; theme: string; origin: string | null; status: string; verdict: string | null; why: string }
/** Spec 15.4: a batch is due at 5 new candidates since the brain's last batch, or when its version changed. */
export interface Due { due: boolean; why: string }
export interface BrainEval { name: string; smoke: boolean; arms: ArmStat[]; noiseBand: number | null; paired: Paired; lessons?: LessonRow[]; due?: Due }

const median = (a: number[]) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
/** Runs from the capped runner. Older rows have no cap and no quality score. */
const measuredOf = (rows: EvalRun[]) => rows.filter((r) => r.finished != null);
/** Time to finish: a run that did not finish counts as the full cap, however early it stopped. */
const timeOf = (r: EvalRun) => (r.finished ? r.wall_ms ?? 0 : Math.max(r.cap_ms ?? 0, r.wall_ms ?? 0));
/** The three numbers of some runs: median time, median cost, mean quality. */
function numbers(rows: EvalRun[]) {
  const m = measuredOf(rows), cost = m.flatMap((r) => (r.cost_usd == null ? [] : [r.cost_usd])), q = m.flatMap((r) => (r.quality == null ? [] : [r.quality]));
  return { measured: m.length, finished: m.filter((r) => r.finished).length, medianTimeMs: m.length ? median(m.map(timeOf)) : null, medianCost: cost.length ? median(cost) : null, meanQuality: q.length ? mean(q) : null };
}

/** One arm = one (brain version, lessons hash, arm label). Cost per passed task = cost of EVERY try (failed ones included) divided by
 *  passed tries, so arms with different repeat counts compare; null when nothing passed. Reliability = tasks where all repeats pass. */
export function armStat(rows: EvalRun[]): ArmStat {
  const byTask = new Map<string, EvalRun[]>(); for (const r of rows) (byTask.get(r.task_id) ?? byTask.set(r.task_id, []).get(r.task_id)!).push(r);
  const passedTries = rows.filter((r) => r.pass).length;
  const allPass = [...byTask.values()].filter((t) => t.every((r) => r.pass)).length;
  const cost = rows.reduce((n, r) => n + (r.cost_usd ?? 0), 0);
  const f = rows[0]!;
  return { version: f.version, lessons: f.lessons_hash, arm: f.arm, tasks: byTask.size, tries: rows.length, passRate: rows.filter((r) => r.pass).length / rows.length, reliability: allPass / byTask.size,
    costPerPassed: passedTries ? cost / passedTries : null, costTotal: cost, medianWallMs: median(rows.map((r) => r.wall_ms ?? 0)), ...numbers(rows),
    perTask: [...byTask].map(([task, t]) => ({ task, tries: t.length, pass: t.filter((r) => r.pass).length, costMean: mean(t.map((r) => r.cost_usd ?? 0)) })) };
}

/** A/A threshold: the largest relative gap between the mean cost of odd and even repeats of one task. null when no task has 2+ repeats. */
export function noiseBand(aa: EvalRun[]): number | null {
  const byTask = new Map<string, EvalRun[]>(); for (const r of aa) (byTask.get(r.task_id) ?? byTask.set(r.task_id, []).get(r.task_id)!).push(r);
  let band: number | null = null;
  for (const t of byTask.values()) {
    const odd = t.filter((r) => r.repeat % 2).map((r) => r.cost_usd ?? 0), even = t.filter((r) => !(r.repeat % 2)).map((r) => r.cost_usd ?? 0);
    if (!odd.length || !even.length) continue;
    const d = Math.abs(mean(odd) - mean(even)) / (mean(t.map((r) => r.cost_usd ?? 0)) || 1); band = Math.max(band ?? 0, d);
  }
  return band;
}

export const TASKS_NEEDED = 8;
const perTask = (rows: EvalRun[]) => {
  const by = new Map<string, EvalRun[]>(); for (const r of rows) (by.get(r.task_id) ?? by.set(r.task_id, []).get(r.task_id)!).push(r);
  return new Map([...by].map(([task, t]) => { const n = numbers(t); return [task, { pass: mean(t.map((r) => (r.pass ? 1 : 0))), time: n.medianTimeMs!, cost: n.medianCost ?? 0, quality: n.meanQuality }]; }));
};

/** 95 % bootstrap interval of the mean, seeded so a rerun prints the same numbers. Tasks are resampled one by one and by project
 *  (one project's tasks move together); with few projects the clustered interval can collapse, so the wider bounds win. */
function interval(values: { v: number; project: string }[]): [number, number] {
  let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const boot = (groups: number[][]) => {
    const m = Array.from({ length: 4000 }, () => mean(groups.flatMap(() => groups[Math.floor(rnd() * groups.length)]!))).sort((a, b) => a - b);
    return [m[100]!, m[3899]!] as const;
  };
  const projects = new Map<string, number[]>(); for (const x of values) (projects.get(x.project) ?? projects.set(x.project, []).get(x.project)!).push(x.v);
  const one = boot(values.map((x) => [x.v])), many = boot([...projects.values()]);
  return [Math.min(one[0], many[0]), Math.max(one[1], many[1])];
}

/** The lesson test (spec 14.2, 15.4 and 15.9): arm against base per task, on tasks both ran, on three numbers: time, cost and
 *  quality. A number is beaten only when its effect is larger than the same difference between the A/A runs and base (the noise
 *  floor) AND its interval excludes 0. "better" = at least one number beaten and none of the others past its floor the wrong
 *  way; "worse" = any number beaten the wrong way. Under 8 tasks nothing counts. */
export function compare(base: EvalRun[], arm: EvalRun[], aa: EvalRun[], project: (task: string) => string = (t) => t): Compared {
  const b = perTask(measuredOf(base)), a = perTask(measuredOf(arm)), n = perTask(measuredOf(aa));
  const tasks = [...b.keys()].filter((t) => a.has(t)).sort();
  type S = { pass: number; time: number; cost: number; quality: number | null };
  const effect = (d: (x: S, base: S) => number | null): Effect | null => {
    const values = tasks.flatMap((t) => { const v = d(a.get(t)!, b.get(t)!); return v == null ? [] : [{ v, project: project(t) }]; });
    if (!values.length) return null;
    const noise = tasks.flatMap((t) => { const v = n.has(t) ? d(n.get(t)!, b.get(t)!) : null; return v == null ? [] : [v]; });
    const [lo, hi] = interval(values);
    return { mean: mean(values.map((x) => x.v)), lo, hi, floor: noise.length ? Math.abs(mean(noise)) : null };
  };
  const ratio = (x: number, y: number) => (x > 0 && y > 0 ? Math.log(x / y) : null);
  const time = effect((x, y) => ratio(x.time, y.time)), cost = effect((x, y) => ratio(x.cost, y.cost));
  const quality = effect((x, y) => (x.quality == null || y.quality == null ? null : x.quality - y.quality)), pass = effect((x, y) => x.pass - y.pass);
  const E = 1e-9; // equal to the floor is not above it
  const above = (e: Effect | null, sign: 1 | -1) => !!e && e.floor != null && sign * e.mean > e.floor + E;
  const counts = (e: Effect | null, sign: 1 | -1) => above(e, sign) && (sign > 0 ? e!.lo > 0 : e!.hi < 0);
  const three = [[time, -1], [cost, -1], [quality, 1]] as const; // the sign of the good direction
  const back = (s: 1 | -1) => (s === 1 ? -1 : 1);
  // the quality effect needs 8 tasks too: a grade can be missing
  const graded = tasks.filter((t) => a.get(t)!.quality != null && b.get(t)!.quality != null).length;
  const verdict = tasks.length < TASKS_NEEDED || graded < TASKS_NEEDED ? "underpowered" : three.some(([e]) => e?.floor == null) ? "no noise floor"
    : three.some(([e, good]) => counts(e, back(good))) ? "worse"
    : three.some(([e, good]) => counts(e, good)) && !three.some(([e, good]) => above(e, back(good))) ? "better" : "no effect";
  return { verdict, tasks, time, cost, quality, pass };
}

const PAIRS_NEEDED = 3;
const rank = (arm: string) => (arm === "base" ? 0 : arm === "all" ? 1 : 2);
/** Base against lessons on the tasks both arms have run (never 4 tasks against 2). Numbers only from 3+ paired tasks. */
export function pairedOf(rs: EvalRun[], project?: (task: string) => string): Paired {
  const base = rs.filter((r) => r.arm === "base"), les = rs.filter((r) => r.arm === "all");
  const both = new Set([...new Set(base.map((r) => r.task_id))].filter((t) => les.some((r) => r.task_id === t)));
  const b = base.filter((r) => both.has(r.task_id)), l = les.filter((r) => both.has(r.task_id));
  const ready = both.size >= PAIRS_NEEDED && b.length > 0 && l.length > 0;
  const bs = ready ? armStat(b) : null, ls = ready ? armStat(l) : null;
  return { tasks: both.size, needed: PAIRS_NEEDED, ready, base: bs, lessons: ls, savedPerJob: bs?.costPerPassed != null && ls?.costPerPassed != null ? bs.costPerPassed - ls.costPerPassed : null, effect: compare(base, les, rs.filter((r) => r.arm === "AA"), project) };
}

/** `excluded` = ids of smoke tasks (hand-seeded, too easy to separate arms) and retired tasks (dropped from the exam): they stay
 *  out of the charts, pairing and system card. */
export function evalsSummary(rows: EvalRun[], excluded: Set<string> = new Set(), project?: (task: string) => string): { brains: BrainEval[] } {
  const by = new Map<string, EvalRun[]>(); for (const r of rows) (by.get(r.brain) ?? by.set(r.brain, []).get(r.brain)!).push(r);
  const brains = [...by].map(([name, all]): BrainEval => {
    const rs = all.filter((r) => !excluded.has(r.task_id));
    const arms = new Map<string, EvalRun[]>(); for (const r of rs) { const k = `${r.version}|${r.lessons_hash}|${r.arm}`; (arms.get(k) ?? arms.set(k, []).get(k)!).push(r); }
    const list = [...arms.values()].sort((a, b) => rank(a[0]!.arm) - rank(b[0]!.arm) || Math.min(...a.map((r) => r.at)) - Math.min(...b.map((r) => r.at))).map(armStat);
    return { name, smoke: rs.length === 0, arms: list, noiseBand: noiseBand(rs.filter((r) => r.arm === "AA")), paired: pairedOf(rs, project) };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { brains };
}

export interface ExamInfo { id: string; brain: string; kind: string; status: string; project: string; what: string; steps: string[]; checks: number; proof: boolean; smoke: boolean }
/** The frozen exams of the bank: what each tests, its steps and how many hidden checks (their commands stay hidden). */
export function examList(bank: string): ExamInfo[] {
  if (!existsSync(bank)) return [];
  const out: ExamInfo[] = [];
  for (const b of readdirSync(bank)) for (const f of readdirSync(join(bank, b)).filter((x) => x.endsWith(".json"))) {
    try {
      const t = JSON.parse(readFileSync(join(bank, b, f), "utf8")); const checks = (t.checks ?? []) as { type: string }[];
      out.push({ id: t.id, brain: t.brain, kind: t.kind, status: t.status, project: String(t.repo ?? "").split("/").pop() ?? "", what: t.what ?? String(t.prompt ?? "").slice(0, 160), steps: t.steps ?? [], checks: checks.filter((c) => c.type !== "proof" && c.type !== "verdict").length, proof: checks.some((c) => c.type === "proof"), smoke: !!t.seed });
    } catch { /* skip a broken file */ }
  }
  return out.sort((a, b) => a.brain.localeCompare(b.brain) || a.id.localeCompare(b.id));
}

/** Brain x exam grid: per exam task and arm label, passed tries / tries and mean cost. */
export function examGrid(rows: EvalRun[]) {
  const g = new Map<string, { brain: string; task: string; arm: string; rows: EvalRun[] }>();
  for (const r of rows) { const k = `${r.brain}|${r.task_id}|${r.version}|${r.lessons_hash}|${r.arm}`; (g.get(k) ?? g.set(k, { brain: r.brain, task: r.task_id, arm: `${r.version.replace(/^[^@]*@/, "")} ${r.arm}${r.lessons_hash !== "e3b0c442" ? " +L" : ""}`, rows: [] }).get(k)!).rows.push(r); }
  return [...g.values()].map((e) => { const n = numbers(e.rows); return { brain: e.brain, task: e.task, arm: e.arm, tries: e.rows.length, pass: e.rows.filter((r) => r.pass).length, costMean: mean(e.rows.map((r) => r.cost_usd ?? 0)), costMedian: n.medianCost, timeMs: n.medianTimeMs, quality: n.meanQuality }; });
}

/** Whole-system view from the paired results only: per brain base vs lessons USD and tokens per passed try, and the saving
 *  (base - lessons cost per passed try) x real jobs of that brain. Negative when lessons cost more; never clamped. */
export function systemView(brains: BrainEval[], jobs: Record<string, number>) {
  const per = brains.filter((b) => !b.smoke).map((b) => {
    const p = b.paired;
    return { brain: b.name, pairedTasks: p.tasks, needed: p.needed, ready: p.ready, baseUsd: p.base?.costPerPassed ?? null, lessonsUsd: p.lessons?.costPerPassed ?? null, jobs: jobs[b.name] ?? 0, savedUsd: p.savedPerJob != null ? p.savedPerJob * (jobs[b.name] ?? 0) : null };
  });
  const known = per.filter((x) => x.savedUsd != null);
  return { brains: per, savedUsdEstimate: known.length ? known.reduce((n, x) => n + (x.savedUsd ?? 0), 0) : null, basis: "estimate: (base cost per passed try - lessons cost per passed try) on paired tasks x real jobs of that brain; minus when lessons cost more" };
}

export const DUE_CANDIDATES = 5;
type RawLesson = { id: string; text: string; theme?: string; origin_project?: string; status?: string; added?: string };
/** The lessons and the batch-due mark of every brain file with lessons. A candidate is new when it was added after the day of the
 *  brain's newest exam run (`added` is a date only, so a lesson added on that same day waits for the next day). */
export function brainLessonsView(home: string, brains: string, rows: EvalRun[]): Map<string, { lessons: LessonRow[]; due: Due }> {
  const out = new Map<string, { lessons: LessonRow[]; due: Due }>();
  if (!existsSync(brains)) return out;
  let ds: ReturnType<typeof decide> = [], err = "";
  try { ds = decide(home, brains); } catch (e) { err = (e as Error).message; }
  for (const file of readdirSync(brains).filter((f) => /^[a-z0-9][a-z0-9-]*\.md$/.test(f)).sort()) {
    const name = file.slice(0, -3), raw = readFileSync(join(brains, file), "utf8"), list = brainLessons(raw) as RawLesson[];
    if (!list.length) continue;
    const front = /^---\n([\s\S]*?)\n---/.exec(raw)?.[1];
    let version: unknown; try { version = front ? (Bun.YAML.parse(front) as { version?: unknown } | null)?.version : undefined; } catch { /* a broken frontmatter has no version */ }
    const lessons = list.map((l): LessonRow => {
      const kept = l.status === "kept", d = ds.find((x) => x.brain === name && x.id === l.id);
      return { id: l.id, text: l.text, theme: l.theme ?? "other", origin: l.origin_project ?? null, status: kept ? "kept" : "candidate", verdict: kept ? null : d?.verdict ?? null, why: kept ? "kept by an earlier batch" : d?.why ?? (err || "not judged") };
    });
    const runs = rows.filter((r) => r.brain === name), last = runs.reduce<EvalRun | null>((m, r) => (!m || r.at > m.at ? r : m), null);
    const candidates = list.filter((l) => l.status !== "kept"), now = version == null ? null : `${name}@v${version}`;
    let due: Due;
    if (!last) due = candidates.length >= DUE_CANDIDATES ? { due: true, why: `${candidates.length} new candidates, no batch yet` } : { due: false, why: `${candidates.length} of ${DUE_CANDIDATES} candidates, no batch yet` };
    else if (now && last.version !== now) due = { due: true, why: `brain version changed since the last batch: ${last.version} to ${now}` };
    else {
      const since = new Date(last.at).toISOString().slice(0, 10), n = candidates.filter((l) => (l.added ?? "") > since).length;
      due = n >= DUE_CANDIDATES ? { due: true, why: `${n} new candidates since the last batch (${since})` } : { due: false, why: `${n} of ${DUE_CANDIDATES} new candidates since the last batch (${since})` };
    }
    out.set(name, { lessons, due });
  }
  return out;
}

/** `home` holds evals/ (results.db, bank); `brains` is the brains folder. Both are options so a test can use temp folders. */
export function evalsRoutes(api: Hono<Env>, o: { home?: string; brains?: string } = {}) {
  const home = o.home ?? ROOT;
  api.get("/evals/summary", (c) => {
    const f = join(home, "evals", "results.db");
    if (!existsSync(f)) return c.json({ brains: [] });
    const d = new Database(f, { readwrite: true });
    try {
      const rows = d.query("SELECT * FROM eval_runs").all() as EvalRun[]; // the runner adds columns; an older file lacks some
      const jobs: Record<string, number> = {}; const sf = join(home, "data", "agent-scores.db");
      if (existsSync(sf)) { const sd = new Database(sf, { readonly: true }); try { for (const r of sd.query("SELECT substr(soul,1,instr(soul,'@')-1) b, count(*) n FROM job_scores WHERE soul LIKE '%@%' GROUP BY b").all() as { b: string; n: number }[]) jobs[r.b] = r.n; } catch { /* no table */ } finally { sd.close(); } }
      const exams = examList(join(home, "evals", "bank")), excluded = new Set(exams.filter((e) => e.smoke || e.status === "retired").map((e) => e.id));
      const projects = new Map(exams.map((e) => [e.id, e.project]));
      const sum = evalsSummary(rows, excluded, (t) => projects.get(t) ?? t);
      // every brain with lessons gets its table, a brain with lessons and no exam run too
      const view = brainLessonsView(home, o.brains ?? brainsDir(), rows);
      for (const name of view.keys()) if (!sum.brains.some((b) => b.name === name)) sum.brains.push({ name, smoke: false, arms: [], noiseBand: null, paired: pairedOf([]) });
      sum.brains.sort((a, b) => a.name.localeCompare(b.name));
      for (const b of sum.brains) Object.assign(b, view.get(b.name) ?? { lessons: [], due: { due: false, why: "no lessons" } });
      return c.json({ ...sum, exams, grid: examGrid(rows.filter((r) => !excluded.has(r.task_id))), system: systemView(sum.brains, jobs) });
    } finally { d.close(); }
  });
}
