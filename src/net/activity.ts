// What runs for an agent right now, for the chat's activity line. The agent's plugin posts its open spans (hooks, the
// model's step, tools, a compaction) to POST /activity; the owner's chat stream reads the one line to show. Memory only:
// nothing here outlives the server, and the plugin sends the whole set each time.
// Claude Code does not say which settings hook runs, so a hook is named by looking for it: the processes under the
// agent's Claude Code process are matched against the hooks configured for the event. No match = the event's name.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { redactText, stepTitle } from "./feed";
import { externalHooks, listHooks, scriptOf } from "./hooks";
import { runtimeOfName } from "../runtime";
import { nameOf, noteRun, usualOf } from "../runtime/hookRuns";
import { noteSpanRun } from "../runtime/hookSpans";

/** `block`: not a running thing, the last "no" of a hook (the map shows it until the next call or turn). */
export interface Span { id: string; kind: "hook" | "tool" | "think" | "write" | "prepare" | "compact" | "block"; since: number; event?: string; tool?: string; use?: string; file?: string; reason?: string }
/** The hooks that run: their names (the usually slowest first), that one's usual time, the event and the tool around it. */
export interface HookLive { event: string; names: string[]; usualMs?: number; tool?: string; /** the tool call it runs around (tool_use_id), when the plugin said */ use?: string }
/** `turn`: the line stands until the agent's turn starts (a taken prompt), so the page shows it at once. */
export interface Line { kind: Span["kind"] | "send"; text: string; since: number; hook?: HookLive; turn?: true }
/** What the map card says about hooks: one runs, or one said no. */
export interface MapHook { live?: HookLive & { since: number; /** a taken prompt: said at once */ turn?: true }; block?: { name: string; reason: string; since: number } }
/** A hook as it is matched and named. */
export interface KnownHook { event: string; command: string; name: string; matcher?: string | null; avgMs?: number | null }

const KINDS = new Set(["hook", "tool", "think", "write", "prepare", "compact", "block"]);
const SPANS_MAX = 40;
const state = new Map<string, { boot: string; seq: number; spans: Span[] }>();
const subs = new Map<string, Set<() => void>>(), all = new Set<() => void>();
/** The names seen for a hook span while it ran (a look at the processes), by agent and span. */
const seen = new Map<string, string[]>();
/** When the plugin took a prompt, by agent: until the turn starts the agent runs its prompt hooks, before any span says so. */
const taken = new Map<string, number>();
const tell = (agent: string) => { for (const f of subs.get(agent) ?? []) f(); for (const f of all) f(); };
export function onAnyActivity(f: () => void): () => void { all.add(f); return () => { all.delete(f); }; }
export const activeAgents = (): string[] => [...state.keys()];

export function setActivity(agent: string, boot: string, seq: number, raw: unknown): boolean {
  const was = state.get(agent);
  if (was && was.boot === boot && seq <= was.seq) return false; // an older post that arrived late
  const str = (v: unknown, n: number) => (typeof v === "string" && v ? v.slice(0, n) : undefined);
  const spans: Span[] = [];
  for (const s of (Array.isArray(raw) ? raw : []).slice(-SPANS_MAX) as Record<string, unknown>[]) {
    const id = str(s?.id, 120), since = Number(s?.since);
    if (!id || !KINDS.has(String(s.kind)) || !Number.isFinite(since)) continue;
    spans.push({ id, kind: s.kind as Span["kind"], since, event: str(s.event, 40), tool: str(s.tool, 120), use: str(s.use, 120), file: str(s.file, 80), ...(s.kind === "block" ? { reason: str(s.reason, 600) } : {}) });
  }
  // a hook span that left has ended: with one name seen for it, that is one more run of that hook
  for (const o of was?.boot === boot ? was.spans : []) if (o.kind === "hook" && !spans.some((s) => s.id === o.id)) {
    const k = `${agent} ${boot} ${o.id}`, names = seen.get(k);
    if (names?.length === 1) noteRun(names[0]!, Date.now() - o.since, k);
    // nobody looked while it ran: the hooks configured for the event and tool are the ones that ran
    const ran = names?.length ? names : configuredFor(o.event ?? "", o.tool, knownHooks(null));
    if (ran.length && o.use) noteSpanRun(agent, o.use, { id: k, event: o.event ?? "", names: ran, ...(o.tool ? { tool: o.tool } : {}), ms: Date.now() - o.since });
    seen.delete(k);
  }
  // the model's step or a tool posted after the delivery: the turn runs, whatever its TurnStarted does; a hook's "no"
  // dated after the delivery: no turn comes for this prompt
  const at = taken.get(agent);
  if (at !== undefined && spans.some((s) => s.kind !== "hook" && (s.kind !== "block" || s.since >= at))) taken.delete(agent);
  state.set(agent, { boot, seq, spans });
  tell(agent);
  return true;
}
export function clearActivity(agent: string) { if (taken.delete(agent)) tell(agent); if (state.delete(agent)) { for (const k of seen.keys()) if (k.startsWith(`${agent} `)) seen.delete(k); tell(agent); } }
/** The agent's turn ended: its model step and tools ended with it, whatever the plugin last said. A Stop abandons the running tool call,
 *  and the post for its end can be lost with it; the page then read "Running Bash" beside an idle agent, also after a reload. */
