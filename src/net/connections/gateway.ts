// The address an agent calls: /connections/<name>/mcp (MCP, streamable HTTP). It checks the agent's own token and its grant, puts the
// service's token in (`accessToken`, oauth.ts), cuts the tool list, and passes the rest through. When the service cannot be used, the
// address answers for it: the agent starts, keeps its tools and reads why.
import type { Hono } from "hono";
import { VERSION } from "../../core/config";
import { bearer, problem, type Env } from "../../core/http";
import { logEvent } from "../../core/logger";
import { agentByToken } from "../routes";
import { builtinEntry, text as say } from "./builtin";
import { Down, ensureUp } from "./local";
import { accessToken } from "./oauth";
import { getConnection, readSecret, serviceFor, updateConnection } from "./store";
import type { KeyUse } from "../catalog/types";
import { ConnectionError, type Connection, type Grant, type Grants, type Tool } from "./types";

/** How a key goes to a service whose entry names no header: the one `reach` and the key check share. */
const BEARER: KeyUse = { header: "Authorization", prefix: "Bearer " };

type Msg = Record<string, unknown> & { params?: Record<string, unknown>; result?: Record<string, unknown> };
const isObj = (x: unknown): x is Msg => !!x && typeof x === "object" && !Array.isArray(x);
const PROTOCOL = "2025-11-25";
/** A session that this address opened while the service could not be used. */
const OWN_SESSION = "agentnet-";

/** The service cannot be used now. The text is for the agent. */
class Away extends Error {}
const signedOut = (name: string) => new Away(`${name} needs a sign-in. The owner sees it. Go on with other work.`);
const silent = (name: string) => new Away(`${name} does not answer now. Try again later, or go on with other work.`);

/** The connection can be removed while a call runs. */
function change(name: string, p: Parameters<typeof updateConnection>[1]) { try { updateConnection(name, p); } catch (e) { logEvent("warn", "connection not updated", { name, error: (e as Error).name }); } }

