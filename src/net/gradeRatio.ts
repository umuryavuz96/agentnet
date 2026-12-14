// The ratio of what a job took to what its reference class predicts (docs: finer grades, design section 2). One source: the server
// route /agentnet/scores/grades and the web job card both import this file, so the flag never differs between them.
export const RATIO_OVER = 1.5;
export const RATIO_UNDER = 0.67;
export type RatioFlag = "over" | "under" | "on";
/** actual / estimate, or null when either is missing, not finite or not above zero. */
export const ratioOf = (actual: number | null | undefined, est: number | null | undefined): number | null =>
  typeof actual === "number" && typeof est === "number" && Number.isFinite(actual) && Number.isFinite(est) && actual > 0 && est > 0 ? actual / est : null;
/** over above RATIO_OVER, under below RATIO_UNDER, else on. */
export const ratioFlag = (ratio: number | null): RatioFlag | null => ratio == null ? null : ratio > RATIO_OVER ? "over" : ratio < RATIO_UNDER ? "under" : "on";
