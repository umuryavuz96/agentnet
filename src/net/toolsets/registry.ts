// Built-in tool sets (docs/research/agentnet-builtin-toolsets.md, AGENT-1193). One entry per set: its tools and who is offered them,
// both read from the agent id at each call. hello and /poll carry the sets (routes.ts); the plugin registers each tool as
// mcp__agentnet__<name> and sends each call to POST /toolsets/call. Nothing here branches on a set's name.
// The switch: `builtin_toolsets` in base/setup.json, per set. A list of set names turns those on; `true` turns all on; `false` or `[]` turns
// all off. Absent: the sets in DEFAULT_ON (the browser). A set that is off is not offered and every call of it is refused.
import { readFileSync } from "node:fs";
import { ALL_CAPABILITIES } from "../../core/capabilities";
import { baseFile } from "../agentEnv";

type Json = Record<string, unknown>;
/** One tool as the model sees it. */
export interface ToolDef { name: string; description: string; inputSchema: Json; readOnly?: boolean; deferred?: boolean }
/** One block of an answer, MCP style: text, or a base64 image. */
export type Block = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export interface ToolAnswer { content: Block[]; isError?: boolean }
/** The agent a call comes from: its row id and name. */
export interface Caller { id: string; name: string; /** the bearer token of this call: a child of a set connects with it */ token?: string }
export interface Toolset {
  name: string;
  /** Whether this agent gets the set now (its setup, read at the call). */
  offered(agent: Caller): boolean;
  /** The tools this agent gets from the set (called only when offered). */
  tools(agent: Caller): ToolDef[];
  call(agent: Caller, tool: string, args: Json): Promise<ToolAnswer>;
  /** Every tool name the set can ever have: a call of one that the agent does not have now is "no longer in your setup". */
  names?: readonly string[];
  /** The agent's sets changed: free what it holds and no longer has (a child process). */
  release?(agentId: string): void | Promise<void>;
}
export interface ToolsetView { name: string; tools: ToolDef[] }

/** The agentnet tools of the plugin: a set never takes one of these names. */
const TAKEN = new Set(ALL_CAPABILITIES.map((c) => c.id));
const SETS: Toolset[] = [];

/** Adds a set. Throws for a name that an agentnet tool or another set already has. */
export function addToolset(set: Toolset): void {
  if (SETS.some((s) => s.name === set.name)) throw new Error(`a tool set ${set.name} exists`);
  const clash = (set.names ?? []).find((n) => TAKEN.has(n));
  if (clash) throw new Error(`the set ${set.name} names the agentnet tool ${clash}`);
  SETS.push(set);
}
/** Tests: take a set away again. */
export const removeToolset = (name: string) => { const i = SETS.findIndex((s) => s.name === name); if (i >= 0) SETS.splice(i, 1); };

/** The sets on when base/setup.json says nothing. */
export const DEFAULT_ON: readonly string[] = ["browser"];
/** The setting, read at each call: a change of base/setup.json counts at once. true = every set; a list = those sets. */
function setting(): true | readonly string[] {
  let v: unknown; try { v = (JSON.parse(readFileSync(baseFile(), "utf8")) as Json)?.builtin_toolsets; } catch { return []; }
  if (v === true) return true;
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
  return v === undefined ? DEFAULT_ON : [];
}
/** Whether one set is on now. */
export function setOn(name: string): boolean { const s = setting(); return s === true || s.includes(name); }
/** Whether any set is on now. */
export function toolsetsOn(): boolean { const s = setting(); return s === true || s.length > 0; }
/** The sets of this agent now, with their tools. A tool whose name an agentnet tool has is left out. Empty with the switch off. */
export function toolsetsOf(agent: Caller): ToolsetView[] {
  if (!toolsetsOn()) return [];
  const out: ToolsetView[] = [];
  for (const s of SETS) {
    let tools: ToolDef[] = [];
    if (!setOn(s.name)) continue;
    try { if (s.offered(agent)) tools = s.tools(agent).filter((t) => !TAKEN.has(t.name)); } catch { tools = []; }
    if (tools.length) out.push({ name: s.name, tools });
  }
  return out;
}
export class ToolsetError extends Error { constructor(message: string, readonly status: 403 | 404) { super(message); } }
/** One call. The set and the grant are read again now: a tool that the setup no longer gives is refused in plain words. */
export async function callTool(agent: Caller, tool: string, args: Json): Promise<ToolAnswer> {
  if (!toolsetsOn()) throw new ToolsetError("built-in tool sets are off on this service", 404);
  for (const s of SETS) {
    let has = false;
    if (!setOn(s.name)) { if (s.names?.includes(tool)) throw new ToolsetError(`the ${s.name} tool set is off on this service`, 404); continue; }
    try { has = s.offered(agent) && s.tools(agent).some((t) => t.name === tool); } catch { has = false; }
    if (has) return s.call(agent, tool, args);
  }
  if (SETS.some((s) => s.names?.includes(tool))) throw new ToolsetError(`${tool} is no longer in your setup. Tell your boss if your task needs it.`, 403);
  throw new ToolsetError(`no built-in tool ${tool}`, 404);
}

// ---- a change: the sets of an agent differ from what it got last ----
// The mark (a setup written through agentnet) and the fingerprint (any edit, also by hand) both send the sets on the next poll.
const MARKED = new Set<string>();
const SENT = new Map<string, string>();
export const markToolsets = (agentId: string) => { MARKED.add(agentId); };
/** hello: the agent gets its sets now; remember what it got. */
export function sentToolsets(agentId: string, sets: ToolsetView[]): void { MARKED.delete(agentId); SENT.set(agentId, JSON.stringify(sets)); }
/** poll: the sets when marked or changed since the last send, else null. A change lets every set free what the agent no longer has. */
export function changedToolsets(agent: Caller): ToolsetView[] | null {
  const now = toolsetsOf(agent), key = JSON.stringify(now), was = SENT.get(agent.id);
  if (!MARKED.delete(agent.id) && (was === undefined || was === key)) { if (was === undefined) SENT.set(agent.id, key); return null; }
  SENT.set(agent.id, key);
  void releaseToolsets(agent.id);
  return now;
}
/** Every set lets go of what this agent no longer has. */
export async function releaseToolsets(agentId: string): Promise<void> {
  for (const s of SETS) await Promise.resolve(s.release?.(agentId)).catch(() => {});
}
