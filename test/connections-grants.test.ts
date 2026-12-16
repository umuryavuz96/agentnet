// AGENT-1108: a setup names connections. The agent's folder gets the local address and no secret, an unknown name refuses the start,
// a read-only connection cuts every grant to the tools that only read, the page sees who uses it, and a sign-in need comes and goes.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-grants-"));
const { ROOT } = await import("../src/core/config");
const { db } = await import("../src/core/db");
const { createAgent } = await import("../src/net/routes");
const { emit, flush, get } = await import("../src/net/store");
const { prepareEnv } = await import("../src/net/agentStart");
const cfg = await import("../src/net/agent-config");
const { readDef } = await import("../src/net/agentEnv");
const { loadedOf } = await import("../src/net/loaded");
const s = await import("../src/net/connections/store");
const { setupGrants } = await import("../src/net/connections/grants");
const n = await import("../src/net/needs");
const { markLogin } = await import("../src/runtime/claudeLogin");

const keep = Object.fromEntries(["AGENTNET_CLAUDE_HOME", "AGENTNET_AGENTS_DIR", "AGENTNET_HOMES"].map((k) => [k, process.env[k]]));
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); return f; };
const json = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const row = (id: string) => db().query("SELECT * FROM agents WHERE id = ?").get(id) as never;
const needs = (id: string) => { flush(); return (get(id)?.needs ?? []).map(({ kind, what, button }) => `${kind} ${what} ${button}`); };
const SECRET = "made-up-ACCESS-" + "q".repeat(30);
let t = "", project = "", count = 0;
const made: string[] = []; // retired at the end: a live agent of this file would join the sign-in checks of the next file
/** An agent of a type of its own, whose setup is `setup`. */
const agent = (setup: object, type = `kind-${++count}`) => {
  const name = `${type}-a`, def = put(join(t, "agents", "types", type, "setup.json"), setup), { id } = createAgent({ name, job: "t", by: "t" }); made.push(id);
  db().run("UPDATE agents SET env_def = ?, project = ? WHERE id = ?", [JSON.stringify({ def, dir: cfg.ownConfigDir(name), work: project, from: project }), project, id]);
  return { id, name, def };
};
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]));
beforeEach(() => {
  t = mkdtempSync(join(tmpdir(), "an-grants-m-")); project = join(t, "app"); mkdirSync(project);
  process.env.AGENTNET_CLAUDE_HOME = join(t, ".claude"); process.env.AGENTNET_AGENTS_DIR = join(t, "agents"); process.env.AGENTNET_HOMES = join(mkdtempSync(join(tmpdir(), "an-ghomes-")), "h");
  put(join(t, "agents", "base", "setup.json"), {}); put(join(t, "agents", "base", "rules.md"), "core");
  put(join(t, "agents", "library", "servers.json"), { post: { url: "https://post.example/mcp" }, docs: { command: "d" } });
  put(join(ROOT, "accounts", "main", "oauth-token"), "made-up\n");
  rmSync(s.connectionsDir(), { recursive: true, force: true });
  s.addConnection({ name: "mail", service: "post", rights: "read" }); s.writeSecret("mail", { tokens: { access: SECRET, refresh: SECRET } });
  s.addConnection({ name: "mail-all", service: "post", rights: "all" });
  for (const c of ["mail", "mail-all"]) s.updateConnection(c, { state: "ready", tools: [{ name: "search", readOnly: true }, { name: "read_thread", readOnly: true }, { name: "send", readOnly: false }] });
});
afterAll(() => { for (const id of made) emit({ agent: id, type: "AgentGone", data: { reason: "test over" }, source: "service" }); db().run(`UPDATE agents SET archived_at = ? WHERE id IN (${made.map(() => "?").join(",")})`, [Date.now(), ...made]); flush(); for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v; rmSync(join(ROOT, "accounts"), { recursive: true, force: true }); rmSync(s.connectionsDir(), { recursive: true, force: true }); });

test("a setup names connections with a grant each; a bad grant or name is a bad field", () => {
  const ok = put(join(t, "agents", "types", "ok", "setup.json"), { connections: { mail: "read", "mail-all": ["search", "send"], other: "all" } });
  expect(readDef(ok).connections).toEqual({ mail: "read", "mail-all": ["search", "send"], other: "all" });
  for (const bad of [{ mail: "write" }, { mail: [1] }, { "../x": "all" }, ["mail"]]) expect(() => readDef(put(join(t, "agents", "types", "bad", "setup.json"), { connections: bad }))).toThrow("connections");
});

