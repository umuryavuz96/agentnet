// Permission prompts of an agent's Claude Code session, shown and answered in the owner's chat. The agent's plugin hooks
// PermissionRequest (Claude Code shows its terminal dialog meanwhile and the first answer wins), posts the ask here and
// long-polls it. Only an answer from the owner's panel route settles it; this module never decides by itself. A terminal
// answer, a stopped turn or a plugin that stops polling takes the ask away. Memory only.
// A `terminal` ask is a notice: Claude Code lets only a person at the terminal answer that prompt. Its one option is No,
// until the session's tmux pane shows a dialog that can be read (paneDialog.ts): then it holds that dialog's choices, and
// a tap presses the choice in the pane (ownerChat.ts).
import { redactText, stepTitle } from "./feed";
import { switchesMode, type PaneAsk } from "../runtime/paneDialog";

/** One field of a question a connector asks the owner in the middle of a tool call (MCP elicitation). `choices`: it takes one of these. */
export interface FormField { key: string; label: string; type: "text" | "number" | "boolean" | "choice"; required: boolean; choices?: { value: string; label: string }[]; hint?: string; initial?: string | number | boolean }
/** The question of a connector: who asks, the fields to fill, or the page to open (`url`). */
export interface PermitForm { server: string; fields: FormField[]; url?: string }
export interface PermitOption { id: "yes" | "always" | "no" | `pane:${string}`; label: string }
/** What the chat shows. `detail` is what the call was given; `clipped` says the chat does not hold all of it. */
export interface Permit { id: string; tool: string; title: string; detail: string; clipped: boolean; reason?: string; options: PermitOption[]; terminal?: true; /** the agent has no terminal to read: only the owner at the machine can answer */ nopane?: true; /** read from the session's pane */ pane?: true; /** the agent has not connected: its CLI asks a question of its own at start (startAsk.ts) */ start?: true; /** the dialog's own question */ ask?: string; /** a connector's question: its fields, or the page to open */ form?: PermitForm; since: number }
export type Decision = { behavior: "allow"; updatedPermissions?: unknown[]; /** the owner's values for a connector's question */ content?: Record<string, unknown> } | { behavior: "deny"; message: string };
interface Held { /** the owner's values, checked, of a connector's question */ content?: Record<string, unknown>; pinned?: string; agent: string; shown: Permit; rules: unknown[]; decision: Decision | null; polled: number; waiting: Set<() => void>; /** a terminal notice before its pane was read */ plain: Permit; /** the pane has shown its dialog */ read?: true; /** since when the pane has shown no prompt */ unseen?: number }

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

