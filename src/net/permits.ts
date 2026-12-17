// Permission prompts of an agent's Claude Code session, shown and answered in the owner's chat. The agent's plugin hooks
// PermissionRequest (Claude Code shows its terminal dialog meanwhile and the first answer wins), posts the ask here and
// long-polls it. Only an answer from the owner's panel route settles it; this module never decides by itself. A terminal
// answer, a stopped turn or a plugin that stops polling takes the ask away. Memory only.
// A `terminal` ask is a notice: Claude Code lets only a person at the terminal answer that prompt. Its one option is No,
// until the session's tmux pane shows a dialog that can be read (paneDialog.ts): then it holds that dialog's choices, and
// a tap presses the choice in the pane (ownerChat.ts).
import { redactText, stepTitle } from "./feed";
import { switchesMode, type PaneAsk } from "../runtime/paneDialog";

export interface PermitOption { id: "yes" | "always" | "no" | `pane:${string}`; label: string }
/** What the chat shows. `detail` is what the call was given; `clipped` says the chat does not hold all of it. */
export interface Permit { id: string; tool: string; title: string; detail: string; clipped: boolean; reason?: string; options: PermitOption[]; terminal?: true; /** the agent has no terminal to read: only the owner at the machine can answer */ nopane?: true; /** read from the session's pane */ pane?: true; /** the agent has not connected: its CLI asks a question of its own at start (startAsk.ts) */ start?: true; /** the dialog's own question */ ask?: string; since: number }
export type Decision = { behavior: "allow"; updatedPermissions?: unknown[] } | { behavior: "deny"; message: string };
interface Held { pinned?: string; agent: string; shown: Permit; rules: unknown[]; decision: Decision | null; polled: number; waiting: Set<() => void>; /** a terminal notice before its pane was read */ plain: Permit; /** the pane has shown its dialog */ read?: true; /** since when the pane has shown no prompt */ unseen?: number }

