// The task text of a first prompt: job, goal and brief, in the words of scripts/spawn-agent.sh (AGENT-1288).
// One helper for every provider; the shell script keeps its own copy for the default provider.
import { readFileSync } from "node:fs";

export const BRIEF_CUT = 12000;
export interface TaskParts { job?: string | null; goal?: string | null; brief?: string | null }
/** Lines "Your job", "Goal (what done looks like)" and "Your brief is <path>. Its text:" (cut at BRIEF_CUT). Empty string when no part is set. */
export function firstTask(p: TaskParts): string {
  const out: string[] = [];
  if (p.job) out.push(`Your job: ${p.job}`);
  if (p.goal) out.push(`Goal (what done looks like): ${p.goal}`);
  if (p.brief) {
    let text = "";
    try { text = readFileSync(p.brief, "utf8"); } catch { /* an unreadable brief: the path still goes in */ }
    out.push(`Your brief is ${p.brief}${text.length > BRIEF_CUT ? ` (cut at ${BRIEF_CUT} characters: read the file for the rest)` : ""}. Its text:\n${text.slice(0, BRIEF_CUT)}`);
  }
  return out.join("\n");
}
