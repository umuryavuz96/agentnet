// An agent's state as its globe shows it: stopped (no live session), running (working or starting) or idle (all else,
// an agent that waits for the owner or is blocked included: its card and chat say so in words and colour).
import type { AgentRow } from "../../net";
import type { GlobeState } from "./globe";

export function globeState(agents: Record<string, AgentRow>, name: string): GlobeState {
  const rows = Object.values(agents).filter((a) => a.name === name);
  const a = rows.find((r) => r.life !== "gone") ?? rows[0];
  if (!a || a.life === "gone" || a.life === "failed" || a.life === "stopping") return "stopped";
  return a.life === "starting" || a.state === "working" ? "running" : "idle";
}
