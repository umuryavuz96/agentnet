// Permission prompts of an agent's Claude Code session, shown and answered in the owner's chat. The agent's plugin hooks
// PermissionRequest (Claude Code shows its terminal dialog meanwhile and the first answer wins), posts the ask here and
// long-polls it. Only an answer from the owner's panel route settles it; this module never decides by itself. A terminal
// answer, a stopped turn or a plugin that stops polling takes the ask away. Memory only.
// A `terminal` ask is a notice: Claude Code lets only a person at the terminal allow that prompt, so its one option is No.
import { redactText, stepTitle } from "./feed";

export interface PermitOption { id: "yes" | "always" | "no"; label: string }
/** What the chat shows. `detail` is what the call was given; `clipped` says the chat does not hold all of it. */
export interface Permit { id: string; tool: string; title: string; detail: string; clipped: boolean; reason?: string; options: PermitOption[]; terminal?: true; since: number }
export type Decision = { behavior: "allow"; updatedPermissions?: unknown[] } | { behavior: "deny"; message: string };
interface Held { agent: string; shown: Permit; rules: unknown[]; decision: Decision | null; polled: number; waiting: Set<() => void> }

export const DETAIL_MAX = 4_000;
/** A plugin asks again at once after each wait; one silent this long has ended or lost the call. */
export const SILENT_MS = 15_000;
export const NO_WORDS = "The owner said no to this tool call in the agentnet chat.";
const PER_AGENT = 20;
const held = new Map<string, Held>();
const subs = new Map<string, Set<() => void>>();
const told = (agent: string) => { for (const f of subs.get(agent) ?? []) f(); };
export function onPermits(agent: string, f: () => void): () => void {
  const set = subs.get(agent) ?? subs.set(agent, new Set()).get(agent)!;
  set.add(f);
  return () => { set.delete(f); if (!set.size) subs.delete(agent); };
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
// The owner checks the paths of a call, and the secret filter takes a long path for one token. A path that starts as one
// ("/", "~/", "./") and holds no login, query or "=" is filtered one segment at a time; the rest is filtered whole.
const PATH = /(?<![^\s"'`(=])(?:~|\.{1,2})?\/[^\s"'`<>()?@=:]+/g;
export function safe(text: string): string {
  const kept: string[] = [];
  const out = redactText(text.replace(PATH, (m) => { kept.push(m.split("/").map(redactText).join("/")); return `\u0001${kept.length - 1}\u0001`; }));
  return out.replace(/\u0001(\d+)\u0001/g, (_, i) => kept[Number(i)] ?? "");
}
/** The call's own input in words a person can check: the command, the path with what goes in, else every field. */
function detailOf(tool: string, input: Record<string, unknown>): string {
  if (tool === "Bash") return str(input.command);
  if (tool === "Write") return `${str(input.file_path)}\n${str(input.content)}`;
  if (tool === "Edit") return `${str(input.file_path)}\nold: ${str(input.old_string)}\nnew: ${str(input.new_string)}`;
  return Object.entries(input).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n");
}

const WHERE: Record<string, string> = { session: "for this session", localSettings: "in this project", projectSettings: "in this project, for everyone", userSettings: "in every project" };
/** The suggested permission updates that only add allow rules or folders: the dialog's "Yes, and always allow …". A mode
 *  switch is never offered here. */
export function alwaysOf(suggestions: unknown): { rules: unknown[]; label: string } | null {
  const rules: unknown[] = [], what: string[] = [], where = new Set<string>();
  for (const s of (Array.isArray(suggestions) ? suggestions : []) as Record<string, unknown>[]) {
    if (s?.type === "addDirectories" && Array.isArray(s.directories) && s.directories.length) what.push(`access to ${s.directories.map(str).join(", ")}`);
    else if (s?.type === "addRules" && s.behavior === "allow" && Array.isArray(s.rules) && s.rules.length) what.push((s.rules as Record<string, unknown>[]).map((r) => (r.ruleContent ? `${str(r.toolName)}(${str(r.ruleContent)})` : str(r.toolName))).join(", "));
    else continue;
    rules.push(s); where.add(WHERE[str(s.destination)] ?? str(s.destination));
  }
  return rules.length ? { rules, label: `Yes, and always allow ${what.join("; ")} ${[...where].join(", ")}` } : null;
}

export interface AskInput { tool: string; input?: unknown; suggestions?: unknown; reason?: unknown; terminal?: unknown }
export function addPermit(agent: string, a: AskInput, now = Date.now()): Permit {
  const input = (a.input && typeof a.input === "object" ? a.input : {}) as Record<string, unknown>;
  const tool = a.tool.slice(0, 120), full = safe(detailOf(tool, input)).trim(), always = alwaysOf(a.suggestions);
  const reason = str(a.reason).trim(), terminal = a.terminal === true;
  const shown: Permit = {
    id: crypto.randomUUID(), tool,
    title: terminal ? "Waiting in the terminal" : tool.startsWith("mcp__") ? stepTitle(tool, {}) : tool,
    detail: full.slice(0, DETAIL_MAX), clipped: full.length > DETAIL_MAX,
    ...(reason ? { reason: safe(reason).slice(0, 600) } : {}),
    options: [...(terminal ? [] : [{ id: "yes" as const, label: "Yes" }, ...(always ? [{ id: "always" as const, label: safe(always.label).slice(0, 300) }] : [])]), { id: "no", label: "No" }],
    ...(terminal ? { terminal } : {}),
    since: now,
  };
  const mine = [...held].filter(([, h]) => h.agent === agent);
  for (const [id] of mine.slice(0, Math.max(0, mine.length - PER_AGENT + 1))) drop(id);
  held.set(shown.id, { agent, shown, rules: always?.rules ?? [], decision: null, polled: now, waiting: new Set() });
  told(agent);
  return shown;
}
function drop(id: string) {
  const h = held.get(id); if (!h) return false;
  held.delete(id); for (const f of h.waiting) f(); told(h.agent); return true;
}
/** The asks that wait on the owner, oldest first. */
export function permitsOf(agent: string, now = Date.now()): Permit[] {
  const out: Permit[] = [];
  for (const [id, h] of held) {
    if (h.agent !== agent) continue;
    if (!h.waiting.size && now - h.polled > SILENT_MS) { held.delete(id); continue; }
    if (!h.decision) out.push(h.shown);
  }
  return out;
}
/** The owner's tap. False: the ask is gone or answered, or it has no such option. */
export function answerPermit(agent: string, id: string, option: string): Permit | null {
  const h = held.get(id);
  if (!h || h.agent !== agent || h.decision || !permitsOf(agent).some((p) => p.id === id) || !h.shown.options.some((o) => o.id === option)) return null;
  h.decision = option === "no" ? { behavior: "deny", message: NO_WORDS } : { behavior: "allow", ...(option === "always" ? { updatedPermissions: h.rules } : {}) };
  for (const f of h.waiting) f();
  told(agent);
  return h.shown;
}
export type PollAnswer = { state: "pending" } | { state: "answered"; decision: Decision } | { state: "gone" };
/** The plugin's wait for one ask, up to `waitMs`. An answer is handed out once. */
export async function pollPermit(agent: string, id: string, waitMs: number, signal?: AbortSignal): Promise<PollAnswer> {
  const h = held.get(id);
  if (!h || h.agent !== agent) return { state: "gone" };
  if (!h.decision && waitMs > 0 && !signal?.aborted) await new Promise<void>((res) => {
    const done = () => { clearTimeout(t); h.waiting.delete(done); signal?.removeEventListener("abort", done); res(); };
    const t = setTimeout(done, waitMs);
    h.waiting.add(done); signal?.addEventListener("abort", done);
  });
  h.polled = Date.now();
  if (held.get(id) !== h) return { state: "gone" };
  if (!h.decision || signal?.aborted) return { state: "pending" };
  held.delete(id);
  return { state: "answered", decision: h.decision };
}
/** The plugin saw the ask end elsewhere (answered in the terminal, the turn stopped). */
export function clearPermit(agent: string, id: string): boolean { return held.get(id)?.agent === agent && drop(id); }
export function clearPermits(agent: string) { for (const [id, h] of held) if (h.agent === agent) drop(id); }
/** Tests only. */
export function permitsReset() { held.clear(); }
