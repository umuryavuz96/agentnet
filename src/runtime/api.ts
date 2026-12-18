// The api adapter: an agent that runs as a loop inside the server, over an OpenAI-compatible chat endpoint
// (POST <baseUrl>/chat/completions with function tools). No process, no terminal. It talks to agentnet over the same HTTP API
// the plugin uses, with the agent's own token: hello, poll, ack, events and the tool routes (plugin/shared/tools.ts ROUTES).
// The endpoint, the key's env var name, the models and the turn limit come from one config entry (apiConfig); no provider or
// model name is typed here. Design: docs/research/provider-agnostic.md §2 row api, migration step 4.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { db } from "../core/db";
import { accountDir } from "../core/layout";
import { DEFAULT_HOST, PORT, ROOT } from "../core/config";
import type { Connect } from "./connect";
import type { Caps, Command, Handle, HistoryItem, ModelInfo, Runtime, StartResult, Tok, Usage } from "./types";
import { API_SETUP, unwritten } from "./setup";

export const API_KIND = "api";
const CAPS: Caps = { resume: true, sleep: true, transcript: false, screen: false, permissions: false, interrupt: false, mcp: false, plugin: false, channels: false, ownDir: false, accountWindows: false, process: false };

/** The one config entry: `api` in <AGENTNET_HOME>/config/runtimes.json (AGENTNET_RUNTIMES_FILE wins). */
export interface ApiModel extends ModelInfo { id: string; /** Per-model context limit from the API runtime's own config entry. */ window?: number }
export interface ApiConfig { baseUrl: string; keyEnv?: string; models: ApiModel[]; maxTurns?: number; tools?: string[] }
export const runtimesFile = () => process.env.AGENTNET_RUNTIMES_FILE ?? join(ROOT, "config", "runtimes.json");
export function apiConfig(file = runtimesFile()): ApiConfig | null {
  try { const c = (JSON.parse(readFileSync(file, "utf8")) as { api?: ApiConfig }).api; return c?.baseUrl ? { ...c, models: c.models ?? [] } : null; } catch { return null; }
}
/** The account folder of the API row (accounts/api-main, 0700): `api.key` holds the endpoint's key (0600). The endpoint itself is the `api` entry of runtimes.json. */
export const apiAccountHome = (): string => accountDir(API_KIND, "main");
export const API_KEY_FILE = "api.key";
/** The key of the endpoint: the variable the config names, else the account's key file. Never logged. */
export function apiKey(c: ApiConfig, env: Record<string, string | undefined> = process.env, dir = apiAccountHome()): string | undefined {
  const v = c.keyEnv ? env[c.keyEnv] : undefined;
  if (v) return v;
  try { return readFileSync(join(dir, API_KEY_FILE), "utf8").trim() || undefined; } catch { return undefined; }
}
/** How the owner connects the API row (connect.ts): one `endpoint` method (base URL, model, key). Connected when an endpoint is set and a key is there. */
export const apiConnect: Connect = {
  kind: API_KIND,
  label: "API endpoint",
  method: { kind: "endpoint", label: "Add an endpoint", hint: "Any OpenAI-compatible chat endpoint." },
  home: apiAccountHome,
  env: () => ({}),
  status: {
    argv: null,
    parse: (_o, _e, _d, has) => {
      const c = apiConfig();
      return c && (has(API_KEY_FILE) || (c.keyEnv && process.env[c.keyEnv])) ? { connected: true, account: "Endpoint" } : { connected: false, account: null };
    },
  },
  endpoint: {
    /** The `api` entry of runtimes.json; the other keys of the file stay. */
    write(v) {
      const file = runtimesFile();
      let all: Record<string, unknown> = {};
      try { const j = JSON.parse(readFileSync(file, "utf8")) as unknown; if (j && typeof j === "object" && !Array.isArray(j)) all = j as Record<string, unknown>; } catch { /* no file yet */ }
      all[API_KIND] = { ...(apiConfig(file) ?? {}), baseUrl: v.baseUrl, keyEnv: "AGENTNET_API_KEY", models: [{ id: v.model }] };
      mkdirSync(join(file, ".."), { recursive: true });
      const tmp = `${file}.tmp`; writeFileSync(tmp, JSON.stringify(all, null, 2) + "\n"); renameSync(tmp, file);
    },
  },
  key: { file: API_KEY_FILE, env: "AGENTNET_API_KEY", accept: (k) => /^[\x21-\x7e]{8,4096}$/.test(k) },
  logout: { files: [API_KEY_FILE] },
};

