// Agent scorecard storage + API. One record per closed job (job_scores), in its own SQLite file (data/agent-scores.db, the trails.db
// pattern: never the live DB). Rows of agent_scores are the per-task records from before jobs existed: read, never written.
// Cost comes from the agent event log (TurnEnded.usage in the job window) at API list prices. Math: score.ts and discipline.ts; doc: docs/agent-score.md.
import { slowSql } from "../core/slowLog";
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { ROOT } from "../core/config";
import { db } from "../core/db";
import { logEvent } from "../core/logger";
import { problem, type Env } from "../core/http";
import { costUsd, priceFor, type Tok } from "../core/prices";
import { allModels, providerOf, resolveRuntime } from "../runtime";
import { all, emit, flush } from "./store";
import { jobCounts, openJob, type Job } from "./jobs";
import { dailyRows, dayOf, disciplineOf, readSnapshots as readSnaps, type DayRow, type JobFacts, writeSnapshot } from "./discipline";
import { builderModel } from "./routing";
import { memberFacts } from "./hierarchy";
import { estimatePart, gradeOfPoints, outcomePart, pointsOf, roundRatio, type RubricParts } from "./rubric";
import { computeScore, median, roleMedians, roleOf, scoreConfig, type TaskRecord } from "./score";
import { RATIO_OVER, ratioOf } from "./gradeRatio";

/** The estimate fields of a job: in job_estimates while the job is open, in job_scores after it closed. */
const EST_COLS = ["est_wall_ms", "est_tokens", "est_cost_usd", "est_n", "est_class", "est_router_min"] as const;
let handle: Database | null = null;
/** Tests point this at :memory:. */
export function useScoreDb(d: Database | null) { handle = d; if (d) init(d); }
function init(d: Database) {
  d.run(`CREATE TABLE IF NOT EXISTS agent_scores (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, agent_id TEXT NOT NULL, role TEXT NOT NULL, model TEXT, soul TEXT, project TEXT,
    task_id INTEGER NOT NULL, text TEXT NOT NULL, started_at INTEGER, done_at INTEGER NOT NULL, tokens INTEGER, cost_usd REAL, cost_settled INTEGER NOT NULL DEFAULT 0,
    listed_first INTEGER NOT NULL DEFAULT 0, prompt_start INTEGER NOT NULL DEFAULT 0, prompt_done INTEGER NOT NULL DEFAULT 0, note_filled INTEGER NOT NULL DEFAULT 0,
    grade INTEGER, note TEXT, rework INTEGER NOT NULL DEFAULT 0, rework_at INTEGER, owner_rounds INTEGER, graded_at INTEGER, UNIQUE (agent_id, task_id))`);
  d.run("CREATE INDEX IF NOT EXISTS agent_scores_agent ON agent_scores (agent, done_at)");
  for (const col of ["grade_raw REAL", "penalty REAL"]) try { d.run(`ALTER TABLE agent_scores ADD COLUMN ${col}`); } catch { /* there already */ }
  d.run(`CREATE TABLE IF NOT EXISTS job_scores (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, agent_id TEXT NOT NULL, gen INTEGER NOT NULL, role TEXT NOT NULL, model TEXT, soul TEXT, project TEXT,
    job_id INTEGER NOT NULL, goal TEXT, opened_at INTEGER NOT NULL, closed_at INTEGER NOT NULL, outcome TEXT NOT NULL, legacy INTEGER NOT NULL DEFAULT 0,
    plan INTEGER NOT NULL DEFAULT 0, steps INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL DEFAULT 0, self_added INTEGER NOT NULL DEFAULT 0, dropped INTEGER NOT NULL DEFAULT 0,
    open_at_close INTEGER NOT NULL DEFAULT 0, no_work INTEGER NOT NULL DEFAULT 0, verified INTEGER NOT NULL DEFAULT 0,
    tokens INTEGER, cost_usd REAL, cost_settled INTEGER NOT NULL DEFAULT 0, grade INTEGER, note TEXT, rework INTEGER NOT NULL DEFAULT 0, rework_at INTEGER, owner_rounds INTEGER, graded_at INTEGER, UNIQUE (agent_id, job_id))`);
  d.run("CREATE INDEX IF NOT EXISTS job_scores_agent ON job_scores (agent, closed_at)");
  // step 7b: the server's own provisional grade at auto-finish (grade_source auto, provisional 1) until root confirms or regrades; the cost record of the run
  for (const col of ["grade_source TEXT NOT NULL DEFAULT 'root'", "provisional INTEGER NOT NULL DEFAULT 0", "tokens_in INTEGER", "tokens_out INTEGER", "cache_read INTEGER", "wall_ms INTEGER", "effort TEXT", "report TEXT"])
    try { d.run(`ALTER TABLE job_scores ADD COLUMN ${col}`); } catch { /* there already */ }
  // G1042 (estimate.ts): the estimate at job open is kept in job_estimates until the job closes, then copied into the row; goal_id is the job's first owner link
  d.run(`CREATE TABLE IF NOT EXISTS job_estimates (agent_id TEXT NOT NULL, job_id INTEGER NOT NULL, est_wall_ms INTEGER, est_tokens INTEGER, est_cost_usd REAL, est_n INTEGER, est_class TEXT, est_router_min INTEGER, at INTEGER NOT NULL, PRIMARY KEY (agent_id, job_id))`);
  for (const col of ["goal_id INTEGER", ...EST_COLS.map((c) => `${c} ${c === "est_cost_usd" ? "REAL" : c === "est_class" ? "TEXT" : "INTEGER"}`)])
    try { d.run(`ALTER TABLE job_scores ADD COLUMN ${col}`); } catch { /* there already */ }
  // G1043 (finish.ts rubric): the machine grade beside the final grade, its 0-100 points and the parts as JSON
  for (const col of ["auto_grade INTEGER", "points INTEGER", "parts TEXT"]) try { d.run(`ALTER TABLE job_scores ADD COLUMN ${col}`); } catch { /* there already */ }
  // step 8a (lines.ts): old upgrade rows and their proofs stay readable (nothing writes to them any more); picks are one row per spawn pick
  d.run(`CREATE TABLE IF NOT EXISTS line_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, line TEXT NOT NULL, version INTEGER NOT NULL, parent_version INTEGER NOT NULL, upgrade_json TEXT NOT NULL,
    born_gen INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', reward REAL, adherence INTEGER, baseline REAL, lesson TEXT, created INTEGER NOT NULL, settled_at INTEGER, UNIQUE (line, born_gen))`);
  // gate fix: one replace of the generation's upgrade while nothing used it; the gate warns once, then waives an unmet upgrade (waived_at)
  for (const col of ["replaced INTEGER NOT NULL DEFAULT 0", "gate_refusals INTEGER NOT NULL DEFAULT 0", "waived_at INTEGER"])
    try { d.run(`ALTER TABLE line_versions ADD COLUMN ${col}`); } catch { /* there already */ }
  d.run(`CREATE TABLE IF NOT EXISTS upgrade_proofs (id INTEGER PRIMARY KEY AUTOINCREMENT, line TEXT NOT NULL, gen INTEGER NOT NULL, upgrade_id INTEGER NOT NULL, source TEXT NOT NULL, evidence TEXT NOT NULL, at INTEGER NOT NULL)`);
  d.run("CREATE INDEX IF NOT EXISTS upgrade_proofs_gen ON upgrade_proofs (line, gen)");
  // step 8 proof fix: a hook proof is a claim (tool_use_id) the server verifies against the agent's own transcript; agent rows stay verified
  for (const col of ["status TEXT NOT NULL DEFAULT 'verified'", "tool_use_id TEXT", "agent_id TEXT", "call_at INTEGER", "reason TEXT"])
    try { d.run(`ALTER TABLE upgrade_proofs ADD COLUMN ${col}`); } catch { /* there already */ }
  d.run("CREATE UNIQUE INDEX IF NOT EXISTS upgrade_proofs_call ON upgrade_proofs (line, gen, tool_use_id)");
  d.run(`CREATE TABLE IF NOT EXISTS picks (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, kind TEXT NOT NULL, role TEXT NOT NULL, context_json TEXT, candidates_json TEXT, chosen TEXT, prob REAL)`);
}
/** The score database (lines.ts writes its step 8 tables here). */
export const scoreDb = (): Database => sdb();
function sdb(): Database {
  if (handle) return handle;
  mkdirSync(join(ROOT, "data"), { recursive: true });
  handle = slowSql(new Database(join(ROOT, "data", "agent-scores.db"))); handle.run("PRAGMA journal_mode = WAL"); init(handle);
  return handle;
}

