// Running hooks as the chat and the map say them. Pure. Violet means a hook runs, not the agent; amber: slower than
// usual; red: over ten times its usual time.
import type { HookBlock, HookRow } from "../../chatFeed";
import { duration, type ToolItem } from "./toolText";

/** The hooks that run now: their names (the usually slowest first), that one's usual time, the event and the tool around it. */
export interface HookLive { event: string; names: string[]; usualMs?: number; tool?: string; /** the call it runs around (tool_use_id) */ use?: string }
/** Where a running hook stands in the opened run box: beside the call it runs around (before it for a Pre hook), else under the last row. */
export function hookSlot(ids: readonly string[], hook: HookLive | null | undefined): { id: string; before: boolean } | null {
  if (!hook) return null;
  if (hook.use && ids.includes(hook.use)) return { id: hook.use, before: hook.event === "PreToolUse" || hook.event === "PermissionRequest" };
  const last = ids.at(-1);
  return last === undefined ? null : { id: last, before: false };
}
/** A hook shorter than this is never shown. */
export const SHOW_MS = 300;
/** A hook that usually takes a few ms is not slow a few ms later. */
const FLOOR_MS = 1000;
export type Pace = "ok" | "slow" | "stuck";
export function pace(ms: number, usualMs?: number): Pace {
  if (usualMs === undefined) return "ok";
  const u = Math.max(FLOOR_MS, usualMs);
  return ms > 10 * u ? "stuck" : ms > u ? "slow" : "ok";
}
/** How far into its usual time a run is, 0 to 1. */
export const share = (ms: number, usualMs: number): number => Math.min(1, Math.max(0, ms / Math.max(FLOOR_MS, usualMs)));
export function hookNames(names: readonly string[]): string {
  if (names.length < 2) return names[0] ?? "A hook";
  return `${names[0]} and ${names[1]}${names.length > 2 ? ` +${names.length - 2}` : ""}`;
}
/** The short form of the same: "Prompt triage +5". */
export function hookShort(names: readonly string[]): string {
  return `${names[0] ?? "A hook"}${names.length > 1 ? ` +${names.length - 1}` : ""}`;
}
/** The list where it fits `room` characters, else the short form. */
export const fitNames = (list: string, short: string, room: number): string => (list.length <= room ? list : short);
/** Characters a hook line holds at its narrow width: the map card and the chat's working line. */
export const LINE_ROOM = 36;
/** The one name a line says for its hooks: the list where it fits, else the short form. */
export const lineNames = (names: readonly string[]): string => fitNames(hookNames(names), hookShort(names), LINE_ROOM);
export const aroundTool = (event: string): boolean => event === "PreToolUse" || event === "PostToolUse" || event === "PostToolUseFailure" || event === "PermissionRequest";
const WHEN: Record<string, string> = {
  SessionStart: "at session start", UserPromptSubmit: "before your message", Stop: "after the reply", SubagentStop: "after a subagent", PreCompact: "before compaction",
};
/** When a hook of this event runs: "before your message", "after Bash". */
export function hookWhen(event: string, tool?: string): string {
  if (aroundTool(event)) return `${event.startsWith("Post") ? "after" : "before"} ${tool ? (tool.startsWith("mcp__") ? tool.split("__").at(-1)! : tool) : "a tool"}`;
  return WHEN[event] ?? event;
}
/** A finished run's time: "40 ms", "1.2 s", "34 s". */
export const tookText = (ms: number): string => (ms < 1000 ? `${Math.round(ms)} ms` : ms < 10_000 ? `${Math.round(ms / 100) / 10} s` : `${Math.round(ms / 1000)} s`);
/** A running hook's whole seconds. */
export const runText = (ms: number): string => { const s = Math.max(0, Math.floor(ms / 1000)); return s < 60 ? `${s} s` : duration(s * 1000); };
const STOPPED: Record<string, string> = { Task: "a spawn", Agent: "a spawn", Bash: "a command", Edit: "an edit", MultiEdit: "an edit", Write: "an edit" };
/** The card of a hook that said no: "Usage guard stopped a spawn". */
export function blockTitle(b: HookBlock): string {
  const what = aroundTool(b.event) ? (b.tool ? STOPPED[b.tool] ?? "a call" : "a call") : b.event === "UserPromptSubmit" ? "your message" : b.event === "Stop" || b.event === "SubagentStop" ? "the finish" : "a step";
  return `${b.name} stopped ${what}`;
}

