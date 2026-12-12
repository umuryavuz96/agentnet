// What a card, the map popover and the inspector read from one agent row, with the Mac app's words (agentnet-mac
// Screens/Agents/AgentTiles.swift:45-70, Screens/Support/Format.swift). Pure, so it is unit tested.
import { curJob } from "../../plan";
import type { AgentRow, BgKind, BgRow, Job, Step } from "../../net";
import { ctxView } from "../../ctx";
import { restWord } from "../../cardline";
import { waitsToStart } from "../../director";

export const isGone = (a: Pick<AgentRow, "life">) => a.life === "gone" || a.life === "failed";

/** Cards: live rows keep their groups; closed and failed rows leave them for one list, by name. A group with no live row is dropped. */
export function foldClosed(groups: { boss: string; ids: string[] }[], rows: Record<string, Pick<AgentRow, "name" | "life" | "needs"> | undefined>): { live: { boss: string; ids: string[] }[]; closed: string[] } {
  const closed: string[] = [];
  const live = groups.map((g) => ({ boss: g.boss, ids: g.ids.filter((id) => { const r = rows[id]; if (!r) return false; if (isGone(r) && !waitsToStart(r)) { closed.push(id); return false; } return true; }) })).filter((g) => g.ids.length);
  return { live, closed: closed.sort((x, y) => (rows[x]?.name ?? x).localeCompare(rows[y]?.name ?? y)) };
}
/** The live chip: rows that run. A closed or failed row is on the board but does not count. */
export const liveCount = (rows: Record<string, Pick<AgentRow, "life">>) => Object.values(rows).filter((a) => !isGone(a)).length;

/** The state word of a card. */
export function stateWord(a: Pick<AgentRow, "life" | "state" | "waitingOn" | "asleepAt" | "presence">): string {
  if (a.life === "starting") return "Starting";
  if (a.life === "stopping") return "Stopping";
  if (isGone(a)) return a.life === "failed" ? "Failed" : "Closed"; // an ended session is not stopping
  return a.state === "working" ? a.waitingOn ?? "Working" : a.state === "waiting" ? "Needs you" : a.state === "blocked" ? "Blocked" : restWord(a);
}
/** The token colour of that word. */
export function stateColor(a: Pick<AgentRow, "life" | "state">): string {
  if (isGone(a)) return "var(--an-muted)";
  return a.state === "working" ? "var(--an-on)" : a.state === "waiting" ? "var(--an-pend)" : a.state === "blocked" ? "var(--an-bad)" : "var(--an-muted)";
}

export const currentJob = curJob;
/** Done and counted steps of the current job; dropped steps do not count. null: no plan. */
export function planOf(a: Pick<AgentRow, "jobs">): { done: number; total: number } | null {
  const j = currentJob(a);
  if (!j || !j.steps.length) return null;
  const live = j.steps.filter((s) => s.status !== "dropped");
  return { done: live.filter((s) => s.status === "done").length, total: live.length };
}
/** "1.4" and the text of the plan step the agent is on. */
export function activeStep(a: Pick<AgentRow, "jobs">): { id: string; text: string; step: Step } | null {
  const j = currentJob(a), s = j?.steps.find((x) => x.status === "active");
  return j && s ? { id: `${j.id}.${s.n}`, text: s.text, step: s } : null;
}

/** "1.0M", "300k", "812": two decimals with one trailing zero dropped, thousands rounded. */
export function tokensText(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2).replace(/0$/, "") + "M";
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}
/** "38% of 300k", against the window the agent really runs with. */
export function contextLine(a: Pick<AgentRow, "context"> & { compactWindow?: number | null }): string | null {
  const c = ctxView(a);
  return c ? `${Math.round(c.pct)}% of ${tokensText(c.window)}` : null;
}
/** 0..1 for the context bar, or null. */
export function contextShare(a: Pick<AgentRow, "context"> & { compactWindow?: number | null }): number | null {
  const c = ctxView(a);
  return c ? Math.max(0, Math.min(1, c.pct / 100)) : null;
}

/** "claude-opus-5-5" is "opus". */
export const family = (model: string) => model.replace(/^claude-/, "").split("-")[0];
/** "claude-opus-5-5" is "opus 5.5"; unknown shapes keep their family. */
export function modelText(model: string | null | undefined): string {
  if (!model) return "";
  const [fam, ...rest] = model.replace(/^claude-/, "").split("-");
  const nums = rest.slice(0, 2).filter((p) => /^\d{1,2}$/.test(p));
  return nums.length ? `${fam} ${nums.join(".")}` : fam;
}
export const usd = (v: number) => (v < 1000 ? `$${v.toFixed(2)}` : `$${Math.round(v).toLocaleString("en-US")}`);

/** "45s", "3m 11s", "3h 29m". */
export function elapsed(since: number, now: number): string {
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}
/** The first background shell or subagent still running. */
export const runningBg = (a: Pick<AgentRow, "bg">): BgRow | null => a.bg?.find((b) => b.state === "running") ?? null;
/** The word of a background child: its kind. */
export const CHILD_WORD: Record<BgKind, string> = { shell: "Shell", monitor: "Monitor", subagent: "Agent", fork: "Fork", bgjob: "Job" };
export const bgKind = (b: Pick<BgRow, "kind">) => CHILD_WORD[b.kind] ?? "Shell";

/** The popover's part of the plan: the active step (else the last) with one before and one after, dropped ones left out. */
export function stepWindow(a: Pick<AgentRow, "jobs">): { job: number; before: number; steps: Step[]; after: number } | null {
  const j = currentJob(a), steps = j?.steps.filter((s) => s.status !== "dropped") ?? [];
  if (!j || !steps.length) return null;
  const at = steps.findIndex((s) => s.status === "active"), i = at < 0 ? steps.length - 1 : at;
  const lo = Math.max(0, i - 1), hi = Math.min(steps.length - 1, i + 1);
  return { job: j.id, before: lo, steps: steps.slice(lo, hi + 1), after: steps.length - 1 - hi };
}
/** How long a done step took, in whole minutes, at least 1; null when the times are not known. */
export const stepMinutes = (s: Step) => (s.status === "done" && s.activatedAt != null && s.closedAt != null ? Math.max(1, Math.floor((s.closedAt - s.activatedAt) / 60000)) : null);
