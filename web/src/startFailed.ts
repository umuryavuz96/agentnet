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
