// AGENT-1084: what an agent needs from a person, as one list on the agent. Each row clears by itself.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-needs-"));
const { ROOT } = await import("../src/core/config");
const { db } = await import("../src/core/db");
const { createAgent } = await import("../src/net/routes");
const { emit, flush, get, onBoard, onPatch } = await import("../src/net/store");
const n = await import("../src/net/needs"), { setNeed } = n, sign = await import("../src/runtime/signin");
const { prepareEnv } = await import("../src/net/agentStart"), { ownConfigDir } = await import("../src/net/agent-config");

const keep = Object.fromEntries(["AGENTNET_CLAUDE_HOME", "AGENTNET_AGENTS_DIR", "AGENTNET_HOMES"].map((k) => [k, process.env[k]]));
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); return f; };
const secret = (id = "main") => put(join(ROOT, "accounts", id, "oauth-token"), "made-up\n");
const rows = (id: string) => { flush(); return (get(id)?.needs ?? []).map(({ kind, what }) => `${kind} ${what}`); };
const row = (id: string) => db().query("SELECT * FROM agents WHERE id = ?").get(id) as never;
let t = "", project = "", count = 0;
/** A live agent with a setup of its own. */
const agent = (setup: object = { servers: ["docs"] }) => {
  const name = `need-${++count}`, def = put(join(t, "agents", "types", name, "setup.json"), setup), { id } = createAgent({ name, job: "t", by: "t" });
  db().run("UPDATE agents SET env_def = ?, project = ? WHERE id = ?", [JSON.stringify({ def, dir: ownConfigDir(name), work: project, from: project }), project, id]);
  return { id, name, up: () => { emit({ agent: id, type: "AgentConnected", data: { pid: process.pid, session: "s" }, source: "mod" }); flush(); } };
};
const out = { signedIn: false, authMethod: "none", loginExpiresAt: null, error: sign.NOT_SIGNED_IN }, fine = { signedIn: true, authMethod: "oauth_token", loginExpiresAt: null, error: null };
beforeEach(() => {
  t = mkdtempSync(join(tmpdir(), "an-needs-m-")); project = join(t, "app"); mkdirSync(project); sign._resetSignIn(); rmSync(join(ROOT, "accounts"), { recursive: true, force: true });
  process.env.AGENTNET_CLAUDE_HOME = join(t, ".claude"); process.env.AGENTNET_AGENTS_DIR = join(t, "agents"); process.env.AGENTNET_HOMES = join(mkdtempSync(join(tmpdir(), "an-nhomes-")), "h");
  put(join(t, "agents", "base", "setup.json"), {}); put(join(t, "agents", "base", "rules.md"), "core"); put(join(t, "agents", "library", "servers.json"), { docs: { command: "d" } }); secret();
});
afterAll(() => { for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v; rmSync(join(ROOT, "accounts"), { recursive: true, force: true }); });

test("a start refused for a missing sign-in shows it on the agent; the next good start clears it", () => {
  const a = agent(); rmSync(join(ROOT, "accounts"), { recursive: true });
  expect(() => prepareEnv(row(a.id), project)).toThrow("sign-in of account main");
  flush(); expect(get(a.id)!.needs).toEqual([{ kind: "claude-sign-in", what: "main", why: expect.any(String), action: expect.stringContaining("claude setup-token"), button: "save-token", at: expect.any(Number), by: "check" }]);
  secret(); prepareEnv(row(a.id), project); expect(rows(a.id)).toEqual([]);
});
test("a token that is saved clears it on an agent that does not run, too", async () => {
  const a = agent(); rmSync(join(ROOT, "accounts"), { recursive: true }); expect(() => prepareEnv(row(a.id), project)).toThrow("sign-in of account main");
  emit({ agent: a.id, type: "AgentFailed", data: { reason: "no sign-in" }, source: "service" }); expect(rows(a.id)).toEqual(["claude-sign-in main"]);
  await n.checkSignIns(async () => out); expect(rows(a.id)).toEqual(["claude-sign-in main"]); secret(); await n.checkSignIns(async () => fine); expect(rows(a.id)).toEqual([]);
});
test("the name starts again: the page is told that the refused one left", () => {
  const a = agent(); rmSync(join(ROOT, "accounts"), { recursive: true }); expect(() => prepareEnv(row(a.id), project)).toThrow("sign-in of account main");
  emit({ agent: a.id, type: "AgentFailed", data: { reason: "no sign-in" }, source: "service" }); flush(); expect(onBoard().some((s) => s.id === a.id)).toBe(true);
  const gone: string[] = [], off = onPatch((l) => { for (const p of l) if (p.removed) gone.push(p.id); }); createAgent({ name: a.name, job: "t", by: "t" }); flush(); off();
  expect(gone).toEqual([a.id]); expect(onBoard().some((s) => s.id === a.id)).toBe(false); expect(rows(a.id)).toEqual([]);
});
test("a start refused for another reason is no need of a person", () => {
  const a = agent({ servers: ["nobody"] }); expect(() => prepareEnv(row(a.id), project)).toThrow("server nobody"); expect(rows(a.id)).toEqual([]);
});

