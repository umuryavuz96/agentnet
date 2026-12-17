// The one answer to "what is this agent doing", for every page. A page never works it out from `life` itself: it asks here, so a card,
// the chat header, the inspector and a team row say the same thing about the same agent. Pure.
import type { AgentRow } from "./net";
import { isStopped } from "./cardline";

export type AgentPhase = "starting" | "stopping" | "failed" | "lost" | "closed" | "stopped" | "asleep" | "working" | "waiting" | "blocked" | "idle";
type Row = Pick<AgentRow, "life" | "state" | "asleepAt" | "presence">;

/** Its process is ending or has ended (`failed`, `closed`, `stopping`), died while it is still wanted (`lost`: a start brings it back), is on its way (`starting`), is off on purpose (`stopped`: only a
 *  start brings it back; `asleep`: a message wakes it), or runs (`working`, `waiting` for the owner, `blocked`, `idle`). */
export function agentPhase(a: Row): AgentPhase {
  if (a.life === "failed") return "failed";
  if (a.life === "gone") return a.presence?.state === "lost" ? "lost" : "closed"; // lost: it died and is still wanted; closed: it ended
  if (a.life === "starting") return "starting";
  if (a.life === "stopping") return "stopping";
  if (a.asleepAt) return isStopped(a) ? "stopped" : "asleep";
  return a.state === "working" || a.state === "waiting" || a.state === "blocked" ? a.state : "idle";
}
/** Does it have, or is it about to have, a process that can take a turn now? */
export const phaseRuns = (p: AgentPhase): boolean => p === "starting" || p === "working" || p === "waiting" || p === "blocked" || p === "idle";