// ---------- reading the event log ----------
/** Tokens (input+output+cache write) and list-price dollars of the agent's finished turns in [from, to]. Null cost when no turn had a priced model. */
export function windowCost(agentId: string, from: number, to: number): { tokens: number; costUsd: number | null; tokensIn: number; tokensOut: number; cacheRead: number } {
  const rows = db().query("SELECT data FROM agent_events WHERE agent_id = ? AND type = 'TurnEnded' AND ts >= ? AND ts <= ?").all(agentId, from, to) as { data: string }[];
  const prices = allModels(), rt = resolveRuntime({ provider: providerOf(agentId) }); let tokens = 0, usd = 0, priced = 0, tokensIn = 0, tokensOut = 0, cacheRead = 0;
  for (const r of rows) {
    let u: Record<string, unknown> | null = null; try { u = (JSON.parse(r.data) as { usage?: Record<string, unknown> | null }).usage ?? null; } catch { /* skip */ }
    if (!u) continue;
    const x = rt.usage(u), t: Tok = [x.input, x.output, x.cacheRead, x.cacheWrite, 0, 1];
    tokens += t[0] + t[1] + t[3]; tokensIn += t[0]; tokensOut += t[1]; cacheRead += t[2];
    const p = typeof u.model === "string" ? priceFor(u.model, prices) : null;
    if (p) { usd += costUsd(t, p); priced++; }
  }
  return { tokens, costUsd: priced ? usd : null, tokensIn, tokensOut, cacheRead };
}