test("Claude refuses the sign-in in a turn: the need is there until a turn is answered", () => {
  const a = agent(); a.up();
  n.turnOver(a.id, "rate_limit"); expect(rows(a.id)).toEqual([]);
  n.turnOver(a.id, "authentication_failed"); n.turnOver(a.id, "authentication_failed"); expect(rows(a.id)).toEqual(["claude-sign-in main"]);
  expect(db().query("SELECT count(*) AS c FROM agent_events WHERE agent_id = ? AND type = 'NeedChanged'").get(a.id)).toEqual({ c: 1 }); // said once
  n.turnOver(a.id, null); expect(rows(a.id)).toEqual([]);
});
test("the agent cannot say that its sign-in was refused, for Claude Code then refuses its plugin the network: the session file says it", async () => {
  const a = agent(), file = (...l: object[]) => put(join(ownConfigDir(a.name), "projects", "-work", "s.jsonl"), l.map((x) => JSON.stringify(x)).join("\n") + "\n"), refused = { type: "assistant", error: "authentication_failed" }, note = { type: "system", subtype: "informational" };
  await n.checkSignIns(async () => fine); expect(rows(a.id)).toEqual([]);
  file({ type: "user" }, refused, note); await n.checkSignIns(async () => fine); expect(get(a.id)!.life).toBe("starting"); expect(get(a.id)!.needs).toMatchObject([{ kind: "claude-sign-in", what: "main", by: "turn" }]);
  emit({ agent: a.id, type: "AgentFailed", data: { reason: "no hello" }, source: "service" }); flush(); await n.checkSignIns(async () => fine); expect(rows(a.id)).toEqual(["claude-sign-in main"]);
  const b = agent(); put(join(ownConfigDir(b.name), "projects", "-work", "s.jsonl"), `${JSON.stringify(refused)}\n${JSON.stringify({ type: "assistant" })}\n`); await n.checkSignIns(async () => fine); expect(rows(b.id)).toEqual([]); // answered after it
  const c = agent(), old = new Date(Date.now() - 3_600_000); utimesSync(put(join(ownConfigDir(c.name), "projects", "-work", "s.jsonl"), JSON.stringify(refused)), old, old); await n.checkSignIns(async () => fine); expect(rows(c.id)).toEqual([]); // an earlier agent of this name
});
test("a new process with a newer token clears it; with the same token it stays", () => {
  const a = agent(); a.up(); n.turnOver(a.id, "authentication_failed"); flush();
  const f = secret(), old = new Date(Date.now() - 60_000); utimesSync(f, old, old); n.restarted(a.id); expect(rows(a.id)).toEqual(["claude-sign-in main"]);
  const later = new Date(Date.now() + 5_000); utimesSync(f, later, later); n.restarted(a.id); expect(rows(a.id)).toEqual([]);
});

