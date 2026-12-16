// G941: every server of library/servers.json shows on the Connections page. A web entry is a service; one that reads an API key from the
// owner's env file can take that key over into its connection's own secret file. A command entry is a program on this computer, with its
// command in plain form and the types that name it; "Choose agents" writes the `servers` field of a type's setup. A type that names a
// service directly and gets its connection too can move to the connection in one write. No value of a key in any answer, log or file but
// the secret file. Made-up services only.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LOOP, rootToken } from "./helpers";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-allsrv-"));
const { ROOT } = await import("../src/core/config");
const { buildApp, makeFetch } = await import("../src/server");
const { netGet } = await import("../src/net/linkMeta");
const cs = await import("../src/net/connections/store");
const cat = await import("../src/net/catalog/catalog");

const KEY = "made-up-KEYVALUE-0123456789", LITERAL = "made-up-LITERALTOKEN-42", LITERAL2 = "made-up-ENVVALUE-77";
// --- a made-up MCP server that takes one API key as a bearer token
const heard: (string | null)[] = [];
const keyed = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(q) {
  heard.push(q.headers.get("authorization"));
  if (q.headers.get("authorization") !== `Bearer ${KEY}`) return new Response("no", { status: 401 });
  const body = await q.text(), m = body ? JSON.parse(body) : null;
  if (!m || m.id === undefined) return new Response(null, { status: q.method === "DELETE" ? 200 : 202 });
  if (m.method === "initialize") return Response.json({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "keyed", version: "1" } } });
  if (m.method === "tools/list") return Response.json({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "find", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] } });
  return Response.json({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "no" } });
} });
// --- a made-up MCP server that lists its tools to anybody and checks the key only at a call; and one that needs no sign-in
const mcp = (gate: (q: Request, method: string) => boolean) => Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(q) {
  const body = await q.text(), m = body ? JSON.parse(body) : null;
  if (!gate(q, m?.method ?? "")) return new Response("no", { status: 401 });
  if (!m || m.id === undefined) return new Response(null, { status: q.method === "DELETE" ? 200 : 202 });
  if (m.method === "initialize") return Response.json({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "m", version: "1" } } });
  if (m.method === "tools/list") return Response.json({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "ask", inputSchema: { type: "object" } }, { name: "tell", inputSchema: { type: "object" } }] } });
  return Response.json({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "no" } });
} });
const loose = mcp((q, m) => m !== "tools/call" || q.headers.get("authorization") === `Bearer ${KEY}`), open = mcp(() => true);
// --- a made-up MCP server that refuses a request with no key, but lists its tools to any key: it checks the key only at a call
const anyHeard: string[] = [];
const anykey = mcp((q, m) => { const a = q.headers.get("authorization") ?? ""; anyHeard.push(a); return m === "tools/call" ? a === `Bearer ${KEY}` : a.startsWith("Bearer ") && a.length > 7; });
// --- a made-up public list, served on this machine
const files: Record<string, string> = {};
const list = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(q) { const p = new URL(q.url).pathname.slice(1); return p in files ? new Response(files[p]) : new Response("not found", { status: 404 }); } });
afterAll(() => {
  keyed.stop(true); list.stop(true); loose.stop(true); open.stop(true); anykey.stop(true);
  // the next test file in this process reads no list and no env file of this one
  for (const k of ["AGENTNET_KEYS_FILE", "AGENTNET_CATALOG_URL"]) delete process.env[k];
  cat._resetCatalog(); rmSync(join(ROOT, "catalog"), { recursive: true, force: true });
});

const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x, null, 2) + "\n"); return f; };
/** Every file under `d`. A link to a folder (an agent's config links its rules and skills to the base, agent-config.ts) is walked once
 *  by its real path: read as a file it gave EISDIR when an earlier file of the run had made one. A link to a file is read like a file. */