interface Row { id: number; agent: string; agent_id: string; role: string; model: string | null; soul: string | null; project: string | null; task_id: number; text: string; started_at: number | null; done_at: number; tokens: number | null; cost_usd: number | null; cost_settled: number; listed_first: number; prompt_start: number; prompt_done: number; note_filled: number; grade: number | null; grade_raw: number | null; penalty: number | null; note: string | null; rework: number; rework_at: number | null; owner_rounds: number | null; graded_at: number | null }
const rec = (r: Row): TaskRecord => ({ id: r.id, agent: r.agent, role: r.role, model: r.model, soul: r.soul, project: r.project, taskId: r.task_id, text: r.text, startedAt: r.started_at, doneAt: r.done_at, tokens: r.tokens, costUsd: r.cost_usd,
  listedFirst: !!r.listed_first, promptStart: !!r.prompt_start, promptDone: !!r.prompt_done, noteFilled: !!r.note_filled, grade: r.grade, gradeRaw: r.grade_raw, penalty: r.penalty, note: r.note, rework: !!r.rework, reworkAt: r.rework_at, ownerRounds: r.owner_rounds, gradedAt: r.graded_at });

interface JobRow extends EstCols { id: number; agent: string; agent_id: string; gen: number; role: string; model: string | null; soul: string | null; project: string | null; job_id: number; goal: string | null; opened_at: number; closed_at: number; outcome: string; legacy: number;
  plan: number; steps: number; done: number; added: number; self_added: number; dropped: number; open_at_close: number; no_work: number; verified: number;
  tokens: number | null; cost_usd: number | null; cost_settled: number; grade: number | null; note: string | null; rework: number; rework_at: number | null; owner_rounds: number | null; graded_at: number | null; wall_ms: number | null; grade_source: string | null; auto_grade: number | null; points: number | null; parts: string | null }
interface EstCols { est_wall_ms: number | null; est_tokens: number | null; est_cost_usd: number | null; est_n: number | null; est_class: string | null; est_router_min: number | null; goal_id: number | null }
const factsOf = (r: JobRow): JobFacts => ({ agent: r.agent, closedAt: r.closed_at, steps: r.steps, done: r.done, added: r.added, dropped: r.dropped, openAtClose: r.open_at_close, noWork: r.no_work, verified: r.verified });
/** A closed job as a score record. A job planned with the old tools has no discipline number: the facts it would need were never taken. */
const jobRec = (r: JobRow): TaskRecord => ({ id: r.id, agent: r.agent, agentId: r.agent_id, unit: "job", role: r.role, model: r.model, soul: r.soul, project: r.project, taskId: r.job_id, text: r.goal ?? `job ${r.job_id}`, startedAt: r.opened_at, doneAt: r.closed_at,
  tokens: r.tokens, costUsd: r.cost_usd, listedFirst: false, promptStart: false, promptDone: false, noteFilled: false, reliability: r.legacy ? null : disciplineOf([factsOf(r)]).score,
  grade: r.grade, note: r.note, rework: !!r.rework, reworkAt: r.rework_at, ownerRounds: r.owner_rounds, gradedAt: r.graded_at });

