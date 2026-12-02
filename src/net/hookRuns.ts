// One hook run as the chat and the map show it: the hook's name, how long it usually takes, and what a finished run said.
// Finished runs come from Claude Code's transcript (an attachment line per hook that printed something, and the error of a
// refused call); running ones from the plugin's open spans (activity.ts). Usual times are kept per hook name in
// $AGENTNET_HOME/data/hook-times.json.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir } from "../core/config";
import { catalog, externalHooks, listHooks, scriptOf } from "./hooks";

export type HookState = "ok" | "blocked" | "error" | "cancelled";
/** A finished hook of one tool call. */
export interface HookRow { id: string; event: string; name: string; state: HookState; tool?: string; command?: string; said?: string; ms?: number; usualMs?: number; exit?: number }
/** A hook that said no: shown as its own card. */
export interface HookBlock { name: string; event: string; reason: string; tool?: string }

// ---------- names ----------
interface Named { command: string; name: string; avgMs?: number | null }
let known: { at: number; list: Named[] } | null = null;
const KNOWN_MS = 30_000;
const fileName = (command: string) => scriptOf(command).split("/").pop()!.replace(/["']/g, "");
function configured(): Named[] {
  if (known && Date.now() - known.at < KNOWN_MS) return known.list;
  const list: Named[] = [];
  try { list.push(...listHooks()); } catch { /* no settings: names come from the command */ }
  try { for (const h of externalHooks()?.hooks ?? []) list.push({ command: h.command, name: catalog().find((k) => k.match.test(h.command))?.name ?? fileName(h.command) }); } catch { /* no user file */ }
  known = { at: Date.now(), list };
  return list;
}
/** The hook's name for its command: the configured or catalogue name, else its script's file name. */
export function nameOf(command: string): string {
  const hit = configured().find((h) => h.command === command)?.name ?? catalog().find((k) => k.match.test(command))?.name;
  if (hit) return hit;
  const f = fileName(command);
  return /[;|<>\n$(]/.test(f) || f.length > 48 || !f ? "Custom hook" : f;
}

// ---------- usual times ----------
const SAMPLES = 20, SEEN = 60;
interface Times { ms: number[]; seen: string[]; runs?: number; fails?: number; last?: number }
const FILE = () => join(dir("data"), "hook-times.json");
let times: { file: string; map: Map<string, Times> } | null = null, saving = false;
function store(): Map<string, Times> {
  const file = FILE();
  if (times?.file === file) return times.map;
  let raw: Record<string, Times> = {};
  try { raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, Times>; } catch { /* none yet */ }
  times = { file, map: new Map(Object.entries(raw).filter(([, t]) => Array.isArray(t?.ms) && Array.isArray(t?.seen))) };
  return times.map;
}
function save() {
  if (saving) return;
  saving = true;
  setTimeout(() => {
    saving = false;
    if (!times) return;
    try { mkdirSync(join(times.file, ".."), { recursive: true }); writeFileSync(times.file + ".tmp", JSON.stringify(Object.fromEntries(times.map))); renameSync(times.file + ".tmp", times.file); } catch { /* the next run saves it */ }
  }, 1000).unref?.();
}
/** One finished run. `id` names it, so a transcript read twice counts once. */
export function noteRun(name: string, ms: number, id: string, state: HookState = "ok") {
  if (!name || !Number.isFinite(ms) || ms < 0) return;
  const m = store(), t = m.get(name) ?? { ms: [], seen: [] };
  if (t.seen.includes(id)) return;
  t.runs = (t.runs ?? t.ms.length) + 1; if (state === "error" || state === "blocked") t.fails = (t.fails ?? 0) + 1; t.last = Date.now();
  t.ms = [...t.ms, Math.round(ms)].slice(-SAMPLES);
  t.seen = [...t.seen, id].slice(-SEEN);
  m.set(name, t); save();
}
/** What the sessions' own records say about a hook: runs seen, failures, mean and slowest-5% time, the last run. For a hook that keeps no log file. */
export function seenOf(name: string): { runs: number; failures: number; avgMs: number; p95Ms: number; lastAt: number | null } | null {
  const t = store().get(name);
  if (!t?.ms.length) return null;
  const s = [...t.ms].sort((a, b) => a - b);
  return { runs: t.runs ?? t.ms.length, failures: t.fails ?? 0, avgMs: Math.round(t.ms.reduce((a, b) => a + b, 0) / t.ms.length), p95Ms: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]!, lastAt: t.last ?? null };
}
/** The middle of the last runs, else the average the hook's own log gives; undefined when never seen. */
export function usualOf(name: string): number | undefined {
  const s = [...(store().get(name)?.ms ?? [])].sort((a, b) => a - b);
  if (s.length) return s[Math.floor(s.length / 2)];
  return configured().find((h) => h.name === name && h.avgMs != null)?.avgMs ?? undefined;
}

// ---------- the transcript ----------
const obj = (v: unknown): Record<string, any> => (v && typeof v === "object" ? (v as Record<string, any>) : {});
const jsonOf = (s: string) => { try { return obj(JSON.parse(s)); } catch { return {}; } };
/** What the hook told the session: its refusal, its note or its message; else what it printed. */
function saidOf(a: Record<string, any>): { said: string; blocked: boolean } {
  const out = String(a.stdout ?? "").trim(), j = out.startsWith("{") ? jsonOf(out) : {}, h = obj(j.hookSpecificOutput);
  const no = h.permissionDecision === "deny" || j.decision === "block" || j.continue === false;
  const text = (no ? h.permissionDecisionReason ?? j.reason ?? j.stopReason : undefined) ?? h.additionalContext ?? j.systemMessage ?? h.permissionDecisionReason;
  const content = Array.isArray(a.content) ? a.content.join("\n") : String(a.content ?? "");
  return { said: String(text ?? (content || (out.startsWith("{") ? "" : out) || String(a.stderr ?? ""))).trim(), blocked: no };
}
const ROWS: Record<string, HookState> = { hook_success: "ok", hook_blocking_error: "blocked", hook_non_blocking_error: "error", hook_error_during_execution: "error", hook_cancelled: "cancelled" };
/** A transcript attachment as a hook run, with the tool call it belongs to. null: not a hook run. Text is not redacted here. */
export function hookRecord(a: Record<string, any>, uuid: string): { row: HookRow; use: string } | null {
  const state = ROWS[String(a.type)];
  if (!state) return null;
  const event = String(a.hookEvent ?? ""), command = String(a.command ?? a.blockingError?.command ?? "");
  const { said, blocked } = state === "blocked" ? { said: String(a.blockingError?.blockingError ?? ""), blocked: true } : saidOf(a);
  const name = command ? nameOf(command) : String(a.hookName ?? event) || "A hook";
  const ms = typeof a.durationMs === "number" ? a.durationMs : undefined;
  const usualMs = usualOf(name); // before this run counts: "usually" is what came before it
  if (command && ms !== undefined) noteRun(name, ms, uuid, blocked ? "blocked" : state);
  return { use: String(a.toolUseID ?? ""), row: { id: uuid, event, name, state: blocked ? "blocked" : state, ...(command ? { command } : {}), ...(said ? { said } : {}), ...(ms !== undefined ? { ms } : {}), ...(usualMs !== undefined ? { usualMs } : {}), ...(typeof a.exitCode === "number" ? { exit: a.exitCode } : state === "blocked" ? { exit: 2 } : {}) } };
}
/** The durations of a turn's Stop hooks (`system` / `stop_hook_summary`). */
export function stopSummary(infos: unknown, uuid: string) {
  if (Array.isArray(infos)) infos.forEach((h, i) => { if (typeof h?.command === "string" && typeof h.durationMs === "number") noteRun(nameOf(h.command), h.durationMs, `${uuid}:${i}`); });
}
const DENY = /^(?:Error: )?(PreToolUse|PermissionRequest):\S+ hook error: \[([^\n]*?)\]: ([\s\S]+)$/;
/** The error text of a call that a command hook refused (exit 2): who refused, and why. */
export function denyOf(text: string): { event: string; command: string; reason: string } | null {
  const m = DENY.exec(text.trim());
  return m ? { event: m[1]!, command: m[2]!, reason: m[3]!.trim() } : null;
}
