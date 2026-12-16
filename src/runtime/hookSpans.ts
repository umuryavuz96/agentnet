// The hooks that ran around a tool call, as the agent's plugin timed them (plugin/claude/hooks/register.ts timed(), posted as spans to
// activity.ts). Claude Code's transcript keeps no line for a PreToolUse or PostToolUse hook that printed nothing, so this is the
// source for the tool call box. A finished span is kept per agent and tool_use_id in $AGENTNET_HOME/data/hook-spans/<agent>.json,
// so the box shows it again after a reload or a restart.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir } from "../core/config";

/** One finished hook span: the hooks of one event that ran around one call, and how long the event's hooks took together. */
export interface SpanRun { id: string; event: string; names: string[]; tool?: string; ms: number }
const KEEP = 400; // calls per agent
interface Mine { file: string; calls: Map<string, SpanRun[]>; rev: number }
const mem = new Map<string, Mine>();
const file = (agent: string) => join(dir("data"), "hook-spans", `${agent.replace(/[^\w.-]/g, "_")}.json`);

function mine(agent: string): Mine {
  const f = file(agent), had = mem.get(agent);
  if (had?.file === f) return had;
  let raw: Record<string, SpanRun[]> = {};
  try { raw = JSON.parse(readFileSync(f, "utf8")) as Record<string, SpanRun[]>; } catch { /* none yet */ }
  const m: Mine = { file: f, calls: new Map(Object.entries(raw).filter(([, v]) => Array.isArray(v))), rev: 0 };
  mem.set(agent, m);
  return m;
}
const saving = new Set<string>();
function save(agent: string, m: Mine) {
  if (saving.has(agent)) return;
  saving.add(agent);
  setTimeout(() => {
    saving.delete(agent);
    try { mkdirSync(join(m.file, ".."), { recursive: true }); writeFileSync(m.file + ".tmp", JSON.stringify(Object.fromEntries(m.calls))); renameSync(m.file + ".tmp", m.file); } catch { /* the next run saves it */ }
  }, 500).unref?.();
}

/** A hook span of `agent` ended around the call `use`. */
export function noteSpanRun(agent: string, use: string, run: SpanRun) {
  const m = mine(agent), list = m.calls.get(use) ?? [];
  if (list.some((r) => r.id === run.id)) return;
  m.calls.delete(use); m.calls.set(use, [...list, run]); // newest last
  while (m.calls.size > KEEP) m.calls.delete(m.calls.keys().next().value!);
  m.rev++; save(agent, m);
}
/** The runs kept for one agent, by tool_use_id, and a number that grows with every new run. */
export function spanRunsOf(agent: string): { calls: ReadonlyMap<string, SpanRun[]>; rev: number } { const m = mine(agent); return { calls: m.calls, rev: m.rev }; }
/** For tests: forget what is in memory (the files stay). */
export function _forget() { mem.clear(); }
