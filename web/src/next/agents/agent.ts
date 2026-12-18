import { displayStep } from "../../plan";
// What a card, the map popover and the inspector read from one agent row, with the Mac app's words (agentnet-mac
// Screens/Agents/AgentTiles.swift:45-70, Screens/Support/Format.swift). Pure, so it is unit tested.
import type { Caps } from "../../../../src/runtime/types";
import { curJob } from "../../plan";
import type { AgentRow, BgKind, BgRow, Job, Step } from "../../net";
import { ctxView } from "../../ctx";
import { restWord } from "../../cardline";
import { rowOfId } from "./catalog";
import { agentPhase } from "../../agentPhase";

export const isGone = (a: Pick<AgentRow, "life">) => a.life === "gone" || a.life === "failed";
/** Does its process run now? A live row that sleeps or that the owner stopped has none (src/net/sleep.ts), so nothing of it is cut off. */
export const runsNow = (a: { life: string; asleepAt?: number | null } | undefined): boolean => !!a && (a.life === "live" || a.life === "starting") && !a.asleepAt;
/** The word of the button that starts its process again: Restart when it runs, Start when it does not. */
export const startWord = (runs: boolean): "Restart" | "Start" => (runs ? "Restart" : "Start");

/** The live chip: rows that run. A closed or failed row is on the board but does not count. */
export const liveCount = (rows: Record<string, Pick<AgentRow, "life">>) => Object.values(rows).filter((a) => !isGone(a)).length;

/** A fresh restart on a row (src/net/agentFresh.ts) as a card shows it: the card state (stopping until the old process is
 *  stopped, then starting) and the word of the phase. null: no restart runs. */
export const FRESH_WORD = { asking: "Writing handoff", stopping: "Stopping", rotating: "Starting fresh", starting: "Starting fresh" } as const;
export function freshView(a: Pick<AgentRow, "fresh"> | null | undefined): { st: "stopping" | "starting"; word: string } | null {
  const f = a?.fresh; if (!f) return null;
  return { st: f.state === "rotating" || f.state === "starting" ? "starting" : "stopping", word: FRESH_WORD[f.state] };
}

/** The wait of a finished agent (src/net/finish.ts) as a card shows it: "finishes in 8:42", ticking from `now`. null: no wait (a standing agent, a graded or a busy one). Minutes are not capped at 59: reachable_min goes to 1440. */
export function finishLeft(a: Pick<AgentRow, "finishAt"> | null | undefined, now: number): string | null {
  const t = a?.finishAt; if (!t) return null;
  const s = Math.max(0, Math.ceil((t - now) / 1000));
  return `finishes in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The state word of a card. */
export function stateWord(a: Pick<AgentRow, "life" | "state" | "waitingOn" | "asleepAt" | "presence" | "fresh">): string {
  const f = freshView(a); if (f) return f.word;
  const phase = agentPhase(a);
  if (phase === "starting") return "Starting";
  if (phase === "stopping") return "Stopping";
  if (phase === "lost") return "Lost"; // it died and is still wanted: not a job that ended
  if (phase === "failed" || phase === "closed") return phase === "failed" ? "Failed" : "Closed"; // an ended session is not stopping
  if (phase === "stopped" || phase === "asleep") return restWord(a);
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
  return j && s ? { id: `${j.id}.${s.n}`, text: displayStep(s), step: s } : null;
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

/** A model as the snapshot row carries it (src/runtime/modelInfo.ts): the id, a short label, the family and the maker. */
export type { Mark } from "../../../../src/runtime/types";
export interface ModelInfo { id: string; label: string; family: string; vendor?: string; /** The maker's mark of the runtime that made the model, when the catalog or the registry sends it. */ mark?: import("../../../../src/runtime/types").Mark }
export { setCatalog, catalogFamilies, familySlot, type CatalogRow } from "./catalog";
/** The one reader of a model's text. The row's `modelInfo` (made by the adapter of its provider) wins. A row with none (an old
 *  snapshot, or a place that has only an id) gets a neutral read of the id: a vendor word before the family is dropped, a date and a
 *  `[context]` suffix are not shown, and up to two version numbers follow the family. An id with no vendor word and a hyphen keeps its text.
 *  The family and the maker of such an id come from the adapter's catalog row that matches it, when the usage feed has sent the catalog. */
export function modelInfoOf(model: string | null | undefined, info?: ModelInfo | null): ModelInfo | null {
  if (!model) return null;
  if (info && info.id === model) return info;
  const bare = model.replace(/\[.*\]$/, "").trim(), rest = bare.replace(/^[a-z]+-(?=[a-z])/, ""), row = rowOfId(bare);
  const [fam = "", ...parts] = rest.replace(/-\d{8}$/, "").split("-");
  const own = row ? { family: row.family, ...(row.vendor ? { vendor: row.vendor } : {}), ...(row.mark ? { mark: row.mark } : {}) } : { family: fam };
  if (rest === bare && parts.length) return { id: model, label: bare, ...own };
  const nums = parts.slice(0, 2).filter((p) => /^\d{1,2}$/.test(p));
  return { id: model, label: nums.length ? `${fam} ${nums.join(".")}` : fam, ...own };
}
/** Can this agent's runtime do `flag`? The flag is the adapter's (src/runtime/types.ts Caps), never a provider name. A row with no caps
 *  (an old snapshot) or no row at all keeps every control it had. */
export const can = (row: { caps?: Partial<Caps> } | null | undefined, flag: keyof Caps): boolean => !!(row?.caps?.[flag] ?? true);
/** The family of an id (one lowercase word). */
export const family = (model: string, info?: ModelInfo | null) => modelInfoOf(model, info)?.family ?? "";
/** The short label of an id (family and up to two numbers); unknown shapes keep their family. */
export const modelText = (model: string | null | undefined, info?: ModelInfo | null): string => modelInfoOf(model, info)?.label ?? "";
/** The provider chip as plain text, for a tooltip or a place with no room for the chip component (ProviderModel.vue): "<provider label> · <model label>".
 *  Both parts come from the row (`providerLabel` made by the adapter, `modelInfo`); `part: "family"` gives the family in place of the label. */
export const providerModelText = (row: { model?: string | null; modelInfo?: ModelInfo | null; providerLabel?: string } | null | undefined, part: "label" | "family" = "label"): string =>
  [row?.providerLabel, part === "family" ? family(row?.model ?? "", row?.modelInfo) : modelText(row?.model, row?.modelInfo)].filter(Boolean).join(" · ");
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

/** The picker alias is for scripts; the UI presents the selected result. */
export const auditText = (audit: string | null | undefined) => (audit ?? "").replace(/(^|\s)model=\S+/g, "$1").replace(/ +/g, " ").trim();
export function routeResult(audit: string | null | undefined): string | null {
  const line = audit?.split("\n").find((s) => /(?:^|\s)final=/.test(s));
  if (!line) return null;
  const field = (key: string) => new RegExp(`(?:^|\\s)${key}=(\\S+)`).exec(line)?.[1];
  return `tier=${field("tier") ?? "unknown"} final=${field("final") ?? "unknown"} from=${field("from") ?? "unknown"}`;
}
