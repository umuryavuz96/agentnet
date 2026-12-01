// Running hooks as the chat and the map say them. Pure. Violet means a hook runs, not the agent; amber: slower than
// usual; red: over ten times its usual time.
import type { HookBlock } from "../../chatFeed";
import { duration } from "./toolText";

/** The hooks that run now: their names (the usually slowest first), that one's usual time, the event and the tool around it. */
export interface HookLive { event: string; names: string[]; usualMs?: number; tool?: string }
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
export interface MapHook { live?: HookLive & { since: number }; block?: { name: string; reason: string; since: number } }
export type CardTone = "hook" | "slow" | "bad" | "dim";
export interface HookCard {
  /** the card's state word and its tone */ word: string; tone: CardTone; /** a red ring around the card */ alert: boolean;
  /** the action line, and its tone */ line: string; lineTone: CardTone; time?: string; /** a tool hook: the chip beside the line */ chip?: { name: string; time: string; tone: CardTone };
  /** the bar at the card's foot, 0 to 1 */ bar?: number;
}
/** The card of an agent whose hook runs or has said no; null: the card stays as it is. */
export function hookCard(h: MapHook | undefined, now: number): HookCard | null {
  const live = h?.live;
  if (live && now - live.since >= SHOW_MS) {
    const ms = now - live.since, p = pace(ms, live.usualMs), tone: CardTone = p === "ok" ? "hook" : p === "slow" ? "slow" : "bad";
    const name = hookNames(live.names), after = live.event === "Stop";
    const word = p === "stuck" ? "Hook may be stuck" : p === "slow" ? "Hook is slow" : after ? "Finishing" : "Waiting on a hook";
    const time = p === "ok" ? runText(ms) : `${runText(ms)}, usually ${tookText(live.usualMs!)}`;
    const bar = live.usualMs === undefined ? undefined : share(ms, live.usualMs);
    const base = { word, tone: after && p === "ok" ? "dim" as const : tone, alert: p === "stuck", bar };
    if (aroundTool(live.event) && live.tool) return { ...base, line: `Running ${live.tool.startsWith("mcp__") ? live.tool.split("__").at(-1) : live.tool}`, lineTone: "dim", chip: { name, time: runText(ms), tone } };
    return { ...base, line: name, lineTone: after && p === "ok" ? "dim" : tone, time };
  }
  const no = h?.block;
  if (!no) return null;
  const why = no.reason.split("\n")[0] ?? "";
  return { word: "Blocked by a hook", tone: "bad", alert: false, line: why ? `${no.name}: ${why}` : no.name, lineTone: "bad", bar: 1 };
}
