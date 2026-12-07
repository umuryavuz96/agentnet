// Metrics per work (docs/plans/work-id-spec-2026-12-06.md 5.2): a pure fold of the work_events log, the work_artifacts index and the
// job scores into one row per work G<n> and a roll-up by the week the work was made (Monday, UTC). Served at
// GET /agentnet-panel/metrics/works?since= and printed by `agentnet metrics works --since 30d`.
import type { Hono } from "hono";
import { db } from "../../core/db";
import { problem, type Env } from "../../core/http";
import { median, weekOf } from "../metrics";
import { scoreDb } from "../scores";
import { ensureArtifactSchema } from "./bind";

export interface EventRow { goal_id: number; type: string; at: number; agent_id: string | null; job_id: number | null; data_json: string }
export interface ArtifactRow { goal_id: number | null; kind: string; key: string; data_json: string; at: number }
/** One closed job's score; grade is null while root has not graded it (a provisional grade counts as none). */
export interface ScoreRow { agent_id: string; job_id: number; grade: number | null; cost_usd: number | null }
export interface WorkRow {
  goal: number; created: number | null;
  /** job_linked events, and the distinct agents of them. */ jobs: number; agents: number; jobsClosed: number;
  /** reopened + complaints + lowGrades. */ rework: number; reopened: number;
  /** owner_msg events with role correction. */ complaints: number;
  /** linked jobs graded below 3. */ lowGrades: number;
  /** owner_msg events with role detail or correction after the first job_linked. */ rounds: number;
  /** repeat events: the owner asked the same thing again. */ repeats: number;
  /** minutes from created to the first job_linked. */ firstJobMin: number | null;
  /** hours from created to the first done, and to the last done when it was reopened. */ doneHours: number | null; lastDoneHours: number | null;
  /** the last of done, dropped and reopened is done. */ done: boolean; dropped: boolean;
  /** artifact events by kind. */ proof: Record<string, number>;
  /** the last pass and fail per test command. */ tests: { command: string; pass: number | null; fail: number | null }[];
  /** list-price dollars of the linked jobs that have a cost; null when none has. */ costUsd: number | null;
  /** mean grade of the linked graded jobs. */ grade: number | null;
}
export interface WeekRow {
  week: string; /** works created that week */ works: number; withJob: number; done: number; jobs: number; rework: number; repeats: number; rounds: number;
  firstJobMin: number | null; doneHours: number | null; grade: number | null; graded: number; costUsd: number | null;
}
export interface WorksReport { since: number; at: number; works: WorkRow[]; weeks: WeekRow[]; note: string }

const H = 3_600_000;
const r2 = (x: number | null) => (x == null ? null : Math.round(x * 100) / 100);
const json = (s: string): Record<string, unknown> => { try { return JSON.parse(s) as Record<string, unknown>; } catch { return {}; } };

