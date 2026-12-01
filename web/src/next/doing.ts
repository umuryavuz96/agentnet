// An agent's current step as one readable line: raw harness tags (a background task's "<task-notification>" turn)
// read as a short phrase instead of markup. Pure, so tests need no page; agentRow.ts feeds it from net.ts.
export function readableDoing(s: string): string {
  if (/^\s*<task-notification\b/.test(s)) return "Background task finished";
  return /^\s*</.test(s) ? s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : s;
}
