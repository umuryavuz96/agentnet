// What a tracked work's home card shows beyond its head: steps, the first Now line, the agents on it, what waits on the owner
// and how many decisions it holds (docs/plans/sidekick-design-gaps.md rows 14-16). All of it comes from the status read the
// Status tab already makes (`items`), so the home adds no server state; a card reads it once per work revision.
import { groupItems, HEALTH_WORDS, type StatusTone } from "./view";
import type { ItemsAnswer } from "../../../src/net/works/api";

export interface WorkSummary {
  stepsDone: number; stepsTotal: number; percent: number | null;
  health: { label: string; tone: StatusTone; key: string } | null;
  /** the first Now line and how many more there are */
  now: { agent: string; text: string } | null; nowMore: number;
  /** a quiet work: its longest-quiet step (the footer says which and for how long); null when the work is not quiet */
  quiet: { agent: string; job: number; n: number; since: number } | null;
  agents: string[]; needs: number; decisions: number;
  /** who tracked it and when (the header's meta row, the footer's "since") */
  tracker: string | null; trackedAt: number;
}

const quietStep = (now: ItemsAnswer["status"]["now"]) => { const q = now.filter((l) => l.since !== null).sort((a, b) => a.since! - b.since!)[0]; return q ? { agent: q.agent, job: q.job, n: q.n, since: q.since! } : null; };

/** Pure: one status read to the card's figures. */
export function summarize(a: ItemsAnswer): WorkSummary {
  const st = a.status, h = st.header;
  const groups = groupItems(a.items, a.sections);
  const count = (kind: string, openOnly: boolean) => { const g = groups.find((x) => x.kind === kind); return g ? g.items.length - (openOnly ? g.closed.size : 0) : 0; };
  const first = st.now[0] ?? null;
  const hw = h.health ? HEALTH_WORDS[h.health] : undefined;
  return {
    stepsDone: h.stepsDone, stepsTotal: h.stepsTotal, percent: h.stepsTotal ? Math.round((100 * h.stepsDone) / h.stepsTotal) : null,
    health: h.health && hw ? { ...hw, key: h.health } : null,
    now: first ? { agent: first.agent, text: first.text } : null, nowMore: Math.max(0, st.now.length - 1) + st.next.length,
    quiet: h.health === "quiet" ? quietStep(st.now) : null,
    agents: [...new Set(st.team.map((t) => t.agent))], needs: count("question", true), decisions: count("decision", false),
    tracker: h.tracker, trackedAt: h.trackedAt,
  };
}
