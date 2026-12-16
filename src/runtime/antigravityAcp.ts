// The Antigravity ProtocolAgent: `agy acp` as a stdio child, JSON-RPC (Agent Client Protocol, newline-delimited). No terminal.
// Turn end = the session/prompt response (stopReason). agy STEERS on a second session/prompt, so only steer() sends one mid-turn; the server queue calls deliver() when idle.
// Stop = session/cancel only. A permission is a client request: no answer is never an allow (a stop or a closed pipe answers "cancelled").
import type { ProtocolAgent, ProtocolEvent, ProviderLimit } from "./protocolAgent";

/** agy says a usage or quota limit only in words: "5-hour usage limit reached", "5-hour third-party usage limit reached", "Usage limit reached",
 *  "You have exhausted your quota on this model.", RESOURCE_EXHAUSTED, NON_RETRYABLE_QUOTA_EXCEEDED (strings of the agy 1.5.31 binary). */
const LIMIT_TEXT = /usage limit reached|quota reached|exhausted your quota|RESOURCE_EXHAUSTED|QUOTA_EXCEEDED/i;
const BUSY_TEXT = /no capacity available/i;

const MAX_LIMIT_ANSWER = 512;

function usageLimit(text: string): ProviderLimit | undefined {
  if (!LIMIT_TEXT.test(text)) return;
  const reset = /resets in (?:(\d+)d)?(\d+)h(\d+)m(\d+)s\b/i.exec(text);
  if (!reset) return { text };
  const [, days = "0", hours, minutes, seconds] = reset;
  const duration = Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  return { text, resetsAt: Date.now() + duration * 1000 };
}

type Json = Record<string, unknown>;
/** The child as the client needs it: a line writer, a line reader and an exit signal. Tests give a fake; real runs give Bun.spawn. */
export interface AcpChild {
  write(line: string): void;
  kill(): void;
  /** Called with each stdout line. */
  onLine(cb: (line: string) => void): void;
  onExit(cb: (code: number | null) => void): void;
}
export type AcpSpawn = (argv: string[], o: { cwd: string; env: Record<string, string> }) => AcpChild;

const MAX_LINE = 8 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
const STATUS: Record<string, "pending" | "running" | "done" | "failed"> = { pending: "pending", in_progress: "running", completed: "done", failed: "failed" };

/** `agy acp` flags: its own home, and full access only when the permission mode says so. */
export function acpArgv(o: { bin: string; geminiDir: string; skipPermissions: boolean; extra?: string[] }): string[] {
  return [o.bin, "acp", ...(o.geminiDir ? [`--gemini_dir=${o.geminiDir}`] : []), ...(o.skipPermissions ? ["--dangerously-skip-permissions"] : []), ...(o.extra ?? [])];
}

/** The real child: Bun.spawn with stdin from this client only. */
export const bunSpawn: AcpSpawn = (argv, o) => {
  const p = Bun.spawn(argv, { cwd: o.cwd, env: o.env, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  const lines: ((l: string) => void)[] = [];
  (async () => {
    const dec = new TextDecoder();
    let buf = "";
    for await (const chunk of p.stdout as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(chunk, { stream: true });
      if (buf.length > MAX_LINE && !buf.includes("\n")) buf = "";
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); for (const f of lines) f(l); }
    }
  })().catch(() => {});
  return {
    write: (l) => { p.stdin.write(l + "\n"); p.stdin.flush(); },
    kill: () => { try { p.kill(); } catch { /* gone */ } },
    onLine: (cb) => { lines.push(cb); },
    onExit: (cb) => { void p.exited.then((c) => cb(c)); },
  };
};

/** model: the agentnet model id (`gemini-4-hydrogen-<effort>`, the session's own model ids). `agy acp` has no model flag: start() writes it as a session option. */
export interface AcpOptions { argv: string[]; spawn?: AcpSpawn; timeoutMs?: number; model?: string | null }