test("the built folder holds the local address of each connection and no secret", () => {
  const a = agent({ connections: { mail: "read" }, servers: ["docs"] }), b = prepareEnv(row(a.id), project), d = cfg.ownConfigDir(a.name);
  const entry = json(join(d, ".claude.json")).mcpServers.mail;
  expect(entry).toEqual({ type: "http", url: expect.stringMatching(/^http:\/\/[^/]+:\d+\/connections\/mail\/mcp$/), headersHelper: expect.stringContaining(`$(cat '`) });
  // 16 Dec: Claude Code's env scrub strips AGENTNET_TOKEN_FILE, and each connection answered 403: the helper works with no variable at all
  const file = (db().query("SELECT token_file FROM agents WHERE id = ?").get(a.id) as { token_file: string }).token_file;
  const out = Bun.spawnSync(["/bin/sh", "-c", entry.headersHelper], { env: { PATH: process.env.PATH! } }).stdout.toString();
  expect(JSON.parse(out)).toEqual({ Authorization: `Bearer ${readFileSync(file, "utf8").trim()}` });
  expect(b.mcpServers.sort()).toEqual(["docs", "mail"]);
  for (const f of files(d)) expect(readFileSync(f, "utf8")).not.toContain(SECRET);
  expect(readFileSync(join(d, ".claude.json"), "utf8")).not.toContain(s.connectionsDir()); // the address only, never the folder
});

test("the agent's file tools may not open the connections folder", () => {
  expect(cfg.denyRules()).toEqual(expect.arrayContaining([`Read(/${join(ROOT, "connections/**")})`, `Edit(/${join(ROOT, "connections/**")})`]));
});

test("the agent's file tools may not open the browser profiles or the browser volume backups", () => {
  for (const rel of ["browsers/**", "backups/browser-volumes/**"]) expect(cfg.denyRules()).toEqual(expect.arrayContaining([`Read(/${join(ROOT, rel)})`, `Edit(/${join(ROOT, rel)})`]));
});

test("an unknown connection refuses the start with a plain reason; a signed-out one does not", () => {
  const a = agent({ connections: { nope: "all" } });
  expect(() => prepareEnv(row(a.id), project)).toThrow("connection nope");
  s.updateConnection("mail", { state: "needs-sign-in", reason: "refused" });
  const b = agent({ connections: { mail: "all" } }); expect(() => prepareEnv(row(b.id), project)).not.toThrow();
});

test("a connection with the name of one of its servers refuses the start", () => {
  put(join(t, "agents", "library", "servers.json"), { post: { url: "https://post.example/mcp" }, mail: { command: "m" } });
  const a = agent({ connections: { mail: "all" }, servers: ["mail"] });
  expect(() => prepareEnv(row(a.id), project)).toThrow("connection mail");
});

test("the list of what the agent loaded names each connection as a server of its type", () => {
  const a = agent({ connections: { mail: "read" } }); prepareEnv(row(a.id), project);
  expect(loadedOf(a.name, project).rows).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "server", name: "mail", from: "type", defined: true })]));
});

test("a grant comes from the agent's setup; a read-only connection cuts every grant to the tools that only read", () => {
  const a = agent({ connections: { mail: "all", "mail-all": "all" } }), b = agent({ connections: { mail: ["search", "send"], "mail-all": ["search", "send"] } }), c = agent({ connections: { mail: "read" } });
  expect(setupGrants.of(a.id, "mail")).toBe("read"); expect(setupGrants.of(a.id, "mail-all")).toBe("all");
  expect(setupGrants.of(b.id, "mail")).toEqual(["search"]); expect(setupGrants.of(b.id, "mail-all")).toEqual(["search", "send"]);
  expect(setupGrants.of(c.id, "mail")).toBe("read");
  expect(setupGrants.of(c.id, "mail-all")).toBeNull(); // not in its setup
  expect(setupGrants.of("nobody#1", "mail")).toBeNull();
  const plain = createAgent({ name: `plain-${++count}`, job: "t", by: "t" }); made.push(plain.id); expect(setupGrants.of(plain.id, "mail")).toBeNull(); // an agent without a setup
});