test("each agent is asked with its own config: one question for a sign-in that agents share, and the answer is on each of them", async () => {
  const a = agent(), b = agent(), c = agent({ account: "own" }); for (const x of [a, b, c]) x.up();
  const asked: string[] = []; let say = (_: string) => fine as typeof out | typeof fine;
  const ask = async (cmd: string) => { asked.push(cmd); return say(cmd); };
  await n.checkSignIns(ask); const mine = asked.filter((x) => /need-\d/.test(x)); expect(mine).toHaveLength(2); // one for the account, one for the agent that signs in by itself
  expect(mine.some((x) => x.includes(ownConfigDir(c.name)) && !x.includes("oauth-token"))).toBe(true); expect(JSON.stringify(asked)).not.toContain("made-up");
  sign._resetSignIn(); say = () => out; await n.checkSignIns(ask); expect([a, b].map((x) => rows(x.id))).toEqual([["claude-sign-in main"], ["claude-sign-in main"]]); expect(rows(c.id)).toEqual([`claude-sign-in ${c.name}`]);
  say = () => fine; await n.checkSignIns(ask, Date.now() + sign.WATCH_MS); expect([a, b, c].map((x) => rows(x.id))).toEqual([[], [], []]); // signed in: gone by itself
});
test("`claude auth status` cannot see that a token is refused: its yes does not clear what a turn showed", async () => {
  const a = agent(); a.up(); n.turnOver(a.id, "authentication_failed"); await n.checkSignIns(async () => fine); expect(rows(a.id)).toEqual(["claude-sign-in main"]);
});
test("no clear answer says nothing about the sign-in", async () => {
  const a = agent(); a.up(); await n.checkSignIns(async () => ({ ...out, signedIn: null })); expect(rows(a.id)).toEqual([]);
});

test("a server that its setup names and that wants a sign-in is a need; a server that nobody named is not; it clears with the state", () => {
  const a = agent(); prepareEnv(row(a.id), project); a.up();
  const say = (state: string) => n.serversSaid(a.id, { servers: [{ name: "docs", scope: "user", state }, { name: "stray", scope: "user", state: "needs-auth" }] });
  say("pending"); expect(rows(a.id)).toEqual([]); say("needs-auth"); expect(rows(a.id)).toEqual(["mcp-sign-in docs"]); say("connected"); expect(rows(a.id)).toEqual([]);
});
test("what a process needed goes with the process", () => {
  const a = agent(); prepareEnv(row(a.id), project); a.up(); n.serversSaid(a.id, { servers: [{ name: "docs", scope: "user", state: "needs-auth" }] }); expect(rows(a.id)).toEqual(["mcp-sign-in docs"]);
  emit({ agent: a.id, type: "AgentGone", data: { reason: "end" }, source: "service" }); expect(rows(a.id)).toEqual([]);
});

test("AGENT-1139: a server that wants a sign-in and that the connect window can do names that service, matched by its address", async () => {
  const cat = await import("../src/net/catalog/catalog"), folder = mkdtempSync(join(tmpdir(), "an-needs-cat-"));
  const card = (id: string, url: string, label: string) => ({ id, label, about: `About ${id}`, category: "design", maker: "maker.example", url, auth: "oauth", words: [] });
  put(join(folder, "services.json"), { version: 1, updated: "2026-12-12", categories: [{ id: "design", label: "Design" }], servers: [card("sketch", "https://Draw.example/mcp/", "Sketch")] });
  put(join(t, "agents", "library", "servers.json"), {
    docs: { command: "d" }, mail: { type: "http", url: "https://mail.example/mcp", label: "Mail" },
    draw: { type: "http", url: "https://draw.example/mcp", headers: { A: "${X_ONE}${X_TWO}" }, keys: ["X_ONE", "X_TWO"] }, // no own service: only the catalog has it
    other: { type: "http", url: "https://other.example/mcp", headers: { A: "${X_ONE}${X_TWO}" }, keys: ["X_ONE", "X_TWO"] }, // nobody has it
  });
  process.env.AGENTNET_CATALOG_URL = `file://${folder}`; cat.useCatalogNet({ get: async () => { throw new Error("no network in this test"); }, rule: () => null, base: () => null }); cat._resetCatalog();
  try {
    await cat.readCatalog("services", true);
    const a = agent({ servers: ["docs", "mail", "draw", "other"], keys: ["X_ONE", "X_TWO"] }); prepareEnv(row(a.id), project, { vars: { X_ONE: "1", X_TWO: "2" } }); a.up();
    n.serversSaid(a.id, { servers: ["docs", "mail", "draw", "other"].map((name) => ({ name, scope: "user", state: "needs-auth" })) }); flush();
    const by = Object.fromEntries((get(a.id)!.needs ?? []).map((x) => [x.what, x.connect ?? null]));
    expect(by).toEqual({ docs: null, mail: { service: "mail", label: "Mail", type: a.name }, draw: { service: "sketch", label: "Sketch", type: a.name }, other: null });
    expect(get(a.id)!.needs!.find((x) => x.what === "docs")!.button).toBe("open-terminal");
  } finally { delete process.env.AGENTNET_CATALOG_URL; cat._resetCatalog(); }
});