// ---------- writing ----------
export interface Who { id: string; name: string; model?: string | null; soul?: string | null; project?: string | null }
const genOf = (id: string) => Number(/#(\d+)$/.exec(id)?.[1] ?? 1);
/** The first goal the job was linked to (owner_links, db): null when none, or when the table is not there. */
function goalOf(agentId: string, job: number): number | null {
  try { return (db().query("SELECT goal_id FROM owner_links WHERE agent_id = ? AND job_id = ? ORDER BY at LIMIT 1").get(agentId, job) as { goal_id: number } | null)?.goal_id ?? null; } catch { return null; }
}
/** Called when a job closes (the report, a failed report, a despawn). One row per job; a second call for the same job changes nothing.
 *  Never throws: a score problem must not break the report. */
export function recordJob(who: Who, job: Job): number | null {
  try {
    if (job.closedAt == null) return null;
    const c = jobCounts(job);
    const r = sdb().run(`INSERT OR IGNORE INTO job_scores (agent, agent_id, gen, role, model, soul, project, job_id, goal, opened_at, closed_at, outcome, legacy, plan, steps, done, added, self_added, dropped, open_at_close, no_work, verified)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [who.name, who.id, genOf(who.id), roleOf(who.name), who.model ?? null, who.soul ?? null, who.project ?? null, job.id, job.goal?.slice(0, 300) ?? null, job.openedAt, job.closedAt, job.outcome ?? "done", +!!job.legacy,
      c.plan, c.total, c.done, c.added, c.selfAdded, c.dropped, c.unfinished, c.noWork, c.verified]);
    if (!r.changes) return null;
    const id = Number(r.lastInsertRowid);
    sdb().run(`UPDATE job_scores SET ${EST_COLS.map((c) => `${c} = (SELECT ${c} FROM job_estimates e WHERE e.agent_id = job_scores.agent_id AND e.job_id = job_scores.job_id)`).join(", ")}, goal_id = ? WHERE id = ?`, [goalOf(who.id, job.id), id]);
    return id;
  } catch (e) { logEvent("warn", "job score record failed", { agent: who.name, error: (e as Error).message }); return null; }
}

/** Fill in tokens and cost for closed jobs whose window has closed (close + grace). The first job of an agent counts from its spawn. Cheap: only unsettled rows. */
export function settle(now = Date.now()) {
  const cfg = scoreConfig();
  for (const r of sdb().query("SELECT * FROM job_scores WHERE cost_settled = 0 AND closed_at + ? <= ?").all(cfg.costGraceMs, now) as JobRow[]) {
    const c = windowCost(r.agent_id, r.job_id === 1 ? 0 : r.opened_at, r.closed_at + cfg.costGraceMs);
    sdb().run("UPDATE job_scores SET tokens = ?, cost_usd = ?, cost_settled = 1 WHERE id = ?", [c.tokens, c.costUsd, r.id]);
    recomputeRow(r.agent_id, r.job_id); // the cost changed: the ratio, the estimate part and the points follow (a root grade stays)
  }
}

/** Body of the grade POST: grade (1-5), note, rework, owner_rounds, and which job: `job` (its number) and `gen` (the agent's generation).
 *  Without them: the newest closed job of the newest generation of that name. `task_id` grades a per-task record from before jobs existed. */
export type GradeInput = Record<string, unknown>;
export type GradeError = { error: string; status: 404 | 422 };
/** Root's grade of a closed job. The job is named by generation and number, so a name that was used twice never gets the grade on the wrong run. */
export function grade(agent: string, i: GradeInput, now = Date.now()): { record: TaskRecord; job: { agent_id: string; job: number } | null } | GradeError {
  const g = Number(i.grade), rounds = i.owner_rounds, int = (x: unknown) => x == null || Number.isInteger(Number(x));
  if (i.task_id != null && !Number.isInteger(Number(i.task_id))) return { error: "task_id must be an integer", status: 422 };
  if (!int(i.job) || !int(i.gen)) return { error: "job and gen must be integers", status: 422 };
  if (!Number.isInteger(g) || g < 1 || g > 5) return { error: "grade must be an integer 1-5", status: 422 };
  if (rounds != null && !(Number.isInteger(Number(rounds)) && Number(rounds) >= 0)) return { error: "owner_rounds must be an integer >= 0", status: 422 };
  const note = typeof i.note === "string" && i.note.trim() ? i.note.trim().slice(0, 500) : null;
  const rework = i.rework === true || (note != null && /^rework:/i.test(note));
  const set = [g, note, +rework, rework ? now : null, rounds == null ? null : Number(rounds), now];
  const rows = sdb().query("SELECT * FROM job_scores WHERE agent = ? ORDER BY gen DESC, job_id DESC").all(agent) as JobRow[];
  const valid = rows.length ? `Closed jobs of ${agent}: ${rows.slice(0, 8).map((r) => `gen ${r.gen} job ${r.job_id}`).join(", ")}.` : `${agent} has no closed job yet: a job closes with its done report, or at despawn.`;
  if (i.task_id != null && i.job == null) { // a record from before jobs existed
    const old = sdb().query("SELECT * FROM agent_scores WHERE agent = ? AND task_id = ? ORDER BY done_at DESC LIMIT 1").get(agent, Number(i.task_id)) as Row | null;
    if (!old) return { error: `no finished task ${Number(i.task_id)} of ${agent} on record. Tasks are no longer graded one by one: grade the job (leave task_id out). ${valid}`, status: 404 };
    sdb().run("UPDATE agent_scores SET grade = ?, grade_raw = ?, penalty = 0, note = ?, rework = ?, rework_at = ?, owner_rounds = COALESCE(?, owner_rounds), graded_at = ? WHERE id = ?", [g, ...set, old.id]);
    return { record: rec(sdb().query("SELECT * FROM agent_scores WHERE id = ?").get(old.id) as Row), job: null };
  }
  const gen = i.gen != null ? Number(i.gen) : rows[0]?.gen, row = rows.find((r) => r.gen === gen && (i.job == null || r.job_id === Number(i.job)));
  if (!row) return { error: `no closed job${i.job != null ? ` ${Number(i.job)}` : ""}${i.gen != null ? ` in generation ${gen}` : ""} of ${agent}. ${valid}`, status: 404 };
  const auto = (row as JobRow & AutoCols).provisional === 1 || (row as JobRow & AutoCols).grade_source === "auto";
  if (auto) set[1] = [note, `auto was ${row.grade}${row.note ? ` (${row.note})` : ""}`].filter(Boolean).join("; ").slice(0, 800); // root's grade replaces the auto grade; the auto value stays in the note
  sdb().run("UPDATE job_scores SET grade = ?, note = ?, rework = ?, rework_at = ?, owner_rounds = COALESCE(?, owner_rounds), graded_at = ?, grade_source = 'root', provisional = 0 WHERE id = ?", [...set, row.id]);
  if (rework) recomputeRow(row.agent_id, row.job_id); // the row loses its 15 points; root's grade stays
  regraded({ agent: row.agent, gen: row.gen, job: row.job_id, grade: g, was: row.grade, source: "root", rework }); // replacing an auto grade or root's own earlier one: step 8a re-settles on both
  emit({ agent: row.agent_id, type: "JobGraded", data: { job: row.job_id, grade: g, note }, source: "service", ts: now }); flush(); // the card of that run shows the grade
  return { record: jobRec(sdb().query("SELECT * FROM job_scores WHERE id = ?").get(row.id) as JobRow), job: { agent_id: row.agent_id, job: row.job_id } };
}

// ---------- auto grades (step 7b, finish.ts) ----------
interface AutoCols { grade_source: string; provisional: number; report: string | null }
export interface Regrade { agent: string; gen: number; job: number; grade: number; was: number | null; source: "root" | "root-confirmed"; /** root marked the job rework: finish.ts recomputes its rubric */ rework?: boolean }
const regradeFns: ((r: Regrade) => void | Promise<void>)[] = [];
/** Called once each time root grades a closed job (replacing an auto grade or an earlier grade) or confirms an auto grade. Step 8a hooks in here. Returns an unsubscribe. */
export function onRegrade(fn: (r: Regrade) => void | Promise<void>): () => void { regradeFns.push(fn); return () => { const i = regradeFns.indexOf(fn); if (i >= 0) regradeFns.splice(i, 1); }; }
function regraded(r: Regrade) {
  for (const fn of regradeFns) try { void Promise.resolve(fn(r)).catch((e) => logEvent("warn", "onRegrade handler failed", { error: String(e) })); } catch (e) { logEvent("warn", "onRegrade handler failed", { error: String(e) }); }
}
export interface Actuals { tokensIn: number; tokensOut: number; cacheRead: number; tokens: number; costUsd: number | null; wallMs: number; model: string | null; effort: string | null }
export interface AutoGradeInput extends Actuals { grade: number; points?: number | null; parts?: object | null; note: string; report: string }
/** Store what the job measured (tokens, cost, wall time, model, effort) on the closed job row. Both finish paths call it, whoever grades. False when the job has no row. */
export function storeActuals(agentId: string, job: number, g: Actuals): boolean {
  return sdb().run("UPDATE job_scores SET tokens_in = ?, tokens_out = ?, cache_read = ?, wall_ms = ?, model = COALESCE(?, model), effort = ?, tokens = ?, cost_usd = ?, cost_settled = 1 WHERE agent_id = ? AND job_id = ?",
    [g.tokensIn, g.tokensOut, g.cacheRead, g.wallMs, g.model, g.effort, g.tokens, g.costUsd, agentId, job]).changes > 0;
}
/** Store the server's provisional grade on the closed job. The actuals come from storeActuals. False when the job has no row. */
export function setAutoGrade(agentId: string, job: number, g: Pick<AutoGradeInput, "grade" | "points" | "parts" | "note" | "report">, now = Date.now()): boolean {
  return sdb().run("UPDATE job_scores SET grade = ?, auto_grade = ?, points = ?, parts = ?, note = ?, graded_at = ?, grade_source = 'auto', provisional = 1, report = ? WHERE agent_id = ? AND job_id = ?",
    [g.grade, g.grade, g.points ?? null, g.parts ? JSON.stringify(g.parts) : null, g.note, now, g.report.slice(0, 300), agentId, job]).changes > 0;
}
/** Write the rubric of a job row (finish.ts): auto_grade, points, parts. `grade` follows only while it is the server's own; root's grade stays. */
export const storeRubric = (agentId: string, job: number, r: { points: number; grade: number; parts: object }) =>
  sdb().run("UPDATE job_scores SET auto_grade = ?, points = ?, parts = ?, grade = CASE WHEN grade_source = 'auto' THEN ? ELSE grade END WHERE agent_id = ? AND job_id = ?", [r.grade, r.points, JSON.stringify(r.parts), r.grade, agentId, job]).changes > 0;
/** Undo an auto grade (the finish failed after it was stored): the job is back to ungraded. */
export const clearAutoGrade = (agentId: string, job: number) => { sdb().run("UPDATE job_scores SET grade = NULL, note = NULL, graded_at = NULL, grade_source = 'root', provisional = 0 WHERE agent_id = ? AND job_id = ? AND grade_source = 'auto'", [agentId, job]); };
export interface ReviewItem { agent: string; gen: number; job: number; grade: number | null; note: string | null; report: string | null; closedAt: number; gradedAt: number | null }
/** The review bucket: auto grades root has not confirmed or replaced. */
export const reviewBucket = (): ReviewItem[] => (sdb().query("SELECT * FROM job_scores WHERE grade_source = 'auto' AND provisional = 1 ORDER BY closed_at").all() as (JobRow & AutoCols)[])
  .map((r) => ({ agent: r.agent, gen: r.gen, job: r.job_id, grade: r.grade, note: r.note, report: r.report, closedAt: r.closed_at, gradedAt: r.graded_at }));
/** Root accepts the auto grade as its own. Without job: the newest auto-graded job of that gen. */
export function confirmGrade(agent: string, i: { gen?: unknown; job?: unknown; note?: unknown }, now = Date.now()): { agent: string; gen: number; job: number; grade: number | null } | GradeError {
  const int = (x: unknown) => x == null || Number.isInteger(Number(x));
  if (!int(i.job) || !int(i.gen)) return { error: "job and gen must be integers", status: 422 };
  const rows = sdb().query("SELECT * FROM job_scores WHERE agent = ? AND grade_source = 'auto' AND provisional = 1 ORDER BY gen DESC, job_id DESC").all(agent) as JobRow[];
  const row = rows.find((r) => (i.gen == null || r.gen === Number(i.gen)) && (i.job == null || r.job_id === Number(i.job)));
  if (!row) return { error: `no auto grade of ${agent} waits for review${rows.length ? `: open are ${rows.map((r) => `gen ${r.gen} job ${r.job_id}`).join(", ")}` : ""}`, status: 404 };
  const add = typeof i.note === "string" && i.note.trim() ? i.note.trim().slice(0, 300) : null;
  sdb().run("UPDATE job_scores SET grade = COALESCE(auto_grade, grade), grade_source = 'root-confirmed', provisional = 0, note = ?, graded_at = ? WHERE id = ?", [[row.note, add].filter(Boolean).join("; ") || null, now, row.id]);
  const g = row.auto_grade ?? row.grade;
  regraded({ agent, gen: row.gen, job: row.job_id, grade: g ?? 0, was: row.grade, source: "root-confirmed" });
  return { agent, gen: row.gen, job: row.job_id, grade: g };
}
/** One job row with the step 7b columns (tests, finish.ts). */
export const jobScoreRow = (agentId: string, job: number) => sdb().query("SELECT * FROM job_scores WHERE agent_id = ? AND job_id = ?").get(agentId, job) as (JobRow & AutoCols & { tokens_in: number | null; tokens_out: number | null; cache_read: number | null; wall_ms: number | null; effort: string | null }) | null;

// ---------- the rubric recompute (G1043, rubric.ts) ----------
/** A checker job (hierarchy member fact checks_result, read from the brain id `<type>@v<n>` in the soul), as leads.ts checksResult. */
const isChecker = (soul: string | null | undefined) => !!memberFacts((soul ?? "").split("@")[0]!)?.checks_result;
/** Verifier verdicts of the goals a job works on: the sum of their failed verifies, and a PASS when a checker's job linked to one of them closed done. */
export function verifyOf(agentId: string, job: number): { verifyPass: boolean; verifyFails: number } {
  try {
    const goals = (db().query("SELECT DISTINCT goal_id FROM owner_links WHERE agent_id = ? AND job_id = ?").all(agentId, job) as { goal_id: number }[]).map((g) => g.goal_id);
    let fails = 0, pass = false;
    for (const g of goals) {
      fails += (db().query("SELECT verify_fails FROM owner_goals WHERE id = ?").get(g) as { verify_fails: number | null } | null)?.verify_fails ?? 0;
      for (const l of db().query("SELECT agent_id, job_id FROM owner_links WHERE goal_id = ?").all(g) as { agent_id: string; job_id: number }[]) {
        const r = jobScoreRow(l.agent_id, l.job_id); if (r && r.outcome === "done" && isChecker(r.soul)) pass = true;
      }
    }
    return { verifyPass: pass, verifyFails: fails };
  } catch { return { verifyPass: false, verifyFails: 0 }; } // no owner tables: no verdicts
}
/** Recompute outcome, rework and the estimate part of one rubric row from today's verdicts and the row's own cost_usd / est_cost_usd; proof and checks stay as stored. A root grade never changes. */
export function recomputeRow(agentId: string, job: number): boolean {
  const row = jobScoreRow(agentId, job); if (!row?.parts) return false;
  let p: RubricParts; try { p = JSON.parse(row.parts) as RubricParts; } catch { return false; }
  const v = verifyOf(agentId, job);
  const ratio = ratioOf(row.cost_usd, (row as { est_cost_usd?: number | null }).est_cost_usd), cost_ratio = roundRatio(ratio);
  p = { ...p, outcome: outcomePart({ ...v, verifier: isChecker(row.soul) }), rework: row.rework ? -15 : 0, verify_pass: v.verifyPass ? 1 : 0, verify_fails: v.verifyFails, cost_ratio, estimate: estimatePart(ratio) };
  const points = pointsOf(p);
  storeRubric(agentId, job, { points, grade: gradeOfPoints(points), parts: p });
  return true;
}
/** A verifier job closed (done or failed): recompute every job row linked to the goals it works on. */
export function recomputeGoalsOf(agentId: string, job: number): number {
  let n = 0;
  try {
    for (const l of db().query("SELECT DISTINCT l2.agent_id, l2.job_id FROM owner_links l1 JOIN owner_links l2 ON l2.goal_id = l1.goal_id WHERE l1.agent_id = ? AND l1.job_id = ?").all(agentId, job) as { agent_id: string; job_id: number }[])
      if (recomputeRow(l.agent_id, l.job_id)) n++;
  } catch (e) { logEvent("warn", "rubric recompute failed", { error: String(e) }); }
  return n;
}

// ---------- reading ----------
const taskRecords = (where = "", ...args: string[]) => (sdb().query(`SELECT * FROM agent_scores ${where} ORDER BY done_at`).all(...args) as Row[]).map(rec);
const jobRows = (where = "", ...args: string[]) => sdb().query(`SELECT * FROM job_scores ${where} ORDER BY closed_at`).all(...args) as JobRow[];
/** Every score record: the closed jobs, and the per-task records from before jobs existed. */
const records = (where = "", ...args: string[]) => [...taskRecords(where, ...args), ...jobRows(where, ...args).map(jobRec)];
/** Steps each agent has had in work for more than staleMs right now. One pass over every agent. */
function staleOpen(now: number): Map<string, number> {
  const cfg = scoreConfig(), n = new Map<string, number>();
  for (const s of all()) if (s.life !== "gone" && s.life !== "failed") for (const t of s.tasks) if (t.status === "in_progress" && t.startedAt != null && now - t.startedAt > cfg.staleMs) n.set(s.name, (n.get(s.name) ?? 0) + 1);
  return n;
}
const slim = (r: TaskRecord) => ({ id: r.id, unit: r.unit ?? "task", ...(r.unit === "job" ? { agent_id: r.agentId, job: r.taskId } : { task_id: r.taskId, grade_raw: r.gradeRaw ?? r.grade, penalty: r.penalty ?? 0 }), text: r.text, grade: r.grade, note: r.note, rework: r.rework, owner_rounds: r.ownerRounds, done_at: r.doneAt, graded_at: r.gradedAt, cost_usd: r.costUsd });
const slimJob = (r: JobRow) => ({ id: r.id, agent_id: r.agent_id, gen: r.gen, job: r.job_id, goal: r.goal, outcome: r.outcome, legacy: !!r.legacy, opened_at: r.opened_at, closed_at: r.closed_at,
  plan: r.plan, steps: r.steps, done: r.done, added: r.added, self_added: r.self_added, dropped: r.dropped, open_at_close: r.open_at_close, no_work: r.no_work, verified: r.verified,
  discipline: r.legacy ? null : disciplineOf([factsOf(r)]).score, grade: r.grade, note: r.note, rework: !!r.rework, owner_rounds: r.owner_rounds, graded_at: r.graded_at, cost_usd: r.cost_usd,
  goal_id: r.goal_id, est_wall_ms: r.est_wall_ms, est_tokens: r.est_tokens, est_cost_usd: r.est_cost_usd, est_n: r.est_n, est_class: r.est_class, est_router_min: r.est_router_min,
  wall_ms: r.wall_ms, tokens: r.tokens, grade_source: r.grade_source, auto_grade: r.auto_grade, points: r.points, parts: partsOf(r.parts) });
const partsOf = (x: string | null): Record<string, unknown> | null => { if (!x) return null; try { return JSON.parse(x) as Record<string, unknown>; } catch { return null; } };

/** The estimate of the job an agent has open now (the newest generation of that name), null when no job is open or none was made. */
export function openEstimate(name: string): Record<(typeof EST_COLS)[number], number | string | null> | null {
  const s = all().filter((x) => x.name === name && x.life !== "gone" && x.life !== "failed").sort((a, b) => b.gen - a.gen)[0], j = s ? openJob(s) : null;
  if (!s || !j) return null;
  const r = sdb().query(`SELECT ${EST_COLS.join(", ")} FROM job_estimates WHERE agent_id = ? AND job_id = ?`).get(s.id, j.id) as Record<(typeof EST_COLS)[number], number | string | null> | null;
  return r;
}

/** The jobs the discipline numbers are made of: closed, and planned with the plan tools. */
const facts = (where = "WHERE legacy = 0", ...args: string[]) => jobRows(where, ...args).map(factsOf);
/** Discipline of one agent name: the score over its closed jobs and the five numbers. */
export const agentDiscipline = (name: string) => disciplineOf(facts("WHERE legacy = 0 AND agent = ?", name));
/** Per-day trend over every agent. */
export const disciplineDays = (): DayRow[] => dailyRows(facts());
export function disciplineSummary(now = Date.now(), jobs = facts()) {
  const days = dailyRows(jobs), today = days.find((d) => d.day === dayOf(now)) ?? null, total = disciplineOf(jobs);
  return { days: days.slice(-30), today, all: total.score, checks: total.checks, jobs: total.jobs, steps: total.steps };
}
/** Write today's (or `day`'s) line of <home>/data/discipline.jsonl, plus any earlier day that has no line yet. Returns the rows written. */
export function snapshotDiscipline(day?: string, now = Date.now()): DayRow[] {
  const have = new Set(readSnaps().map((r) => r.day)), rows = disciplineDays().filter((r) => (day ? r.day === day : !have.has(r.day) || r.day === dayOf(now)));
  for (const r of rows) writeSnapshot(r, now);
  return rows;
}

export function agentScore(name: string, now = Date.now()) {
  settle(now);
  const cfg = scoreConfig(), mine = records("WHERE agent = ?", name), meds = roleMedians(records());
  const last = mine.filter((r) => r.grade != null).sort((a, b) => (b.gradedAt ?? 0) - (a.gradedAt ?? 0) || (b.id ?? 0) - (a.id ?? 0)).slice(0, 5);
  const lastRounds = last.filter((r) => r.ownerRounds != null).map((r) => r.ownerRounds!);
  return { agent: name, role: roleOf(name), ...computeScore(mine, meds, cfg, staleOpen(now).get(name) ?? 0), minGraded: cfg.minGraded, weights: cfg.weights, last: last.map(slim), lastAvgRounds: lastRounds.length ? lastRounds.reduce((a, b) => a + b, 0) / lastRounds.length : null, discipline: agentDiscipline(name) };
}

export function allScores(now = Date.now()) {
  settle(now);
  const cfg = scoreConfig(), recs = records(), meds = roleMedians(recs);
  const group = (key: (r: TaskRecord) => string | null) => {
    const by = new Map<string, TaskRecord[]>();
    for (const r of recs) { const k = key(r); if (k != null) (by.get(k) ?? by.set(k, []).get(k)!).push(r); }
    return [...by].map(([k, v]) => ({ key: k, ...computeScore(v, meds, cfg) })).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.tasks - a.tasks);
  };
  // read and grouped once: a read and a scan of every record for each name held the loop (G669)
  const jobs = facts(), jobsOf = Map.groupBy(jobs, (j) => j.agent), stale = staleOpen(now);
  const agents = [...Map.groupBy(recs, (r) => r.agent)].map(([n, mine]) => { const l = mine.reduce((a, b) => (b.doneAt >= a.doneAt ? b : a)); return { agent: n, role: l.role, model: l.model, soul: l.soul, project: l.project, ...computeScore(mine, meds, cfg, stale.get(n) ?? 0), discipline: disciplineOf(jobsOf.get(n) ?? []) }; })
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.tasks - a.tasks);
  // brains: the soul column holds "<brain>@v<n>" since brains replaced personas; grouped by brain name, the versions seen listed
  const brainOf = (soul: string | null) => /^([a-z0-9][a-z0-9-]*)@v(\d+)$/.exec(soul ?? "");
  const vers = new Map<string, Set<number>>();
  for (const r of recs) { const m = brainOf(r.soul); if (m) (vers.get(m[1]!) ?? vers.set(m[1]!, new Set()).get(m[1]!)!).add(Number(m[2])); }
  const byBrain = group((r) => brainOf(r.soul)?.[1] ?? null).map((g) => ({ ...g, versions: [...(vers.get(g.key) ?? [])].sort((a, b) => a - b) }));
  return { at: now, baseline: builderModel(), minGraded: cfg.minGraded, weights: cfg.weights, agents, byRole: group((r) => r.role), byModel: group((r) => r.model ?? "unknown"), bySoul: group((r) => r.soul ?? "none"), byBrain, discipline: disciplineSummary(now, jobs) };
}

/** The grade picture of the closed jobs of the last `days` days: how root grades and the rubric's auto grades spread over 1-5, how often they agree,
 *  and per role the median cost ratio (cost / estimate) with the share of jobs over RATIO_OVER. A column the backend has not added yet reads as empty. */
export function gradeStats(days = 30, now = Date.now()) {
  const have = new Set((sdb().query("PRAGMA table_info(job_scores)").all() as { name: string }[]).map((c) => c.name));
  const col = (c: string) => (have.has(c) ? c : `NULL AS ${c}`);
  const rows = sdb().query(`SELECT role, grade, grade_source, ${col("auto_grade")}, cost_usd, ${col("est_cost_usd")}, ${col("parts")} FROM job_scores WHERE closed_at >= ?`).all(now - days * 86_400_000) as
    { role: string; grade: number | null; grade_source: string; auto_grade: number | null; cost_usd: number | null; est_cost_usd: number | null; parts: string | null }[];
  const zero = () => ({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }) as Record<number, number>;
  const spread = zero(), autoSpread = zero(), agree = { exact: 0, within1: 0, n: 0 }, byRole = new Map<string, number[]>();
  for (const r of rows) {
    const rootGraded = r.grade != null && r.grade_source !== "auto"; // an auto grade waiting for review is not root's word
    if (rootGraded && r.grade! in spread) spread[r.grade!]!++;
    if (r.auto_grade != null && r.auto_grade in autoSpread) autoSpread[r.auto_grade]!++;
    if (rootGraded && r.auto_grade != null) { agree.n++; if (r.grade === r.auto_grade) agree.exact++; if (Math.abs(r.grade! - r.auto_grade) <= 1) agree.within1++; }
    const ratio = ratioOf(r.cost_usd, r.est_cost_usd);
    if (ratio != null) (byRole.get(r.role) ?? byRole.set(r.role, []).get(r.role)!).push(ratio);
  }
  const roles = [...byRole].map(([role, v]) => ({ role, median_cost_ratio: median(v)!, over_share: v.filter((x) => x > RATIO_OVER).length / v.length, n: v.length }))
    .sort((a, b) => b.n - a.n || a.role.localeCompare(b.role));
  return { days, spread, auto_spread: autoSpread, agree, roles };
}

/** Panel-auth reads (same auth as /agentnet/usage). The grade POST is root-only and lives in routes.ts with the other admin routes. */
export function agentnetScoreRoutes(api: Hono<Env>) {
  api.get("/agentnet/scores", (c) => c.json(allScores()));
  api.get("/agentnet/scores/grades", (c) => {
    const q = c.req.query("days"), days = q == null ? 30 : Number(q);
    if (!Number.isInteger(days) || days < 1 || days > 3650) return problem(c, 422, "Can't do that", "days must be an integer from 1 to 3650");
    return c.json(gradeStats(days));
  });
  api.get("/agentnet/discipline", (c) => c.json({ ...disciplineSummary(), snapshots: readSnaps() }));
  api.get("/agentnet/agents/:name/score", (c) => {
    const name = String(c.req.param("name"));
    if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(name)) return problem(c, 422, "Can't do that", "bad agent name");
    return c.json({ ...agentScore(name), estimate: openEstimate(name) });
  });
  /** Every closed job of an agent name (and its per-task records from before jobs existed), graded or not, live or gone: root grades from this. */
  api.get("/agentnet/agents/:name/tasks", (c) => {
    const name = String(c.req.param("name"));
    if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(name)) return problem(c, 422, "Can't do that", "bad agent name");
    settle(); return c.json({ agent: name, jobs: jobRows("WHERE agent = ?", name).map(slimJob), tasks: taskRecords("WHERE agent = ?", name).map(slim) });
  });
}