/** The agentnet tools an api agent gets, unless the config names its own list. */
export const API_TOOLS = ["send", "inbox", "report", "set_status", "plan_set", "step_done", "step_add"];
const DEFAULT_TURNS = 8;
const POLL_S = 25;

type Json = Record<string, unknown>;
interface Msg { role: "system" | "user" | "assistant" | "tool"; content: string | null; tool_calls?: Call[]; tool_call_id?: string }
interface Call { id: string; type: "function"; function: { name: string; arguments: string } }
/** The shared tool data (plugin/shared/tools.ts, the table every CLI plugin reads): the schema, the route, the description. Never copied by hand. */
interface ToolData { SCHEMAS: Record<string, Json>; ROUTES: Record<string, (a: Json) => { method: string; path: string; body?: Json }>; describe: (id: string) => string }
export const toolData = async (): Promise<ToolData> => {
  const reg = await import("../../plugin/shared/tools"), caps = await import("../core/capabilities");
  return { SCHEMAS: reg.SCHEMAS, ROUTES: reg.ROUTES, describe: caps.descriptionOf };
};

/** One agent's loop: its token, its conversation, its queue. */
interface Loop { id: string; name: string; token: string; model: string; messages: Msg[]; queue: string[]; stop: AbortController; running: Promise<void> | null; wake: () => void; spec: import("./types").StartSpec }
export interface ApiDeps { fetch?: typeof fetch; base?: string; config?: () => ApiConfig | null; env?: Record<string, string | undefined>;
  /** The names of the connections an agent may use (by agent id). Default: the service's own answer (connections/grants.ts). */
  connections?: (agentId: string) => string[] | Promise<string[]>;
  /** Where the connections answer: `<gateway>/connections/<name>/mcp`. Default: the service's own address. */
  gateway?: string }
/** A tool of a connection as the endpoint sees it: `<connection>__<tool>`, a function name the endpoint accepts. */
interface ConnTool { fn: string; connection: string; tool: string; description: string; parameters: Json }
const CONN_TTL_MS = 5 * 60_000;

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const toUsage = (raw: Json): Usage => ({ input: n(raw.prompt_tokens), output: n(raw.completion_tokens), cacheRead: n((raw.prompt_tokens_details as Json | undefined)?.cached_tokens ?? raw.cached_tokens), cacheWrite: 0, turns: 1 });

