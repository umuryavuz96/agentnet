// The state of an agent as its mark shows it: stopped (no live session), running (working or starting) or idle (all else).
// The mark is the maker's logo and does not move; only a stopped agent's logo is dimmed.
import { isStopped } from "../../cardline";
import type { AgentRow } from "../../net";

export type MarkState = "running" | "idle" | "stopped";

/** The live row of a name, else the last one it had. */
export function markRow(agents: Record<string, AgentRow>, name: string): AgentRow | undefined {
  const rows = Object.values(agents).filter((a) => a.name === name);
  return rows.find((r) => r.life !== "gone") ?? rows[0];
}

export function markState(agents: Record<string, AgentRow>, name: string): MarkState {
  const a = markRow(agents, name);
  if (!a || a.life === "gone" || a.life === "failed" || a.life === "stopping" || isStopped(a)) return "stopped";
  return a.life === "starting" || a.state === "working" ? "running" : "idle";
}
