// Grades of closed jobs for the job card (agent panel "Earlier jobs", goal panel) and the open job's estimate: types and formatting, no I/O.
// The rows are read by jobGradesLoad.ts from GET v1/panel/agents/:name/tasks (src/net/scores.ts slimJob); the card used to read the grade from the
// JobGraded event only, so an auto grade showed "not graded". Flag thresholds come from src/net/gradeRatio.ts, the same file the server uses.
import { ratioFlag, ratioOf, type RatioFlag } from "../../src/net/gradeRatio";

/** The five parts of the rubric, in the order the card shows them, with the most each can give (the rework part only takes points away). */
export const PART_KEYS = [["proof", "Proof", 40], ["checks", "Checks", 20], ["outcome", "Verifier", 25], ["estimate", "Estimate", 15], ["rework", "Rework", -15]] as const;
export interface GradeParts { proof?: number | null; checks?: number | null; outcome?: number | null; estimate?: number | null; rework?: number | null; verify_pass?: number | boolean | null; verify_fails?: number | null; cost_ratio?: number | null }
export interface Estimate { est_wall_ms: number | null; est_tokens: number | null; est_cost_usd: number | null; est_n: number | null; est_class: string | null; est_router_min: number | null }
export interface JobGradeRow extends Partial<Estimate> {
  agent_id: string; gen: number; job: number; outcome: string; closed_at: number | null;
  grade: number | null; grade_source?: string | null; auto_grade?: number | null; points?: number | null; parts?: GradeParts | null;
  wall_ms?: number | null; tokens?: number | null; cost_usd?: number | null;
}
export const DASH = "-";
/** 25m, 1h 05m, 45s. A missing or bad value is a dash, never NaN. */
export function fmtDur(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return DASH;
  if (ms < 60_000) return `${Math.min(59, Math.max(1, Math.round(ms / 1000)))}s`;
  const m = Math.round(ms / 60_000);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}
export const fmtUsd = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? "$" + n.toFixed(2) : DASH);
export const fmtNum = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) ? String(Math.round(n * 10) / 10) : DASH);

export interface GradeLine {
  grade: number | null; auto: number | null; points: number | null; provisional: boolean;
  est: { dur: string; cost: string; has: boolean }; actual: { dur: string; cost: string; has: boolean };
  ratio: number | null; flag: RatioFlag | null; ratioText: string;
}
/** The one line of the card: grade 4 · auto 3 (72 pts) · est 25m $2.10 · actual 41m $3.90 · x1.9 over. Ratio: cost first, else wall time. */
export function gradeLine(row: JobGradeRow | null, eventGrade: number | null = null): GradeLine {
  const g = row?.grade ?? eventGrade ?? null;
  const ratio = (typeof row?.parts?.cost_ratio === "number" && Number.isFinite(row.parts.cost_ratio) ? row.parts.cost_ratio : null) ?? ratioOf(row?.cost_usd, row?.est_cost_usd) ?? ratioOf(row?.wall_ms, row?.est_wall_ms);
  const est = { dur: fmtDur(row?.est_wall_ms), cost: fmtUsd(row?.est_cost_usd) }, actual = { dur: fmtDur(row?.wall_ms), cost: fmtUsd(row?.cost_usd) };
  return { grade: g, auto: row?.auto_grade ?? null, points: row?.points ?? null, provisional: row?.grade_source === "auto",
    est: { ...est, has: est.dur !== DASH || est.cost !== DASH }, actual: { ...actual, has: actual.dur !== DASH || actual.cost !== DASH },
    ratio, flag: ratioFlag(ratio), ratioText: ratio == null ? DASH : "x" + (ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)) };
}
/** The reference class of an estimate in words: "30 jobs, web-dev". */
export const estimateBasis = (e: Partial<Estimate> | null | undefined) => (!e || e.est_n == null ? "" : `${e.est_n} ${e.est_n === 1 ? "job" : "jobs"}${e.est_class ? ", " + e.est_class.replace(/\+/g, " + ") : ""}`);
/** The five parts as cells: points taken and the most the part can give. A part the row lacks shows a dash. */
export const partCells = (p: GradeParts | null | undefined) => PART_KEYS.map(([k, label, max]) => ({ k, label, max, value: typeof p?.[k] === "number" ? (p[k] as number) : null }));