const walk = (d: string, seen = new Set<string>()): string[] => {
  let real = ""; try { real = realpathSync(d); } catch { return []; }
  if (seen.has(real)) return []; seen.add(real);
  try {
    return readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const p = join(d, e.name); let dir = e.isDirectory();
      if (e.isSymbolicLink()) try { dir = statSync(p).isDirectory(); } catch { return []; } // a broken link holds nothing
      return dir ? walk(p, seen) : [p];
    });
  } catch { return []; }
};
const f = makeFetch(buildApp());
let root = "", t = "", answers: string[] = [];
const call = async (method: string, path: string, body?: unknown) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${root}` }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text(); answers.push(text);
  return { status: r.status, text, json: (text.startsWith("{") ? JSON.parse(text) : {}) as Record<string, any> };
};
const setup = (type: string) => join(t, "agents", "types", type, "setup.json");
const P = "/v1/panel/connections";
const SH = `source "$HOME/.env" && exec npx -y --package made-up-pkg -- mcp start --api-key "$MADE_KEY"`;

beforeAll(async () => { root = await rootToken(); });
beforeEach(() => {
  t = mkdtempSync(join(tmpdir(), "an-allsrv-m-")); answers = []; heard.length = 0;
  process.env.AGENTNET_AGENTS_DIR = join(t, "agents");
  process.env.AGENTNET_KEYS_FILE = put(join(t, "owner.env"), `export MADE_KEY=${KEY}\nOTHER=1\n`);
  process.env.AGENTNET_CATALOG_URL = `http://127.0.0.1:${list.port}/`;
  cat.useCatalogNet({ get: netGet(undefined, () => true), rule: () => null, base: () => null });
  for (const k of Object.keys(files)) delete files[k];
  files["services.json"] = JSON.stringify({ version: 1, updated: "2026-12-12", categories: [{ id: "design", label: "Design" }], servers: [] });
  put(join(t, "agents", "base", "setup.json"), {}); put(join(t, "agents", "base", "rules.md"), "core");
  put(join(t, "agents", "library", "servers.json"), {
    web: { type: "http", url: `http://127.0.0.1:${keyed.port}/mcp`, label: "Web", headers: { Authorization: "Bearer ${MADE_KEY}" }, keys: ["MADE_KEY"] },
    nokey: { type: "http", url: "https://nokey.example/mcp", headers: { "X-Key": "${MISSING_KEY}" }, keys: ["MISSING_KEY"] },
    twovars: { type: "http", url: "https://two.example/mcp", headers: { A: "${X_ONE}${X_TWO}" }, keys: ["X_ONE", "X_TWO"] },
    plain: { type: "http", url: "https://plain.example/mcp" },
    loose: { type: "http", url: `http://127.0.0.1:${loose.port}/mcp`, label: "Loose", headers: { Authorization: "Bearer ${MADE_KEY}" }, keys: ["MADE_KEY"] },
    open: { type: "http", url: `http://127.0.0.1:${open.port}/mcp`, label: "Open", auth: "none" },
    anykey: { type: "http", url: `http://127.0.0.1:${anykey.port}/mcp`, label: "Any Key", headers: { Authorization: "Bearer ${MADE_KEY}" }, keys: ["MADE_KEY"] },
    tool: { type: "stdio", command: "/bin/sh", args: ["-c", SH], env: [] },
    lit: { command: "npx", args: ["thing", "--token", LITERAL, "--name=ok"], env: { THING_SECRET: LITERAL2 } },
    py: { command: join(homedir(), "scripts", "x.py"), args: [], about: "Reads the made-up x" },
  });
  rmSync(cs.connectionsDir(), { recursive: true, force: true }); rmSync(join(ROOT, "catalog"), { recursive: true, force: true });
});
const noValue = () => { for (const a of answers) for (const v of [KEY, LITERAL, LITERAL2]) expect(a).not.toContain(v); };

test("every web entry is a service: one with a key header in the owner's env file is a key service that says whether the file has the key", async () => {
  const svc = (await call("GET", P)).json.services as Record<string, any>[];
  expect(svc.map((s) => s.id).filter((id) => ["web", "nokey", "twovars", "plain", "tool"].includes(id))).toEqual(["web", "nokey", "plain"]);
  expect(svc.find((s) => s.id === "web")).toMatchObject({ from: "own", auth: "key", key: { header: "Authorization", prefix: "Bearer " }, keyFrom: { name: "MADE_KEY", found: true } });
  expect(svc.find((s) => s.id === "nokey")).toMatchObject({ auth: "key", key: { header: "X-Key", prefix: "" }, keyFrom: { name: "MISSING_KEY", found: false } });
  expect(svc.find((s) => s.id === "plain")!.keyFrom).toBeUndefined();
  noValue();
});