export function turnEnded(agent: string) {
  const s = state.get(agent), left = s?.spans.filter((x) => x.kind === "hook" || x.kind === "block");
  if (s && left && left.length < s.spans.length) { s.spans = left; tell(agent); }
}
/** The plugin took a prompt (owner chat). The plugin's own hook span comes 156-507 ms later and ends before TurnStarted
 *  (G567 round 2): from this moment until the turn starts the agent runs its prompt hooks. */
export function promptTaken(agent: string, at = Date.now()) { taken.set(agent, at); tell(agent); }
/** Only a turn at or after delivery can retire the prompt and wake its listeners. */
export function turnStarted(agent: string, startedAt: number) {
  const at = taken.get(agent);
  if (at !== undefined && startedAt >= at) promptDropped(agent);
}
/** Claude Code dropped the prompt: no turn comes. */
export function promptDropped(agent: string) { if (taken.delete(agent)) tell(agent); }
export function onActivity(agent: string, f: () => void): () => void {
  const set = subs.get(agent) ?? subs.set(agent, new Set()).get(agent)!;
  set.add(f);
  return () => { set.delete(f); if (!set.size) subs.delete(agent); };
}

/** "Running Bash", "Reading 3 files": the tool the newest span runs, counted with its likes. */
function toolWords(s: Span, tools: Span[]): string {
  const name = s.tool ?? "a tool";
  const reads = tools.filter((t) => t.tool === "Read");
  if (name === "Read" && reads.length > 1) return `Reading ${reads.length} files`;
  if (tools.length > 1 && name !== "Read") return `Running ${tools.length} tools`;
  if (["Read", "Edit", "MultiEdit", "Write"].includes(name) && s.file) return stepTitle(name, { file_path: s.file });
  if (name.startsWith("mcp__")) return `Running ${stepTitle(name, {})}`;
  return `Running ${name}`;
}

/** The one line to show: the span that started last. `hookNames` answers the configured hooks seen running for an event. */
export function lineOf(spans: Span[], hookNames: (event: string) => string[]): Line | null {
  const s = spans.reduce<Span | null>((a, b) => (b.kind !== "block" && (!a || b.since >= a.since) ? b : a), null);
  if (!s) return null;
  let text: string;
  if (s.kind === "hook") {
    const event = s.event ?? "", names = hookNames(event);
    text = names.length ? `Hook: ${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ""}` : `Running ${event} hooks`;
    const times = names.map(usualOf).filter((x): x is number => x !== undefined);
    const tool = /ToolUse/.test(event) ? spans.filter((x) => x.kind === "tool").at(-1)?.tool : undefined;
    return { kind: s.kind, text, since: s.since, hook: { event, names, ...(times.length ? { usualMs: Math.max(...times) } : {}), ...(tool ? { tool } : {}), ...(s.use ? { use: s.use } : {}) } };
  } else if (s.kind === "tool") text = toolWords(s, spans.filter((x) => x.kind === "tool"));
  else if (s.kind === "write") text = "Writing the reply";
  else if (s.kind === "prepare") text = `Preparing ${s.tool?.startsWith("mcp__") ? stepTitle(s.tool, {}) : s.tool}`;
  else text = s.kind === "compact" ? "Compacting conversation" : "Thinking";
  return { kind: s.kind, text, since: s.since };
}

