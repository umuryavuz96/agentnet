// AGENT-1106: the address an agent calls, /connections/<name>/mcp, in front of a stand-in MCP server. The agent shows its own token,
// the service sees only its own; the grant cuts the tool list and refuses the call; streams and questions pass; no answer is a 401.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import type { Env } from "../../core/http";
import { ConnectionError, type Grant, type Grants } from "./types";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { ROOT } = await import("../../core/config");
const { tracing } = await import("../../core/http");
const { agentByToken, createAgent } = await import("../routes");
const { gatewayRoute, readTools } = await import("./gateway");
const s = await import("./store");

type Rpc = { jsonrpc: "2.0"; id?: number | string; method?: string; params?: Record<string, any>; result?: any; error?: { code: number; message: string } };
const KEY = "service-key-standin", NEXT_KEY = "service-key-refreshed", SID = "up-session-1";
const TOOLS = [
  { name: "find", description: "Find letters", inputSchema: { type: "object", properties: { q: { type: "string" } } }, annotations: { readOnlyHint: true } },
  { name: "send", description: "Send a letter", inputSchema: { type: "object" }, annotations: { readOnlyHint: false } },
  { name: "label", description: "No mark", inputSchema: { type: "object" } },
];

// --- the stand-in service: streamable HTTP, wants its own key
let seen: { method: string; url: string; headers: Record<string, string>; body: string }[] = [];
let goodKey = KEY, asStream = false, cancelled = 0, answer: ((q: Request, m: Rpc | null) => Response | Promise<Response> | undefined) | null = null;
const waiting = new Map<string, (m: Rpc) => void>();
const reply = (m: Rpc, result: unknown) => asStream ? sse(`event: message\r\nid: 7\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: m.id, result })}\r\n\r\n`) : Response.json({ jsonrpc: "2.0", id: m.id, result });
const sse = (body: string | ReadableStream) => new Response(body, { headers: { "content-type": "text/event-stream", "mcp-session-id": SID, "set-cookie": "a=b" } });
const enc = new TextEncoder(), frame = (m: unknown) => enc.encode(`data: ${JSON.stringify(m)}\n\n`);
const up = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, async fetch(q) {
  const body = await q.text();
  seen.push({ method: q.method, url: q.url, headers: Object.fromEntries(q.headers), body });
  const m: Rpc | null = body ? JSON.parse(body) : null;
  if (q.headers.get("authorization") !== `Bearer ${goodKey}`) return new Response("who are you", { status: 401, headers: { "www-authenticate": "Bearer" } });
  const own = await answer?.(q, m); if (own) return own;
  if (q.method !== "POST") return new Response(null, { status: q.method === "DELETE" ? 200 : 405 });
  if (!m || Array.isArray(m)) return new Response(null, { status: 400 });
  if (m.id !== undefined && !m.method) { waiting.get(String(m.id))?.(m); return new Response(null, { status: 202 }); }
  if (m.id === undefined) return new Response(null, { status: 202 });
  if (m.method === "initialize") return Response.json({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "up", version: "1" } } }, { headers: { "mcp-session-id": SID } });
  if (m.method === "tools/list") return reply(m, { tools: TOOLS });
  if (m.method === "tools/call") return reply(m, { content: [{ type: "text", text: `did ${m.params?.name}` }] });
  return Response.json({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "no such method" } });
} });

// --- agentnet's side: the sign-in (oauth.ts) and the grants are stand-ins too
let token: (name: string, refused?: string) => Promise<string | null> = async () => KEY, asked: (string | undefined)[] = [];
const accessToken = (name: string, refused?: string) => { asked.push(refused); return token(name, refused); };
const given: Record<string, Grant> = {};
const grants: Grants = { of: (id, c) => given[`${id} ${c}`] ?? null, usedBy: () => [] };
const app = new Hono<Env>(); app.use("*", tracing); gatewayRoute(app, grants, accessToken);
const gw = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: app.fetch });
const agents = mkdtempSync(join(tmpdir(), "an-gw-"));
const servers = (url: string) => { mkdirSync(join(agents, "library"), { recursive: true }); writeFileSync(join(agents, "library", "servers.json"), JSON.stringify({ post: { type: "http", url, label: "Post" } })); };
let mine = "", other = "", statuses: number[] = [];