test("AGENT-1133: a standing agent with its own file gets the connect button too, and the need says where the server is named", async () => {
  const cat = await import("../src/net/catalog/catalog"), folder = mkdtempSync(join(tmpdir(), "an-needs-cat-"));
  put(join(folder, "services.json"), { version: 1, updated: "2026-12-12", categories: [{ id: "design", label: "Design" }], servers: [] });
  put(join(t, "agents", "library", "servers.json"), { docs: { command: "d" }, mail: { type: "http", url: "https://mail.example/mcp", label: "Mail" }, post: { type: "http", url: "https://post.example/mcp", label: "Post" } });
  process.env.AGENTNET_CATALOG_URL = `file://${folder}`; cat.useCatalogNet({ get: async () => { throw new Error("no network in this test"); }, rule: () => null, base: () => null }); cat._resetCatalog();
  try {
    await cat.readCatalog("services", true);
    put(join(t, "agents", "types", "ident", "setup.json"), { servers: ["mail", "docs"] });
    const name = `need-${++count}`, def = put(join(t, "agents", "agents", name, "setup.json"), { identity: "ident", servers: ["post"] }), { id } = createAgent({ name, job: "t", by: "t" });
    db().run("UPDATE agents SET env_def = ?, project = ? WHERE id = ?", [JSON.stringify({ def, dir: ownConfigDir(name), work: project, from: project }), project, id]);
    prepareEnv(row(id), project); emit({ agent: id, type: "AgentConnected", data: { pid: process.pid, session: "s" }, source: "mod" }); flush();
    n.serversSaid(id, { servers: ["docs", "mail", "post"].map((s) => ({ name: s, scope: "user", state: "needs-auth" })) }); flush();
    const by = Object.fromEntries((get(id)!.needs ?? []).map((x) => [x.what, [x.button, x.connect ?? null]]));
    expect(by).toEqual({
      docs: ["open-terminal", null],
      mail: ["connect", { service: "mail", label: "Mail", type: "ident" }], // named by its identity: the move goes to types/ident
      post: ["connect", { service: "post", label: "Post", type: "ident", agent: name }], // named by its own part: the move goes to its own file
    });
  } finally { delete process.env.AGENTNET_CATALOG_URL; cat._resetCatalog(); }
});

