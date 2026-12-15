#!/usr/bin/env bun
// agentnet-hook: the one command hook for Codex and Gemini. One hook JSON on stdin, neutral agentnet events out
// (POST /events), the answer the CLI expects on stdout. It never blocks the CLI: a service that is down or slow
// gives an empty answer and exit 0 inside 3 s. Only the work gate may deny, and only when the service says so.
// Design: docs/plans/codex-gemini-adapters.md section 3. Usage: bun hook.ts <codex|gemini|antigravity>.
// Ideas (not code) from emdash (Apache-2.0): write each CLI's own hooks once, map them to one status vocabulary.
// Delivery (B6): the plugin's poll, hand and ack loop (plugin/claude/hooks/register.ts), split by hook. A busy turn gets the messages as
// additionalContext (tool end, prompt start); a turn end gets them as a block with the text as the reason. /ack goes after the print.
import { closeSync, openSync, statSync, unlinkSync, utimesSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Json = Record<string, any>;
type Kind = "hello" | "turnStart" | "toolPre" | "toolPost" | "turnEnd" | "interrupt" | "awaiting" | "bye";
type Provider = "codex" | "gemini" | "antigravity";

/** One table per provider: data, not branches. */
export interface Table {
  /** hook event name → neutral kind */
  events: Record<string, Kind>;
  /** prefix of agentnet's own MCP tools as this CLI names them: they never meet the gate */
  agentnetPrefix: string;
  /** tools that only read: the agent must read its brief before it can write a plan */
  gateFree: string[];
  /** payload key of the turn id, or null when the CLI has none (dedup on session + timestamp) */
  turnId: string | null;
  /** payload key of the tool call id, or null */
  toolUseId: string | null;
  /** payload key of the assistant text at the end of a turn */
  answerKey: string;
  /** a Notification counts as "waits for the owner" only for this type (null: any event of kind awaiting) */
  awaitingType: string | null;
  /** caps this adapter offers in hello */
  caps: string[];
  /** the answer that denies a tool call */
  deny: (reason: string) => Json;
  /** where the owner is asked: the awaiting event itself (Codex PermissionRequest) or the pre-tool gate (Gemini BeforeTool) */
  askOn: "awaiting" | "toolPre";
  /** toolPre only: tool names that need the owner, and the prefix of MCP tools (agentnet's own never match) */
  askTools: string[];
  askMcpPrefix: string | null;
  /** the answers to a permission ask (allow prints nothing when null) */
  askAllow: ((message: string) => Json) | null;
  askDeny: (message: string) => Json;
  /** the hook payload in the keys this file reads (session_id, hook_event_name, tool_name, tool_input, timestamp, model, prompt, stop_hook_active); absent: the payload is read as it is */
  normalize?: (ev: Json) => Json;
  /** the answer that hands `text` to the model at this event, or null when the event cannot carry text (nothing is polled then); absent: additionalContext */
  inject?: (event: string, text: string) => Json | null;
  /** the answer that keeps a stopping turn going with `reason`; absent: decision block */
  block?: (reason: string) => Json;
}
export const TABLES: Partial<Record<Provider, Table>> & Record<"codex" | "gemini", Table> = {
  codex: {
    events: { SessionStart: "hello", UserPromptSubmit: "turnStart", PreToolUse: "toolPre", PostToolUse: "toolPost", Stop: "turnEnd", Interrupt: "interrupt", PermissionRequest: "awaiting" },
    agentnetPrefix: "mcp__agentnet__", gateFree: [], turnId: "turn_id", toolUseId: "tool_use_id", answerKey: "last_assistant_message", awaitingType: null,
    caps: ["hooks", "mcp", "owner-chat"], // the hook injects the owner's words at the next turn boundary (delivery); an idle session is nudged by the server
    // Codex rejects permissionDecision "allow" on PreToolUse, so an allow prints nothing. Deny form: HookOutput PreToolUse wire (hookSpecificOutput).
    deny: (reason) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }),
    // PermissionRequest wire form that works (S0c, plan 13.5 row 2). Never add updatedInput, updatedPermissions or interrupt: Codex fails closed on them.
    askOn: "awaiting", askTools: [], askMcpPrefix: null,
    askAllow: (message) => ({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", message } } }),
    askDeny: (message) => ({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message } } }),
  },
  gemini: {
    events: { SessionStart: "hello", BeforeAgent: "turnStart", BeforeTool: "toolPre", AfterTool: "toolPost", AfterAgent: "turnEnd", Notification: "awaiting", SessionEnd: "bye" },
    agentnetPrefix: "mcp_agentnet_", gateFree: ["read_file", "read_many_files", "list_directory", "glob", "grep_search", "search_file_content"], turnId: null, toolUseId: null, answerKey: "prompt_response", awaitingType: "ToolPermission",
    caps: ["hooks", "mcp", "owner-chat"], // the hook injects the owner's words at the next turn boundary (delivery); an idle session is nudged by the server
    deny: (reason) => ({ decision: "deny", reason }),
    // BeforeTool is the one gate: shell, writes and MCP tools outside agentnet ask the owner; the rest passes. An allow prints nothing.
    askOn: "toolPre", askTools: ["run_shell_command", "write_file", "replace"], askMcpPrefix: "mcp_",
    askAllow: null,
    askDeny: (reason) => ({ decision: "deny", reason }),
  },
};

