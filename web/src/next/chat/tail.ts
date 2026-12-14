// A background shell job as the chat holds it: its state and the end of its output, from the feed's `job` events
// (src/net/jobtail.ts). Pure.
import type { BgRow } from "../../net";

export type ShellState = "running" | "done" | "failed" | "killed" | "stopped" | "orphaned";
export interface JobEvent {
  id: string; label: string; cmd?: string; startedAt: number;
  state: ShellState; exit: number | null; endedAt: number | null;
  output?: { reset: boolean; lines: string[]; partial: string };
}
export interface Line { /** its place in the whole output: the key it keeps */ n: number; text: string }
export interface ShellJob {
  id: string; label: string; cmd?: string; startedAt: number;
  state: ShellState; exit: number | null; endedAt: number | null;
  /** the finished lines, the newest KEEP of them */ lines: Line[];
  /** the last line while it has no newline yet */ partial: string;
  /** the number the next finished line gets */ next: number;
}
export const KEEP = 200;

export function applyJob(prev: ShellJob | undefined, e: JobEvent): ShellJob {
  const o = e.output;
  let lines = prev?.lines ?? [], partial = prev?.partial ?? "", next = prev?.next ?? 0;
  if (o) {
    const added = o.lines.map((text) => ({ n: next++, text }));
    lines = [...(o.reset ? [] : lines), ...added].slice(-KEEP);
    partial = o.partial;
  }
  const { output: _, ...head } = e;
  return { ...head, lines, partial, next };
}

/** What the log shows: the finished lines, then the open one under the number it will keep. */
export const logLines = (j: ShellJob): Line[] => (j.partial ? [...j.lines, { n: j.next, text: j.partial }] : j.lines);
/** The newest line with something on it, for the folded card. */
export function latestLine(j: ShellJob | undefined): string {
  if (!j) return "";
  if (j.partial.trim()) return j.partial.trim();
  for (let i = j.lines.length - 1; i >= 0; i--) if (j.lines[i]!.text.trim()) return j.lines[i]!.text.trim();
  return "";
}

export interface Shown {
  state: ShellState;
  /** the word on the card; none while it runs: the dot and the timer say so */
  word: string; tone: "run" | "ok" | "bad" | "warn" | "off";
  /** the timer counts only while the job runs under a live session */
  ticking: boolean;
  /** how long it ran, when its end is known */
  ranMs: number | null;
}
/** The feed's word wins over the hooks' row: it comes from the transcript. */
export function shown(row: BgRow, j: ShellJob | undefined): Shown {
  const state: ShellState = j?.state ?? (row.lost ? "stopped" : row.state);
  const end = j ? j.endedAt : row.endedAt, exit = j?.exit ?? null;
  // a row first heard of at its end (the start was lost with a stopped call) has no known time: no "0 ms"
  const ranMs = end != null && end > row.startedAt && (state === "done" || state === "failed" || state === "killed") ? end - row.startedAt : null;
  const of = (word: string, tone: Shown["tone"]): Shown => ({ state, word, tone, ticking: state === "running", ranMs });
  switch (state) {
    case "running": return of("", "run");
    case "done": return of(exit == null ? "done" : `exit ${exit}`, "ok");
    case "failed": return of(exit == null ? "failed" : `exit ${exit}`, "bad");
    case "orphaned": return of("orphaned", "warn");
    default: return of("stopped", "off");
  }
}

/** Ended cards kept on the shelf: the newest ones. */
export const ENDED_MAX = 3;
/** The background rows the shelf draws, newest start first. Running work always. A shell job also stays after its end,
 *  with its last lines, until the owner speaks; `ownerAt` undefined = the thread is not loaded, so that is not known
 *  yet. A job the feed knows and the agent's row no longer lists (the agent is gone, the row aged out) is kept too. */
export function shelfRows(rows: readonly BgRow[], jobs: ReadonlyMap<string, ShellJob>, ownerAt: number | null | undefined): BgRow[] {
  const all = new Map(rows.map((r) => [r.id, r]));
  for (const j of jobs.values()) {
    if (all.has(j.id)) continue;
    all.set(j.id, { id: j.id, kind: "shell", label: j.label, ...(j.cmd ? { cmd: j.cmd } : {}), startedAt: j.startedAt, endedAt: j.endedAt, state: j.state === "done" || j.state === "failed" ? j.state : "killed" });
  }
  const live: BgRow[] = [], ended: { row: BgRow; at: number }[] = [];
  for (const row of all.values()) {
    const j = jobs.get(row.id);
    if (row.kind !== "shell") { if (row.state === "running" && row.endedAt == null) live.push(row); continue; }
    const s = shown(row, j).state;
    if (s === "running" || s === "orphaned") { live.push(row); continue; }
    const at = (j ? j.endedAt : row.endedAt) ?? row.startedAt;
    if (ownerAt !== undefined && (ownerAt == null || ownerAt <= at)) ended.push({ row, at });
  }
  const kept = ended.sort((a, b) => b.at - a.at).slice(0, ENDED_MAX).map((e) => e.row);
  return [...live, ...kept].sort((a, b) => b.startedAt - a.startedAt);
}

export interface Box { scrollTop: number; scrollHeight: number; clientHeight: number }
/** A scrolled box counts as at its end within this many pixels: then new lines keep it there. */
export const atEnd = (b: Box, slack = 8): boolean => b.scrollHeight - b.scrollTop - b.clientHeight <= slack;
/** Does the log still follow? A box still where it was last `placed` was not scrolled: keep the answer, whatever its
 *  size did. A moved one follows only from its end. */
export const follows = (was: boolean, b: Box, placed: number): boolean => (b.scrollTop === placed ? was : atEnd(b));
