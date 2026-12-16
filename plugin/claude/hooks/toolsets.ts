// Built-in tool sets (docs/research/agentnet-builtin-toolsets.md): hello and /poll carry `toolsets`, built by the server from the agent id.
// Each tool becomes mcp__agentnet__<name>; a call goes to POST /toolsets/call, where the grant is read again. No set's name appears here.
import type { EngineInterface, ToolSpec } from "claude-code";
import { ALL_CAPABILITIES } from "./shared/capabilities.gen";

type Json = Record<string, unknown>;
export interface SetTool { name: string; description: string; inputSchema?: Json; readOnly?: boolean; deferred?: boolean }
export interface SetView { name: string; tools: SetTool[] }
/** The agentnet tools: a set's tool never takes one of these names. */
const TAKEN = new Set(ALL_CAPABILITIES.map((c) => c.id));
const specOf = (t: SetTool): ToolSpec => ({ name: t.name, description: t.description, inputSchema: t.inputSchema ?? { type: "object" }, isDeferred: t.deferred !== false, ...(t.readOnly ? { isReadOnly: true as const } : {}) });

/** What to register (new or changed) and what to dispose (gone), from what the session has (name -> spec key) and the server's sets. */
export function toolsetPlan(have: ReadonlyMap<string, string>, sets: readonly SetView[]): { add: ToolSpec[]; drop: string[] } {
  const want = new Map<string, ToolSpec>();
  for (const s of sets) for (const t of s.tools ?? []) if (typeof t?.name === "string" && !TAKEN.has(t.name) && !want.has(t.name)) want.set(t.name, specOf(t));
  return { add: [...want.values()].filter((sp) => have.get(sp.name) !== JSON.stringify(sp)), drop: [...have.keys()].filter((n) => !want.has(n)) };
}
/** The server's blocks (MCP style) as API content blocks: text, and base64 images. Other kinds are left out. */
export function apiBlocks(blocks: readonly Json[]): Json[] {
  return blocks.flatMap((b): Json[] => b?.type === "text" && typeof b.text === "string" ? [{ type: "text", text: b.text }]
    : b?.type === "image" && typeof b.data === "string" ? [{ type: "image", source: { type: "base64", media_type: String(b.mimeType ?? "image/png"), data: b.data } }] : []);
}

/** The tools of the sets this session has: name -> spec key and dispose. */
export const HELD = new Map<string, { key: string; dispose: () => Promise<void> }>();
/** Registers what is new or changed and disposes what is gone. A tool shows to the model from the next prompt on (engine docs). */
export async function applyToolsets($: EngineInterface, sets: unknown): Promise<void> {
  if (!Array.isArray(sets)) return;
  const have = new Map([...HELD].map(([n, h]) => [n, h.key]));
  const { add, drop } = toolsetPlan(have, sets as SetView[]);
  for (const n of drop) { const h = HELD.get(n); HELD.delete(n); await h?.dispose().catch(() => {}); }
  for (const sp of add) { const r = await $.tool.register(sp).catch(() => null); if (r) HELD.set(sp.name, { key: JSON.stringify(sp), dispose: r.dispose }); }
}
/** The short name of a held tool, from the full name the model called; null for any other tool. */
export const heldName = (tool: string): string | null => { const n = tool.startsWith("mcp__agentnet__") ? tool.slice(15) : ""; return n && HELD.has(n) ? n : null; };