const AGY_TOOLS = ["write_to_file", "replace_file_content", "multi_replace_file_content", "sed_file"];
const agyInject = (event: string, text: string): Json | null => (event === "PreInvocation" || event === "SessionStart" ? { injectSteps: [{ systemMessage: { systemMessage: text } }] } : null);
/** Antigravity (agy 1.5.31, probed): camelCase payloads; a hook with no decision allows. PreInvocation fires before every model call: only the first of a turn (invocationNum 0) starts a turn here. */
TABLES.antigravity = {
  events: { SessionStart: "hello", PreInvocation: "turnStart", PreToolUse: "toolPre", PostToolUse: "toolPost", Stop: "turnEnd" },
  // MCP tools go through call_mcp_tool whose args were not seen: all of them skip the gate, so agentnet's plan_set can never be denied by it
  agentnetPrefix: "mcp_agentnet_", gateFree: ["call_mcp_tool", "view_file", "list_dir", "grep_search", "find_by_name", "read_url_content", "command_status"], turnId: null, toolUseId: "call_id", answerKey: "last_assistant_message", awaitingType: null,
  caps: ["hooks", "mcp", "owner-chat"], // the hook injects the owner's words at the next turn boundary (delivery); an idle session is nudged by the server
  deny: (reason) => ({ decision: "deny", reason }),
  askOn: "toolPre", askTools: ["run_command", ...AGY_TOOLS], askMcpPrefix: null,
  askAllow: null,
  askDeny: (reason) => ({ decision: "deny", reason }),
  normalize: (ev) => {
    const first = ev.hookEventName !== "PreInvocation" || !ev.invocationNum;
    return { hook_event_name: first ? ev.hookEventName : "PreInvocationLater", session_id: ev.conversationId, tool_name: ev.toolCall?.name, tool_input: ev.toolCall?.args, call_id: ev.toolCall?.id,
      timestamp: `${ev.conversationId}:${ev.hookEventName === "Stop" ? "" : ev.stepIdx ?? ev.initialNumSteps ?? ""}`, model: ev.modelName, prompt: ev.lastUserInput, cwd: ev.cwd, stop_hook_active: ev.continuationActive === true };
  },
  inject: agyInject,
  block: (reason) => ({ decision: "continue", reason }),
};

export interface Deps {
  fetch?: typeof fetch;
  /** base URL, e.g. http://127.0.0.1:4100/api/v1/agentnet */
  url: string;
  /** bearer token; empty: nothing is sent */
  token: string;
  /** pid of the CLI that runs this hook */
  ppid: number;
  /** true the first time a key is seen (SessionEnd of Gemini fires more than once per exit) */
  once?: (key: string) => boolean;
  /** total time for all calls of one hook, ms */
  budgetMs?: number;
  /** how long a permission ask waits for the owner, ms (default ASK_WAIT_MS) */
  askWaitMs?: number;
  /** pause between polls that came back pending or failed, ms */
  gapMs?: number;
  /** a service that fails this long while we wait counts as down, ms */
  downMs?: number;
  /** the CLI ended the hook: stop waiting and clear the ask */
  signal?: AbortSignal;
  /** true the first time a delivery key (`m:<id>` message, `a:<id>` answer) is claimed, for ever (default: a marker file per session and key) */
  claim?: (key: string) => boolean;
  /** take a claim back: the id was not printed */
  unclaim?: (key: string) => void;
}
/** The owner's time to answer. The hook timeout in the CLI config must be longer: ASK_HOOK_TIMEOUT_S. */
export const ASK_WAIT_MS = 600_000, ASK_HOOK_TIMEOUT_S = 660;
const POLL_WAIT_S = 25;
/** `after` runs once the caller has printed `out`: the /ack of what the output delivered. */
export interface Result { out: string; exit: 0; after?: () => Promise<void> }
/** The owner's chat words get this frame; agent mail already has its own (deliveryText on the server). Plain owner wording: Codex refused text framed as a code (plan 13.6). */
const OWNER_FRAME = "Message from the owner via agentnet: ";
const ACK_MS = 1000;

