// A shell call that only waits for CI (`gh pr checks --watch`, `gh run watch`) reads as the checks it waits for
// (WaitBox.vue). This reads the command and gh's output; anything it does not know stays the usual call. Pure.
import type { ShellJob } from "./tail";
import { logLines } from "./tail";
import { commands, duration, leadCommand, outputOf, type ToolItem } from "./toolText";

export interface WaitCall {
  kind: "pr" | "run";
  /** the gh command as written */ command: string;
  /** seconds between two looks */ every: number;
  pr?: string; repo?: string; run?: string;
}
const WAIT = /^gh (?:pr checks(?= .*--watch(?: |$))|run watch(?= |$))/;
/** The wait a script is, or null: every command in it that does something is the one gh wait. */
export function waitCall(script: string | undefined): WaitCall | null {
  if (!script || !/\bgh\b/.test(script)) return null;
  let found = 0;
  for (const part of commands(script)) {
    const words = leadCommand(part);
    if (!words) continue; // shell plumbing, or a filter a pipe feeds
    if (!WAIT.test(words.join(" "))) return null;
    found++;
  }
  if (found !== 1) return null;
  const m = /\bgh[ \t]+(pr[ \t]+checks|run[ \t]+watch)\b((?:\\\n|\d*>&\d*|[^|;&\n<>])*)/.exec(script);
  if (!m) return null;
  const kind = m[1]!.startsWith("pr") ? "pr" as const : "run" as const;
  const call: WaitCall = { kind, command: m[0].replace(/\\\n/g, " ").replace(/\s*\d*>.*$/, "").replace(/\s+/g, " ").trim(), every: kind === "pr" ? 10 : 3 };
  const args = m[2]!.replace(/\\\n/g, " ").split(/\s+/).filter(Boolean).map((a) => a.replace(/^["']|["']$/g, ""));
  for (let i = 0; i < args.length; i++) {
    const [flag, joined] = args[i]!.split(/=(.*)/s) as [string, string?];
    const value = () => joined ?? args[++i] ?? "";
    if (flag === "-i" || flag === "--interval") call.every = Number(value()) || call.every;
    else if (flag === "-R" || flag === "--repo") { const r = value(); if (/^[\w.-]+\/[\w.-]+$/.test(r)) call.repo = r; }
    else if (flag.startsWith("-")) continue;
    else if (kind === "run") { if (/^\d+$/.test(flag)) call.run = flag; }
    else {
      const url = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(args[i]!);
      if (url) { call.repo = url[1]!; call.pr = url[2]!; }
      else if (/^#?\d+$/.test(flag)) call.pr = flag.replace("#", "");
    }
  }
  return call;
}

export type CheckState = "ok" | "bad" | "run" | "wait" | "skip";
export interface Check { name: string; state: CheckState; label: string; /** how long it took */ ms: number | null; url?: string }
const STATES: Record<string, [CheckState, string]> = {
  pass: ["ok", "Passed"], success: ["ok", "Passed"], fail: ["bad", "Failed"], failure: ["bad", "Failed"], timed_out: ["bad", "Failed"],
  cancel: ["bad", "Cancelled"], cancelled: ["bad", "Cancelled"], skipping: ["skip", "Skipped"], skipped: ["skip", "Skipped"], neutral: ["skip", "Skipped"],
  // gh says "pending" for a check that is queued and for one that runs
  pending: ["wait", "Pending"], queued: ["wait", "Queued"], in_progress: ["run", "Running"],
};
/** "1m2s" and "36s" in milliseconds; "0" and anything else is no time. */
function goTime(s: string): number | null {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/.exec(s.trim());
  const ms = m ? (Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)) * 1000 : 0;
  return ms || null;
}
const JOB = /^([✓X*-]) (.+?)(?: in ((?:\d+[hms])+))? \(ID \d+\)$/;
const MARKS: Record<string, [CheckState, string]> = { "✓": ["ok", "Passed"], X: ["bad", "Failed"], "-": ["skip", "Skipped"], "*": ["run", "Running"] };
/** The checks a watch printed: `gh pr checks` writes `name\tstate\ttime\turl` lines, `gh run watch` one line per job. It
 *  writes them again at every look, so the last line of a name wins. */
export function parseChecks(out: string): Check[] {
  const found = new Map<string, Check>();
  for (const line of out.split("\n")) {
    const [name, state, time, url] = line.split("\t");
    const s = state === undefined ? undefined : STATES[state.trim().toLowerCase()];
    if (name?.trim() && s && time !== undefined) {
      found.set(name.trim(), { name: name.trim(), state: s[0], label: s[1], ms: goTime(time), ...(/^https?:\/\//.test(url ?? "") ? { url: url!.trim() } : {}) });
      continue;
    }
    const j = JOB.exec(line.trimEnd());
    if (j) found.set(j[2]!, { name: j[2]!, state: MARKS[j[1]!]![0], label: MARKS[j[1]!]![1], ms: goTime(j[3] ?? "") });
  }
  return [...found.values()];
}

/** The background job a call became, from what Claude Code answered, under the id the feed's `job` events use. */
export function jobId(out: string | undefined): string | null {
  const m = /^Command running in background with ID: ([\w-]+)\./.exec(out ?? "");
  return m ? `bg:${m[1]}` : null;
}
/** Does this call get the box? A call that ended and printed nothing known does not. */
export function isWait(i: ToolItem): boolean {
  if (i.kind !== "step" || i.tool !== "command" || !waitCall(i.inp)) return false;
  return i.status === "running" || !!jobId(i.out) || (!i.out?.includes("<persisted-output>") && parseChecks(i.out ?? "").length > 0);
}

export type Phase = "waiting" | "failed" | "passed" | "gaveup";
export interface WaitView {
  call: WaitCall; phase: Phase; checks: Check[];
  /** how long it waited, in milliseconds; null: not known */ ms: number | null; /** when it began to wait */ from: number;
  /** the whole output as far as the page has it */ raw: string;
}
const ORDER: CheckState[] = ["bad", "ok", "skip", "run", "wait"];
/** What the box shows, or null when the call should read as any other: its job is not loaded, or it ended and printed no
 *  checks, or it failed with every check fine (something else in it did). */
export function waitView(i: ToolItem, job: ShellJob | undefined, now: number): WaitView | null {
  const call = isWait(i) ? waitCall(i.inp) : null;
  if (!call) return null;
  const bg = jobId(i.out) !== null;
  if (bg && !job) return null;
  const raw = bg ? logLines(job!).map((l) => l.text).join("\n") : outputOf(i);
  const running = bg ? job!.state === "running" : i.status === "running";
  const checks = parseChecks(raw);
  const bad = checks.some((c) => c.state === "bad"), open = checks.some((c) => c.state === "run" || c.state === "wait");
  const errored = bg ? job!.state !== "done" : i.status === "error";
  if (!running && (!checks.length || (errored && !bad && !open))) return null;
  const phase: Phase = running ? "waiting" : bad ? "failed" : open ? "gaveup" : "passed";
  const from = bg ? job!.startedAt : i.ts;
  const end = running ? now : bg ? job!.endedAt : i.ms != null ? i.ts + i.ms : null;
  return { call, phase, checks, raw, from, ms: end === null ? null : Math.max(0, end - from) };
}

/** The failed checks first, the rest as gh listed them. */
export const rowsFirstBad = (checks: Check[]): Check[] => [...checks.filter((c) => c.state === "bad"), ...checks.filter((c) => c.state !== "bad")];
/** The bar: one part per state that has checks, as wide as their number. */
export function segments(checks: Check[]): { state: CheckState; n: number }[] {
  return ORDER.map((state) => ({ state, n: checks.filter((c) => c.state === state).length })).filter((s) => s.n);
}
/** The counts of the folded line. */
export function tallies(checks: Check[]): { tone: "g" | "s" | "r"; text: string }[] {
  const n = (...s: CheckState[]) => checks.filter((c) => s.includes(c.state)).length;
  return [
    { tone: "g" as const, n: n("ok"), word: "passed" }, { tone: "s" as const, n: n("skip"), word: "skipped" }, { tone: "r" as const, n: n("run", "wait"), word: "still running" },
  ].filter((t) => t.n).map((t) => ({ tone: t.tone, text: `${t.n} ${t.word}` }));
}
/** What it waits on, before the pull request's chip: "Checks on", or the run. */
export const subject = (c: WaitCall): string => (c.kind === "run" ? (c.run ? `Run ${c.run}` : "Workflow run") : "Checks");
/** The line under the header. `looked`: when new output last came in, if the page saw it come. */
export function subline(v: WaitView, now: number, looked: number | null): string {
  if (v.phase === "waiting") return `Checks every ${v.call.every} s` + (looked === null ? "" : ` · last checked ${Math.max(0, Math.round((now - looked) / 1000))} s ago`);
  const after = v.ms === null ? "" : ` after ${duration(v.ms)}`;
  const bad = v.checks.find((c) => c.state === "bad");
  if (bad) return `${bad.name} ${bad.label.toLowerCase()}${after}`;
  const left = v.checks.filter((c) => c.state === "run" || c.state === "wait").length;
  return left ? `Stopped${after}, ${left} still running` : `All checks finished${after}`;
}