test("AGENT-1176: after the move the need says on the server that the setup has the connection; an old report keeps that, a new process clears it", async () => {
  const cat = await import("../src/net/catalog/catalog"), cs = await import("../src/net/connections/store"), who = await import("../src/net/browser/who"), folder = mkdtempSync(join(tmpdir(), "an-needs-cat-"));
  put(join(folder, "services.json"), { version: 1, updated: "2026-12-13", categories: [{ id: "design", label: "Design" }], servers: [] });
  put(join(t, "agents", "library", "servers.json"), { docs: { command: "d" }, mail: { type: "http", url: "https://mail.example/mcp", label: "Mail" } });
  process.env.AGENTNET_CATALOG_URL = `file://${folder}`; cat.useCatalogNet({ get: async () => { throw new Error("no network in this test"); }, rule: () => null, base: () => null }); cat._resetCatalog();
  const auth = process.env.AGENTNET_AUTH_CHECK; process.env.AGENTNET_AUTH_CHECK = "0"; n.startNeedsWatch(); // the watch that hears a setup change, no sign-in timer
  if (auth === undefined) delete process.env.AGENTNET_AUTH_CHECK; else process.env.AGENTNET_AUTH_CHECK = auth;
  rmSync(cs.connectionsDir(), { recursive: true, force: true });
  try {
    await cat.readCatalog("services", true);
    const a = agent({ servers: ["docs", "mail"] }); prepareEnv(row(a.id), project); a.up();
    const said = () => { n.serversSaid(a.id, { servers: [{ name: "mail", scope: "user", state: "needs-auth" }] }); flush(); return get(a.id)!.needs!.find((x) => x.what === "mail")!; };
    expect(said()).toMatchObject({ button: "connect", connect: { service: "mail", label: "Mail", type: a.name } });
    expect(said().connect!.given).toBeUndefined();
    cs.addConnection({ name: "mail", service: "mail", rights: "all" });
    const version = who.listWho({ connection: "mail" }).types.find((x) => x.type === a.name)!.version;
    who.setWho(a.name, { version, connection: "mail", tools: "read", move: true }); flush();
    const given = get(a.id)!.needs!.find((x) => x.what === "mail")!;
    expect(given).toMatchObject({ kind: "mcp-sign-in", button: "connect", connect: { service: "mail", label: "Mail", type: a.name, given: true } });
    expect(given.why).toContain("Mail is connected");
    expect(said().connect).toMatchObject({ given: true }); // the old process still says needs-auth: never Open terminal
    expect(said().button).toBe("connect");
    n.restarted(a.id, false); expect(rows(a.id)).toEqual(["mcp-sign-in mail"]); // a plugin reload is the same process
    n.restarted(a.id, true); expect(rows(a.id)).toEqual([]); // a start with the connection
  } finally { delete process.env.AGENTNET_CATALOG_URL; cat._resetCatalog(); rmSync(cs.connectionsDir(), { recursive: true, force: true }); }
});

test("G940: a removed browser leaves no sign-in need; a missing browser never asks; a setup change clears the need without a restart", async () => {
  const bs = await import("../src/net/browser/store"), who = await import("../src/net/browser/who");
  const auth = process.env.AGENTNET_AUTH_CHECK; process.env.AGENTNET_AUTH_CHECK = "0"; n.startNeedsWatch();
  if (auth === undefined) delete process.env.AGENTNET_AUTH_CHECK; else process.env.AGENTNET_AUTH_CHECK = auth;
  const setupOf = (name: string) => join(t, "agents", "types", name, "setup.json");
  const SITE = "shop.example.com", site = { start: `https://${SITE}/`, check: `https://${SITE}/`, sites: [SITE] };
  const lost = { addresses: { [SITE]: site }, services: { [SITE]: { state: "needs-sign-in" as const, at: 2, reason: "lost", signedOutAt: "https://id.example/signin" } } };
  const made = ["google", "main", "gone", "work"].filter((name) => !bs.getBrowser(name));
  for (const name of ["google", "main", "gone", "work"]) { if (made.includes(name)) bs.addBrowser({ name }); bs.updateBrowser(name, lost); }
  try {
  // 1. the owner removes the browser: the setups that name it lose the line, and the need goes with it
  const a = agent({ browser: [`google/${SITE}`, SITE] }); prepareEnv(row(a.id), project); a.up();
  expect(rows(a.id)).toEqual([`browser-sign-in google/${SITE}`, `browser-sign-in main/${SITE}`]);
  bs.removeBrowser("google");
  expect(who.dropBrowserFromSetups("google")).toEqual([setupOf(a.name)]);
  expect(JSON.parse(await Bun.file(setupOf(a.name)).text()).browser).toEqual([SITE]);
  expect(rows(a.id)).toEqual([`browser-sign-in main/${SITE}`]); // the bare service of the default browser still waits for its first sign-in
  // 2. a record that is gone never asks, also when a setup still names it
  const b = agent({ browser: [`gone/${SITE}`] }); prepareEnv(row(b.id), project); b.up();
  expect(rows(b.id)).toEqual([`browser-sign-in gone/${SITE}`]);
  bs.removeBrowser("gone"); n.browserNeeds(row(b.id));
  expect(rows(b.id)).toEqual([]);
  // 3. a hand-made change of a setup is announced by its writer: the need clears with no restart
  const c = agent({ browser: [`work/${SITE}`] }); prepareEnv(row(c.id), project); c.up();
  expect(rows(c.id)).toEqual([`browser-sign-in work/${SITE}`]);
  writeFileSync(setupOf(c.name), JSON.stringify({ browser: [] })); who.announceSetup(setupOf(c.name));
  expect(rows(c.id)).toEqual([]);
  } finally { for (const name of made) if (bs.getBrowser(name)) bs.removeBrowser(name); }
});