const PLAN_TEXT = "agentnet plan gate: set your plan first (mcp__agentnet__plan_set)";
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

/** A marker file per key, 30 s long: a second hook process for the same key sees it and stays quiet. */
export function onceFile(key: string): boolean {
  const f = join(tmpdir(), `agentnet-hook-${key.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120)}`);
  try { const age = Date.now() - statSync(f).mtimeMs; if (age < 30_000) return false; utimesSync(f, new Date(), new Date()); return true; }
  catch { try { closeSync(openSync(f, "wx")); return true; } catch { return false; } }
}

/** A permanent marker file per key: the first process to create it owns the key (wx is atomic), every later one sees it. */
export function claimFile(key: string): boolean {
  const f = join(tmpdir(), `agentnet-delivered-${key.replace(/[^A-Za-z0-9_:-]/g, "_").slice(0, 160)}`);
  try { closeSync(openSync(f, "wx")); return true; } catch { return false; }
}
export function unclaimFile(key: string) { try { unlinkSync(join(tmpdir(), `agentnet-delivered-${key.replace(/[^A-Za-z0-9_:-]/g, "_").slice(0, 160)}`)); } catch { /* gone */ } }

/** Does this Gemini tool call need the owner? */
const needsOwner = (t: Table, tool: string) => t.askTools.includes(tool) || (!!t.askMcpPrefix && tool.startsWith(t.askMcpPrefix) && !tool.startsWith(t.agentnetPrefix));

