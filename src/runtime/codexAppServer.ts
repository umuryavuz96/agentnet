// The Codex adapter on `codex app-server`: JSON-RPC lines over stdio, no terminal. It implements ProtocolAgent (protocolAgent.ts).
// Message shapes come from `codex app-server generate-ts` of the installed build; nothing here is guessed from docs.
// Flow follows Orca's Codex chat path (main/codex/app-server/codex-app-server-handshake.ts, structured/turns/*, structured/prompts/*):
//   initialize, `initialized`, thread/start or thread/resume, turn/start when idle, turn/steer for Send now, turn/interrupt for Stop,
//   turn/completed ends a turn, the approval requests of the server become permission asks.
// Different from Orca: the server owns the queue, so this file never starts a turn while one runs. It steers only when the host says Send now.
import { commandTitle } from "./codexExec";
import { limitsOf, noteLimits } from "./codexLimits";
import type { ProtocolAgent, ProtocolEvent } from "./protocolAgent";

type Json = Record<string, any>;
/** The pipe to the process: lines in, lines out. A test replaces it with a script. */
export interface Transport { write(line: string): void; onLine(cb: (line: string) => void): void; onExit(cb: (code: number | null) => void): void; kill(): void }
/** approval, sandbox: absent = the config.toml of the agent's CODEX_HOME decides (codexConfig.ts). */
export interface CodexOpts { transport: () => Transport; approval?: string; sandbox?: string; model?: string | null; accountHome?: string | null; /** config overrides for the thread (the MCP servers) */ config?: Json; requestMs?: number }

