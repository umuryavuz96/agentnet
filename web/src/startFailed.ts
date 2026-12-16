// AGENT-1273: the reason of a failed start, in plain words (the server row has `startFailed`, src/net/presence.ts).
const KNOWN: Record<string, string> = {
  restart_failed: "The session did not start.",
  "no hello": "The agent did not connect after it started.",
  "the start failed": "The start failed.",
};
/** The line a failed card shows: a known code in plain words, else the server's own text, else a short default. */
export function startFailedWords(reason: string | null | undefined): string {
  const r = (reason ?? "").trim();
  return r ? KNOWN[r] ?? r : "The start failed.";
}

/** The row fields the rule reads. */
type SfRow = { id?: string; name: string; life?: string; startFailed?: string | null; spawnedAt?: number; lifeSince?: number };
/** How long a failed card stays on the map: long enough for the person who just created it to read the reason. */
export const FRESH_MS = 15 * 60_000;
/** AGENT-1273 round 2: a failed start is old when a newer agent of the same name started and did not fail, or its failure is over FRESH_MS (15 min) ago. One rule for the map and the Home list. */
export function startFailedOld(r: SfRow, rows: readonly SfRow[], now: number): boolean {
  if (!r.startFailed) return false;
  if (r.lifeSince && now - r.lifeSince > FRESH_MS) return true;
  const t = r.spawnedAt ?? 0;
  return rows.some((o) => o !== r && o.name === r.name && !o.startFailed && o.life !== "failed" && (o.spawnedAt ?? 0) > t);
}
/** The old failed starts among the rows: the ones the chip lists. */
export const oldFailedStarts = <T extends SfRow>(rows: readonly T[], now: number): T[] => rows.filter((r) => startFailedOld(r, rows, now));
/** AGENT-1273 round 3: ms since a failed start failed (`lifeSince`, the field the 15 min rule reads), else null. The run time before the failure is about 0 s and says nothing. */
export const failedFor = (r: SfRow, now: number): number | null => (r.startFailed && r.lifeSince ? Math.max(0, now - r.lifeSince) : null);