test("programs: each command entry, its command in plain form with no value, the names of its variables, and the types that name it", async () => {
  put(setup("alpha"), { servers: ["tool", "py"] }); put(setup("beta"), { servers: ["py"] }); put(setup("gamma"), {});
  const r = await call("GET", "/v1/panel/programs");
  expect(r.status).toBe(200);
  expect(r.json.programs).toEqual([
    { id: "tool", label: "tool", command: "npx -y --package made-up-pkg -- mcp start --api-key $MADE_KEY", keys: [], env: [], types: ["alpha"] },
    { id: "lit", label: "lit", command: "npx thing --token *** --name=ok", keys: [], env: ["THING_SECRET"], types: [] },
    { id: "py", label: "py", about: "Reads the made-up x", command: "~/scripts/x.py", keys: [], env: [], types: ["alpha", "beta"] },
  ]);
  noValue();
});

test("Use the key you have: the value goes from the owner's env file into the secret file only, and is tested at once", async () => {
  expect((await call("POST", P, { service: "web", name: "web", rights: "read" })).json.connection).toMatchObject({ state: "new" });
  const got = await call("POST", `${P}/web/key`, { from: "env" });
  expect(got.status).toBe(200);
  expect(got.json.connection).toMatchObject({ state: "ready", reason: null, tools: [{ name: "find", readOnly: true }] });
  expect(heard).toContain(`Bearer ${KEY}`);
  expect(cs.readSecret("web").apiKey).toBe(KEY);
  await call("GET", P);
  noValue();
  // no file of agentnet's home or the agents' folder holds the value, but the secret file (logs and the database too)
  const secret = join(cs.connectionsDir(), "web", "secret.json"), held = [...walk(ROOT), ...walk(join(t, "agents"))].filter((p) => p !== secret && readFileSync(p).includes(KEY));
  expect(held).toEqual([]);
  // a service whose key the file does not set, and a service that takes no key, refuse
  await call("POST", P, { service: "nokey", name: "nokey", rights: "read" });
  const none = await call("POST", `${P}/nokey/key`, { from: "env" });
  expect(none.status).toBe(422);
  expect(none.json.detail).toContain("MISSING_KEY");
  await call("POST", P, { service: "plain", name: "plain", rights: "read" });
  expect((await call("POST", `${P}/plain/key`, { from: "env" })).status).toBe(422);
  expect((await call("POST", `${P}/web/key`, { from: "elsewhere" })).status).toBe(422);
});

test("a key that a service does not check before a call is kept, marked unproven, and said so; a checked key is not marked", async () => {
  await call("POST", P, { service: "loose", name: "loose", rights: "all" });
  const got = await call("POST", `${P}/loose/key`, { key: "made-up-WRONG-key-000" });
  expect(got.status).toBe(200);
  expect(got.json.connection).toMatchObject({ state: "ready", unproven: true, tools: [{ name: "ask" }, { name: "tell" }] });
  expect(cs.readSecret("loose").apiKey).toBe("made-up-WRONG-key-000");
  await call("POST", P, { service: "web", name: "web", rights: "read" });
  const ok = await call("POST", `${P}/web/key`, { from: "env" });
  expect(ok.json.connection.state).toBe("ready");
  expect(ok.json.connection.unproven).toBeUndefined();
  noValue();
});

test("a service that refuses no key but lists its tools to any key: a wrong key is unproven; the check asks with a made-up key of the same form, never the owner's", async () => {
  await call("POST", P, { service: "anykey", name: "anykey", rights: "all" });
  anyHeard.length = 0;
  const got = await call("POST", `${P}/anykey/key`, { key: "not-a-real-key" });
  expect(got.status).toBe(200);
  expect(got.json.connection).toMatchObject({ state: "ready", unproven: true });
  // the check: once with no key, once with a made-up key in the same header and with the same prefix
  const made = anyHeard.filter((a) => a.startsWith("Bearer ") && a !== "Bearer not-a-real-key");
  expect(anyHeard).toContain("");
  expect(made.length).toBeGreaterThan(0);
  for (const a of made) expect(a).not.toContain(KEY);
  // the owner's key from the env file is checked the same way: this service takes any key, so it is unproven as well
  expect((await call("POST", `${P}/anykey/key`, { from: "env" })).json.connection.unproven).toBe(true);
  noValue();
});

