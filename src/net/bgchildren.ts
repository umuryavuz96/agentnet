// Children of an agent that the service itself sees: the job cards in the bgjobs folder (bgjobs.ts) owned by the agent.
// Shells, monitors, subagents and forks reach the agent's `bg` rows from the plugin hooks (POST /bg); this adds the
// bgjob rows to the same list, so the map reads one list. Pure, so it is unit tested.
import type { Snapshot } from "./store";

export interface JobCardLite { id: string; owner: string | null; desc: string; started: number; state: "running" | "done" | "failed" | "stopped"; ended: number | null }
export interface BgEventData { id: string; kind: "bgjob"; state: "running" | "done" | "failed" | "killed"; label: string; startedAt: number; endedAt?: number }
const BEAT_MS = 5 * 60_000;
const STATE = { running: "running", done: "done", failed: "failed", stopped: "killed" } as const;

/** The BgUpdated data to emit now for the cards `agent` owns: a card the row does not show yet, or whose state changed. A row that already ended is never revived. */
export function bgjobUpdates(s: Pick<Snapshot, "name" | "bg">, cards: readonly JobCardLite[], now: number, keepMs: number): BgEventData[] {
  const out: BgEventData[] = [];
  for (const c of cards) {
    if (c.owner !== s.name) continue;
    const id = `job:${c.id}`, state = STATE[c.state], prev = s.bg?.find((b) => b.id === id);
    // a running card is said again every BEAT_MS so the row does not go stale (bg.ts BG_STALE_MS)
    if (prev && prev.state === state && !(state === "running" && now - (prev.seenAt ?? prev.startedAt) >= BEAT_MS)) continue;
    if (!prev && state !== "running" && now - (c.ended ?? now) >= keepMs) continue; // finished long ago: not worth a row
    out.push({ id, kind: "bgjob", state, label: c.desc || c.id, startedAt: c.started, ...(state === "running" ? {} : { endedAt: c.ended ?? now }) });
  }
  return out;
}