const post = async (m: unknown, o: { token?: string; name?: string; headers?: Record<string, string>; signal?: AbortSignal; query?: string } = {}) => {
  const r = await fetch(`http://127.0.0.1:${gw.port}/connections/${o.name ?? "mail"}/mcp${o.query ?? ""}`, { method: "POST", signal: o.signal, body: typeof m === "string" ? m : JSON.stringify(m),
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(o.token === "" ? {} : { authorization: `Bearer ${o.token ?? mine}` }), ...o.headers } });
  statuses.push(r.status); return r;
};
/** one message out, its answer in, from JSON or a stream */
const ask = async (method: string, params: Record<string, unknown> = {}, o: Parameters<typeof post>[1] = {}): Promise<Rpc> => {
  const r = await post({ jsonrpc: "2.0", id: 1, method, params }, o), t = await r.text();
  return JSON.parse(r.headers.get("content-type")!.includes("event-stream") ? /^data: (.*)$/m.exec(t)![1]! : t);
};
/** reads a stream until it has said all of `text`, and answers what came */
const until = (r: Response) => { const rd = r.body!.getReader(), dec = new TextDecoder(); return async (text: string) => { let got = ""; while (!got.includes(text)) { const x = await rd.read(); if (x.done) throw new Error(`ended before ${text}: ${got}`); got += dec.decode(x.value, { stream: true }); } return got; }; };
const names = (m: Rpc) => m.result.tools.map((t: { name: string }) => t.name);
const called = () => seen.filter((x) => x.body.includes("tools/call")).length;

beforeAll(() => {
  const make = (name: string) => createAgent({ name, boss: "root", job: "t", goal: "g", by: "test" });
  const a = make("gw-user"), b = make("gw-other"); mine = a.token; other = b.token; me = agentByToken(mine)!.id;
});
let me = "";
beforeEach(() => {
  process.env.AGENTNET_AGENTS_DIR = agents; servers(`http://127.0.0.1:${up.port}/up`);
  rmSync(s.connectionsDir(), { recursive: true, force: true });
  s.addConnection({ name: "mail", service: "post", rights: "all" });
  s.updateConnection("mail", { state: "ready", tools: TOOLS.map((t) => ({ name: t.name, readOnly: t.annotations?.readOnlyHint === true })) });
  given[`${me} mail`] = "read";
  seen = []; asked = []; statuses = []; goodKey = KEY; asStream = false; cancelled = 0; answer = null; token = async () => KEY;
});
afterAll(() => { up.stop(true); gw.stop(true); });

test("no token, a wrong token and an agent without a grant are refused, and the service hears nothing", async () => {
  const m = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  for (const t of ["", "nonsense", other]) for (const name of ["mail", "none"]) expect((await post(m, { token: t, name })).status).toBe(403);
  for (const method of ["GET", "DELETE"]) expect((await fetch(`http://127.0.0.1:${gw.port}/connections/mail/mcp`, { method, headers: { authorization: `Bearer ${other}` } })).status).toBe(403);
  expect(seen).toEqual([]);
});

test("the service gets its own key and never the agent's token; its cookies and challenges stay out", async () => {
  const r = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } }, { query: `?token=${mine}`, headers: { cookie: `agentnet=${mine}`, "x-agent": mine, "mcp-protocol-version": "2025-11-25", "last-event-id": "4" } });
  expect(r.headers.get("mcp-session-id")).toBe(SID);
  expect((await r.json() as Rpc).result.serverInfo.name).toBe("up");
  await ask("tools/call", { name: "find" }, { headers: { "mcp-session-id": SID } });
  expect(seen[0]!.headers).toMatchObject({ authorization: `Bearer ${KEY}`, "mcp-protocol-version": "2025-11-25", "last-event-id": "4" });
  expect(seen[1]!.headers["mcp-session-id"]).toBe(SID);
  expect(JSON.stringify(seen)).not.toContain(mine);
  asStream = true;
  const st = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(st.headers.get("set-cookie")).toBeNull();
  expect([...st.headers.values()].join() + await st.text()).not.toContain(KEY);
});

test("the grant cuts the list, as JSON and in a stream", async () => {
  for (asStream of [false, true]) {
    for (const [g, want] of [["read", ["find"]], ["all", ["find", "send", "label"]], [["send", "gone"], ["send"]], [[], []]] as [Grant, string[]][]) {
      given[`${me} mail`] = g;
      expect(names(await ask("tools/list"))).toEqual(want);
    }
  }
  given[`${me} mail`] = "read";
  expect((await ask("tools/list")).result.tools[0]).toEqual(TOOLS[0]);
});