test("rights: a service with no sign-in or with a key changes them at once; a sign-in service keeps them, its scopes came with the sign-in", async () => {
  const add = await call("POST", P, { service: "open", name: "open", rights: "read" });
  expect(add.json.connection).toMatchObject({ state: "ready", rights: "read", tools: [{ name: "ask", readOnly: false }, { name: "tell", readOnly: false }] });
  const r = await call("PATCH", `${P}/open`, { rights: "all" });
  expect(r.status).toBe(200);
  expect(r.json.connection.rights).toBe("all");
  expect(cs.getConnection("open")!.rights).toBe("all");
  expect((await call("PATCH", `${P}/open`, { rights: "some" })).status).toBe(422);
  expect((await call("PATCH", `${P}/gone`, { rights: "all" })).status).toBe(404);
  expect((await call("POST", P, { service: "plain", name: "plain", rights: "read" })).status).toBe(201);
  const s = await call("PATCH", `${P}/plain`, { rights: "all" });
  expect(s.status).toBe(422);
  expect(s.json.detail).toContain("sign in");
});

test("Choose agents for a program writes only the servers field of the type's setup; a changed file is not overwritten", async () => {
  const text = '{ "description": "a",\n  "servers": ["py"],   "skills": [] }\n';
  put(setup("alpha"), text); put(setup("beta"), { servers: ["tool"] });
  const who = await call("GET", "/v1/panel/who?server=tool");
  expect(who.json.types.map((c: any) => [c.type, c.server])).toEqual([["alpha", "off"], ["beta", "on"]]);
  const v = who.json.types[0].version;
  const on = await call("PUT", "/v1/panel/who/alpha", { version: v, server: "tool", on: true });
  expect(on.json).toMatchObject({ type: "alpha", server: "on" });
  expect(readFileSync(setup("alpha"), "utf8")).toBe(text.replace('["py"]', '[\n    "py",\n    "tool"\n  ]'));
  expect((await call("PUT", "/v1/panel/who/alpha", { version: v, server: "tool", on: false })).status).toBe(409);
  expect((await call("PUT", "/v1/panel/who/alpha", { version: on.json.version, server: "nope", on: true })).status).toBe(404);
  expect((await call("PUT", "/v1/panel/who/alpha", { version: on.json.version, server: "tool", on: "yes" })).status).toBe(422);
  expect((await call("PUT", "/v1/panel/who/alpha", { version: on.json.version, server: "tool", on: false })).json).toMatchObject({ server: "off" });
  expect(JSON.parse(readFileSync(setup("alpha"), "utf8")).servers).toEqual(["py"]);
  expect((await call("GET", "/v1/panel/who?server=nope")).status).toBe(404);
});

test("a type that names the service directly and gets its connection too is marked; move takes the direct entry out in the same write", async () => {
  await call("POST", P, { service: "plain", name: "plain", rights: "all" });
  put(setup("alpha"), { servers: ["plain", "py"] }); put(setup("beta"), {});
  const who = await call("GET", "/v1/panel/who?connection=plain");
  expect(who.json.types.map((c: any) => [c.type, c.tools, c.direct ?? false])).toEqual([["alpha", "off", true], ["beta", "off", false]]);
  const v = who.json.types[0].version;
  expect((await call("PUT", "/v1/panel/who/alpha", { version: v, connection: "plain", tools: "off", move: true })).status).toBe(422);
  const moved = await call("PUT", "/v1/panel/who/alpha", { version: v, connection: "plain", tools: "all", move: true });
  expect(moved.json).toMatchObject({ type: "alpha", tools: "all" });
  expect(moved.json.direct).toBeUndefined();
  expect(JSON.parse(readFileSync(setup("alpha"), "utf8"))).toEqual({ servers: ["py"], connections: { plain: "all" } });
});