/** A real process: `<bin> <root args> app-server` with the agent's CODEX_HOME. Root args: the `-c` overrides (Orca passes the same). */
export function spawnTransport(bin: string, cwd: string, env: Record<string, string>, args: string[] = []): Transport {
  const p = Bun.spawn([bin, ...args, "app-server"], { cwd, env: { ...process.env, ...env } as Record<string, string>, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  let line = (_: string) => {}, exit = (_: number | null) => {};
  void (async () => {
    const dec = new TextDecoder(); let buf = "";
    for await (const chunk of p.stdout as unknown as AsyncIterable<Uint8Array>) { buf += dec.decode(chunk, { stream: true }); let k: number; while ((k = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, k); buf = buf.slice(k + 1); if (l.trim()) line(l); } }
  })().catch(() => {});
  void p.exited.then((c) => exit(c));
  return { write: (l) => { try { p.stdin.write(l + "\n"); p.stdin.flush(); } catch { /* the process is gone */ } }, onLine: (f) => { line = f; }, onExit: (f) => { exit = f; }, kill: () => p.kill() };
}

const text = (t: string) => [{ type: "text", text: t, text_elements: [] }];

/** The codexErrorInfo values that stop the account until a reset or a top-up (CodexErrorInfo.ts). rateLimitExceeded is a short throttle Codex retries itself: not one. */
const LIMIT_INFOS = new Set(["usageLimitExceeded", "apiKeySpendLimitExceeded", "projectSpendLimitExceeded", "organizationSpendLimitExceeded"]);
const ELICIT_YES = { action: "accept", content: {}, _meta: null }, ELICIT_NO = { action: "decline", content: null, _meta: null };
export function codexAppServer(o: CodexOpts): ProtocolAgent & { threadId: string | null } {
  let tp: Transport | null = null, id = 0, thread: string | null = null, turn: string | null = null, busy = false, resetAt: number | undefined, usageBase = { i: 0, o: 0 }, usageNow = { i: 0, o: 0 };
  const pending = new Map<number, { ok: (v: any) => void; no: (e: Error) => void; t: ReturnType<typeof setTimeout> }>();
  const asks = new Map<string, { rpc: number; method: string; params: Json }>();
  const own = new Set<string>(); // MCP server names of the start (the agentnet bridge, protocolRun.ts bridgeMcp)
  const subs = new Set<(e: ProtocolEvent) => void>();
  const emit = (e: ProtocolEvent) => { for (const f of subs) f(e); };

  let next: Json = {}; // model, effort, approvalPolicy, sandboxPolicy for each turn/start after a live change
  let fresh = false; // values set and not yet carried by a turn/start
  // SandboxPolicy of `codex app-server generate-ts` (v2/SandboxPolicy.ts): readOnly needs networkAccess
  const SANDBOX: Record<string, Json> = { "read-only": { type: "readOnly", networkAccess: false }, "danger-full-access": { type: "dangerFullAccess" } };
  const send = (m: Json) => tp?.write(JSON.stringify(m));
  const rpc = (method: string, params?: Json): Promise<any> => new Promise((ok, no) => {
    const n = ++id, t = setTimeout(() => { pending.delete(n); no(new Error(`${method} timed out`)); }, o.requestMs ?? 60_000);
    pending.set(n, { ok, no, t }); send({ id: n, method, params });
  });

  function item(started: boolean, it: Json) {
    const status = (s: string) => (s === "completed" ? "done" : s === "failed" || s === "declined" ? "failed" : started ? "running" : "done") as "done" | "failed" | "running";
    if (it.type === "commandExecution") emit({ type: "toolCall", id: it.id, title: commandTitle(String(it.command ?? "command")), status: status(it.status), input: { cwd: it.cwd }, ...(!started && it.aggregatedOutput ? { output: String(it.aggregatedOutput) } : {}) });
    else if (it.type === "fileChange") emit({ type: "toolCall", id: it.id, title: `edit ${(it.changes ?? []).map((c: Json) => c.path).join(", ") || "files"}`.slice(0, 200), status: status(it.status) });
    else if (it.type === "mcpToolCall") emit({ type: "toolCall", id: it.id, title: `${it.server}.${it.tool}`, status: status(it.status), input: it.arguments });
    else if (it.type === "dynamicToolCall") emit({ type: "toolCall", id: it.id, title: `${it.namespace ? it.namespace + "." : ""}${it.tool}`, status: status(it.status), input: it.arguments });
    else if (!started && it.type === "agentMessage" && it.text) emit({ type: "message", role: "agent", text: String(it.text) });
    else if (!started && it.type === "reasoning") { const t = [...(it.summary ?? [])].join("\n").trim(); if (t) emit({ type: "message", role: "thought", text: t }); }
  }

  function note(method: string, p: Json) {
    if (method === "turn/started") { turn = p.turn?.id ?? turn; busy = true; usageBase = { ...usageNow }; emit({ type: "turnStarted", turn: String(turn) }); }
    else if (method === "turn/completed") {
      const id0 = String(p.turn?.id ?? turn ?? ""), s = p.turn?.status;
      turn = null; busy = false;
      emit({ type: "usage", input: Math.max(0, usageNow.i - usageBase.i), output: Math.max(0, usageNow.o - usageBase.o) });
      const err = p.turn?.error, detail = String(err?.message ?? "the turn failed"), limit = s === "failed" && err?.codexErrorInfo === "serverOverloaded" ? { kind: "busy" as const, text: detail } : s === "failed" && LIMIT_INFOS.has(err?.codexErrorInfo) ? { text: detail, ...(resetAt ? { resetsAt: resetAt } : {}) } : null;
      emit({ type: "turnEnded", turn: id0, reason: s === "interrupted" ? "interrupted" : s === "failed" ? "error" : "done", ...(s === "failed" ? { detail } : {}), ...(limit ? { limit } : {}) });
    }
    else if (method === "item/started") item(true, p.item ?? {});
    else if (method === "item/completed") item(false, p.item ?? {});
    else if (method === "account/rateLimits/updated") { // the reset of a window that is full: the latest such report wins
      noteLimits(((l) => l && { ...l, source: "app-server" as const })(limitsOf(p, Date.now() / 1000)), o.accountHome); // the stored windows follow each turn
      const full = [p.rateLimits?.primary, p.rateLimits?.secondary].filter((w: Json | null) => w && Number(w.usedPercent) >= 100 && Number(w.resetsAt) > 0).map((w: Json) => Number(w.resetsAt) * 1000);
      resetAt = full.length ? Math.max(...full) : undefined;
    }
    else if (method === "thread/tokenUsage/updated") { const t = p.tokenUsage?.total; if (t) usageNow = { i: Number(t.inputTokens) || 0, o: Number(t.outputTokens) || 0 }; }
  }

  /** A request of the server: an approval becomes a permission ask; anything else gets a safe reply (as Orca does), never an allow. */
  function request(rid: number, method: string, p: Json) {
    const ask = (tool: string, detail: string) => {
      const key = String(rid);
      asks.set(key, { rpc: rid, method, params: p });
      emit({ type: "permissionAsk", id: key, tool, detail, options: [{ id: "allow", label: "Yes", allow: true }, { id: "deny", label: "No", allow: false }] });
    };
    if (method === "item/commandExecution/requestApproval") ask("Bash", [p.command, p.reason].filter(Boolean).join("\n") || "a command");
    else if (method === "item/fileChange/requestApproval") ask("Edit", [p.reason, p.grantRoot ? `write under ${p.grantRoot}` : ""].filter(Boolean).join("\n") || "a file change");
    else if (method === "item/permissions/requestApproval") ask("Permissions", [p.reason, JSON.stringify(p.permissions ?? {})].filter(Boolean).join("\n"));
    else if (method === "mcpServer/elicitation/request") { // plan mode asks this before an MCP tool call
      if (own.has(String(p.serverName))) send({ id: rid, result: ELICIT_YES }); // the start's own server (the agentnet bridge): the agent may always reach its boss
      else if (p.mode !== "url") ask(`MCP ${p.serverName}`, String(p.message ?? "an MCP tool"));
      else send({ id: rid, result: ELICIT_NO });
    }
    else if (method === "item/tool/call") send({ id: rid, result: { contentItems: [], success: false } });
    else if (method === "applyPatchApproval" || method === "execCommandApproval") send({ id: rid, result: { decision: "abort" } });
    else send({ id: rid, error: { code: -32601, message: `agentnet does not handle ${method}` } });
  }

  function line(l: string) {
    let m: Json; try { m = JSON.parse(l); } catch { return; }
    if (m.id !== undefined && m.method === undefined) {
      const w = pending.get(m.id); if (!w) return; pending.delete(m.id); clearTimeout(w.t);
      if (m.error) w.no(Object.assign(new Error(String(m.error.message ?? "request failed")), { code: m.error.code })); else w.ok(m.result);
    } else if (m.id !== undefined) request(m.id, m.method, m.params ?? {});
    else if (m.method) note(m.method, m.params ?? {});
  }

  /** The MCP servers of the start (the agentnet bridge) go in as thread config `mcp_servers`, next to the caller's own config. */
  const startParams = (c: { cwd: string; mcp?: { name: string; command: string; args: string[]; env: Record<string, string> }[] }) => {
    for (const m of c.mcp ?? []) own.add(m.name); // the servers this start writes into the thread config are agentnet's own
    const mcp = Object.fromEntries((c.mcp ?? []).map((m) => [m.name, { command: m.command, args: m.args, env: m.env }])), config = { ...(o.config ?? {}), ...(c.mcp?.length ? { mcp_servers: { ...(o.config?.mcp_servers ?? {}), ...mcp } } : {}) };
    return { cwd: c.cwd, ...(o.approval ? { approvalPolicy: o.approval } : {}), ...(o.sandbox ? { sandbox: o.sandbox } : {}), ...(o.model ? { model: o.model } : {}), ...(Object.keys(config).length ? { config } : {}) };
  };
  const agent: ProtocolAgent & { threadId: string | null } = {
    get threadId() { return thread; },
    setSettings(w) {
      if (w.model) next.model = w.model;
      if (w.effort) next.effort = w.effort;
      if (w.approval) next.approvalPolicy = w.approval;
      if (w.sandbox && SANDBOX[w.sandbox]) next.sandboxPolicy = SANDBOX[w.sandbox];
      fresh = Object.keys(next).length > 0;
    },
    async start(s) {
      tp = o.transport(); tp.onLine(line);
      tp.onExit((code) => { for (const w of pending.values()) { clearTimeout(w.t); w.no(new Error("codex app-server exited")); } pending.clear(); busy = false; emit({ type: "exit", code }); });
      await rpc("initialize", { clientInfo: { name: "agentnet", title: "agentnet", version: "1" }, capabilities: { experimentalApi: true } });
      send({ method: "initialized" });
      let r: Json | null = null;
      if (s.resume) r = await rpc("thread/resume", { threadId: s.resume, ...startParams(s) }).catch(() => null); // a thread that is gone starts a new one
      const got: Json = r ?? (await rpc("thread/start", startParams(s)));
      thread = String(got.thread.id);
      return { session: thread };
    },
    async deliver(t) {
      busy = true;
      try { const r = await rpc("turn/start", { threadId: thread, input: text(t), ...next }); turn = r?.turn?.id ?? turn; if (fresh) { fresh = false; emit({ type: "settingsApplied" }); } }
      catch (e) { busy = false; turn = null; emit({ type: "turnEnded", turn: "", reason: "error", detail: (e as Error).message }); }
    },
    async steer(t) {
      if (!turn) return agent.deliver(t);
      await rpc("turn/steer", { threadId: thread, input: text(t), expectedTurnId: turn }).catch(() => {}); // the turn ended meanwhile: the host delivers the next item
    },
    async interrupt() { if (turn) await rpc("turn/interrupt", { threadId: thread, turnId: turn }).catch(() => {}); },
    async answer(key, option) {
      const a = asks.get(key); if (!a) return; asks.delete(key);
      const yes = option === "allow";
      if (a.method === "item/permissions/requestApproval") {
        const want = Object.fromEntries(Object.entries(a.params.permissions ?? {}).filter(([, v]) => v != null));
        send({ id: a.rpc, result: { permissions: yes ? want : {}, scope: "turn" } });
      } else if (a.method === "mcpServer/elicitation/request") send({ id: a.rpc, result: yes ? ELICIT_YES : ELICIT_NO });
      else send({ id: a.rpc, result: { decision: yes ? "accept" : "decline" } });
    },
    on(cb) { subs.add(cb); return () => { subs.delete(cb); }; },
    idle: () => !busy,
    async stop() { for (const a of asks.values()) send({ id: a.rpc, result: a.method === "item/permissions/requestApproval" ? { permissions: {}, scope: "turn" } : a.method === "mcpServer/elicitation/request" ? ELICIT_NO : { decision: "cancel" } }); asks.clear(); tp?.kill(); tp = null; },
  };
  return agent;
}