/** The fold: one row per goal that has events. Pure; the order of the input does not matter. */
export function workMetrics(events: EventRow[], artifacts: ArtifactRow[], scores: ScoreRow[]): WorkRow[] {
  const score = new Map(scores.map((s) => [`${s.agent_id}:${s.job_id}`, s]));
  const by = new Map<number, EventRow[]>();
  for (const e of events) (by.get(e.goal_id) ?? by.set(e.goal_id, []).get(e.goal_id)!).push(e);
  const tests = new Map<number, ArtifactRow[]>();
  for (const a of artifacts) if (a.kind === "test" && a.goal_id != null) (tests.get(a.goal_id) ?? tests.set(a.goal_id, []).get(a.goal_id)!).push(a);
  const out: WorkRow[] = [];
  for (const [goal, raw] of by) {
    const es = [...raw].sort((a, b) => a.at - b.at);
    const of = (t: string) => es.filter((e) => e.type === t);
    const created = of("created")[0]?.at ?? null, linked = of("job_linked"), firstJob = linked[0]?.at ?? null;
    const jobKeys = [...new Set(linked.map((e) => `${e.agent_id}:${e.job_id}`))], jobScores = jobKeys.map((k) => score.get(k)).filter((s): s is ScoreRow => !!s);
    const graded = jobScores.filter((s) => s.grade != null), costed = jobScores.filter((s) => s.cost_usd != null);
    const msgs = of("owner_msg").map((e) => ({ at: e.at, role: json(e.data_json).role }));
    const complaints = msgs.filter((m) => m.role === "correction").length, lowGrades = graded.filter((s) => s.grade! < 3).length, reopened = of("reopened").length;
    const dones = of("done"), last = es.filter((e) => e.type === "done" || e.type === "dropped" || e.type === "reopened").at(-1);
    const proof: Record<string, number> = {};
    for (const e of of("artifact")) { const k = String(json(e.data_json).kind ?? "?"); proof[k] = (proof[k] ?? 0) + 1; }
    const lastRun = new Map<string, { at: number; pass: number | null; fail: number | null }>();
    for (const a of tests.get(goal) ?? []) {
      const d = json(a.data_json), cmd = String(d.command ?? d.runner ?? "?"), was = lastRun.get(cmd);
      if (!was || a.at >= was.at) lastRun.set(cmd, { at: a.at, pass: typeof d.pass === "number" ? d.pass : null, fail: typeof d.fail === "number" ? d.fail : null });
    }
    out.push({
      goal, created, jobs: linked.length, agents: new Set(linked.map((e) => e.agent_id)).size, jobsClosed: of("job_closed").length,
      rework: reopened + complaints + lowGrades, reopened, complaints, lowGrades,
      rounds: firstJob == null ? 0 : msgs.filter((m) => m.at > firstJob && (m.role === "detail" || m.role === "correction")).length,
      repeats: of("repeat").length,
      firstJobMin: created != null && firstJob != null ? r2((firstJob - created) / 60_000) : null,
      doneHours: created != null && dones.length ? r2((dones[0]!.at - created) / H) : null,
      lastDoneHours: created != null && dones.length > 1 ? r2((dones.at(-1)!.at - created) / H) : null,
      done: last?.type === "done", dropped: last?.type === "dropped", proof,
      tests: [...lastRun.entries()].map(([command, v]) => ({ command, pass: v.pass, fail: v.fail })),
      costUsd: costed.length ? r2(costed.reduce((t, s) => t + s.cost_usd!, 0)) : null,
      grade: graded.length ? r2(graded.reduce((t, s) => t + s.grade!, 0) / graded.length) : null,
    });
  }
  return out.sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || b.goal - a.goal);
}

/** The roll-up by the week each work was made (works with no created event are not in it). */
export function weekRollup(works: WorkRow[]): WeekRow[] {
  const by = new Map<string, WorkRow[]>();
  for (const w of works) if (w.created != null) { const k = weekOf(w.created); (by.get(k) ?? by.set(k, []).get(k)!).push(w); }
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([week, ws]) => {
    const sum = (f: (w: WorkRow) => number) => ws.reduce((t, w) => t + f(w), 0), graded = ws.filter((w) => w.grade != null), costed = ws.filter((w) => w.costUsd != null);
    return { week, works: ws.length, withJob: ws.filter((w) => w.jobs > 0).length, done: ws.filter((w) => w.done).length, jobs: sum((w) => w.jobs),
      rework: sum((w) => w.rework), repeats: sum((w) => w.repeats), rounds: sum((w) => w.rounds),
      firstJobMin: r2(median(ws.flatMap((w) => (w.firstJobMin == null ? [] : [w.firstJobMin])))),
      doneHours: r2(median(ws.flatMap((w) => (w.doneHours == null ? [] : [w.doneHours])))),
      grade: graded.length ? r2(graded.reduce((t, w) => t + w.grade!, 0) / graded.length) : null, graded: graded.length,
      costUsd: costed.length ? r2(costed.reduce((t, w) => t + w.costUsd!, 0)) : null };
  });
}

