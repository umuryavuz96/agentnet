// An agent's state as its globe shows it: stopped (no live session), running (working or starting) or idle (all else,
// an agent that waits for the owner or is blocked included: its card and chat say so in words and colour).
import type { AgentRow } from "../../net";
import type { GlobeState } from "./globe";

function row(agents: Record<string, AgentRow>, name: string): AgentRow | undefined {
  const rows = Object.values(agents).filter((a) => a.name === name);
  return rows.find((r) => r.life !== "gone") ?? rows[0];
}

/** A new agent (or a restarted one): its session is starting. A globe that appears now is born from its centre. */
export const globeBorn = (agents: Record<string, AgentRow>, name: string): boolean => row(agents, name)?.life === "starting";

export function globeState(agents: Record<string, AgentRow>, name: string): GlobeState {
  const a = row(agents, name);
  if (!a || a.life === "gone" || a.life === "failed" || a.life === "stopping") return "stopped";
  return a.life === "starting" || a.state === "working" ? "running" : "idle";
}