test("a tool outside the grant is refused before the service hears of it", async () => {
  for (const name of ["send", "label", "guessed", "toString", undefined, ["find"]]) {
    const a = await ask("tools/call", { name });
    expect(a.result.isError).toBe(true);
    expect(a.result.content[0].text).toContain("may not use");
  }
  expect(called()).toBe(0);
  expect((await ask("tools/call", { name: "find" })).result.content[0].text).toBe("did find");
  given[`${me} mail`] = ["send"];
  expect((await ask("tools/call", { name: "send" })).result.content[0].text).toBe("did send");
  expect((await ask("tools/call", { name: "find" })).result.isError).toBe(true);
  given[`${me} mail`] = "all";
  expect((await ask("tools/call", { name: "label" })).result.content[0].text).toBe("did label");
});

test("a call cannot hide in a batch or behind a doubled field", async () => {
  const call = (id: number, name: string) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name } });
  const r = await (await post([call(1, "find"), call(2, "send")])).json() as Rpc[];
  expect(r.map((x) => [x.id, x.result.isError])).toEqual([[1, true], [2, true]]);
  expect(called()).toBe(0);
  // the gateway reads the last of two, a service could read the first: only what was checked goes on
  await post(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"send"},"params":{"name":"find"}}`);
  expect(seen.at(-1)!.body).not.toContain("send");
  expect((await post("{not json")).status).toBe(400);
});

test("a mark that the service changes counts from the next list on", async () => {
  answer = (_q, m) => m?.method === "tools/list" ? Response.json({ jsonrpc: "2.0", id: m.id, result: { tools: [{ ...TOOLS[0], annotations: {} }, { ...TOOLS[2], annotations: { readOnlyHint: true } }] } }) : undefined;
  expect(names(await ask("tools/list"))).toEqual(["label"]);
  expect((await ask("tools/call", { name: "find" })).result.isError).toBe(true);
  expect((await ask("tools/call", { name: "label" })).result.content[0].text).toBe("did label");
  expect(s.getConnection("mail")!.tools).toEqual([{ name: "find", readOnly: false }, { name: "send", readOnly: false }, { name: "label", readOnly: true }]);
});

test("a long stream: each part arrives when it is sent, a list inside is cut, an ended call ends at the service", async () => {
  let push!: ReadableStreamDefaultController<Uint8Array>;
  answer = (_q, m) => m?.method === "tools/call" ? sse(new ReadableStream({ start(c) { push = c; c.enqueue(enc.encode(": up\n\n")); }, cancel() { cancelled++; } })) : undefined;
  const stop = new AbortController(), r = await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "find" } }, { signal: stop.signal });
  const next = until(r); await next(": up\n\n");
  for (let i = 0; i < 200; i++) { // the next part is sent only after this one came out: a gateway that waits for the end hangs here
    const m = { jsonrpc: "2.0", method: "notifications/progress", params: { progress: i, text: "é".repeat(i) } };
    push.enqueue(frame(m));
    const want = `data: ${JSON.stringify(m)}\n\n`; expect(await next(want)).toBe(want);
  }
  push.enqueue(enc.encode(": still here\r\n\r\n")); expect(await next("\r\n\r\n")).toBe(": still here\r\n\r\n");
  const list = frame({ jsonrpc: "2.0", id: 9, result: { tools: TOOLS } }); // cut in the middle of a line
  push.enqueue(list.slice(0, 60)); await Bun.sleep(5); push.enqueue(list.slice(60));
  const cut = await next(`"find"`); expect(cut).not.toContain(`"send"`);
  stop.abort(); for (let i = 0; i < 200 && !cancelled; i++) await Bun.sleep(10);
  expect(cancelled).toBe(1);
});

test("a stream opens at once, also when the service says nothing yet", async () => {
  const quiet = createServer((_q, a) => { a.writeHead(200, { "content-type": "text/event-stream" }); a.flushHeaders(); }); // Bun.serve holds the head back until the first byte
  await new Promise<void>((ok) => quiet.listen(0, "127.0.0.1", ok)); servers(`http://127.0.0.1:${(quiet.address() as AddressInfo).port}/up`);
  const stop = new AbortController(), r = await fetch(`http://127.0.0.1:${gw.port}/connections/mail/mcp`, { headers: { authorization: `Bearer ${mine}`, accept: "text/event-stream" }, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(2000)]) });
  expect(r.status).toBe(200);
  stop.abort(); quiet.closeAllConnections(); quiet.close();
});

