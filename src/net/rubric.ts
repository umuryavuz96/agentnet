// G1043 design 3: the measured rubric, pure math (no db). finish.ts reads the signals and stores the result; scripts/grade-backfill.ts reuses it on old rows.
/** The hard signals of a closed job (finish.ts signalsOf). */
export interface Signals { steps: number; verified: number; refusals: number; failedChecks: number; /** Failed checks left out: an `expected:` line of the same step names them. */ expected?: number }
/** What the rubric reads (G1043 design 3): the hard signals of the job, its outcome, the verifier verdicts of its goals, the cost ratio, rework. */
export interface RubricSignals extends Signals { outcome: string; /** The job is a verifier's own (leads.ts checksResult): nobody verifies it. */ verifier?: boolean; verifyPass?: boolean; verifyFails?: number; /** actual cost / estimated cost; null when either is missing. */ costRatio?: number | null; rework?: boolean }
export interface RubricParts { proof: number; checks: number; outcome: number; estimate: number; rework: number; verify_pass: 0 | 1; verify_fails: number; cost_ratio: number | null }
/** Points to grade: >= 90 is 5, >= 75 is 4, >= 60 is 3, >= 40 is 2, else 1. */
export const gradeOfPoints = (p: number) => (p >= 90 ? 5 : p >= 75 ? 4 : p >= 60 ? 3 : p >= 40 ? 2 : 1);
/** Outcome part: verifier PASS 25 - 10 per fail (min 0); FAIL with no PASS 0; no verifier, or a verifier's own job, 10. */
export const outcomePart = (s: Pick<RubricSignals, "verifier" | "verifyPass" | "verifyFails">) => (s.verifier ? 10 : s.verifyPass ? Math.max(0, 25 - 10 * (s.verifyFails ?? 0)) : (s.verifyFails ?? 0) > 0 ? 0 : 10);
export const pointsOf = (p: Pick<RubricParts, "proof" | "checks" | "outcome" | "estimate" | "rework">) => Math.max(0, Math.min(100, p.proof + p.checks + p.outcome + p.estimate + p.rework));
/** The ratio as stored in parts.cost_ratio: 6 decimals, so a tiny ratio keeps its first digits. */
export const roundRatio = (r: number | null) => (r == null ? null : Math.round(r * 1e6) / 1e6);
/** Estimate part: 15 up to x1.25, 10 up to x2, 5 up to x3, else 0; no ratio is 8. */
export const estimatePart = (r: number | null) => (r == null ? 8 : r <= 1.25 ? 15 : r <= 2 ? 10 : r <= 3 ? 5 : 0);
/** The measured rubric, 0-100 points in 5 parts (proof 40, checks 20, outcome 25, estimate 15, rework -15). Without a verifier PASS the max is 85, a 4. */
export function rubric(s: RubricSignals): { points: number; grade: number; parts: RubricParts } {
  const share = s.steps > 0 ? s.verified / s.steps : 0.5, r = s.costRatio ?? null;
  const parts: RubricParts = {
    proof: Math.round(30 * share) + (s.outcome === "done" ? 10 : 0),
    checks: Math.max(0, 20 - 5 * s.failedChecks - (s.refusals >= 2 ? 5 : 0) - (s.refusals >= 5 ? 5 : 0)),
    outcome: outcomePart(s),
    estimate: estimatePart(r),
    rework: s.rework ? -15 : 0,
    verify_pass: s.verifyPass ? 1 : 0, verify_fails: s.verifyFails ?? 0, cost_ratio: roundRatio(r),
  };
  const points = pointsOf(parts);
  return { points, grade: gradeOfPoints(points), parts };
}