// ---------- which hook is running ----------
/** `pid ppid command` rows: the commands of every process under `root`. */
export function under(ps: string, root: number): string[] {
  const rows = ps.split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter((m): m is RegExpExecArray => !!m).map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3]! }));
  const found = new Set([root]), out: string[] = [];
  for (let grew = true; grew; ) { grew = false; for (const r of rows) if (!found.has(r.pid) && found.has(r.ppid)) { found.add(r.pid); out.push(r.cmd); grew = true; } }
  return out;
}
const ENV_PREFIX = /^\s*(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s"']*)\s+)+/;
/** The configured hooks of `event` that a running command belongs to, the usually slowest first. A hook is known by its
 *  script's file name, an inline shell command by its first 60 characters. */
export function runningHooks(event: string, commands: string[], hooks: KnownHook[]): string[] {
  const hit = hooks.filter((h) => {
    if (h.event !== event) return false;
    const inline = /[;|<>\n]|&&|\$\(/.test(h.command);
    // `NAME="/a/path" python3 script.py`: the settings of the environment are not the script, and ps does not show them
    const needle = inline ? h.command.trim().slice(0, 60) : scriptOf(h.command.replace(ENV_PREFIX, "")).split("/").pop()!;
    return needle.length > 2 && commands.some((c) => c.includes(needle));
  });
  const usual = (h: KnownHook) => usualOf(h.name) ?? h.avgMs ?? 0;
  return [...new Set(hit.sort((a, b) => usual(b) - usual(a)).map((h) => h.name))];
}
/** The names of the hooks configured for an event; for the tool events only those whose matcher fits the tool (a regex on its name). */
export function configuredFor(event: string, tool: string | undefined, hooks: KnownHook[]): string[] {
  const toolEvent = /^(Pre|Post)ToolUse|^PermissionRequest/.test(event);
  const fits = (m?: string | null) => { if (!toolEvent || !m || m === "*" || !tool) return true; try { return new RegExp(`^(?:${m})$`).test(tool); } catch { return true; } };
  const usual = (h: KnownHook) => usualOf(h.name) ?? h.avgMs ?? 0;
  return [...new Set(hooks.filter((h) => h.event === event && fits(h.matcher)).sort((a, b) => usual(b) - usual(a)).map((h) => h.name))];
}
/** The hooks of agentnet, the user and the plugins (hooks.ts), and the project's own settings files. */
function knownHooks(project: string | null): KnownHook[] {
  let list: KnownHook[] = [];
  try { list = listHooks().filter((h) => h.enabled); } catch { /* no settings: nothing to name */ }
  try { for (const h of externalHooks()?.hooks ?? []) list.push({ event: h.event, command: h.command, name: nameOf(h.command), matcher: h.matcher }); } catch { /* no user file */ }
  for (const f of project ? ["settings.json", "settings.local.json"] : []) {
    try {
      const j = JSON.parse(readFileSync(join(project!, ".claude", f), "utf8")) as { hooks?: Record<string, { matcher?: string; hooks?: { command?: string; statusMessage?: string }[] }[]> };
      for (const [event, groups] of Object.entries(j.hooks ?? {})) for (const g of groups) for (const h of g.hooks ?? []) if (h.command) list.push({ event, command: h.command, name: h.statusMessage ?? nameOf(h.command), matcher: g.matcher ?? null });
    } catch { /* no such file */ }
  }
  return list;
}
/** The known hooks for one pass over many agents: each project is loaded one time. Do not keep it past the pass. */
export function hooksOnce(load: (p: string | null) => KnownHook[] = knownHooks): (p: string | null) => KnownHook[] {
  const got = new Map<string | null, KnownHook[]>();
  return (p) => got.get(p) ?? got.set(p, load(p)).get(p)!;
}
/** One look at the processes, shared by every reader. ps takes ~75 ms on a busy machine, and a blocking look on each
 *  wake of each open stream held the whole service (G567: a prompt hook reached the chat 0.5-2 s late). So a reader never
 *  waits: it gets the last look ("" before the first) and asks for a new one when that is older than PS_FRESH_MS. One
 *  look runs at a time; when it lands, every agent with a running hook is told, so its streams read the names again. */
const PS_FRESH_MS = 250;
const look = { out: "", at: 0, busy: false };
function psAll(): string {
  if (!look.busy && Date.now() - look.at > PS_FRESH_MS) {
    look.busy = true;
    const at = Date.now();
    void (async () => {
      try { const p = Bun.spawn(["ps", "-axo", "pid=,ppid=,command="], { stdout: "pipe", stderr: "ignore" }); look.out = await new Response(p.stdout).text(); }
      catch { look.out = ""; }
      look.at = at; look.busy = false;
      for (const [agent, s] of state) if (s.spans.some((x) => x.kind === "hook")) tell(agent);
    })();
  }
  return look.out;
}

/** A taken prompt speaks from its delivery until its turn starts, unless a newer span speaks: the configured prompt hooks, or "Sending" with none. Clears the prompt when `turnAt` is its turn. Shared by the chat line and the map card. */
function takenLine(agent: string, spans: Span[], turnAt: number | null, project: string | null, hooks: (p: string | null) => KnownHook[]): Line | null {
  if (turnAt !== null) turnStarted(agent, turnAt);
  const at = taken.get(agent);
  if (at === undefined || spans.some((s) => s.kind !== "block" && s.since >= at)) return null;
  const names = configuredFor("UserPromptSubmit", undefined, hooks(project));
  if (!names.length) return { kind: "send", text: "Sending", since: at, turn: true };
  const line = lineOf([{ id: "prompt", kind: "hook", event: "UserPromptSubmit", since: at }], () => names);
  return line && { ...line, turn: true };
}
/** The hook list a card of `agent` may name: Claude settings hooks only for a runtime whose hooks come from them (caps.settingsHooks), else none. */
const hooksOf = (agent: string, hooks: (p: string | null) => KnownHook[]): ((p: string | null) => KnownHook[]) => (runtimeOfName(agent).caps.settingsHooks ? hooks : () => []);
/** The agent's line now, or null when nothing runs. `turnAt`: when the agent's latest turn started. */
export function activityOf(agent: string, pid: number | null, project: string | null, ps: () => string = psAll, all: (p: string | null) => KnownHook[] = knownHooks, turnAt: number | null = null): Line | null {
  const hooks = hooksOf(agent, all);
  const spans = state.get(agent)?.spans.filter((s) => s.kind !== "hook" || namesNow(agent, s, pid, project, ps, hooks).length) ?? [];
  const prompt = takenLine(agent, spans, turnAt, project, hooks);
  if (prompt) return prompt;
  return spans.length ? lineOf(spans, (event) => namesNow(agent, spans.filter((s) => s.kind === "hook" && s.event === event).at(-1)!, pid, project, ps, hooks)) : null;
}
/** The hooks of `event` seen running under the agent now, kept with its span for when it ends. */
function namesNow(agent: string, span: Span, pid: number | null, project: string | null, ps: () => string, hooks: (p: string | null) => KnownHook[]): string[] {
  const event = span.event ?? "", known = hooks(project);
  // the hook is named from the process it runs; with no process to see (a session the user started, or a hook that ended fast) every hook configured for this event and tool is named, so a hook is shown from its first moment
  const looked = !!pid && pid > 1, found = looked ? runningHooks(event, under(ps(), pid), known) : [];
  const names = found.length ? found : configuredFor(event, span.tool, known);
  const was = state.get(agent);
  if (!was) return names;
  const k = `${agent} ${was.boot} ${span.id}`, before = seen.get(k) ?? [];
  if (!names.length) return before;
  // a look that missed the hook (taken before it started, or after it ended) says nothing about which one ran
  const keep = looked ? found : names;
  if (keep.length) seen.set(k, [...new Set([...before, ...keep])]);
  return names;
}
/** The hook part of an agent's card: the newest running hook, else the last "no". null: nothing about hooks to say. */
export function mapHookOf(agent: string, pid: number | null, project: string | null, ps: () => string = psAll, all: (p: string | null) => KnownHook[] = knownHooks, turnAt: number | null = null): MapHook | null {
  const hooks = hooksOf(agent, all);
  const spans = state.get(agent)?.spans ?? [];
  // a taken prompt: the same hook line the chat shows, from the delivery (G568 round 2); no configured hook, no map hook
  // the plugin's own prompt hook span is part of it and does not end it (G576): the card holds the line until the turn
  const prompt = takenLine(agent, spans.filter((s) => s.kind !== "hook" || (namesNow(agent, s, pid, project, ps, hooks).length && s.event !== "UserPromptSubmit")), turnAt, project, hooks);
  if (prompt) return prompt.hook ? { live: { ...prompt.hook, since: prompt.since, turn: true } } : null;
  const run = spans.filter((s) => s.kind === "hook" && namesNow(agent, s, pid, project, ps, hooks).length).at(-1);
  if (run) {
    const line = lineOf([...spans.filter((s) => s.kind === "tool"), { ...run, since: Number.MAX_SAFE_INTEGER }], () => namesNow(agent, run, pid, project, ps, hooks));
    return line?.hook ? { live: { ...line.hook, since: run.since } } : null;
  }
  const no = spans.filter((s) => s.kind === "block").at(-1);
  if (!no) return null;
  const m = /hook error: \[([^\n]*?)\]: ([\s\S]+)$/.exec(no.reason ?? "");
  return { block: { name: m ? nameOf(m[1]!) : "A hook", reason: redactText((m ? m[2]! : no.reason ?? "").trim()), since: no.since } };
}