/** `30d`, `12h`, `2w` back from now, or a date (UTC midnight); null when it reads as none of them. */
export function parseSince(s: string, now = Date.now()): number | null {
  const m = /^(\d+)([hdw])$/.exec(s.trim());
  if (m) return now - Number(m[1]) * { h: H, d: 24 * H, w: 168 * H }[m[2] as "h" | "d" | "w"];
  if (/^\d{4}-\d{2}-\d{2}/.test(s.trim())) { const t = Date.parse(s.trim().length === 10 ? `${s.trim()}T00:00:00Z` : s.trim()); return Number.isFinite(t) ? t : null; }
  return null;
}

/** Read the log for every work with an event since `since` (each work with its whole history), fold it. */
export function worksReport(since: number, now = Date.now(), main = db(), scoresDb = scoreDb()): WorksReport {
  if (main === db()) ensureArtifactSchema();
  const events = main.query("SELECT goal_id, type, at, agent_id, job_id, data_json FROM work_events WHERE goal_id IN (SELECT DISTINCT goal_id FROM work_events WHERE at >= ?)").all(since) as EventRow[];
  const goals = [...new Set(events.map((e) => e.goal_id))];
  const artifacts = goals.length ? main.query(`SELECT goal_id, kind, key, data_json, at FROM work_artifacts WHERE kind = 'test' AND goal_id IN (${goals.map(() => "?").join(",")})`).all(...goals) as ArtifactRow[] : [];
  let scores: ScoreRow[] = [];
  try { scores = scoresDb.query("SELECT agent_id, job_id, CASE WHEN provisional = 1 THEN NULL ELSE grade END AS grade, cost_usd FROM job_scores").all() as ScoreRow[]; } catch { /* no score table */ }
  const works = workMetrics(events, artifacts, scores);
  return { since, at: now, works, weeks: weekRollup(works), note: "reopened and repeat count from the day the log started; history before it is lost (spec 5.2)" };
}

const pad = (s: string | number | null, n: number) => String(s ?? "-").padStart(n);
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "-");
/** The table root pastes: one line per work, then the weeks. */
export function formatWorks(r: WorksReport): string {
  const out = [`${r.works.length} works with events since ${new Date(r.since).toISOString().slice(0, 10)}. ${r.note}.`, "",
    "work   jobs agents rework rounds repeats 1st job min done h  state    tests p/f    cost $ grade"];
  for (const w of r.works) {
    const t = w.tests.length ? `${w.tests.length}: ${w.tests.reduce((a, x) => a + (x.pass ?? 0), 0)}/${w.tests.reduce((a, x) => a + (x.fail ?? 0), 0)}` : "-"; // commands: pass/fail of their last runs
    out.push(`${`G${w.goal}`.padEnd(6)} ${pad(w.jobs, 4)} ${pad(w.agents, 6)} ${pad(w.rework, 6)} ${pad(w.rounds, 6)} ${pad(w.repeats, 7)} ${pad(w.firstJobMin, 11)} ${pad(w.doneHours, 6)}  ${(w.done ? "done" : w.dropped ? "dropped" : "open").padEnd(8)} ${t.padEnd(12)} ${pad(w.costUsd, 6)} ${pad(w.grade, 5)}`);
  }
  out.push("", "week (made)  works with job  done  jobs rework repeats rounds 1st job min done h grade cost $");
  for (const k of r.weeks) out.push(`${k.week} ${pad(k.works, 6)} ${pad(pct(k.withJob, k.works), 8)} ${pad(pct(k.done, k.works), 5)} ${pad(k.jobs, 5)} ${pad(k.rework, 6)} ${pad(k.repeats, 7)} ${pad(k.rounds, 6)} ${pad(k.firstJobMin, 11)} ${pad(k.doneHours, 6)} ${pad(k.grade, 5)} ${pad(k.costUsd, 6)}`);
  return out.join("\n");
}

export function workMetricsRoutes(api: Hono<Env>) {
  api.get("/agentnet-panel/metrics/works", (c) => {
    const since = parseSince(c.req.query("since") ?? "30d");
    return since == null ? problem(c, 422, "Unprocessable Entity", "since: 30d, 12h, 2w or a date (YYYY-MM-DD)") : c.json(worksReport(since));
  });
}
