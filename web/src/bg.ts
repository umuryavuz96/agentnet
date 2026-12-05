// Background-work rows: which to show and in which state. Pure, so it is unit tested.
import type { BgRow } from "./net";
export const BG_KEEP_MS = 2 * 60_000, BG_STALE_MS = 60 * 60_000;
export type BgShown = BgRow["state"] | "stale";
/** A row still "running" an hour after it was last said to run has most likely lost its done signal: show it as stale (dimmed). */
export const bgShown = (b: BgRow, now: number): BgShown => (b.state === "running" && now - (b.seenAt ?? b.startedAt) > BG_STALE_MS ? "stale" : b.state);
/** Rows to draw: running ones (a stale one stays, dimmed, until its end signal comes: a long wait loop is still a job), plus finished ones for BG_KEEP_MS. */
export const bgVisible = (rows: BgRow[] | undefined, now: number): BgRow[] =>
  (rows ?? []).filter((b) => (b.state === "running" || now - (b.endedAt ?? now) < BG_KEEP_MS));
