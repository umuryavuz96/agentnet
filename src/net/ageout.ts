// A gone or failed agent that nobody despawned (its session died, or it never said hello) stays on the board on purpose: presence.ts calls
// it lost or failed, and its unread messages wait for a respawn. That wait is bounded. After GONE_KEEP_MS the row is retired, so Cards and
// the live count show agents that run (docs/plans/agent-lifecycle-architecture.md). Standing, protected, singleton, scan and director rows stay.
import { held } from "../core/slowLog";
import { db } from "../core/db";
import { logEvent } from "../core/logger";
import { retireAgent, type AgentRow } from "./routes";
import { ensureSchema, get } from "./store";

/** Same time as the hold on unread messages (liveness.ts HOLD_MS): after it nothing waits for the agent any more. */
export const GONE_KEEP_MS = 24 * 3600_000;
export const AGEOUT_MS = 10 * 60_000;

/** Retire every agent that has been gone or failed for GONE_KEEP_MS or more. Returns the names. Runs at server start and every AGEOUT_MS. */
export function ageOutGone(now = Date.now(), retire: (a: AgentRow, reason: string, now: number) => unknown = retireAgent): string[] {
  ensureSchema();
  const rows = db().query("SELECT * FROM agents WHERE archived_at IS NULL AND desired = 'running' AND kind = 'agent' AND director = 0 AND protected = 0 AND singleton = 0 AND standing = 0 AND scan = 0").all() as AgentRow[];
  const out: string[] = [];
  for (const a of rows) {
    const s = get(a.id);
    if (!s || (s.life !== "gone" && s.life !== "failed") || now - s.lifeSince < GONE_KEEP_MS) continue;
    retire(a, "aged_out", now); out.push(a.name);
  }
  if (out.length) logEvent("info", "agentnet: aged out gone agents", { names: out });
  return out;
}
let timer: ReturnType<typeof setInterval> | null = null;
export function startAgeOut() {
  if (timer) return;
  const run = () => { try { ageOutGone(); } catch (e) { logEvent("warn", "agentnet: age-out failed", { error: String(e) }); } };
  run(); timer = setInterval(() => held("tick ageout", run), AGEOUT_MS); timer.unref?.();
}
