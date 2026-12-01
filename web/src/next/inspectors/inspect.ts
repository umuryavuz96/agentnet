// What the inspectors list and say (agentnet-mac Screens/Inspectors): an agent's messages, the words of an MCP server
// row, and which moves a team task still takes. Pure, so it is unit tested.
import type { Msg, TeamTask } from "../../net";

/** The last `limit` messages to or from one agent, newest last. */
export function agentMessages(messages: Msg[], name: string, limit = 30): Msg[] {
  return messages.filter((m) => m.from === name || m.to === name).sort((a, b) => a.at - b.at || (a.id ?? 0) - (b.id ?? 0)).slice(-limit);
}
export const peerText = (m: Pick<Msg, "from" | "to">, name: string) => (m.from === name ? `to ${m.to}` : `from ${m.from}`);

export interface McpRow { name: string; status: string; on: boolean; tools?: number; pending?: boolean }
export interface McpView { capable: boolean; at: number | null; servers: McpRow[] }
/** Connected servers first, then the rest, each by name: a switch never moves a row. */
export function mcpSorted(servers: McpRow[]): McpRow[] {
  return [...servers].sort((a, b) => Number(b.status === "connected") - Number(a.status === "connected") || a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}
const MCP_WORD: Record<string, string> = { connected: "Connected", failed: "Failed to connect", auth: "Needs sign-in", disabled: "Disabled in settings", unapproved: "Not approved", policy: "Blocked by policy" };
/** "Connected · 4 tools", "Off for this session · Needs sign-in", "Switching on…". */
export function mcpLine(s: McpRow): string {
  if (s.pending) return s.on ? "Switching on…" : "Switching off…";
  const word = MCP_WORD[s.status] ?? "Status unknown";
  const tools = s.tools ? `${s.tools} tool${s.tools === 1 ? "" : "s"}` : null;
  return [s.on ? word : "Off for this session", s.on || s.status === "connected" ? tools : word].filter(Boolean).join(" · ");
}
export const mcpTone = (s: McpRow) => (!s.on || s.pending ? "muted" : s.status === "failed" ? "bad" : s.status === "auth" ? "pend" : "muted");

export type TaskOp = "claim" | "start" | "done";
export const TASK_OPS: Record<TaskOp, string> = { claim: "Claim", start: "Start", done: "Done" };
/** The moves a board task still takes (TeamInspector.swift): start and done until it is done, claim while nobody owns
 *  it, so a click here never takes a task from its owner. */
export function taskOps(t: Pick<TeamTask, "status" | "owner">): TaskOp[] {
  if (t.status === "done") return [];
  return t.owner ? ["start", "done"] : ["claim", "start", "done"];
}
export const taskWord = (s: TeamTask["status"]) => (s === "done" ? "Done" : s === "in_progress" ? "In progress" : "Not started");

/** Members of a team, the lead first, then by name. */
export const peopleOrder = (members: string[], lead: string | null) => [...members].sort((a, b) => Number(b === lead) - Number(a === lead) || a.localeCompare(b));