test("a question from the service in the middle of a call reaches the agent, and its answer the service", async () => {
  answer = (_q, m) => m?.method === "tools/call" ? sse(new ReadableStream({ async start(c) {
    const said = new Promise<Rpc>((ok) => waiting.set("q1", ok));
    c.enqueue(frame({ jsonrpc: "2.0", id: "q1", method: "elicitation/create", params: { message: "May I?" } }));
    c.enqueue(frame({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: `owner said ${(await said).result.action}` }] } }));
    c.close();
  } })) : undefined;
  const r = await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "find" } }), next = until(r);
  await next("May I?");
  expect((await post({ jsonrpc: "2.0", id: "q1", result: { action: "accept" } })).status).toBe(202);
  await next("owner said accept");
  await expect(next("more")).rejects.toThrow("ended before");
});

test("a refused key is refreshed once; refused again, the owner has to sign in", async () => {
  token = async (_n, refused) => refused ? NEXT_KEY : KEY; goodKey = NEXT_KEY;
  expect((await ask("tools/call", { name: "find" })).result.content[0].text).toBe("did find");
  expect(asked).toEqual([undefined, KEY]);
  expect(s.getConnection("mail")!.state).toBe("ready");
  goodKey = "another"; seen = [];
  const a = await ask("tools/call", { name: "find" });
  expect(a.result.isError).toBe(true); expect(a.result.content[0].text).toBe("mail needs a sign-in. The owner sees it. Go on with other work.");
  expect(seen).toHaveLength(2);
  expect(s.getConnection("mail")).toMatchObject({ state: "needs-sign-in", reason: expect.any(String) });
  expect(statuses).not.toContain(401);
});

test("an unproven key: the first call that the service takes clears the mark; a refused call makes it needs-sign-in", async () => {
  writeFileSync(join(agents, "library", "servers.json"), JSON.stringify({ post: { type: "http", url: `http://127.0.0.1:${up.port}/up`, label: "Post" },
    keyed: { type: "http", url: `http://127.0.0.1:${up.port}/up`, label: "Keyed", headers: { Authorization: "Bearer ${MADE_UP}" }, keys: ["MADE_UP"] } }));
  for (const [n, k] of [["kk", KEY], ["kx", "made-up-wrong-key"]] as const) {
    s.addConnection({ name: n, service: "keyed", rights: "all" }); s.writeSecret(n, { apiKey: k });
    s.updateConnection(n, { state: "ready", unproven: true }); given[`${me} ${n}`] = "all";
  }
  await ask("tools/list", {}, { name: "kk" });
  expect(s.getConnection("kk")!.unproven).toBe(true); // a list proves nothing
  expect((await ask("tools/call", { name: "find" }, { name: "kk" })).result.content[0].text).toBe("did find");
  expect(s.getConnection("kk")!.unproven).toBeUndefined();
  expect((await ask("tools/call", { name: "find" }, { name: "kx" })).result.isError).toBe(true);
  expect(s.getConnection("kx")).toMatchObject({ state: "needs-sign-in" });
  expect(s.getConnection("kx")!.unproven).toBeUndefined();
});

test("signed out: the agent starts, keeps its tools and reads a text; after the sign-in it goes on without a restart", async () => {
  s.updateConnection("mail", { state: "needs-sign-in" });
  const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } });
  const sid = { "mcp-session-id": init.headers.get("mcp-session-id")! };
  expect((await init.json() as Rpc).result).toMatchObject({ protocolVersion: "2025-11-25", capabilities: { tools: {} } });
  expect((await post({ jsonrpc: "2.0", method: "notifications/initialized" }, { headers: sid })).status).toBe(202);
  expect((await fetch(`http://127.0.0.1:${gw.port}/connections/mail/mcp`, { headers: { authorization: `Bearer ${mine}`, ...sid } })).status).toBe(405);
  expect(names(await ask("tools/list", {}, { headers: sid }))).toEqual(["find"]);
  const a = await ask("tools/call", { name: "find" }, { headers: sid });
  expect(a.result).toEqual({ isError: true, content: [{ type: "text", text: "mail needs a sign-in. The owner sees it. Go on with other work." }] });
  expect((await ask("prompts/list", {}, { headers: sid })).error!.message).toContain("needs a sign-in");
  expect(seen).toEqual([]); expect(asked).toEqual([]);
  s.updateConnection("mail", { state: "ready" });
  // the service never saw this session: 404 makes the client start a new one (MCP, session management)
  expect((await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "find" } }, { headers: sid })).status).toBe(404);
  expect(called()).toBe(0); // the client sends the call again: it must not run twice
  expect((await ask("initialize", { protocolVersion: "2025-11-25" })).result.serverInfo.name).toBe("up");
  expect((await ask("tools/call", { name: "find" }, { headers: { "mcp-session-id": SID } })).result.content[0].text).toBe("did find");
  expect(statuses).not.toContain(401);
});

