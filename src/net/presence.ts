// presence: what everybody reads about an agent being there. One pure function from three inputs: what is wanted (`desired`, the
// row), what is observed (`Snapshot.life`, the fold) and what the supervisor says (facts, filled by the supervisor job; empty until then).
// Map, cards, banner, live view and the 409 text read this and never derive it from `life` themselves.
// Spec: docs/plans/agent-lifecycle-architecture.md 3.1.
import type { Desired, Snapshot } from "./store";

export type Presence = "starting" | "running" | "restarting" | "lost" | "failed" | "stopped" | "unrecoverable" | "retired";
/** What the supervisor knows about one agent. All optional: no supervisor yet = no facts. */
export interface SupervisorFacts {
  /** A restart is in flight. */
  restarting?: boolean;
  /** The supervisor gave up (limit hit). */
  gaveUp?: boolean;
  /** The saved conversation is gone: never started by itself (3.3 step 2). */
  unrecoverable?: boolean;
  /** An agent_launch row exists: a restore has something to start from. */
  hasRecord?: boolean;
  attempt?: number;
  nextAt?: number | null;
}
export interface PresenceView { state: Presence; since: number; reason: string | null; canRestore: boolean; attempt: number; nextAt: number | null }

export function presence(desired: Desired, snap: Pick<Snapshot, "life" | "lifeSince" | "goneReason">, sup: SupervisorFacts = {}): PresenceView {
  const base = { since: snap.lifeSince, reason: snap.goneReason, attempt: sup.attempt ?? 0, nextAt: sup.nextAt ?? null };
  const out = (state: Presence, o: Partial<PresenceView> = {}): PresenceView => ({ state, canRestore: false, ...base, ...o });
  if (desired === "retired") return out("retired");
  if (desired === "stopped") return out("stopped");
  if (snap.life === "live" || snap.life === "stopping") return out("running", { reason: null });
  // desired running, no live process
  if (sup.unrecoverable) return out("unrecoverable", { reason: "no-conversation" });
  if (sup.restarting) return out("restarting", { nextAt: sup.nextAt ?? null });
  if (sup.gaveUp || snap.life === "failed") return out("failed", { canRestore: !!sup.hasRecord });
  if (snap.life === "starting") return out("starting", { reason: null });
  return out("lost", { canRestore: !!sup.hasRecord });
}

/** AGENT-1273: why a start failed, or null. A start that failed (life failed) or a restart that failed (gone, restart_failed) of an agent the owner still wants.
 *  The card stays on the map with this reason until the owner retries or removes it; any other end (exit, despawn, killed, lost) gives null. */
export function startFailedOf(desired: Desired, snap: Pick<Snapshot, "life" | "goneReason"> & { goneDetail?: string | null }): string | null { // goneDetail: the host and output of a failed restart (AGENT-1270)
  if (desired !== "running") return null;
  if (snap.life === "failed") return snap.goneReason ?? "the start failed";
  return snap.life === "gone" && snap.goneReason === "restart_failed" ? snap.goneDetail || snap.goneReason : null;
}