test("G940: a stale browser need clears at boot, on a setup file edit with no restart, and a valid need stays", async () => {
  const bs = await import("../src/net/browser/store");
  const SITE = "shop.example.com", setupOf = (name: string) => join(t, "agents", "types", name, "setup.json");
  const site = { start: `https://${SITE}/`, check: `https://${SITE}/`, sites: [SITE] };
  const lost = { addresses: { [SITE]: site }, services: { [SITE]: { state: "needs-sign-in" as const, at: 2, reason: "lost", signedOutAt: "https://id.example/signin" } } };
  const made = !bs.getBrowser("keep1"); if (made) bs.addBrowser({ name: "keep1" }); bs.updateBrowser("keep1", lost);
  const auth = process.env.AGENTNET_AUTH_CHECK; process.env.AGENTNET_AUTH_CHECK = "0";
  try {
    // (a) a need kept from before names a browser the setup no longer lists: boot clears it
    const a = agent({ browser: [] }); prepareEnv(row(a.id), project); a.up();
    setNeed(a.id, "browser-sign-in", `old/${SITE}`, { action: "x", button: "open-connections", why: "w" });
    expect(rows(a.id)).toEqual([`browser-sign-in old/${SITE}`]);
    n.startNeedsWatch(); expect(rows(a.id)).toEqual([]);
    // (c) a listed browser that is not signed in keeps its need through boot
    const v = agent({ browser: [`keep1/${SITE}`] }); prepareEnv(row(v.id), project); v.up();
    expect(rows(v.id)).toEqual([`browser-sign-in keep1/${SITE}`]); n.startNeedsWatch(); expect(rows(v.id)).toEqual([`browser-sign-in keep1/${SITE}`]);
    // (b) a hand edit of the file on disk, no announce, no restart
    const stop = n.watchSetups(20);
    try {
      writeFileSync(setupOf(v.name), JSON.stringify({ browser: [] }));
      for (let i = 0; i < 50 && rows(v.id).length; i++) await Bun.sleep(40);
      expect(rows(v.id)).toEqual([]);
    } finally { stop(); }
  } finally { if (auth === undefined) delete process.env.AGENTNET_AUTH_CHECK; else process.env.AGENTNET_AUTH_CHECK = auth; if (made && bs.getBrowser("keep1")) bs.removeBrowser("keep1"); }
});

test("another provider's agent gets no claude-sign-in: not from the check, a refused start or a refused turn", async () => {
  const a = agent(); a.up(); db().run("UPDATE agents SET provider = 'antigravity' WHERE id = ?", [a.id]);
  await n.checkSignIns(async () => out); expect(rows(a.id)).toEqual([]);
  n.turnOver(a.id, "authentication_failed"); expect(rows(a.id)).toEqual([]);
  n.noSignIn(row(a.id)); expect(rows(a.id)).toEqual([]);
});