/** One request to the service with its own token. A refused token is refreshed once. Throws `Away`. */
async function reach(name: string, token: typeof accessToken, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<Response> {
  const c = getConnection(name), service = c && serviceFor(c), url = service?.url;
  if (!c || !url) throw new Away(`${name} is not connected any more. Go on with other work.`);
  if (service.start) await ensureUp(name, service.start, url).catch((e) => { throw e instanceof Down ? new Away(e.message) : silent(name); }); // a program on this computer starts at the first call
  if (service.auth === "none") { // a service that needs no sign-in gets no key, and never a redirect
    const r = await fetch(url, { ...init, redirect: "manual", timeout: false } as RequestInit).catch(() => { throw silent(name); });
    if (r.status !== 401 && (r.status < 300 || r.status > 399)) return r;
    void r.body?.cancel().catch(() => {});
    change(name, { state: "error", reason: "the service asks for a sign-in, but the list says that it needs none" });
    throw silent(name);
  }
  if (service.auth === "key") { // the owner's API key, in the header that the list names; never a redirect, so it goes to this address only
    const k = readSecret(name).apiKey, use = service.key ?? BEARER;
    if (!k) throw signedOut(name);
    const r = await fetch(url, { ...init, headers: { ...init.headers, [use.header.toLowerCase()]: use.prefix + k }, redirect: "manual", timeout: false } as RequestInit).catch(() => { throw silent(name); });
    if (r.status !== 401 && r.status !== 403 && (r.status < 300 || r.status > 399)) return r;
    void r.body?.cancel().catch(() => {});
    if (r.status < 400) { logEvent("warn", "connection redirected", { name, status: r.status }); throw silent(name); }
    change(name, { state: "needs-sign-in", reason: "the service refused the API key" });
    throw signedOut(name);
  }
  if (c.state === "new" || c.state === "needs-sign-in") throw signedOut(name);
  const key = (refused?: string) => token(name, refused).catch(() => { throw silent(name); });
  let k = await key();
  for (let again = false; ; again = true) {
    if (!k) throw signedOut(name);
    // no redirect: the token goes to this address only. No time limit: a call can wait for the owner; it ends when the agent ends it
    const r = await fetch(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${k}` }, redirect: "manual", timeout: false } as RequestInit).catch(() => { throw silent(name); });
    if (r.status !== 401 && (r.status < 300 || r.status > 399)) return r;
    void r.body?.cancel().catch(() => {});
    if (r.status !== 401) { logEvent("warn", "connection redirected", { name, status: r.status }); throw silent(name); }
    if (again) { change(name, { state: "needs-sign-in", reason: "the service refused a new sign-in token" }); throw signedOut(name); }
    k = await key(k);
  }
}

const allowed = (g: Grant, t: Tool) => g === "all" || (g === "read" ? t.readOnly : g.includes(t.name));
const toolOf = (t: unknown): Tool | null => (isObj(t) && typeof t.name === "string" ? { name: t.name, readOnly: isObj(t.annotations) && t.annotations.readOnlyHint === true } : null);

/** A list of tools in an answer of the service: keep its marks, and leave only what the grant allows. Any other message stays the same object. */
function cut(name: string, grant: Grant, m: unknown): unknown {
  if (Array.isArray(m)) { const a = m.map((x) => cut(name, grant, x)); return a.some((x, i) => x !== m[i]) ? a : m; }
  if (!isObj(m) || !isObj(m.result) || !Array.isArray(m.result.tools)) return m;
  const c = getConnection(name), known = new Map((c?.tools ?? []).map((t) => [t.name, t]));
  for (const t of m.result.tools.map(toolOf)) if (t) known.set(t.name, t); // one page of the list: the others stay
  if (c) change(name, { tools: [...known.values()], ...(c.state === "error" ? { state: "ready" } : {}) });
  if (grant === "all") return m;
  return { ...m, result: { ...m.result, tools: m.result.tools.filter((x) => { const t = toolOf(x); return t && allowed(grant, t); }) } };
}

/** An event stream, event by event as it comes. `edit` gets each message; the bytes change only when it answers another object. */
function eventStream(edit: (m: unknown) => unknown) {
  const dec = new TextDecoder(), enc = new TextEncoder(), end = /(?:\r\n|\n|\r(?!\n))(?:\r\n|\n|\r(?!\n))/g;
  let buf = "";
  const event = (raw: string) => {
    const lines = raw.split(/\r\n|\n|\r/), data = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(l[5] === " " ? 6 : 5)).join("\n");
    let m: unknown; try { m = JSON.parse(data); } catch { return raw; }
    const e = edit(m);
    return e === m ? raw : [...lines.filter((l) => l && !l.startsWith("data:")), `data: ${JSON.stringify(e)}`].join("\n") + "\n\n";
  };
  return new TransformStream<Uint8Array, Uint8Array>({
    start(out) { out.enqueue(enc.encode(":\n\n")); }, // a comment: Bun sends the head of an answer with its first byte, and a call can be silent for long
    transform(chunk, out) {
      end.lastIndex = Math.max(0, buf.length - 3); // the start of a long event is not searched again
      buf += dec.decode(chunk, { stream: true });
      let from = 0, text = "";
      while (end.exec(buf)) { text += event(buf.slice(from, end.lastIndex)); from = end.lastIndex; }
      buf = buf.slice(from);
      if (text) out.enqueue(enc.encode(text));
    },
    flush(out) { if (buf) out.enqueue(enc.encode(event(buf))); },
  });
}
const typeOf = (r: Response) => (r.headers.get("content-type") ?? "").toLowerCase();

/** What the agent reads while the service is away. */
function answerFor(c: Connection | null, name: string, grant: Grant, m: Msg, why: string): unknown {
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: m.id, result });
  if (m.method === "initialize") return ok({ protocolVersion: m.params?.protocolVersion ?? PROTOCOL, capabilities: { tools: {} }, serverInfo: { name, version: VERSION }, instructions: why });
  if (m.method === "ping") return ok({});
  if (m.method === "tools/list") return ok({ tools: (c?.tools ?? []).filter((t) => allowed(grant, t)).map((t) => ({ name: t.name, description: why, inputSchema: { type: "object" }, annotations: { readOnlyHint: t.readOnly } })) });
  if (m.method === "tools/call") return ok({ isError: true, content: [{ type: "text", text: why }] });
  return { jsonrpc: "2.0", id: m.id, error: { code: -32000, message: why } };
}

/** The answers of a built-in service to the requests of one body (builtin/index.ts). Nothing goes out of this computer except what a tool sends. */
async function serveBuiltin(name: string, grant: Grant, msgs: Msg[], signal: AbortSignal): Promise<unknown[]> {
  const c = getConnection(name), entry = c && builtinEntry(c.service), ok = (m: Msg, result: unknown) => ({ jsonrpc: "2.0", id: m.id, result });
  const out: unknown[] = [];
  for (const m of msgs.filter((x) => x.method && x.id !== undefined)) {
    if (!c || !entry) { out.push({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: `${name} is not connected any more` } }); continue; }
    if (m.method === "initialize") out.push(ok(m, { protocolVersion: m.params?.protocolVersion ?? PROTOCOL, capabilities: { tools: {} }, serverInfo: { name, version: VERSION } }));
    else if (m.method === "ping") out.push(ok(m, {}));
    else if (m.method === "tools/list") out.push(ok(m, { tools: entry.tools.filter((t) => allowed(grant, t)).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: t.readOnly } })) }));
    else if (m.method === "tools/call") {
      const tool = entry.tools.find((t) => t.name === m.params?.name), args = isObj(m.params?.arguments) ? m.params.arguments : {}, key = readSecret(name).apiKey;
      if (!tool || !allowed(grant, tool)) { logEvent("info", "connection tool refused", { name, tool: String(m.params?.name).slice(0, 80) }); out.push(ok(m, say(`This agent may not use the tool ${String(m.params?.name).slice(0, 80)} of ${name}.`, true))); }
      else if (c.state !== "ready" || !key) out.push(ok(m, say(`${name} has no working key. The owner sees it. Go on with other work.`, true)));
      else if (signal.aborted) out.push(ok(m, say("the call was ended", true)));
      else out.push(ok(m, await entry.call(tool.name, args, { key, conn: c }).catch(() => say(`${name} failed. Try again later.`, true))));
    } else out.push({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "no such method" } });
  }
  return out;
}

/** Never answers 401: Claude Code would then start a sign-in of its own. `token` is a parameter for the tests. */
export function gatewayRoute(app: Hono<Env>, grants: Grants, token = accessToken) {
  app.all("/connections/:name/mcp", async (c) => {
    const name = c.req.param("name"), agent = agentByToken(bearer(c)), grant = agent && grants.of(agent.id, name);
    if (!agent || !grant) return problem(c, 403, "Forbidden", "this connection is not in the setup of the calling agent");
    c.set("actor", `agent:${agent.name}`);
    const method = c.req.method, session = c.req.header("mcp-session-id") ?? "", own = session.startsWith(OWN_SESSION);
    if (!["POST", "GET", "DELETE"].includes(method)) return c.body(null, 405);
    let body: unknown, msgs: Msg[] = [];
    if (method === "POST") {
      body = await c.req.json().catch(() => null);
      const list = Array.isArray(body) ? body : [body];
      if (!list.length || !list.every(isObj)) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "the body is not a JSON-RPC message" } }, 400);
      msgs = list;
    }
    const conn = getConnection(name);
    if (conn && builtinEntry(conn.service)) { // agentnet serves it itself: no outside service, no stream
      if (method !== "POST") return c.body(null, method === "DELETE" ? 200 : 405);
      const a = await serveBuiltin(name, grant, msgs, c.req.raw.signal);
      return a.length ? c.json(Array.isArray(body) ? a : a[0]) : c.body(null, 202);
    }
    /** the same answer to every request of the body */
    const local = (why: string) => {
      const a = msgs.filter((m) => m.method && m.id !== undefined).map((m) => answerFor(getConnection(name), name, grant, m, why));
      if (!a.length) return c.body(null, method === "GET" ? 405 : method === "DELETE" ? 200 : 202);
      return c.json(Array.isArray(body) ? a : a[0], 200, msgs.some((m) => m.method === "initialize") ? { "mcp-session-id": OWN_SESSION + crypto.randomUUID() } : {});
    };
    const tools = getConnection(name)?.tools ?? [];
    const no = msgs.find((m) => m.method === "tools/call" && grant !== "all" && !tools.concat(Array.isArray(grant) ? grant.map((n) => ({ name: n, readOnly: false })) : []).some((t) => t.name === m.params?.name && allowed(grant, t)));
    if (no) {
      const tool = String(no.params?.name).slice(0, 80);
      logEvent("info", "connection tool refused", { name, agent: agent.name, tool });
      return local(`This agent may not use the tool ${tool} of ${name}.`);
    }
    try {
      if (own) {
        // The service does not know this session. When it can be used again, 404 makes the client start a new one (MCP, session management).
        if (method === "DELETE") return c.body(null, 200);
        const r = await reach(name, token, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), signal: c.req.raw.signal });
        void r.body?.cancel().catch(() => {});
        return c.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Session not found" } }, 404);
      }
      const headers: Record<string, string> = {};
      c.req.raw.headers.forEach((v, k) => { if (/^(accept|content-type|last-event-id|mcp-.+)$/.test(k)) headers[k] = v; }); // nothing else of the agent goes out
      // the body as it was read here, so the service cannot read another call in it
      const r = await reach(name, token, { method, headers, body: method === "POST" ? JSON.stringify(body) : undefined, signal: c.req.raw.signal });
      // a call that the service took with the key proves the key (an unproven one, routes.ts /key)
      if (r.ok && getConnection(name)?.unproven && msgs.some((m) => m.method === "tools/call")) change(name, { unproven: false });
      const out = new Headers();
      r.headers.forEach((v, k) => { if (/^(content-type|cache-control|retry-after|mcp-.+)$/.test(k)) out.set(k, v); });
      if (typeOf(r).startsWith("text/event-stream")) return new Response(r.body?.pipeThrough(eventStream((m) => cut(name, grant, m))), { status: r.status, headers: out });
      if (!typeOf(r).startsWith("application/json")) return new Response(r.body, { status: r.status, headers: out });
      const text = await r.text().catch(() => { throw silent(name); });
      let m: unknown; try { m = JSON.parse(text); } catch { return new Response(text, { status: r.status, headers: out }); }
      const e = cut(name, grant, m);
      return new Response(e === m ? text : JSON.stringify(e), { status: r.status, headers: out });
    } catch (e) {
      if (e instanceof Away) return local(e.message);
      throw e;
    }
  });
}

/** The service lists its tools to a caller with no key, or with a made-up key of the same form (the same header and prefix,
 *  random letters): then a good tool list says nothing of the owner's key, and the key is unproven until a call works. A network
 *  fault or a refusal of both answers false. Never sends the owner's key. */
export async function takesAnyKey(url: string | null | undefined, key: KeyUse = BEARER): Promise<boolean> {
  if (!url) return false;
  if (await listsTools(url, {})) return true;
  const made = [...crypto.getRandomValues(new Uint8Array(20))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return listsTools(url, { [key.header]: key.prefix + made });
}

/** `initialize` and `tools/list` with these headers only, and the answer holds a tool list. */
async function listsTools(url: string, extra: Record<string, string>): Promise<boolean> {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream", ...extra }, signal = AbortSignal.timeout(10_000);
  const send = (body: unknown) => fetch(url, { method: "POST", headers, body: JSON.stringify(body), redirect: "manual", signal });
  try {
    const hi = await send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "agentnet", version: VERSION } } });
    void hi.body?.cancel().catch(() => {});
    if (!hi.ok) return false;
    if (hi.headers.get("mcp-session-id")) headers["mcp-session-id"] = hi.headers.get("mcp-session-id")!;
    const list = await send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }), text = list.ok ? await list.text() : "";
    if (!list.ok) void list.body?.cancel().catch(() => {});
    return list.ok && /"tools"\s*:\s*\[/.test(text);
  } catch { return false; }
}

/** Read the service's tool list with the connection's own sign-in and keep it. Never throws for the service: a wrong answer is the state
 *  `error`, a refused sign-in `needs-sign-in`, and a network fault changes nothing. */
export async function readTools(name: string, token = accessToken): Promise<void> {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream" }, signal = AbortSignal.timeout(20_000);
  const call = async (method: string, params: Record<string, unknown>, id?: number): Promise<Msg> => {
    const r = await reach(name, token, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }), signal });
    if (!r.ok) throw new ConnectionError(`it answered ${r.status}`, 502);
    if (method === "initialize" && r.headers.get("mcp-session-id")) headers["mcp-session-id"] = r.headers.get("mcp-session-id")!;
    if (id === undefined) { void r.body?.cancel().catch(() => {}); return {}; }
    let got: unknown;
    if (typeOf(r).startsWith("text/event-stream") && r.body) { for await (const _ of r.body.pipeThrough(eventStream((m) => { if (isObj(m) && m.id === id) got = m; return m; }))) if (got) break; } // the stream can stay open
    else { const text = await r.text(); try { got = JSON.parse(text); } catch { /* said below */ } }
    if (!isObj(got) || !isObj(got.result)) throw new ConnectionError("its answer was not the one asked for", 502);
    return got.result;
  };
  try {
    const hello = await call("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "agentnet", version: VERSION } }, 1);
    headers["mcp-protocol-version"] = String(hello.protocolVersion ?? PROTOCOL);
    await call("notifications/initialized", {});
    const tools: Tool[] = [];
    for (let cursor: unknown, id = 2; id < 102; id++) { // a service that never ends its list stops here
      const page = await call("tools/list", cursor ? { cursor } : {}, id);
      if (!Array.isArray(page.tools)) throw new ConnectionError("its answer holds no tools", 502);
      tools.push(...page.tools.flatMap((t) => toolOf(t) ?? []));
      if (!(cursor = page.nextCursor)) break;
    }
    change(name, { tools, ...(getConnection(name)?.state === "error" ? { state: "ready" } : {}) });
    if (headers["mcp-session-id"]) void reach(name, token, { method: "DELETE", headers, signal }).then((r) => r.body?.cancel()).catch(() => {});
  } catch (e) {
    if (e instanceof ConnectionError) change(name, { state: "error", reason: `the service did not give its list of tools: ${e.message}` });
    logEvent("warn", "connection tools not read", { name, error: e instanceof ConnectionError || e instanceof Away ? e.message : (e as Error).name });
  }
}
