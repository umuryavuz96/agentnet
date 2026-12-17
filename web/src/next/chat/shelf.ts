// What lies on the shelf over the composer, as pure rules (agentnet-mac Sources/Chat/Shelf.swift): the permission
// prompts, the open asks, the sign-ins the agent needs, then the background work that runs (and shell jobs that ended since the owner spoke), then the plan's progress. Also how deep each sheet of the stack sits.
import type { BgRow, Check, Job, Step } from "../../net";
import { activeStep, planSteps, displayStep } from "../../plan";
import { needKey, type Need } from "../../needs";
import { shelfRows, type ShellJob } from "./tail";

export type JobState = "working" | "waiting" | "idle" | "done" | "stopped";
export interface JobPin {
  state: JobState;
  /** the line's words: the step in work, "Done", or "Step 3 stopped: why" */
  title: string;
  /** the number in the ring and in "N of M" */
  number: number;
  total: number;
  /** 0..1, how far the fill reaches */
  fill: number;
  openedAt: number | null;
  endedAt: number | null;
  steps: Step[];
}

/** The plan's pin, or null: no plan, a plain old task list, or a closed job the owner has spoken after. */
export function jobPin(job: Job | null, asks: number, working: boolean, ownerAt: number | null): JobPin | null {
  if (!job || job.legacy) return null;
  const steps = planSteps(job).all.filter((s) => s.status !== "dropped" || (job.closedAt != null && s.unfinished === true));
  if (!steps.length) return null;
  let state: JobState;
  if (job.outcome === "done") state = "done";
  else if (job.outcome === "blocked" || job.outcome === "failed") state = "stopped";
  else if (job.outcome == null && job.closedAt == null) state = asks > 0 ? "waiting" : working ? "working" : "idle";
  else return null;
  if (job.closedAt != null && ownerAt != null && ownerAt > job.closedAt) return null;
  const active = activeStep(job);
  const done = steps.filter((s) => s.status === "done").length;
  const stoppedAt = state === "stopped" ? steps.find((s) => s.unfinished && s.activatedAt != null) : undefined;
  const cur = stoppedAt ?? active ?? steps.find((s) => s.status !== "done") ?? steps[steps.length - 1]!;
  const at = steps.indexOf(cur);
  const number = state === "done" ? steps.length : at + 1;
  const title = state === "done" ? "Done" : state === "stopped" ? `Step ${at + 1} stopped: ${cur.reason || displayStep(cur)}` : displayStep(cur);
  return {
    state, title, number, total: steps.length,
    fill: state === "done" ? 1 : Math.min(1, (done + (active || state === "stopped" ? 0.5 : 0)) / steps.length),
    openedAt: job.openedAt ?? steps.find((s) => s.activatedAt != null)?.activatedAt ?? null,
    endedAt: job.closedAt,
    steps,
  };
}

/** A permission prompt of the session, as the server sends it (src/net/permits.ts). */
/** One field of a connector's question (src/net/permits.ts FormField). */
export interface FormField { key: string; label: string; type: "text" | "number" | "boolean" | "choice"; required: boolean; choices?: { value: string; label: string }[]; hint?: string; initial?: string | number | boolean }
export interface Permit { /** a connector's own question: its fields, or the page to open */ form?: { server: string; fields: FormField[]; url?: string }; id: string; tool: string; title: string; detail: string; clipped: boolean; reason?: string; options: { id: string; label: string }[]; terminal?: true; pane?: true; nopane?: true; /** the agent has not connected: its CLI asks a question of its own at start */ start?: true; ask?: string; since: number }

/** A terminal prompt whose choices are not read: it holds no answer but a No. The card says so and opens the terminal. */
export const choicesUnread = (p: Pick<Permit, "terminal" | "options">): boolean => !!p.terminal && p.options.every((o) => /^no\b/i.test(o.label));

export type Pin =
  | { key: string; kind: "permit"; permit: Permit }
  | { key: string; kind: "ask"; ask: Check }
  | { key: string; kind: "need"; need: Need }
  | { key: string; kind: "run"; row: BgRow; /** a shell job's output and state, from the feed */ job?: ShellJob }
  | { key: string; kind: "job"; job: JobPin };

/** What the feed adds about background shells: their output, and when the owner last spoke (undefined: not loaded). */
export interface Shells { jobs: ReadonlyMap<string, ShellJob>; ownerAt: number | null | undefined }
const NO_SHELLS: Shells = { jobs: new Map(), ownerAt: undefined };

/** The pins from the top of the shelf down: permission prompts (oldest first, the order the terminal asks them), asks (newest first), sign-ins it needs, background work (newest first, see shelfRows), the plan. */
export function shelfPins(agent: string, checks: readonly Check[], bg: readonly BgRow[], job: JobPin | null, shells: Shells = NO_SHELLS, permits: readonly Permit[] = [], needs: readonly Need[] = []): Pin[] {
  const stops: Pin[] = permits.map((permit) => ({ key: `permit:${permit.id}`, kind: "permit", permit }));
  const asks: Pin[] = checks.filter((c) => c.agent === agent && c.state === "pending")
    .sort((a, b) => b.createdAt - a.createdAt || b.id - a.id).map((ask) => ({ key: `ask:${ask.id}`, kind: "ask", ask }));
  const signs: Pin[] = needs.map((need) => ({ key: `need:${needKey(need)}`, kind: "need", need }));
  const runs: Pin[] = shelfRows(bg, shells.jobs, shells.ownerAt)
    .map((row) => { const j = shells.jobs.get(row.id); return { key: `run:${row.id}`, kind: "run", row, ...(j ? { job: j } : {}) }; });
  return [...stops, ...asks, ...signs, ...runs, ...(job ? [{ key: "job", kind: "job" as const, job }] : [])];
}

export const MAX_PINS = 3;
/** With more than MAX_PINS pins, the running ones beyond the room left by asks and the plan fold into one line. */
export function foldPins(pins: Pin[], all: boolean): { shown: Pin[]; more: Pin[] } {
  if (all || pins.length <= MAX_PINS) return { shown: pins, more: [] };
  const room = Math.max(0, MAX_PINS - pins.filter((p) => p.kind !== "run").length);
  let used = 0;
  const shown: Pin[] = [], more: Pin[] = [];
  for (const p of pins) (p.kind !== "run" || used++ < room ? shown : more).push(p);
  return { shown, more };
}
/** "2 more pins · build, tests" */
export const moreLine = (more: Pin[]): string =>
  `${more.length} more ${more.length === 1 ? "pin" : "pins"} · ${more.map((p) => (p.kind === "run" ? p.row.label : "")).filter(Boolean).join(", ")}`;

export interface Depth { /** pixels in from each side */ inset: number; /** share of black laid over the sheet */ darken: number; /** the sheet's place in the stack, front highest */ z: number }
export const SHEET = { inset: 5, tuck: 20, darken: 0.14 } as const;
/** Sheet i of n from the top: the top one is the narrowest, the one on the composer is full width and bright.
 *  An open shelf shows every sheet full width. Darkening grows towards the front's far side. */
export function depth(i: number, n: number, open: boolean): Depth {
  return { inset: open ? 0 : (n - 1 - i) * SHEET.inset, darken: i * SHEET.darken, z: i + 1 };
}
