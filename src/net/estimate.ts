// Estimate of a job at its open: the median of the last closed jobs of the same kind (docs/research/grading.md section 2).
// The estimate is kept in job_estimates (agent-scores.db, scores.ts init) from the open until the job closes; recordJob copies it into the job_scores row.
import { scoreDb } from "./scores";
import { median } from "./metrics";
import { roleOf } from "./score";

/** The reference class: this many of the newest rows, and at least MIN of them to trust it. */
export const WINDOW = 30, MIN = 5;
export type EstimateClass = "role+model" | "role" | "all";
export interface Estimate { est_wall_ms: number | null; est_tokens: number | null; est_cost_usd: number | null; est_n: number; est_class: EstimateClass }
/** What the API shows: the estimate, plus the minutes the router gave the job. */
export interface JobEstimate { est_wall_ms: number | null; est_tokens: number | null; est_cost_usd: number | null; est_n: number | null; est_class: EstimateClass | null; est_router_min: number | null }

interface Metrics { wall_ms: number | null; tokens: number | null; cost_usd: number | null }
const LEVELS: { cls: EstimateClass; where: string; args: (role: string, model: string | null) => (string | null)[] }[] = [
  { cls: "role+model", where: "AND role = ? AND model = ?", args: (role, model) => (model == null ? [] : [role, model]) },
  { cls: "role", where: "AND role = ?", args: (role) => [role] },
  { cls: "all", where: "", args: () => [] },
];
const med = (rows: Metrics[], k: keyof Metrics): number | null => median(rows.map((r) => r[k]).filter((x): x is number => x != null));

/** Reference-class estimate for a job that opens at `before`: the last 30 jobs that closed `done` before then, of the same role and model;
 *  with fewer than 5 of those, the same role; then all roles; then null. A row counts when it has at least one of the three metrics; each median
 *  is taken over the rows that have that metric. No look-ahead: a row closed at or after `before` is never read. */
export function estimateFor(role: string, model: string | null, before: number): Estimate | null {
  for (const l of LEVELS) {
    const args = l.args(role, model);
    if (l.cls === "role+model" && !args.length) continue; // no model: the class does not exist
    const rows = scoreDb().query(`SELECT wall_ms, tokens, cost_usd FROM job_scores WHERE outcome = 'done' AND closed_at < ? ${l.where}
      AND (wall_ms IS NOT NULL OR tokens IS NOT NULL OR cost_usd IS NOT NULL) ORDER BY closed_at DESC, id DESC LIMIT ${WINDOW}`).all(before, ...args) as Metrics[];
    if (rows.length >= MIN) return { est_wall_ms: round(med(rows, "wall_ms")), est_tokens: round(med(rows, "tokens")), est_cost_usd: med(rows, "cost_usd"), est_n: rows.length, est_class: l.cls };
  }
  return null;
}
const round = (x: number | null) => (x == null ? null : Math.round(x));

/** Minutes the model router gave the job: `hours=` of the spawn audit text times 60. `hours=n/a`, no `hours=` or no audit gives null. */
export function routerMinutes(audit: string | null | undefined): number | null {
  const m = /(?:^|\s)hours=(\d+(?:\.\d+)?)(?=\s|$)/.exec(audit ?? "");
  return m ? Math.round(Number(m[1]) * 60) : null;
}

/** Work out and store the estimate of the job that just opened. Never throws: a score problem must not stop a job from opening.
 *  One row for each job: a second call (a new brief for the job in hand) changes nothing. Nothing is stored when there is neither an estimate nor router minutes. */
export function saveEstimate(agent: { id: string; name: string; model?: string | null; audit?: string | null }, jobId: number, now: number): void {
  try {
    const e = estimateFor(roleOf(agent.name), agent.model ?? null, now), min = routerMinutes(agent.audit);
    if (!e && min == null) return;
    scoreDb().run("INSERT OR IGNORE INTO job_estimates (agent_id, job_id, est_wall_ms, est_tokens, est_cost_usd, est_n, est_class, est_router_min, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [agent.id, jobId, e?.est_wall_ms ?? null, e?.est_tokens ?? null, e?.est_cost_usd ?? null, e?.est_n ?? 0, e?.est_class ?? null, min, now]);
  } catch { /* the job opens without an estimate */ }
}