export function apiRuntime(deps: ApiDeps = {}): Runtime & { loops: Map<string, Loop> } {
  const http = deps.fetch ?? fetch, cfg = deps.config ?? (() => apiConfig()), env = deps.env ?? process.env;
  const base = () => deps.base ?? env.AGENTNET_URL ?? `http://${DEFAULT_HOST}:${PORT}/api/v1/agentnet`;
  const loops = new Map<string, Loop>();
  let tools: Promise<ToolData> | null = null;

  /** One call on the agentnet API with the agent's token. */
  const agentnet = async (l: Loop, method: string, path: string, body?: Json, signal?: AbortSignal): Promise<{ status: number; text: string }> => {
    const r = await http(base() + path, { method, signal, headers: { authorization: `Bearer ${l.token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, text: await r.text() };
  };
  const events = (l: Loop, list: Json[]) => agentnet(l, "POST", "/events", { events: list }).catch(() => null);

  const modelOf = (c: ApiConfig, asked: string | null): string => c.models.find((m) => m.id === asked)?.id ?? c.models[0]?.id ?? asked ?? "";
  const priceOf = (c: ApiConfig, model: string, u: Usage): number | null => {
    const m = c.models.find((x) => x.id === model); if (!m || m.in === undefined || m.out === undefined) return null;
    return (u.input * m.in + u.output * m.out + u.cacheRead * (m.cacheRead ?? m.in)) / 1e6;
  };

  // The connectors of an agent: this runtime writes no files, so it is the MCP client itself. It lists each connection's tools at the
  // service's gateway with the agent's token (the gateway cuts them to the agent's grant) and calls them there.
  const gateway = () => (deps.gateway ?? new URL(base()).origin).replace(/\/$/, "");
  const namesOf = deps.connections ?? (async (id: string) => (await import("../net/connections/grants")).connectionsOf(id));
  const rpc = async (l: Loop, connection: string, method: string, params: Json): Promise<Json | null> => {
    const r = await http(`${gateway()}/connections/${connection}/mcp`, { method: "POST", signal: l.stop.signal, headers: { authorization: `Bearer ${l.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const t = await r.text(), line = t.startsWith("{") ? t : t.split("\n").find((x) => x.startsWith("data: "))?.slice(6) ?? "";
    try { return (JSON.parse(line) as { result?: Json }).result ?? null; } catch { return null; }
  };
  const connTools = new Map<string, { at: number; tools: ConnTool[] }>();
  async function connectorsOf(l: Loop): Promise<ConnTool[]> {
    const had = connTools.get(l.id); if (had && Date.now() - had.at < CONN_TTL_MS) return had.tools;
    const out: ConnTool[] = [];
    for (const c of await Promise.resolve(namesOf(l.id)).catch(() => [] as string[])) {
      const list = await rpc(l, c, "tools/list", {}).catch(() => null);
      for (const t of (Array.isArray(list?.tools) ? list.tools : []) as { name?: string; description?: string; inputSchema?: Json }[]) {
        const fn = `${c}__${t.name}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
        if (t.name && !out.some((x) => x.fn === fn)) out.push({ fn, connection: c, tool: t.name, description: String(t.description ?? "").slice(0, 1000), parameters: t.inputSchema ?? { type: "object", properties: {} } });
      }
    }
    connTools.set(l.id, { at: Date.now(), tools: out });
    return out;
  }

  /** One turn: the endpoint is called until it answers with no tool call or the turn limit is reached. */
  async function turn(l: Loop, text: string): Promise<void> {
    const c = cfg(); if (!c) return;
    const td = await (tools ??= toolData()), names = (c.tools ?? API_TOOLS).filter((t) => td.SCHEMAS[t] && td.ROUTES[t]);
    const conn = await connectorsOf(l);
    const fns = [...names.map((name) => ({ type: "function", function: { name, description: td.describe(name), parameters: td.SCHEMAS[name] } })), ...conn.map((t) => ({ type: "function", function: { name: t.fn, description: t.description, parameters: t.parameters } }))];
    const turnId = `${l.id}:${Date.now()}`, started = Date.now(), total: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 };
    await events(l, [{ type: "TurnStarted", data: { turn: turnId, by: "message", prompt: text }, dedup: `turn:${turnId}:start` }]);
    l.messages.push({ role: "user", content: text });
    let answer: string | null = null, reason = "answer";
    try {
      for (let i = 0; i < (c.maxTurns ?? DEFAULT_TURNS); i++) {
        const key = apiKey(c, env);
        const r = await http(c.baseUrl.replace(/\/$/, "") + "/chat/completions", { method: "POST", signal: l.stop.signal, headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify({ model: l.model, messages: l.messages, tools: fns }) });
        // A failed turn ends as reason "error" with a fixed phrase: the status or the shape. The body is never copied (it may echo a key).
        if (!r.ok) { reason = "error"; answer = `endpoint ${r.status}`; break; }
        const j = await r.json().catch(() => null) as { choices?: { message?: Msg }[]; usage?: Json } | null;
        if (!j) { reason = "error"; answer = "endpoint answer is not JSON"; break; }
        const u = toUsage(j.usage ?? {}); total.input += u.input; total.output += u.output; total.cacheRead += u.cacheRead; total.turns++;
        const m = j.choices?.[0]?.message;
        if (!m) { reason = "error"; answer = "endpoint answer has no choices"; break; }
        l.messages.push({ role: "assistant", content: m.content ?? null, ...(m.tool_calls?.length ? { tool_calls: m.tool_calls } : {}) });
        if (!m.tool_calls?.length) { answer = m.content ?? ""; break; }
        for (const call of m.tool_calls) {
          const name = call.function.name, t0 = Date.now();
          let args: Json = {}; try { args = JSON.parse(call.function.arguments || "{}") as Json; } catch { /* bad json: empty args */ }
          await events(l, [{ type: "ToolStarted", data: { tool: name, target: typeof args.to === "string" ? args.to : null, tool_use_id: call.id } }]);
          let out: string, ok = true;
          const ct = conn.find((t) => t.fn === name);
          if (ct) { // a connector's tool: called at the gateway, which checks the agent's grant again
            const res = await rpc(l, ct.connection, "tools/call", { name: ct.tool, arguments: args }).catch(() => null), parts = (Array.isArray(res?.content) ? res.content : []) as { type?: string; text?: string }[];
            out = res ? parts.map((x) => (x.type === "text" ? x.text ?? "" : `[${x.type}]`)).join("\n") : `${ct.connection} did not answer`; ok = !!res && res.isError !== true;
          }
          else if (!names.includes(name)) { out = `unknown tool ${name}`; ok = false; }
          else { const rt = td.ROUTES[name]!(args), res = await agentnet(l, rt.method, rt.path, rt.body, l.stop.signal).catch((e) => ({ status: 0, text: String(e) })); out = res.text; ok = res.status >= 200 && res.status < 300; }
          await events(l, [{ type: "ToolFinished", data: { tool: name, target: typeof args.to === "string" ? args.to : null, ok, ms: Date.now() - t0, tool_use_id: call.id } }]);
          l.messages.push({ role: "tool", tool_call_id: call.id, content: out });
        }
        if (i === (c.maxTurns ?? DEFAULT_TURNS) - 1) reason = "turn-limit";
      }
    } catch (e) { if (l.stop.signal.aborted) return; reason = "error"; answer = (e as Error).message; }
    const usd = priceOf(c, l.model, total);
    await events(l, [
      { type: "TurnEnded", data: { turn: turnId, reason, durationMs: Date.now() - started, text: answer, usage: { model: l.model, prompt_tokens: total.input, completion_tokens: total.output, cached_tokens: total.cacheRead } }, dedup: `turn:${turnId}:end` },
      ...(usd == null ? [] : [{ type: "CostMeasured", data: { usd: Math.round((usd + (costSoFar.get(l.id) ?? 0)) * 1e6) / 1e6, src: "tokens" } }]),
    ]);
    if (usd != null) costSoFar.set(l.id, (costSoFar.get(l.id) ?? 0) + usd);
  }
  const costSoFar = new Map<string, number>();

  /** Poll for mail, hand it to a turn, repeat until stopped. */
  async function run(l: Loop): Promise<void> {
    while (!l.stop.signal.aborted) {
      if (l.queue.length) { await turn(l, l.queue.shift()!); continue; }
      const res = await agentnet(l, "GET", `/poll?wait=${POLL_S}`, undefined, l.stop.signal).catch(() => null);
      if (l.stop.signal.aborted) return;
      if (!res || res.status !== 200) { await new Promise((r) => setTimeout(r, 500)); continue; }
      const j = JSON.parse(res.text || "{}") as { messages?: { id: number }[]; text?: string | null; owner?: { text: string }[] };
      if (j.messages?.length) await agentnet(l, "POST", "/ack", { ids: j.messages.map((m) => m.id) }).catch(() => null);
      for (const o of j.owner ?? []) l.queue.push(o.text);
      if (j.text) l.queue.push(j.text);
    }
  }

  /** The conversation so far, from the agent's own events: each TurnStarted prompt and the TurnEnded text after it. */
  function replay(id: string): Msg[] {
    try {
      const rows = db().query("SELECT type, data FROM agent_events WHERE agent_id = ? AND type IN ('TurnStarted', 'TurnEnded') ORDER BY seq").all(id) as { type: string; data: string }[];
      return rows.flatMap((r): Msg[] => { const d = JSON.parse(r.data) as Json; return r.type === "TurnStarted" && typeof d.prompt === "string" ? [{ role: "user" as const, content: d.prompt }] : r.type === "TurnEnded" && typeof d.text === "string" ? [{ role: "assistant" as const, content: d.text }] : []; });
    } catch { return []; }
  }

  /** The start spec of a live row of this kind, read from the store: what a restart needs when no loop is in memory. */
  function specOf(name: string, by: string): import("./types").StartSpec | null {
    try {
      const r = db().query("SELECT id, name, token_file, model, project FROM agents WHERE name = ? AND provider = ? AND archived_at IS NULL ORDER BY gen DESC LIMIT 1").get(name, API_KIND) as { id: string; name: string; token_file: string | null; model: string | null; project: string | null } | null;
      return r?.token_file ? { id: r.id, name: r.name, session: "", tokenFile: r.token_file, conversation: r.id, model: r.model, launch: { argv: [], env: {}, cwd: r.project ?? "" }, by } : null;
    } catch { return null; }
  }
  const lastCost = (id: string): number => {
    try { const r = db().query("SELECT data FROM agent_events WHERE agent_id = ? AND type = 'CostMeasured' ORDER BY seq DESC LIMIT 1").get(id) as { data: string } | null; return n((r ? JSON.parse(r.data) as Json : {}).usd); } catch { return 0; }
  };
  const handleOf = (l: Loop): Handle => ({ agent: l.name, session: "", pid: null, conversation: l.id, project: l.spec.launch.cwd });
  const none = (): never => { throw new Error("The api runtime runs no command line."); };
  const cmd: Command = { bin: () => "", passEnv: [], withStatus: (a) => a, statusSettings: none, argvHead: () => 0, keptArgs: (a) => a, freshArgv: (a) => a, resumeArgv: (a) => a, setFlag: (a) => a, pickFlags: (a) => a, launcherArgs: (a) => a, directorFlags: () => [], startScript: none, directorCommand: none, authStatus: "", hasConversation: () => true, ensureConversation: () => true };

  const rt: Runtime & { loops: Map<string, Loop> } = {
    kind: API_KIND, label: "API endpoint", caps: CAPS, ...unwritten(API_SETUP), cmd, loops, connect: apiConnect,
    launch: none,
    prepareConfig: () => { throw new Error("The api runtime has no config folder."); },
    beforeStart: () => ({}),
    env: () => ({}),
    async start(spec): Promise<StartResult> {
      const c = cfg(); if (!c) return { state: "failed", detail: `No api entry in ${runtimesFile()}.` };
      const old = loops.get(spec.name); if (old) await rt.stop(handleOf(old));
      let token: string; try { token = readFileSync(spec.tokenFile, "utf8").trim(); } catch { return { state: "failed", detail: "The agent's token file cannot be read." }; }
      const l: Loop = { id: spec.id, name: spec.name, token, model: modelOf(c, spec.model), messages: replay(spec.id), queue: spec.prompt ? [spec.prompt] : [], stop: new AbortController(), running: null, wake: () => {}, spec };
      const hi = await agentnet(l, "POST", "/hello", { session: spec.id, pid: null, client: API_KIND, model: l.model, plugin: null }).catch((e) => ({ status: 0, text: String(e) }));
      if (hi.status !== 200) return { state: "failed", detail: `hello failed: ${hi.status}` };
      loops.set(spec.name, l);
      costSoFar.set(l.id, lastCost(l.id)); // the cost so far survives a restart: the next CostMeasured adds to it
      l.running = run(l).catch(() => {});
      return { state: "done" };
    },
    async stop(h) {
      const l = loops.get(h.agent); if (!l) return false;
      l.stop.abort(); loops.delete(h.agent); await l.running; return true;
    },
    async restart(agent, o) {
      const l = loops.get(agent), spec = l ? { ...l.spec, prompt: undefined, by: o.by } : specOf(agent, o.by);
      if (!spec) return { ok: false, code: "not-found", detail: `${agent} has no live api row.` };
      return { ok: true, session: "", done: (l ? rt.stop(handleOf(l)) : Promise.resolve(true)).then(() => rt.start(spec)) };
    },
    async send(h, msg) {
      const l = loops.get(h.agent); if (!l) return { ok: false, code: "not-running", detail: `${h.agent} has no running loop.` };
      l.queue.push(msg.text); return { ok: true, session: "" };
    },
    async history(h, o): Promise<HistoryItem[]> {
      const id = h.conversation ?? loops.get(h.agent)?.id; if (!id) return [];
      try {
        const rows = db().query("SELECT seq, ts, type FROM agent_events WHERE agent_id = ? AND type IN ('TurnStarted', 'ToolFinished', 'TurnEnded') ORDER BY seq").all(id) as { seq: number; ts: number; type: string }[];
        const items = rows.map((r) => ({ id: String(r.seq), ts: r.ts, kind: r.type === "TurnStarted" ? "user" : r.type === "ToolFinished" ? "tool" : "assistant" }));
        return o?.max ? items.slice(-o.max) : items;
      } catch { return []; }
    },
    transcriptPath: () => null,
    transcriptDir: () => "",
    transcriptFile: () => "",
    transcriptFiles: () => [],
    usage: (raw) => toUsage(raw),
    tokens(raw): Tok { const u = toUsage(raw); return [u.input, u.output, u.cacheRead, 0, 0, 1]; },
    models: () => (cfg()?.models ?? []).map(({ id, window, ...m }) => {
      const contextWindow = window ?? m.contextWindow;
      return { ...m, match: m.match ?? id, ...(contextWindow ? { contextWindow } : {}) };
    }),
  };
  return rt;
}