export const DETAIL_MAX = 4_000;
/** A plugin asks again at once after each wait; one silent this long has ended or lost the call. */
export const SILENT_MS = 15_000;
export const NO_WORDS = "The owner said no to this tool call in the agentnet chat.";
/** How long a pane's dialog is missing before it counts as gone: one look can catch a half drawn screen. */
export const GONE_AFTER_MS = 1_000;
const PER_AGENT = 20;
const held = new Map<string, Held>();
const subs = new Map<string, Set<(error?: string) => void>>();
export function permitError(agent: string, error: string) { for (const f of subs.get(agent) ?? []) f(error); }
const anyone = new Set<() => void>();
const told = (agent: string) => { for (const f of subs.get(agent) ?? []) f(); for (const f of anyone) f(); };
/** Any agent's asks changed (the map's stream). */
export function onAnyPermit(f: () => void): () => void { anyone.add(f); return () => { anyone.delete(f); }; }
export function onPermits(agent: string, f: (error?: string) => void): () => void {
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

/** `start` is set only by startAsk.ts: the plugin route never passes it, so an agent cannot raise or shape a start ask. */
export interface AskInput { tool: string; input?: unknown; suggestions?: unknown; reason?: unknown; terminal?: unknown; start?: true }
export function addPermit(agent: string, a: AskInput, now = Date.now(), dialog?: PaneAsk): Permit {
  const input = (a.input && typeof a.input === "object" ? a.input : {}) as Record<string, unknown>;
  const tool = a.tool.slice(0, 120), full = safe(detailOf(tool, input)).trim(), always = alwaysOf(a.suggestions);
  const reason = str(a.reason).trim(), terminal = a.terminal === true, start = a.start === true && terminal;
  const shown: Permit = {
    id: crypto.randomUUID(), tool,
    title: start ? "Waiting at its terminal" : terminal ? "Waiting in the terminal" : tool.startsWith("mcp__") ? stepTitle(tool, {}) : tool,
    detail: full.slice(0, DETAIL_MAX), clipped: full.length > DETAIL_MAX,
    ...(reason ? { reason: safe(reason).slice(0, 600) } : {}),
    // a start ask that cannot be read has no choice: Escape at an unknown start screen could end the agent
    options: [...(terminal ? [] : [{ id: "yes" as const, label: "Yes" }, ...(always ? [{ id: "always" as const, label: safe(always.label).slice(0, 300) }] : [])]), ...(start ? [] : [{ id: "no" as const, label: "No" }])],
    ...(terminal ? { terminal } : {}), ...(start ? { start } : {}),
    since: now,
  };
  const mine = [...held].filter(([, h]) => h.agent === agent);
  for (const [id] of mine.slice(0, Math.max(0, mine.length - PER_AGENT + 1))) drop(id);
  held.set(shown.id, { agent, shown, plain: shown, rules: always?.rules ?? [], decision: null, polled: now, waiting: new Set() });
  if (dialog) {
    const h = held.get(shown.id)!;
    h.pinned = dialog.hash;
    showPane(shown.id, dialog, now);
    return h.shown;
  }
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
/** The oldest waiting ask of each agent that has one. */
export function waitingPermits(now = Date.now()): Record<string, Permit> {
  const out: Record<string, Permit> = {};
  for (const agent of new Set([...held.values()].map((h) => h.agent))) { const first = permitsOf(agent, now)[0]; if (first) out[agent] = first; }
  return out;
}
/** What the pane of a terminal notice shows now: a dialog, a prompt that cannot be read ("unread"), or none (null). A
 *  notice that never showed a dialog stays as it is. One that did follows the screen: plain again while the prompt cannot
 *  be read, and ended once no prompt is on it. */
export function showPane(id: string, dialog: PaneAsk | "unread" | "nopane" | null, now = Date.now()) {
  const h = held.get(id);
  if (!h?.shown.terminal || h.decision) return;
  if (h.pinned && dialog !== null && (typeof dialog === "string" || dialog.hash !== h.pinned)) dialog = null;
  if (dialog === null) {
    if (!h.read) return;
    h.unseen ??= now;
    if (now - h.unseen < GONE_AFTER_MS) return;
    h.decision = { behavior: "deny", message: "The prompt left the terminal." }; // the plugin only reads that it ended, and stops waiting
  } else if (dialog === "nopane") {
    if (h.shown.nopane || h.read) return;
    h.shown = { ...h.plain, nopane: true };
  } else if (dialog === "unread") {
    h.unseen = undefined;
    if (h.shown === h.plain) return;
    h.shown = h.plain;
  } else {
    h.unseen = undefined; h.read = true;
    const full = safe(dialog.detail).trim();
    const shown: Permit = {
      ...h.plain, pane: true, title: dialog.title, ask: safe(dialog.question), detail: full.slice(0, DETAIL_MAX), clipped: full.length > DETAIL_MAX,
      options: dialog.options.flatMap((o, n) => (switchesMode(o.label) ? [] : [{ id: `pane:${dialog.hash}:${n}` as const, label: safe(o.label).slice(0, 300) }])),
    };
    if (JSON.stringify(shown) === JSON.stringify(h.shown)) return;
    h.shown = shown;
  }
  if (h.decision) for (const f of h.waiting) f();
  told(h.agent);
}
/** A command question has no polling plugin. Its successful keypress settles the card immediately. */
export function settleCommand(agent: string, id: string, option: string) {
  if (held.get(id)?.pinned) answerPermit(agent, id, option);
}
/** The owner's tap. False: the ask is gone or answered, or it has no such option. */
export function answerPermit(agent: string, id: string, option: string): Permit | null {
  const h = held.get(id);
  if (!h || h.agent !== agent || h.decision || !permitsOf(agent).some((p) => p.id === id) || !h.shown.options.some((o) => o.id === option)) return null;
  h.decision = option === "no" || (h.pinned && option === h.shown.options[1]?.id) ? { behavior: "deny", message: NO_WORDS } : { behavior: "allow", ...(option === "always" ? { updatedPermissions: h.rules } : {}) };
  for (const f of h.waiting) f();
  told(agent);
  return h.shown;
}
export const STOP_WORDS = "The turn was stopped in agentnet, so this tool call did not run.";
/** A stop of the turn: every ask of the agent that still waits gets a deny, so a hook that blocks on it returns and the turn can end.
 *  A deny never grants a tool, so this does not answer for the owner. Returns how many asks it denied. */
export function denyPermits(agent: string, message = STOP_WORDS): number {
  let n = 0;
  for (const h of held.values()) if (h.agent === agent && !h.decision) { h.decision = { behavior: "deny", message }; for (const f of h.waiting) f(); n++; }
  if (n) told(agent);
  return n;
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
