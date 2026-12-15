#!/usr/bin/env bun
// agentnet-hook: the one command hook for Codex and Gemini. One hook JSON on stdin, neutral agentnet events out
// (POST /events), the answer the CLI expects on stdout. It never blocks the CLI: a service that is down or slow
// gives an empty answer and exit 0 inside 3 s. Only the work gate may deny, and only when the service says so.
// Design: docs/plans/codex-gemini-adapters.md section 3. Usage: bun hook.ts <codex|gemini>.
// Ideas (not code) from emdash (Apache-2.0): write each CLI's own hooks once, map them to one status vocabulary.
import { closeSync, openSync, statSync, utimesSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Json = Record<string, any>;
type Kind = "hello" | "turnStart" | "toolPre" | "toolPost" | "turnEnd" | "interrupt" | "awaiting" | "bye";
type Provider = "codex" | "gemini";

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
}
export const TABLES: Record<Provider, Table> = {
  codex: {
    events: { SessionStart: "hello", UserPromptSubmit: "turnStart", PreToolUse: "toolPre", PostToolUse: "toolPost", Stop: "turnEnd", Interrupt: "interrupt", PermissionRequest: "awaiting" },
    agentnetPrefix: "mcp__agentnet__", gateFree: [], turnId: "turn_id", toolUseId: "tool_use_id", answerKey: "last_assistant_message", awaitingType: null,
    caps: ["hooks", "mcp"],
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
    caps: ["hooks", "mcp"],
    deny: (reason) => ({ decision: "deny", reason }),
    // BeforeTool is the one gate: shell, writes and MCP tools outside agentnet ask the owner; the rest passes. An allow prints nothing.
    askOn: "toolPre", askTools: ["run_shell_command", "write_file", "replace"], askMcpPrefix: "mcp_",
    askAllow: null,
    askDeny: (reason) => ({ decision: "deny", reason }),
  },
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
}
/** The owner's time to answer. The hook timeout in the CLI config must be longer: ASK_HOOK_TIMEOUT_S. */
export const ASK_WAIT_MS = 600_000, ASK_HOOK_TIMEOUT_S = 660;
const POLL_WAIT_S = 25;
export interface Result { out: string; exit: 0 }

const PLAN_TEXT = "agentnet plan gate: set your plan first (mcp__agentnet__plan_set)";
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

/** A marker file per key, 30 s long: a second hook process for the same key sees it and stays quiet. */
export function onceFile(key: string): boolean {
  const f = join(tmpdir(), `agentnet-hook-${key.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120)}`);
  try { const age = Date.now() - statSync(f).mtimeMs; if (age < 30_000) return false; utimesSync(f, new Date(), new Date()); return true; }
  catch { try { closeSync(openSync(f, "wx")); return true; } catch { return false; } }
}

/** Does this Gemini tool call need the owner? */
const needsOwner = (t: Table, tool: string) => t.askTools.includes(tool) || (!!t.askMcpPrefix && tool.startsWith(t.askMcpPrefix) && !tool.startsWith(t.agentnetPrefix));

export async function runHook(provider: Provider, ev: Json, deps: Deps): Promise<Result> {
  const none: Result = { out: "", exit: 0 }, t = TABLES[provider], kind = t.events[String(ev.hook_event_name)];
  if (!kind || !deps.token) return none;
  const http = deps.fetch ?? fetch, signal = AbortSignal.timeout(deps.budgetMs ?? 2500);
  const call = async (method: string, path: string, body?: Json): Promise<{ ok: boolean; json: Json | null }> => {
    try {
      const r = await http(deps.url + path, { method, signal, headers: { authorization: `Bearer ${deps.token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { ok: r.ok, json: (await r.json().catch(() => null)) as Json | null };
    } catch { return { ok: false, json: null }; }
  };
  const session = String(ev.session_id ?? ""), stamp = String(ev.timestamp ?? ""), tool = String(ev.tool_name ?? "");
  const turn = t.turnId ? String(ev[t.turnId] ?? "") : stamp; // Gemini: the timestamp of the hook stands for the turn
  const useId = t.toolUseId ? String(ev[t.toolUseId] ?? "") : stamp;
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

  switch (kind) {
    case "hello":
      await call("POST", "/hello", { session, pid: deps.ppid, ...(typeof ev.model === "string" ? { model: ev.model } : {}), cwd: ev.cwd, client: provider, caps: t.caps, source: ev.source });
      return none;
    case "turnStart":
      await post("TurnStarted", { turn, by: "message", snippet: clip(ev.prompt, 200), ...(typeof ev.model === "string" ? { model: ev.model } : {}) }, `turn:${session}:${turn}:start`);
      return none;
    case "toolPre": {
      // The work gate: same rule as plugin/hooks/register.ts (tool.call). agentnet tools and reads are never asked; a service that does not answer lets the call through.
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
      return none;
    case "turnEnd":
      await post("TurnEnded", { turn, reason: "answer", text: clip(ev[t.answerKey], 400), usage: null }, `turn:${session}:${turn}:end`); // usage comes from the transcript
      return none;
    case "interrupt":
      await post("TurnEnded", { turn, reason: "interrupted", text: null, usage: null }, `turn:${session}:${turn}:end`);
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
  if (!(provider in TABLES)) { process.stderr.write("usage: hook.ts <codex|gemini>\n"); return; }
  try {
    const url = process.env.AGENTNET_URL ?? "", file = process.env.AGENTNET_TOKEN_FILE ?? "";
    if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url) || !file) return; // the bearer token only ever goes to this machine
    const token = readFileSync(file, "utf8").trim(), ev = JSON.parse(await Bun.stdin.text()) as Json;
    const ac = new AbortController();
    for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => ac.abort()); // the CLI ends the hook: stop waiting, clear the ask
    const r = await runHook(provider, ev, { url: url.replace(/\/$/, ""), token, ppid: process.ppid, signal: ac.signal });
    if (r.out) process.stdout.write(r.out + "\n");
  } catch { /* never block the CLI */ }
}
if (import.meta.main) await main();