/** What the server says about an agent's hooks for its map card: one runs, or one said no. */
export interface MapHook { live?: HookLive & { since: number; /** a taken prompt: said at once */ turn?: true }; block?: { name: string; reason: string; since: number } }
export type CardTone = "hook" | "slow" | "bad" | "dim";
export interface HookCard {
  /** the card's state word and its tone */ word: string; tone: CardTone; /** a red ring around the card */ alert: boolean;
  /** the action line, and its tone */ line: string; lineTone: CardTone; time?: string; /** a tool hook: the chip beside the line */ chip?: { name: string; short: string; all: string; time: string; tone: CardTone };
  /** a hook line: its short form where the line does not fit, and every name for the tooltip */ short?: string; all?: string;
  /** the bar at the card's foot, 0 to 1 */ bar?: number;
}
/** The card of an agent whose hook runs or has said no; null: the card stays as it is. */
export function hookCard(h: MapHook | undefined, now: number): HookCard | null {
  const live = h?.live;
  if (live && (live.turn || now - live.since >= SHOW_MS)) {
    const ms = Math.max(0, now - live.since), p = pace(ms, live.usualMs), tone: CardTone = p === "ok" ? "hook" : p === "slow" ? "slow" : "bad";
    const name = hookNames(live.names), short = hookShort(live.names), all = live.names.join(", "), after = live.event === "Stop";
    const word = p === "stuck" ? "Hook may be stuck" : p === "slow" ? "Hook is slow" : after ? "Finishing" : "Waiting on a hook";
    const time = p === "ok" ? runText(ms) : `${runText(ms)}, usually ${tookText(live.usualMs!)}`;
    const bar = live.usualMs === undefined ? undefined : share(ms, live.usualMs);
    const base = { word, tone: after && p === "ok" ? "dim" as const : tone, alert: p === "stuck", bar };
    if (aroundTool(live.event) && live.tool) return { ...base, line: `Running ${live.tool.startsWith("mcp__") ? live.tool.split("__").at(-1) : live.tool}`, lineTone: "dim", chip: { name, short, all, time: runText(ms), tone } };
    return { ...base, line: name, short, all, lineTone: after && p === "ok" ? "dim" : tone, time };
  }
  const no = h?.block;
  if (!no) return null;
  const why = no.reason.split("\n")[0] ?? "";
  return { word: "Blocked by a hook", tone: "bad", alert: false, line: why ? `${no.name}: ${why}` : no.name, lineTone: "bad", bar: 1 };
}

// ---------- the run box: hooks between calls fold into one row ----------
/** What the run box lists, in order: a call, a finished hook, or the hook that runs now (its `since` is when it started). */
export type BoxEntry =
  | { kind: "call"; key: string; item: ToolItem }
  | { kind: "hook"; key: string; hook: HookRow }
  | { kind: "live"; key: string; live: { key: string; since: number; hook: HookLive } };
/** The entries of a run box: a call's Pre hooks above it, its Post hooks under it, the running hook where `hookSlot` puts it. */
export function boxEntries(items: readonly ToolItem[], live: { key: string; since: number; hook: HookLive } | null | undefined): BoxEntry[] {
  const slot = hookSlot(items.map((i) => i.id), live?.hook);
  const hooks = (i: ToolItem, before: boolean): BoxEntry[] =>
    (i.hooks ?? []).filter((h) => (h.event === "PreToolUse" || h.event === "PermissionRequest") === before).map((hook) => ({ kind: "hook", key: hook.id, hook }));
  const runs = (i: ToolItem, before: boolean): BoxEntry[] => (live && slot?.id === i.id && slot.before === before ? [{ kind: "live", key: `live:${live.key}`, live }] : []);
  return items.flatMap((item) => [...hooks(item, true), ...runs(item, true), { kind: "call", key: item.id, item } as BoxEntry, ...hooks(item, false), ...runs(item, false)]);
}
/** A folded run of hooks: what its one row says. `held`: a hook in it said no or failed, so the group never hides it. */
export interface HookGroup { kind: "group"; key: string; entries: Extract<BoxEntry, { kind: "hook" | "live" }>[]; count: number; ms: number; slowest: string; running: string | null; held: boolean }
export type BoxSlot = Extract<BoxEntry, { kind: "call" }> | HookGroup;
/** Two or more hooks in a row with no call between them become one group; a lone hook, or a call, stays as it is. */
export function foldHooks(entries: readonly BoxEntry[]): (BoxSlot | Extract<BoxEntry, { kind: "hook" | "live" }>)[] {
  const out: (BoxSlot | Extract<BoxEntry, { kind: "hook" | "live" }>)[] = [];
  let run: Extract<BoxEntry, { kind: "hook" | "live" }>[] = [];
  const flush = () => {
    if (run.length < 2) out.push(...run);
    else {
      const done = run.flatMap((e) => (e.kind === "hook" ? [e.hook] : []));
      const live = run.find((e) => e.kind === "live");
      const top = done.reduce<HookRow | null>((a, h) => (!a || (h.ms ?? 0) > (a.ms ?? 0) ? h : a), null);
      out.push({ kind: "group", key: `g:${run[0]!.key}`, entries: run, count: run.length, ms: done.reduce((n, h) => n + (h.ms ?? 0), 0),
        slowest: top?.name ?? "", running: live?.kind === "live" ? hookNames(live.live.hook.names) : null, held: done.some((h) => h.state === "blocked" || h.state === "error") });
    }
    run = [];
  };
  for (const e of entries) { if (e.kind === "call") { flush(); out.push(e); } else run.push(e); }
  flush();
  return out;
}
/** The words of a folded row: "3 hooks, slowest guard-bash.py", or "3 hooks, running guard-bash.py". */
export function groupLine(g: HookGroup): string {
  const n = `${g.count} hooks`;
  return g.running ? `${n}, running ${g.running}` : g.slowest ? `${n}, slowest ${g.slowest}` : n;
}
