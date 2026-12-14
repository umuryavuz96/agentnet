// Pure texts of the director row while a launch boots or after it failed (one rule for the row, the card and the button).
export type DirState = "setup" | "notrunning" | "starting" | "stopping" | "closed" | "failed" | "working" | "idle" | "waiting" | "blocked";

/** The row word: a director that is not running reads "Starting" while its launch boots. */
export const directorRowState = (st: DirState, isDirector: boolean, booting: boolean): DirState => (isDirector && booting && (st === "notrunning" || st === "closed" || st === "failed") ? "starting" : st);

/** The visible text of a failed launch: only when no launch boots; null otherwise. */
export const launchErrorLine = (error: string | null | undefined, booting: boolean): { text: string; bad: true } | null => (!booting && error ? { text: error, bad: true } : null);