test("AGENT-1133: move in a standing agent's own file: its own entry goes, an entry of its identity is switched off there; the identity stays", async () => {
  await call("POST", P, { service: "plain", name: "plain", rights: "all" });
  const own = join(t, "agents", "agents", "helper", "setup.json");
  put(setup("ident"), { servers: ["py"] }); put(own, { identity: "ident", servers: ["plain"] });
  expect((await call("GET", "/v1/panel/who/agent/nobody?connection=plain")).status).toBe(404);
  const who = await call("GET", "/v1/panel/who/agent/helper?connection=plain");
  expect(who.json).toMatchObject({ agent: "helper", tools: "off", direct: true });
  expect((await call("PUT", "/v1/panel/who/agent/helper", { version: who.json.version, server: "py", on: false })).status).toBe(422); // only a connection here
  const moved = await call("PUT", "/v1/panel/who/agent/helper", { version: who.json.version, connection: "plain", tools: "all", move: true });
  expect(moved.status).toBe(200); expect(moved.json).toMatchObject({ agent: "helper", tools: "all" }); expect(moved.json.direct).toBeUndefined();
  expect(JSON.parse(readFileSync(own, "utf8"))).toEqual({ identity: "ident", servers: [], connections: { plain: "all" } });
  expect((await call("PUT", "/v1/panel/who/agent/helper", { version: who.json.version, connection: "plain", tools: "read", move: true })).status).toBe(409);
  // the identity names it: the agent's own part switches it off; the identity's file does not change
  const idText = JSON.stringify({ servers: ["plain", "py"] }, null, 2) + "\n"; put(setup("ident"), idText); put(own, { identity: "ident" });
  const w2 = await call("GET", "/v1/panel/who/agent/helper?connection=plain"); expect(w2.json.direct).toBe(true);
  expect((await call("PUT", "/v1/panel/who/agent/helper", { version: w2.json.version, connection: "plain", tools: "read", move: true })).status).toBe(200);
  expect(JSON.parse(readFileSync(own, "utf8"))).toEqual({ identity: "ident", connections: { plain: "read" }, off: { servers: ["plain"] } });
  expect(readFileSync(setup("ident"), "utf8")).toBe(idText);
  expect((await call("GET", "/v1/panel/who/agent/helper?connection=plain")).json.direct).toBeUndefined();
});

test("AGENT-1139: move also takes out a direct entry of another name at the connection's address", async () => {
  files["services.json"] = JSON.stringify({ version: 1, updated: "2026-12-12", categories: [{ id: "design", label: "Design" }], servers: [{ id: "sketch", label: "Sketch", about: "Draws", category: "design", maker: "sketch.example", url: "https://draw.example/mcp", auth: "oauth", words: [] }] });
  put(join(t, "agents", "library", "servers.json"), { draw: { type: "http", url: "https://Draw.example/mcp/", headers: { A: "${X_ONE}${X_TWO}" }, keys: ["X_ONE", "X_TWO"] }, py: { command: "py" } });
  await call("POST", "/v1/panel/catalog/services/refresh");
  expect((await call("POST", P, { service: "sketch", name: "sketch", rights: "read" })).status).toBe(201);
  put(setup("alpha"), { servers: ["draw", "py"] });
  const who = await call("GET", "/v1/panel/who?connection=sketch");
  expect(who.json.types.map((c: any) => [c.type, c.direct ?? false])).toEqual([["alpha", true]]);
  const moved = await call("PUT", "/v1/panel/who/alpha", { version: who.json.types[0].version, connection: "sketch", tools: "read", move: true });
  expect(moved.status).toBe(200);
  expect(JSON.parse(readFileSync(setup("alpha"), "utf8"))).toEqual({ servers: ["py"], connections: { sketch: "read" } });
  cat._resetCatalog(); // the next test reads its own list
});

