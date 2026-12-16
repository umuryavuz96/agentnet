// A gone or failed agent that nobody despawned (its session died, or it never said hello) stays on the board on purpose: presence.ts calls
// it lost or failed, and its unread messages wait for a respawn. That wait is bounded. After GONE_KEEP_MS the row is retired, so Cards and
// the live count show agents that run (docs/plans/agent-lifecycle-architecture.md). Standing, protected, singleton, scan and director rows stay.
import { held } from "../core/slowLog";
import { db } from "../core/db";
import { logEvent } from "../core/logger";
import { closeGoneJob, retireAgent, type AgentRow } from "./routes";
import { ensureSchema, get } from "./store";
import { askerGone, checkExpireMs, closeChecks, expiredReason, listChecks } from "./checks";

/** Same time as the hold on unread messages (liveness.ts HOLD_MS): after it nothing waits for the agent any more. */
export const GONE_KEEP_MS = 24 * 3600_000;
export const AGEOUT_MS = 10 * 60_000;
/** A restart or a resume reconnects the same id in seconds to minutes: only after this long is a gone agent's open job closed. */
export const GONE_JOB_MS = 10 * 60_000;

/** The agents that have been gone or failed for `ms` or more. Director, protected, singleton, standing and scan rows are never in it. */
function goneFor(ms: number, now: number): AgentRow[] {
  ensureSchema();
  const rows = db().query("SELECT * FROM agents WHERE archived_at IS NULL AND desired = 'running' AND kind = 'agent' AND director = 0 AND protected = 0 AND singleton = 0 AND standing = 0 AND scan = 0").all() as AgentRow[];
  return rows.filter((a) => { const s = get(a.id); return !!s && (s.life === "gone" || s.life === "failed") && now - s.lifeSince >= ms; });
}

/** Close the open job of every agent that has been gone for GONE_JOB_MS or more. Returns the names. */
export function closeGoneJobs(now = Date.now()): string[] {
  const out = goneFor(GONE_JOB_MS, now).filter((a) => closeGoneJob(a, now)).map((a) => a.name);
  if (out.length) logEvent("info", "agentnet: closed the jobs of gone agents", { names: out });
  return out;
}

/** Retire every agent that has been gone or failed for GONE_KEEP_MS or more. Returns the names. Runs at server start and every AGEOUT_MS. */
export function ageOutGone(now = Date.now(), retire: (a: AgentRow, reason: string, now: number) => unknown = retireAgent): string[] {
  const out: string[] = [];
  for (const a of goneFor(GONE_KEEP_MS, now)) { retire(a, "aged_out", now); out.push(a.name); }
  if (out.length) logEvent("info", "agentnet: aged out gone agents", { names: out });
  return out;
}
/** AGENT-1267: close the pending checks that are older than the expiry. `startup`: also close the ones whose asker has no live row (the dead rows from before this rule). Returns the ids. */
export function sweepChecks(now = Date.now(), startup = false): number[] {
  ensureSchema();
  const out = closeChecks({ createdBefore: now - checkExpireMs() }, expiredReason(), now).map((c) => c.id);
  if (startup) {
    const live = new Set((db().query("SELECT name FROM agents WHERE archived_at IS NULL").all() as { name: string }[]).map((r) => r.name));
    for (const name of new Set(listChecks("pending").map((c) => c.agent))) if (!live.has(name)) out.push(...closeChecks({ agent: name }, askerGone(name), now).map((c) => c.id));
  }
  if (out.length) logEvent("info", "agentnet: closed dead owner checks", { ids: out });
  return out;
}
let timer: ReturnType<typeof setInterval> | null = null;
export function startAgeOut() {
  if (timer) return;
  let first = true;
  const run = () => { try { closeGoneJobs(); ageOutGone(); sweepChecks(Date.now(), first); first = false; } catch (e) { logEvent("warn", "agentnet: age-out failed", { error: String(e) }); } };
  run(); timer = setInterval(() => held("tick ageout", run), AGEOUT_MS); timer.unref?.();
}