const one = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : {});
/** The fields of a question's schema (a flat object of text, number, yes or no and one-of-a-list). Null: it holds something this form cannot show. */
export function fieldsOf(schema: unknown): FormField[] | null {
  const s = one(schema), props = one(s.properties), need = new Set(Array.isArray(s.required) ? s.required.map(String) : []), out: FormField[] = [];
  for (const [key, raw] of Object.entries(props)) {
    const f = one(raw), label = safe(str(f.title) || key).slice(0, 200), hint = safe(str(f.description)).slice(0, 600);
    const base = { key, label, required: need.has(key), ...(hint ? { hint } : {}), ...(["string", "number", "boolean"].includes(typeof f.default) ? { initial: f.default as string | number | boolean } : {}) };
    const named = Array.isArray(f.oneOf) ? f.oneOf.map(one).filter((o) => typeof o.const === "string").map((o) => ({ value: o.const as string, label: safe(str(o.title) || (o.const as string)).slice(0, 200) })) : null;
    const listed = Array.isArray(f.enum) && f.enum.every((v) => typeof v === "string") ? (f.enum as string[]).map((v, i) => ({ value: v, label: safe(str((Array.isArray(f.enumNames) ? f.enumNames : [])[i]) || v).slice(0, 200) })) : null;
    if (named?.length || listed?.length) out.push({ ...base, type: "choice", choices: (named?.length ? named : listed)!.slice(0, 100) });
    else if (f.type === "boolean") out.push({ ...base, type: "boolean" });
    else if (f.type === "number" || f.type === "integer") out.push({ ...base, type: "number" });
    else if (f.type === "string") out.push({ ...base, type: "text" });
    else return null;
  }
  return out.length <= 40 ? out : null;
}
/** The owner's values of a form, checked against its fields: the content for the connector, or why they cannot go. */
export function formContent(form: PermitForm, values: unknown): { content: Record<string, unknown> } | { problem: string } {
  const v = one(values), content: Record<string, unknown> = {};
  for (const f of form.fields) {
    const x = v[f.key], empty = x === undefined || x === null || x === "";
    if (empty) { if (f.required) return { problem: `${f.label} is not set.` }; continue; }
    if (f.type === "boolean") { if (typeof x !== "boolean") return { problem: `${f.label} is yes or no.` }; content[f.key] = x; }
    else if (f.type === "number") { const n = typeof x === "number" ? x : Number(x); if (!Number.isFinite(n)) return { problem: `${f.label} is a number.` }; content[f.key] = n; }
    else if (f.type === "choice") { if (!f.choices!.some((c) => c.value === x)) return { problem: `${f.label} is one of its choices.` }; content[f.key] = x; }
    else { if (typeof x !== "string" || x.length > 4000) return { problem: `${f.label} is a text of at most 4000 characters.` }; content[f.key] = x; }
  }
  return { content };
}
/** A connector's question to the owner (the Elicitation hook posts it). Null: its form holds something the chat cannot show, so the
 *  terminal asks it. Accept sends the owner's values; Decline says no. The answer is used once. */
export function addQuestion(agent: string, q: { server?: unknown; message?: unknown; mode?: unknown; schema?: unknown; url?: unknown }, now = Date.now()): Permit | null {
  const server = str(q.server).slice(0, 120) || "connector", url = q.mode === "url" && /^https:\/\//.test(str(q.url)) ? str(q.url).slice(0, 2000) : undefined;
  const fields = url ? [] : fieldsOf(q.schema);
  if (!fields || (q.mode === "url" && !url)) return null;
  const text = safe(str(q.message)).trim();
  const shown: Permit = { id: crypto.randomUUID(), tool: `mcp__${server}__question`, title: `${server} asks`, ask: text.slice(0, 2000) || `${server} asks for your input`, detail: "", clipped: text.length > 2000,
    form: { server, fields, ...(url ? { url } : {}) }, options: [{ id: "yes", label: url ? "Done" : "Accept" }, { id: "no", label: "Decline" }], since: now };
  const mine = [...held].filter(([, h]) => h.agent === agent);
  for (const [id] of mine.slice(0, Math.max(0, mine.length - PER_AGENT + 1))) drop(id);
  held.set(shown.id, { agent, shown, plain: shown, rules: [], decision: null, polled: now, waiting: new Set() });
  told(agent);
  return shown;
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
/** Why the owner's values of a waiting question cannot go, or null. */
export function formProblem(agent: string, id: string, values: unknown): string | null {
  const h = held.get(id); if (!h || h.agent !== agent || !h.shown.form) return null;
  const c = formContent(h.shown.form, values); return "problem" in c ? c.problem : null;
}
/** A command question has no polling plugin. Its successful keypress settles the card immediately. */
export function settleCommand(agent: string, id: string, option: string) {
  if (held.get(id)?.pinned) answerPermit(agent, id, option);
}
/** The owner's tap. False: the ask is gone or answered, or it has no such option. */
export function answerPermit(agent: string, id: string, option: string, values?: unknown): Permit | null {
  const h = held.get(id);
  if (!h || h.agent !== agent || h.decision || !permitsOf(agent).some((p) => p.id === id) || !h.shown.options.some((o) => o.id === option)) return null;
  if (h.shown.form && option === "yes") { const c = formContent(h.shown.form, values); if ("problem" in c) return null; h.decision = { behavior: "allow", content: c.content }; for (const f of h.waiting) f(); told(agent); return h.shown; }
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