test("an own entry that the public list has, by id or by address, takes the list's line, maker and logo; its address stays its own", async () => {
  const card = (id: string, url: string, more = {}) => ({ id, label: `${id[0]!.toUpperCase()}${id.slice(1)} Co`, about: `The ${id} service`, category: "design", maker: `${id}.example`, home: `https://${id}.example/docs`, url, auth: "oauth", words: ["work"], logo: false, color: "#112233", checked: "2026-12-12", ...more });
  files["services.json"] = JSON.stringify({ version: 1, updated: "2026-12-12", categories: [{ id: "design", label: "Design" }], servers: [card("shots", "https://mcp.shots.example/mcp"), card("plain", "https://other.example/mcp")] });
  put(join(t, "agents", "library", "servers.json"), { mine: { type: "http", url: "https://mcp.shots.example/mcp?team=1" }, plain: { type: "http", url: "https://plain.example/mcp", label: "Plain" } });
  expect((await call("GET", "/v1/panel/catalog/services")).json.items.length).toBe(2);
  const svc = (await call("GET", P)).json.services as Record<string, any>[];
  expect(svc.find((s) => s.id === "mine")).toMatchObject({ from: "own", label: "Shots Co", about: "The shots service", category: "design", maker: "shots.example", color: "#112233", card: "shots", url: "https://mcp.shots.example/mcp?team=1" });
  expect(svc.find((s) => s.id === "plain")).toMatchObject({ from: "own", label: "Plain", about: "The plain service", url: "https://plain.example/mcp" });
  expect(svc.find((s) => s.id === "plain")!.card).toBeUndefined();
  expect(svc.filter((s) => s.id === "shots" || s.id === "plain").length).toBe(1); // the list's own card of the matched entry is not shown twice
});

test("an own entry that names a card of the list borrows its logo only; the list keeps its service", async () => {
  const card = { id: "post", label: "Post Co", about: "The post service", category: "design", maker: "post.example", home: "https://post.example/docs", url: "https://mcp.post.example/mcp", auth: "oauth", words: ["work"], logo: true, icon: "post.svg", color: "#112233", checked: "2026-12-12" };
  files["services.json"] = JSON.stringify({ version: 1, updated: "2026-12-12", categories: [{ id: "design", label: "Design" }], servers: [card] });
  put(join(t, "agents", "library", "servers.json"), { second: { type: "http", url: "http://127.0.0.1:9/mcp", auth: "none", label: "Second post", card: "post" }, odd: { type: "http", url: "http://127.0.0.1:8/mcp", auth: "none", card: "nowhere" } });
  await call("POST", "/v1/panel/catalog/services/refresh");
  const svc = (await call("GET", P)).json.services as Record<string, any>[], second = svc.find((s) => s.id === "second")!;
  expect(second).toMatchObject({ from: "own", label: "Second post", url: "http://127.0.0.1:9/mcp", auth: "none", card: "post", category: "design", color: "#112233" });
  expect(second.maker).toBeUndefined(); expect(second.home).toBeUndefined();
  expect(svc.find((s) => s.id === "post")).toMatchObject({ from: "catalog" });
  expect(svc.find((s) => s.id === "odd")!.logo).toBeUndefined();
});

test("a service of the list carries its own page (home), so the key step can link to it; an own entry takes it from its card", async () => {
  const card = { id: "keys", label: "Keys Co", about: "The keys service", category: "design", maker: "keys.example", home: "https://keys.example/docs", url: "https://mcp.keys.example/mcp", auth: "key", words: ["work"], logo: false, checked: "2026-12-12" };
  files["services.json"] = JSON.stringify({ version: 1, updated: "2026-12-12", categories: [{ id: "design", label: "Design" }], servers: [card] });
  put(join(t, "agents", "library", "servers.json"), { mine: { type: "http", url: "https://mcp.keys.example/mcp", headers: { Authorization: "Bearer ${MADE_KEY}" }, keys: ["MADE_KEY"] } });
  cat._resetCatalog();
  expect((await call("GET", "/v1/panel/catalog/services")).json.items.map((c: { id: string }) => c.id)).toEqual(["keys"]);
  const svc = (await call("GET", P)).json.services as Record<string, any>[];
  expect(svc.find((s) => s.id === "mine")).toMatchObject({ home: "https://keys.example/docs", card: "keys" });
});