test("usedBy names the types whose setup names it, with their live agents", () => {
  const a = agent({ connections: { mail: "read" } }, "reader"); agent({ connections: { "mail-all": "all" } }, "sender");
  put(join(t, "agents", "types", "idle", "setup.json"), { connections: { mail: "all" } }); // a type with no agent yet
  emit({ agent: a.id, type: "AgentConnected", data: { pid: process.pid, session: "s" }, source: "mod" }); flush();
  expect(setupGrants.usedBy("mail")).toEqual([{ type: "idle", agents: 0 }, { type: "reader", agents: 1 }]);
  expect(setupGrants.usedBy("mail-all")).toEqual([{ type: "sender", agents: 1 }]);
  expect(setupGrants.usedBy("none")).toEqual([]);
});

test("a sign-in need shows on each agent that uses the connection and clears by itself when the owner has signed in", () => {
  const off = s.onConnection(n.connectionChanged);
  try {
    s.updateConnection("mail", { state: "needs-sign-in", reason: "refused" });
    const a = agent({ connections: { mail: "read" } }), b = agent({ connections: { mail: "all" } }), other = agent({ connections: { "mail-all": "all" } });
    prepareEnv(row(a.id), project); prepareEnv(row(b.id), project); prepareEnv(row(other.id), project);
    expect(needs(a.id)).toEqual(["connection-sign-in mail open-connections"]); expect(needs(b.id)).toEqual(["connection-sign-in mail open-connections"]); expect(needs(other.id)).toEqual([]);
    s.updateConnection("mail", { state: "ready" });
    expect(needs(a.id)).toEqual([]); expect(needs(b.id)).toEqual([]);
    s.updateConnection("mail-all", { state: "needs-sign-in", reason: "refused" }); expect(needs(other.id)).toEqual(["connection-sign-in mail-all open-connections"]);
    s.removeConnection("mail-all"); expect(needs(other.id)).toEqual([]); // gone: nothing to sign in to
  } finally { off(); }
});

test("AGENT-1176: a server of the work folder's .mcp.json with the name of a connection is switched off for the agent; the folder's file does not change", () => {
  const mcp = JSON.stringify({ mcpServers: { mail: { type: "http", url: "https://post.example/mcp" }, docs2: { command: "x" } } });
  put(join(project, ".mcp.json"), mcp);
  try {
    const a = agent({ connections: { mail: "read" }, servers: ["docs"] }); prepareEnv(row(a.id), project); const d = cfg.ownConfigDir(a.name);
    const set = json(join(d, "settings.json"));
    expect(set.disabledMcpjsonServers).toEqual(["mail"]); // only the name its setup gives as a connection; docs2 stays on
    expect(set.enableAllProjectMcpServers).toBe(true);
    expect(readFileSync(join(project, ".mcp.json"), "utf8")).toBe(mcp);
    // the agent's page says in plain words which one it uses: Claude Code reports the user-level one
    const rows = loadedOf(a.name, project, { servers: [{ name: "mail", scope: "user", state: "connected" }, { name: "docs2", scope: "project", state: "connected" }] }).rows.filter((r) => r.kind === "server");
    expect(rows.find((r) => r.name === "mail" && r.from === "repo")).toMatchObject({ loaded: false, state: "not used: the connection mail of its setup is used in its place" });
    expect(rows.find((r) => r.name === "mail" && r.from !== "repo")).toMatchObject({ loaded: true });
    expect(rows.find((r) => r.name === "docs2")).toMatchObject({ loaded: true });
    // without a report yet, the same words
    expect(loadedOf(a.name, project).rows.find((r) => r.kind === "server" && r.name === "mail" && r.from === "repo")).toMatchObject({ state: "not used: the connection mail of its setup is used in its place" });
    // no clash: no list
    rmSync(join(project, ".mcp.json")); prepareEnv(row(a.id), project);
    expect(json(join(d, "settings.json")).disabledMcpjsonServers).toBeUndefined();
  } finally { rmSync(join(project, ".mcp.json"), { force: true }); }
});

test("the env scrub is on for a token account only, and no start waits at Claude Code's question about Chrome", () => {
  const a = agent({}), d = cfg.ownConfigDir(a.name), env = () => json(join(d, "settings.json")).env;
  prepareEnv(row(a.id), project); expect(env().CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe("1");
  expect(json(join(d, ".claude.json")).claudeInChromeDefaultEnabled).toBe(false);
  const main = join(ROOT, "accounts", "main"); rmSync(join(main, "oauth-token")); mkdirSync(join(main, "claude"), { recursive: true }); markLogin("main");
  try { const b = prepareEnv(row(a.id), project); expect(b.token).toBeNull(); expect(env().CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBeUndefined(); } // the scrub forces the permission mode to default
  finally { rmSync(main, { recursive: true, force: true }); }
});