test("a sign-in that ends now gives the same text", async () => {
  token = async () => { s.updateConnection("mail", { state: "needs-sign-in" }); return null; };
  expect((await ask("tools/call", { name: "find" })).result.content[0].text).toContain("needs a sign-in");
  expect(seen).toEqual([]);
});

test("a network fault gives a text and changes no state", async () => {
  const dead = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() }), port = dead.port; dead.stop(true);
  servers(`http://127.0.0.1:${port}/up`);
  expect((await ask("tools/call", { name: "find" })).result.content[0].text).toBe("mail does not answer now. Try again later, or go on with other work.");
  servers(`http://127.0.0.1:${up.port}/up`); token = async () => { throw new ConnectionError("no network", 502); };
  expect((await ask("tools/call", { name: "find" })).result.content[0].text).toContain("does not answer");
  expect(s.getConnection("mail")!.state).toBe("ready");
});

test("an agent that starts during a network fault starts too, and goes on when the service is back", async () => {
  const dead = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() }), port = dead.port; dead.stop(true);
  servers(`http://127.0.0.1:${port}/up`);
  const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } }), sid = { "mcp-session-id": init.headers.get("mcp-session-id")! };
  expect(names(await ask("tools/list", {}, { headers: sid }))).toEqual(["find"]);
  servers(`http://127.0.0.1:${up.port}/up`);
  expect((await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "find" } }, { headers: sid })).status).toBe(404);
  expect(called()).toBe(0);
});

test("a service that sends the key elsewhere is not followed; a lost session of the service stays a 404", async () => {
  answer = () => new Response(null, { status: 307, headers: { location: `http://127.0.0.1:${up.port}/elsewhere` } });
  expect((await ask("tools/call", { name: "find" })).result.isError).toBe(true);
  expect(seen).toHaveLength(1);
  answer = () => Response.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Session not found" } }, { status: 404 });
  const r = await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "find" } });
  expect(r.status).toBe(404); expect(await r.text()).toContain("-32001");
});

test("a removed connection gives a text", async () => {
  s.removeConnection("mail");
  expect((await ask("tools/call", { name: "find" })).result.isError).toBe(true);
  expect(names(await ask("tools/list"))).toEqual([]);
});

test("readTools keeps every page of the list with its marks", async () => {
  s.updateConnection("mail", { tools: [{ name: "old", readOnly: true }] });
  for (asStream of [false, true]) {
    answer = (_q, m) => m?.method === "tools/list" ? reply(m, m.params?.cursor ? { tools: [TOOLS[2]] } : { tools: TOOLS.slice(0, 2), nextCursor: "p2" }) : undefined;
    await readTools("mail", accessToken);
    expect(s.getConnection("mail")!.tools).toEqual([{ name: "find", readOnly: true }, { name: "send", readOnly: false }, { name: "label", readOnly: false }]);
  }
  expect(seen.filter((x) => x.body.includes("tools/list")).every((x) => x.headers["mcp-session-id"] === SID)).toBe(true);
});

test("readTools: a wrong answer is the state error and the next good one clears it; a network fault changes nothing", async () => {
  answer = () => new Response("<h1>hello</h1>", { headers: { "content-type": "text/html" } });
  await readTools("mail", accessToken);
  expect(s.getConnection("mail")).toMatchObject({ state: "error", reason: expect.stringContaining("list of tools") });
  answer = null; await readTools("mail", accessToken);
  expect(s.getConnection("mail")).toMatchObject({ state: "ready", reason: null });
  token = async () => { throw new ConnectionError("no network", 502); };
  await readTools("mail", accessToken);
  expect(s.getConnection("mail")!.state).toBe("ready");
});

test("no log line holds the key or the agent's token", () => {
  const logs = readdirSync(join(ROOT, "logs")).map((n) => readFileSync(join(ROOT, "logs", n), "utf8")).join("\n");
  expect(logs).toContain("/connections/mail/mcp");
  for (const x of [KEY, NEXT_KEY, mine, other]) expect(logs).not.toContain(x);
});
