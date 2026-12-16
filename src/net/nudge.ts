// An agent whose provider delivers mail through its own hooks gets mail only when a turn runs. When mail lands for one that is
// idle, its adapter starts a turn (Runtime.nudge); the hooks then print the message. A busy agent is left alone: its next hook delivers.
import { logEvent } from "../core/logger";
import { runtimeFor } from "../runtime";
import { isHeld } from "./restartHold";
import { get } from "./store";

/** Ask the adapter to wake the agent when it is live, awake, idle and its adapter has a nudge. Never throws, never waits. */
export function nudgeIdle(id: string): void {
  try {
    const s = get(id);
    if (!s || s.life !== "live" || s.asleepAt || s.turn || isHeld(id) || !s.session) return;
    const rt = runtimeFor(id);
    if (!rt.nudge) return;
    void rt.nudge({ agent: s.name, session: "", pid: s.pid, conversation: s.session, project: s.project })
      .then((ok) => { if (!ok) logEvent("warn", "agentnet: nudge failed", { agent: s.name }); }, (e) => logEvent("warn", "agentnet: nudge failed", { agent: s.name, detail: (e as Error).message }));
  } catch { /* an agent that is gone, or no row: nothing to wake */ }
}