export async function runHook(provider: Provider, raw: Json, deps: Deps): Promise<Result> {
  const t = TABLES[provider]!, ev = t.normalize ? t.normalize(raw) : raw;
  const none: Result = { out: "", exit: 0 }, kind = t.events[String(ev.hook_event_name)];
  if (!kind || !deps.token) return none;
  const http = deps.fetch ?? fetch, signal = AbortSignal.timeout(deps.budgetMs ?? 2500);
  const call = async (method: string, path: string, body?: Json, sig: AbortSignal = signal): Promise<{ ok: boolean; json: Json | null }> => {
    try {
      const r = await http(deps.url + path, { method, signal: sig, headers: { authorization: `Bearer ${deps.token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { ok: r.ok, json: (await r.json().catch(() => null)) as Json | null };
    } catch { return { ok: false, json: null }; }
  };
  const session = String(ev.session_id ?? ""), stamp = String(ev.timestamp ?? ""), tool = String(ev.tool_name ?? "");
  const turn = t.turnId ? String(ev[t.turnId] ?? "") : stamp; // Gemini: the timestamp of the hook stands for the turn
  const useId = t.toolUseId ? String(ev[t.toolUseId] ?? "") : stamp;
  /** The turn id for the end of a turn. Never one optional field: the payload's own turn id (Codex turn_id, Gemini timestamp), else the open turn
   *  of this agent from the service (agy has no per-turn field: executionNum is 0 at every turn), else the clock, so the key is never a constant. */
  const endTurn = async (): Promise<string> => {
    if (turn && !turn.endsWith(":")) return turn;
    // A director gets every live agent from this route: take the row of this session, or the only row.
    const r = await call("GET", "/agents"), rows = (Array.isArray(r.json?.agents) ? r.json!.agents : []) as Json[];
    const mine = rows.find((a) => a?.session === session) ?? (rows.length === 1 ? rows[0] : undefined), open = mine?.turn?.id;
    return typeof open === "string" && open ? open : `${session}:end@${Date.now()}`;
  };
  const target = typeof ev.tool_input?.to === "string" ? ev.tool_input.to : null;
  /** Ask the owner through the permit route and wait. Always returns an answer: no answer is a deny (fail closed). */
  const ask = async (): Promise<{ allow: boolean; message: string }> => {
    const waitMs = deps.askWaitMs ?? ASK_WAIT_MS, gap = deps.gapMs ?? 250, downMs = deps.downMs ?? 10_000, end = Date.now() + waitMs;
    const raw = (method: string, path: string, body?: Json) => http(deps.url + path, { method, signal: AbortSignal.timeout(POLL_WAIT_S * 1000 + 5000), headers: { authorization: `Bearer ${deps.token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const down = { allow: false, message: "agentnet service is not reachable, so the owner could not be asked. Denied." };
    const open = async () => { try { const r = await raw("POST", "/permission", { tool, input: ev.tool_input, reason: clip(ev.tool_input?.description, 300) || clip(ev.message, 300) || undefined }); const j = (await r.json().catch(() => null)) as Json | null; return r.ok && typeof j?.id === "string" ? j.id : ""; } catch { return ""; } };
    let id = await open(), reposts = 0, failSince = 0;
    if (!id) return down;
    try {
      while (Date.now() < end && !deps.signal?.aborted) {
        let j: Json | null = null;
        try {
          const left = Math.max(1, Math.min(POLL_WAIT_S, Math.ceil((end - Date.now()) / 1000)));
          const r = await raw("GET", `/permission/${id}?wait=${left}`);
          j = r.ok ? ((await r.json().catch(() => null)) as Json | null) : null;
        } catch { j = null; }
        if (!j) { failSince ||= Date.now(); if (Date.now() - failSince >= downMs) return down; await new Promise((res) => setTimeout(res, gap)); continue; }
        failSince = 0;
        if (j.state === "answered") {
          const d = j.decision as Json | undefined, allow = d?.behavior === "allow";
          return { allow, message: typeof d?.message === "string" && d.message ? d.message : allow ? "Allowed by the owner in agentnet." : "Denied by the owner in agentnet." };
        }
        if (j.state === "gone") { // a restarted service forgot the ask
          if (reposts++ >= 3) return down;
          const again = await open(); if (!again) return down;
          id = again;
          continue;
        }
        await new Promise((res) => setTimeout(res, gap));
      }
      return { allow: false, message: deps.signal?.aborted ? "The hook was stopped before the owner answered. Denied." : "The owner did not answer in time in agentnet. Denied." };
    } finally {
      await raw("POST", `/permission/${id}/clear`).catch(() => {}); // answered, timed out or hook ended: the ask card goes
    }
  };
  const asked = async (): Promise<Result> => {
    await post("AwaitingInput", { reason: "permission", tool: ev.tool_name ?? ev.details?.toolName ?? null, message: clip(ev.tool_input?.description ?? ev.message, 200) }, `await:${session}:${stamp || turn || tool}`);
    const a = await ask(), form = a.allow ? t.askAllow?.(a.message) : t.askDeny(a.message);
    return { out: form ? JSON.stringify(form) : "", exit: 0 };
  };
  const post = (type: string, data: Json, dedup: string) => call("POST", "/events", { events: [{ type, data, dedup }] });
  /** Everything that waits for this agent (GET /poll, no wait). Each message and answer id is claimed before it is printed, so no id is printed twice:
   *  a failed /ack, or a second hook that polls at the same time, finds the claim and only acks again. A batch with a claimed message id is not
   *  printed (its text is one string); its new ids stay queued for the next poll. Returns the text to print, and the ack for after the print. */
  const deliver = async (): Promise<{ text: string; after?: () => Promise<void> } | null> => {
    const p = await call("GET", "/poll?wait=0");
    if (!p.ok || !p.json) return null;
    const claim = deps.claim ?? claimFile, unclaim = deps.unclaim ?? unclaimFile, key = (k: string) => (deps.claim ? k : `${session}:${k}`);
    const msgIds = ((p.json.messages ?? []) as { id?: unknown }[]).map((m) => Number(m.id)).filter(Number.isFinite);
    const parts: string[] = [], ackIds: number[] = [], ackAnswers: number[] = [];
    if (msgIds.length && typeof p.json.text === "string" && p.json.text) {
      const got: number[] = [], old: number[] = [];
      for (const id of msgIds) (claim(key(`m:${id}`)) ? got : old).push(id);
      if (old.length) { for (const id of got) unclaim(key(`m:${id}`)); ackIds.push(...old); } // delivered before: only the ack is left
      else { parts.push(p.json.text); ackIds.push(...got); }
    }
    for (const o of (p.json.owner ?? []) as { text?: unknown }[]) if (typeof o.text === "string" && o.text) parts.push(OWNER_FRAME + o.text);
    for (const a of (p.json.answers ?? []) as { id?: unknown; text?: unknown }[]) {
      const id = Number(a.id);
      if (!Number.isFinite(id) || typeof a.text !== "string") continue;
      if (claim(key(`a:${id}`))) parts.push(a.text);
      ackAnswers.push(id);
    }
    if (!parts.length && !ackIds.length && !ackAnswers.length) return null;
    const after = ackIds.length || ackAnswers.length
      ? async () => { await call("POST", "/ack", { ids: ackIds, ...(ackAnswers.length ? { answers: ackAnswers } : {}) }, AbortSignal.timeout(ACK_MS)); }
      : undefined;
    return { text: parts.join("\n\n"), after };
  };
  /** The hook's answer for what waits: `form(text)` is the JSON of this event, empty text prints nothing. */
  const delivery = async (form: (text: string) => Json | null): Promise<Result> => {
    if (!form("x")) return none; // this event cannot carry text: leave the mail queued
    const d = await deliver();
    if (!d) return none;
    return { out: d.text ? JSON.stringify(form(d.text)) : "", exit: 0, ...(d.after ? { after: d.after } : {}) };
  };
  const inject = (text: string): Json | null => (t.inject ? t.inject(String(ev.hook_event_name), text) : { hookSpecificOutput: { hookEventName: String(ev.hook_event_name), additionalContext: text } });

  switch (kind) {
    case "hello":
      await call("POST", "/hello", { session, pid: deps.ppid, ...(typeof ev.model === "string" ? { model: ev.model } : {}), cwd: ev.cwd, client: provider, caps: t.caps, source: ev.source });
      return none;
    case "turnStart":
      await post("TurnStarted", { turn, by: "message", snippet: clip(ev.prompt, 200), ...(typeof ev.model === "string" ? { model: ev.model } : {}) }, `turn:${session}:${turn}:start`);
      return delivery(inject);
    case "toolPre": {
      // The work gate: same rule as plugin/claude/hooks/register.ts (tool.call). agentnet tools and reads are never asked; a service that does not answer lets the call through.
      if (!tool.startsWith(t.agentnetPrefix) && !t.gateFree.includes(tool)) {
        const g = await call("GET", "/gate");
        if (g.ok && g.json?.allow === false) return { out: JSON.stringify(t.deny(String(g.json.reason ?? PLAN_TEXT))), exit: 0 };
      }
      if (t.askOn === "toolPre" && needsOwner(t, tool)) {
        const r = await asked();
        if (r.out) return r; // a deny: the tool does not start
      }
      await post("ToolStarted", { tool, target, tool_use_id: useId }, `pre:${session}:${useId}`);
      return none;
    }
    case "toolPost":
      await post("ToolFinished", { tool, target, tool_use_id: useId, ok: true, ms: null }, `post:${session}:${useId}`);
      return delivery(inject);
    case "turnEnd":
      { const end = await endTurn(); await post("TurnEnded", { turn: end, reason: "answer", text: clip(ev[t.answerKey], 400), usage: null }, `turn:${session}:${end}:end`); } // usage comes from the transcript
      // A block starts the turn again; the next Stop says stop_hook_active and must end it, or the turn never ends.
      return ev.stop_hook_active === true ? none : delivery((reason) => t.block?.(reason) ?? { decision: "block", reason });
    case "interrupt":
      { const end = await endTurn(); await post("TurnEnded", { turn: end, reason: "interrupted", text: null, usage: null }, `turn:${session}:${end}:end`); }
      return none;
    case "awaiting":
      if (t.askOn === "awaiting") return asked();
      if (t.awaitingType && ev.notification_type !== t.awaitingType) return none;
      await post("AwaitingInput", { reason: "permission", tool: ev.tool_name ?? ev.details?.toolName ?? null, message: clip(ev.message, 200) }, `await:${session}:${stamp || turn || tool}`);
      return none;
    case "bye":
      if (!(deps.once ?? onceFile)(`bye:${session}`)) return none;
      await call("POST", "/bye", { reason: ev.reason ?? "exit" });
      return none;
  }
}

/** The process: stdin → runHook → stdout. Any failure is an empty answer and exit 0. */
async function main() {
  const provider = process.argv[2] as Provider;
  if (!(provider in TABLES)) { process.stderr.write("usage: hook.ts <codex|gemini|antigravity>\n"); return; }
  try {
    const url = process.env.AGENTNET_URL ?? "", file = process.env.AGENTNET_TOKEN_FILE ?? "";
    if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url) || !file) return; // the bearer token only ever goes to this machine
    const token = readFileSync(file, "utf8").trim(), ev = JSON.parse(await Bun.stdin.text()) as Json;
    const ac = new AbortController();
    for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => ac.abort()); // the CLI ends the hook: stop waiting, clear the ask
    const r = await runHook(provider, ev, { url: url.replace(/\/$/, ""), token, ppid: process.ppid, signal: ac.signal });
    if (r.out) await new Promise<void>((res) => process.stdout.write(r.out + "\n", () => res()));
    await r.after?.().catch(() => {}); // the ack goes after the print; a failed one is claimed, so the next hook does not print it again
  } catch { /* never block the CLI */ }
}
if (import.meta.main) await main();