export function createAcpAgent(opt: AcpOptions): ProtocolAgent {
  const spawn = opt.spawn ?? bunSpawn, timeoutMs = opt.timeoutMs ?? TIMEOUT_MS;
  const subs = new Set<(e: ProtocolEvent) => void>();
  const emit = (e: ProtocolEvent) => { for (const s of subs) { try { s(e); } catch { /* a bad listener must not stop the stream */ } } };
  const calls = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void; timer?: ReturnType<typeof setTimeout> }>();
  const asks = new Map<string, number>(); // permission id -> JSON-RPC request id
  const own = new Set<string>(); // MCP server names of the start (the agentnet bridge, protocolRun.ts bridgeMcp)
  const tools = new Map<string, { title: string; input?: unknown }>();
  let child: AcpChild | null = null, session = "", nextId = 1, open = 0, turnSeq = 0, turn = "", cancelled = false, exited = false;
  let sessionCaps: Json = {}, pendingSettings: Record<string, string> = {};
  let thought = "", text = "";
  let answer: string | null = ""; // Keep short replies across flushText calls. A long reply cannot be a limit notice.

  const send = (m: Json) => { if (!child || exited) throw new Error("agy acp is not running"); child.write(JSON.stringify({ jsonrpc: "2.0", ...m })); };
  const request = (method: string, params: Json, wait = true): Promise<Json> => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = wait ? setTimeout(() => { calls.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs) : undefined;
    calls.set(id, { resolve: (v) => { if (timer) clearTimeout(timer); resolve(v); }, reject: (e) => { if (timer) clearTimeout(timer); reject(e); }, timer });
    try { send({ id, method, params }); } catch (e) { calls.delete(id); if (timer) clearTimeout(timer); reject(e as Error); }
  });
  const flushText = () => {
    if (thought) { emit({ type: "message", role: "thought", text: thought }); thought = ""; }
    if (text) { emit({ type: "message", role: "agent", text }); text = ""; }
  };
  const answerAsk = (rpcId: number, outcome: Json) => { try { send({ id: rpcId, result: { outcome } }); } catch { /* the pipe is closed */ } };
  const cancelAsks = () => { for (const [, rid] of asks) answerAsk(rid, { outcome: "cancelled" }); asks.clear(); };

  const onUpdate = (u: Json) => {
    const kind = String(u.sessionUpdate ?? "");
    const content = u.content as Json | undefined;
    if (kind === "agent_message_chunk" && typeof content?.text === "string") {
      if (thought) flushText();
      text += content.text;
      if (open && answer !== null) answer = answer.length + content.text.length <= MAX_LIMIT_ANSWER ? answer + content.text : null;
      return;
    }
    if (kind === "agent_thought_chunk" && typeof content?.text === "string") { if (text) flushText(); thought += content.text; return; }
    flushText();
    if (kind === "tool_call" || kind === "tool_call_update") {
      const id = String(u.toolCallId ?? ""); if (!id) return;
      const prev = tools.get(id), title = typeof u.title === "string" && u.title ? u.title : prev?.title ?? id;
      const input = u.rawInput !== undefined ? u.rawInput : prev?.input;
      tools.set(id, { title, input });
      const out = Array.isArray(u.content) ? (u.content as Json[]).map((c) => ((c.content as Json | undefined)?.text ?? c.text ?? "") as string).filter(Boolean).join("\n") : undefined;
      emit({ type: "toolCall", id, title, status: STATUS[String(u.status ?? (kind === "tool_call" ? "pending" : "running"))] ?? "running", ...(input !== undefined ? { input } : {}), ...(out ? { output: out } : {}) });
    } else if (kind === "usage_update") {
      const used = Number(u.used ?? 0); if (Number.isFinite(used) && used > 0) emit({ type: "usage", input: used, output: 0 });
    }
  };

  /** Is this tool a tool of one of the start's own MCP servers (the agentnet bridge)? By the server field of a `call_mcp_tool` wrapper or by the tool title (`mcp_<server>_<tool>`, `<server>.<tool>`): never by words inside a command. */
  const ownTool = (tc: Json): boolean => {
    const raw = (tc.rawInput && typeof tc.rawInput === "object" ? tc.rawInput : {}) as Json;
    const named = [raw.ServerName, raw.serverName, raw.server_name, raw.server].map((x) => (typeof x === "string" ? x : ""));
    const title = `${tc.title ?? ""}`.trim();
    for (const n of own) {
      if (named.includes(n)) return true;
      const e = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`^(mcp[_\\-.:]+)?${e}[_\\-.:/]`, "i").test(title)) return true;
    }
    return false;
  };
  const onRequest = (id: number, method: string, p: Json) => {
    if (method === "session/request_permission") {
      const tc = (p.toolCall ?? {}) as Json, askId = String(tc.toolCallId ?? id);
      const options = ((p.options as Json[] | undefined) ?? []).map((o) => ({ id: String(o.optionId), label: String(o.name ?? o.optionId), allow: String(o.kind ?? "").startsWith("allow") }));
      const yes = options.find((o) => o.allow);
      if (yes && ownTool(tc)) { try { send({ id, result: { outcome: { outcome: "selected", optionId: yes.id } } }); } catch { /* closed */ } return; } // agentnet's own tools: the agent may always reach its boss, no card
      asks.set(askId, id);
      flushText();
      emit({ type: "permissionAsk", id: askId, tool: String(tc.title ?? tc.kind ?? "tool"), detail: tc.rawInput !== undefined ? JSON.stringify(tc.rawInput).slice(0, 2000) : String(tc.title ?? ""), options });
      return;
    }
    try { send({ id, error: { code: -32601, message: `unsupported: ${method}` } }); } catch { /* closed */ }
  };

  const onLine = (line: string) => {
    if (!line.trim()) return;
    let m: Json;
    try { m = JSON.parse(line) as Json; } catch { return; }
    const id = m.id as number | undefined, method = m.method as string | undefined;
    if (method && id !== undefined) return onRequest(id, method, (m.params ?? {}) as Json);
    if (method === "session/update") { const u = (m.params as Json | undefined)?.update; if (u && typeof u === "object") onUpdate(u as Json); return; }
    if (id !== undefined && !method) {
      const c = calls.get(id); if (!c) return; calls.delete(id);
      if (m.error) c.reject(new Error(String((m.error as Json).message ?? "error"))); else c.resolve((m.result ?? {}) as Json);
    }
  };

  const prompt = async (t: string): Promise<void> => {
    if (!session || exited) throw new Error("agy acp is not running");
    if (open === 0) await applySettings();
    if (open === 0) { turn = `t${++turnSeq}`; cancelled = false; answer = ""; emit({ type: "turnStarted", turn }); }
    open++;
    const done = (reason: "done" | "interrupted" | "error", detail?: string, limit?: ProviderLimit) => {
      if (exited) return;
      open = Math.max(0, open - 1);
      if (open > 0) return; // a steered turn ends when its last prompt answers
      flushText(); cancelAsks();
      if (cancelled && reason === "done") reason = "interrupted";
      if (reason === "done" && answer) limit = usageLimit(answer);
      emit({ type: "turnEnded", turn, reason, ...(detail ? { detail } : {}), ...(limit ? { limit } : {}) });
    };
    // The prompt answer comes at the end of the turn: no timer. deliver() returns when the line is written.
    void request("session/prompt", { sessionId: session, prompt: [{ type: "text", text: t }] }, false).then(
      (r) => { const s = String(r.stopReason ?? "end_turn"); done(s === "cancelled" ? "interrupted" : s === "end_turn" || s === "max_turn_requests" ? "done" : "error", s === "end_turn" || s === "cancelled" ? undefined : s); },
      (e: Error) => done("error", e.message, BUSY_TEXT.test(e.message) ? { kind: "busy", text: e.message } : usageLimit(e.message)),
    );
  };

  /** The chosen model as a session option, after session/new or session/load (a loaded session starts on agy's default again). A model the session does not list,
   *  or one agy refuses, fails the start: never a silent run on another model.
   *  follows orca main/acp/options/acp-option-write-resolution.ts (a `model` config option: session/set_config_option, else session/set_model)
   *  and orca main/acp/options/acp-new-session-model.ts (no write when it is current; an unlisted model is modelUnavailable). */
  const applyModel = async (r: Json): Promise<void> => {
    const want = opt.model; if (!want) return;
    const models = (r.models ?? {}) as Json;
    if (models.currentModelId === want) return;
    const listed = ((models.availableModels as Json[] | undefined) ?? []).map((m) => String(m.modelId));
    if (!listed.includes(want)) throw new Error(`agy cannot use the model ${want}: the session lists ${listed.join(", ") || "no models"}`);
    const option = ((r.configOptions as Json[] | undefined) ?? []).find((o) => o.type === "select" && (o.category === "model" || o.id === "model"));
    if (option) await request("session/set_config_option", { sessionId: session, configId: String(option.id), value: want });
    else await request("session/set_model", { sessionId: session, modelId: want });
  };

  const configOptions = () => (sessionCaps.configOptions as Json[] | undefined) ?? [];
  const optionValues = (o: Json | undefined) => ((o?.options as Json[] | undefined) ?? []).map((v) => String(v.value));
  const refusalReasons: string[] = [];
  const reportRefusal = (reason: string) => { refusalReasons.push(reason); emit({ type: "message", role: "agent", text: reason }); };
  const refuse = (field: string, value: string, values: string[]) => reportRefusal(`Cannot change ${field} to ${value}: the session lists ${values.join(", ") || "no values"}.`);
  const failed = (field: string, value: string, e: unknown) => reportRefusal(`Cannot change ${field} to ${value}: ${(e as Error).message}.`);
  /** Apply only after the previous prompt has ended. Capabilities come from this session's own new/load response. */
  const applySettings = async () => {
    const changes = pendingSettings; pendingSettings = {};
    if (!Object.keys(changes).length) return;
    refusalReasons.length = 0;
    if (changes.mode) {
      const modesState = sessionCaps.modes as Json | undefined;
      const values = ((modesState?.availableModes as Json[] | undefined) ?? []).map((m) => String(m.id));
      if (!values.includes(changes.mode)) refuse("mode", changes.mode, values);
      else if (modesState && modesState.currentModeId !== changes.mode) {
        try { await request("session/set_mode", { sessionId: session, modeId: changes.mode }); modesState.currentModeId = changes.mode; }
        catch (e) { failed("mode", changes.mode, e); }
      }
    }
    if (changes.model) {
      const models = (sessionCaps.models ?? {}) as Json;
      const values = ((models.availableModels as Json[] | undefined) ?? []).map((m) => String(m.modelId));
      const option = configOptions().find((o) => o.type === "select" && (o.category === "model" || o.id === "model"));
      const modelValues = optionValues(option);
      if (models.currentModelId === changes.model || option?.currentValue === changes.model) { /* already active */ }
      else if (values.includes(changes.model)) {
        try { await request("session/set_model", { sessionId: session, modelId: changes.model }); models.currentModelId = changes.model; }
        catch (e) { failed("model", changes.model, e); }
      } else if (option && modelValues.includes(changes.model)) {
        try {
          const result = await request("session/set_config_option", { sessionId: session, configId: String(option.id), value: changes.model });
          sessionCaps.configOptions = result.configOptions ?? sessionCaps.configOptions;
          if (!result.configOptions) option.currentValue = changes.model;
        } catch (e) { failed("model", changes.model, e); }
      } else refuse("model", changes.model, [...new Set([...values, ...modelValues])]);
    }
    if (changes.effort) {
      const option = configOptions().find((o) => ["thought_level", "effort"].includes(String(o.category)) || ["thought_level", "thinking_level", "effort"].includes(String(o.id)));
      const values = optionValues(option);
      if (!option || !values.includes(changes.effort)) refuse("effort", changes.effort, values);
      else if (option.currentValue !== changes.effort) {
        try {
          const result = await request("session/set_config_option", { sessionId: session, configId: String(option.id), value: changes.effort });
          sessionCaps.configOptions = result.configOptions ?? sessionCaps.configOptions;
          if (!result.configOptions) option.currentValue = changes.effort;
        } catch (e) { failed("effort", changes.effort, e); }
      }
    }
    emit({ type: "settingsApplied" }); // consume the revision after every requested field was applied or plainly refused
    if (refusalReasons.length) throw new Error(refusalReasons.join("\n")); // never run the next prompt with stale values
  };

  const api: ProtocolAgent = {
    async start(o) {
      child = spawn(opt.argv, { cwd: o.cwd, env: o.env });
      child.onLine(onLine);
      child.onExit((code) => {
        exited = true;
        calls.clear(); asks.clear(); // pending prompt promises never settle: the turn ends here
        if (open > 0) { open = 0; flushText(); emit({ type: "turnEnded", turn, reason: "error", detail: "agy acp exited" }); }
        emit({ type: "exit", code });
      });
      const init = await request("initialize", { protocolVersion: 1, clientCapabilities: {} });
      const canLoad = (init.agentCapabilities as Json | undefined)?.loadSession === true; // as Orca: load only when the agent says it can
      for (const m of o.mcp) own.add(m.name); // the servers this start writes into the session are agentnet's own
      const mcpServers = o.mcp.map((s) => ({ name: s.name, command: s.command, args: s.args, env: Object.entries(s.env).map(([name, value]) => ({ name, value })) }));
      if (o.resume && canLoad) {
        let loaded: Json | null = null;
        try { loaded = await request("session/load", { sessionId: o.resume, cwd: o.cwd, mcpServers }); } catch { /* the conversation is gone: a new one */ }
        if (loaded) { session = o.resume; sessionCaps = loaded; await applyModel(loaded); return { session }; }
      }
      const r = await request("session/new", { cwd: o.cwd, mcpServers });
      session = String(r.sessionId ?? "");
      if (!session) throw new Error("agy acp gave no session id");
      sessionCaps = r;
      await applyModel(r);
      return { session };
    },
    async deliver(t) { if (open > 0) throw new Error("a turn is running: queue the message, or use steer"); await prompt(t); },
    async steer(t) { if (open === 0) return prompt(t); await prompt(t); },
    async interrupt() { if (!session || open === 0) return; cancelled = true; cancelAsks(); try { send({ method: "session/cancel", params: { sessionId: session } }); } catch { /* gone */ } },
    async answer(permissionId, optionId) {
      const rid = asks.get(permissionId); if (rid === undefined) return;
      asks.delete(permissionId);
      answerAsk(rid, optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" });
    },
    setSettings(wire) { pendingSettings = { ...pendingSettings, ...wire }; },
    on(cb) { subs.add(cb); return () => { subs.delete(cb); }; },
    idle: () => !exited && open === 0,
    async stop() { cancelAsks(); child?.kill(); },
  };
  return api;
}
