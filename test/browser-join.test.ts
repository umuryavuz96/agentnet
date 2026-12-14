// AGENT-1113 job 5: a setup names browsers apart from its connections. The agent's folder gets one Playwright entry per browser with the
// gate's address and no secret, an unknown name refuses the start, the grants and the way out come from the setups, a lost sign-in and a
// "sign in with" question show on the agent, helper hosts are learned only by agentnet's own check, and the owner chooses per type who
// may use a connection's tools and a browser. Made-up sites only.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LOOP, rootToken } from "./helpers";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-bjoin-"));
const { ROOT } = await import("../src/core/config");
const { db } = await import("../src/core/db");
const { createAgent } = await import("../src/net/routes");
const { emit, flush, get } = await import("../src/net/store");
const { prepareEnv } = await import("../src/net/agentStart");
const cfg = await import("../src/net/agent-config");
const { readDef } = await import("../src/net/agentEnv");
const { buildApp, makeFetch } = await import("../src/server");
const cs = await import("../src/net/connections/store");
const bs = await import("../src/net/browser/store");
const h = await import("../src/net/browser/holder");
const si = await import("../src/net/browser/signin");
import { realChrome } from "./real-chrome";
const j = await import("../src/net/browser/join");
const n = await import("../src/net/needs");

const keep = Object.fromEntries(["AGENTNET_CLAUDE_HOME", "AGENTNET_AGENTS_DIR", "AGENTNET_HOMES"].map((k) => [k, process.env[k]]));
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x, null, 2)); return f; };
const json = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const row = (id: string) => db().query("SELECT * FROM agents WHERE id = ?").get(id) as never;
const needs = (id: string) => { flush(); return (get(id)?.needs ?? []).map(({ kind, what, button }) => `${kind} ${what} ${button}`).sort(); };
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]));
const COOKIE = "made-up-SIGNIN-" + "c".repeat(30);
const f = makeFetch(buildApp());
let t = "", project = "", count = 0, root = "";
const made: string[] = [];
const agent = (setup: object, type = `bkind-${++count}`) => {
  const name = `${type}-a`, def = put(join(t, "agents", "types", type, "setup.json"), setup), a = createAgent({ name, job: "t", by: "t" }); made.push(a.id);
  db().run("UPDATE agents SET env_def = ?, project = ? WHERE id = ?", [JSON.stringify({ def, dir: cfg.ownConfigDir(name), work: project, from: project }), project, a.id]);
  return { id: a.id, name, def, token: a.token };
};
const call = async (method: string, path: string, body?: unknown, token = root) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text(); let body2: Record<string, any> = {}; try { body2 = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, text, json: body2 };
};
const SHOP = { start: "https://shop.example/login", check: "https://shop.example/account", sites: ["shop.example", "*.shop.example"], asks: ["id.example/oauth/*"] };
const MAIL = { start: "https://id.example/signin", check: "https://mail.example/inbox", sites: ["mail.example"] };
const signedIn = (signedOutAt: string | null) => ({ state: "signed-in" as const, at: 1, reason: null, signedOutAt });

beforeEach(async () => {
  root ||= await rootToken();
  t = mkdtempSync(join(tmpdir(), "an-bjoin-m-")); project = join(t, "app"); mkdirSync(project);
  process.env.AGENTNET_CLAUDE_HOME = join(t, ".claude"); process.env.AGENTNET_AGENTS_DIR = join(t, "agents"); process.env.AGENTNET_HOMES = join(mkdtempSync(join(tmpdir(), "an-bhomes-")), "h");
  put(join(t, "agents", "base", "setup.json"), {}); put(join(t, "agents", "base", "rules.md"), "core");
  put(join(t, "agents", "library", "servers.json"), {
    shop: { label: "Shop", browser: SHOP }, mail: { label: "Mail", url: "https://mail.example/mcp", browser: MAIL },
    playwright: { type: "stdio", command: "npx", args: ["@playwright/mcp@latest", "--isolated"] }, docs: { command: "d" },
  });
  put(join(ROOT, "accounts", "main", "oauth-token"), "made-up\n");
  rmSync(cs.connectionsDir(), { recursive: true, force: true }); rmSync(bs.browsersDir(), { recursive: true, force: true });
  cs.addConnection({ name: "mail", service: "mail", rights: "read" });
  bs.addBrowser({ name: "main" });
  bs.updateBrowser("main", { services: { shop: signedIn("https://id.example/signin") }, addresses: { "tickets.example.com": { start: "https://tickets.example.com/", check: "https://tickets.example.com/", sites: ["tickets.example.com"] } } });
  bs.addBrowser({ name: "work", label: "Work", purpose: "company mail" });
  bs.updateBrowser("work", { services: { mail: signedIn("https://id.example/signin") } });
  bs.ensureFolders("main"); put(join(bs.profileDir("main"), "Default", "Cookies"), COOKIE); // stands for the sign-in in Chrome's folder
});
afterAll(async () => {
  for (const id of made) emit({ agent: id, type: "AgentGone", data: { reason: "test over" }, source: "service" });
  db().run(`UPDATE agents SET archived_at = ? WHERE id IN (${made.map(() => "?").join(",")})`, [Date.now(), ...made]); flush();
  await si.endSignIns(); await h.endBrowsers();
  for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  for (const d of [join(ROOT, "accounts"), cs.connectionsDir(), bs.browsersDir()]) rmSync(d, { recursive: true, force: true });
});

// ---------------- the setup field ----------------

test("a setup names browsers apart from connections: <service> is in main, <browser>/<service> in another; a bad item is a bad field", () => {
  const ok = put(join(t, "agents", "types", "ok", "setup.json"), { browser: ["shop", "work/mail", "tickets.example.com"], connections: { mail: "read" } });
  expect(readDef(ok).browser).toEqual(["shop", "work/mail", "tickets.example.com"]);
  expect(readDef(ok).connections).toEqual({ mail: "read" }); // a grant for tools gives no browser, and the other way round
  expect(j.namedIn(readDef(ok))).toEqual([{ browser: "main", service: "shop" }, { browser: "work", service: "mail" }, { browser: "main", service: "tickets.example.com" }]);
  for (const bad of [["../x"], ["a/b/c"], [1], "shop", { main: ["shop"] }, ["Main/shop"], ["/shop"]]) expect(() => readDef(put(join(t, "agents", "types", "bad", "setup.json"), { browser: bad }))).toThrow("browser");
});

test("the folder holds one Playwright entry per browser with the gate's address, and no token, cookie or folder path", () => {
  const a = agent({ browser: ["shop"], servers: ["docs"] }), b = prepareEnv(row(a.id), project), d = cfg.ownConfigDir(a.name);
  const e = json(join(d, ".claude.json")).mcpServers["browser-main"];
  expect(e).toEqual({ type: "stdio", command: "/bin/sh", args: ["-c", expect.stringContaining("$AGENTNET_TOKEN_FILE"), "npx", "@playwright/mcp@latest", "--cdp-endpoint", expect.stringMatching(/^ws:\/\/[^/]+:\d+\/browsers\/main\/cdp$/)] });
  expect(e.args[1]).toContain("PLAYWRIGHT_MCP_CDP_HEADERS"); // the header goes in the program's environment, never on its command line
  expect(e.args).not.toContain("--isolated"); // a new context would be a new empty profile: the gate refuses it
  expect(b.mcpServers.sort()).toEqual(["browser-main", "docs"]);
  for (const x of files(d)) {
    let s = readFileSync(x, "utf8");
    if (x.endsWith("settings.json")) { const o = JSON.parse(s); delete o.permissions; s = JSON.stringify(o); } // its deny rules name browsers/** on purpose (3c3d8eef)
    expect(s).not.toContain(COOKIE); expect(s).not.toContain(a.token); expect(s).not.toContain(bs.browsersDir());
  }
});

test("the started browser tool gets the agent's token as its header, and the token is on no command line of its process tree", async () => {
  const lib = json(join(t, "agents", "library", "servers.json")), mark = join(t, "mark");
  // a stand-in for Playwright: it says whether it got the header, and stays a moment so that its command line can be read
  lib.playwright = { type: "stdio", command: "/bin/sh", args: ["-c", `[ "$PLAYWRIGHT_MCP_CDP_HEADERS" = "Authorization: Bearer $(cat "$AGENTNET_TOKEN_FILE")" ] && echo header > "${mark}"; sleep 3`] };
  put(join(t, "agents", "library", "servers.json"), lib);
  const a = agent({ browser: ["shop"] }); prepareEnv(row(a.id), project);
  const e = json(join(cfg.ownConfigDir(a.name), ".claude.json")).mcpServers["browser-main"], tokenFile = put(join(t, "token"), a.token);
  const p = Bun.spawn([e.command, ...e.args], { env: { PATH: process.env.PATH!, AGENTNET_TOKEN_FILE: tokenFile }, stdout: "ignore", stderr: "ignore" });
  try {
    await Bun.sleep(1000);
    const all = (await new Response(Bun.spawn(["ps", "-axww", "-o", "pid=,ppid=,command="]).stdout).text()).split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(l)).filter((m) => m !== null);
    const tree = new Set([String(p.pid)]);
    for (let grew = true; grew;) { grew = false; for (const m of all) if (tree.has(m[2]!) && !tree.has(m[1]!)) { tree.add(m[1]!); grew = true; } }
    const lines = all.filter((m) => tree.has(m[1]!)).map((m) => m[3]!);
    expect(lines.length).toBeGreaterThan(0); // the process tree is there to read
    expect(lines.filter((l) => l.includes(a.token)).length).toBe(0); // counted, never printed
    expect(lines.filter((l) => l.includes("--cdp-header")).length).toBe(0);
    await p.exited;
    expect(readFileSync(mark, "utf8").trim()).toBe("header");
  } finally { p.kill(); }
});

test("two browsers of one service: two entries, the name in each tool's name, the label and purpose in the agent's start text", () => {
  bs.updateBrowser("main", { services: { ...bs.getBrowser("main")!.services, mail: signedIn(null) } });
  const a = agent({ browser: ["mail", "work/mail"] }); prepareEnv(row(a.id), project);
  const d = cfg.ownConfigDir(a.name), m = json(join(d, ".claude.json")).mcpServers;
  expect(Object.keys(m).sort()).toEqual(["browser-main", "browser-work"]);
  expect(m["browser-work"].args.at(-1)).toMatch(/\/browsers\/work\/cdp$/);
  const md = readFileSync(join(d, "CLAUDE.md"), "utf8");
  expect(md).toContain("browser-work"); expect(md).toContain("Work: company mail"); expect(md).toContain("browser-main");
  expect(md).toMatch(/does not say which account[^\n]*ask/i);
});

test("an unknown service or browser refuses the start with a plain reason; a service that is not signed in does not", () => {
  expect(() => prepareEnv(row(agent({ browser: ["nope"] }).id), project)).toThrow("browser main/nope");
  expect(() => prepareEnv(row(agent({ browser: ["ghost/shop"] }).id), project)).toThrow("browser ghost");
  expect(() => prepareEnv(row(agent({ browser: ["work/shop"] }).id), project)).not.toThrow(); // a library service in another browser: the owner signs in there later
  expect(() => prepareEnv(row(agent({ browser: ["work/tickets.example.com"] }).id), project)).toThrow("browser work/tickets.example.com"); // a typed site lives in one browser
  put(join(t, "agents", "library", "servers.json"), { ...json(join(t, "agents", "library", "servers.json")), "browser-main": { command: "x" } });
  expect(() => prepareEnv(row(agent({ browser: ["shop"], servers: ["browser-main"] }).id), project)).toThrow("browser main (a server has the same name)");
});

// ---------------- grants and the way out ----------------

test("an agent's sites come from its setup, read at each call; no browser in the setup is no entry", () => {
  const a = agent({ browser: ["shop", "tickets.example.com"] }), b = agent({ browser: ["work/mail"] }), c = agent({ connections: { mail: "read" } });
  const g = j.setupBrowserGrants;
  expect(g.sites(a.id, "main")?.sort()).toEqual(["*.shop.example", "shop.example", "tickets.example.com"]);
  expect(g.sites(a.id, "work")).toBeNull();
  expect(g.sites(b.id, "work")).toEqual(["mail.example"]); expect(g.sites(b.id, "main")).toBeNull();
  expect(g.sites(c.id, "main")).toBeNull(); // a connection never gives a browser
  expect(g.sites("nobody#1", "main")).toBeNull();
  put(a.def, { browser: [] }); expect(g.sites(a.id, "main")).toBeNull(); // taken away: at once
  put(a.def, "{ broken"); expect(g.sites(a.id, "main")).toBeNull(); // a broken setup grants nothing
});

test("the way out's list: every service's sites, the hosts of start, check and signedOutAt, the helpers and the asks; the extra hosts are no agent's sites", () => {
  bs.updateBrowser("main", { helpers: { shop: ["img.cdn.example"] } });
  const r = j.setupBrowserGrants.reach("main");
  expect(r.sites.sort()).toEqual(["*.shop.example", "id.example", "shop.example", "tickets.example.com"]);
  expect(r.helpers).toEqual(["img.cdn.example"]);
  expect(r.asks).toEqual(["id.example/oauth/*"]);
  expect(j.setupBrowserGrants.reach("work").sites.sort()).toEqual(["id.example", "mail.example"]);
  expect(j.setupBrowserGrants.reach("none")).toEqual({ sites: [], helpers: [], asks: [] });
  const a = agent({ browser: ["shop"] });
  expect(j.setupBrowserGrants.sites(a.id, "main")).not.toContain("id.example");
});

// ---------------- helper hosts ----------------

test("hosts that are on no list, loaded by an agent's pages, are one question per service: Allow puts them all in its helpers, No keeps them off", async () => {
  const a = agent({ browser: ["shop"] }), g = j.setupBrowserGrants;
  g.missing!(a.id, "main", "https://cdn.other.example/app.js", "https://shop.example/cart");
  g.missing!(a.id, "main", "https://tickets.example.com/x.png", "https://shop.example/cart"); // on the browser's list: another agent's site, not missing
  g.missing!(a.id, "main", "https://pics.other.example/p.png", ""); // no referer: the agent's service in this browser
  g.missing!(a.id, "main", "https://cdn.other.example/b.js", "https://shop.example/");
  expect(bs.getBrowser("main")!.missing).toEqual({ shop: { hosts: ["cdn.other.example", "pics.other.example"], agent: a.name, at: expect.any(Number) } });
  expect((await call("GET", "/v1/panel/browsers")).json.browsers.find((b: { name: string }) => b.name === "main").missing.shop.hosts).toHaveLength(2); // the owner's line
  expect((await call("POST", "/v1/panel/browsers/main/services/shop/hosts/allow", {}, a.token)).status).toBe(403); // owner only
  expect((await call("POST", "/v1/panel/browsers/main/services/shop/hosts/allow")).status).toBe(200);
  expect(bs.getBrowser("main")!.helpers!.shop).toEqual(["cdn.other.example", "pics.other.example"]);
  expect(bs.getBrowser("main")!.missing!.shop).toBeUndefined();
  expect(g.reach("main").helpers).toContain("pics.other.example");
  g.missing!(a.id, "main", "https://track.other.example/t.gif", "https://shop.example/");
  expect((await call("POST", "/v1/panel/browsers/main/services/shop/hosts/no")).status).toBe(200);
  expect(bs.getBrowser("main")!.blocked!.shop).toEqual(["track.other.example"]);
  g.missing!(a.id, "main", "https://track.other.example/t.gif", "https://shop.example/"); // said no: never asked again
  expect(bs.getBrowser("main")!.missing!.shop).toBeUndefined();
  expect(g.reach("main").helpers).not.toContain("track.other.example");
  expect((await call("POST", "/v1/panel/browsers/main/services/shop/hosts/allow")).status).toBe(404); // no open question
});

test("a registry entry names its own helper hosts: they pass the way out and are no agent's site", () => {
  put(join(t, "agents", "library", "servers.json"), { shop: { label: "Shop", browser: { ...SHOP, helpers: ["*.shopcdn.example"] } } });
  expect(j.setupBrowserGrants.reach("main").helpers).toEqual(["*.shopcdn.example"]);
  expect(j.setupBrowserGrants.sites(agent({ browser: ["shop"] }).id, "main")).toEqual(["*.shop.example", "shop.example"]);
});

test("the owner changes a browser's label and purpose later, main too; the reads show them", async () => {
  const a = agent({ browser: ["shop"] });
  expect((await call("PATCH", "/v1/panel/browsers/main", { label: "Home" }, a.token)).status).toBe(403);
  let r = await call("PATCH", "/v1/panel/browsers/main", { label: "Home", purpose: "my own shop" });
  expect(r.status).toBe(200); expect(r.json.browser).toMatchObject({ name: "main", label: "Home", purpose: "my own shop" });
  expect((await call("PATCH", "/v1/panel/browsers/main", { purpose: "" })).json.browser.purpose).toBeUndefined();
  expect((await call("PATCH", "/v1/panel/browsers/main", { label: "x".repeat(41) })).status).toBe(422);
  expect((await call("PATCH", "/v1/panel/browsers/main", { label: "a\nb" })).status).toBe(422);
  expect((await call("PATCH", "/v1/panel/browsers/ghost", { label: "G" })).status).toBe(404);
  expect(bs.getBrowser("main")!.label).toBe("Home");
});

// ---------------- needs: a lost sign-in, a question ----------------

test("a service that is not signed in shows on each agent that names it, and clears when the owner has signed in", () => {
  const off = bs.onBrowser(n.browserChanged);
  try {
    bs.updateBrowser("work", { services: { mail: { state: "needs-sign-in", at: 2, reason: "lost", signedOutAt: "https://id.example/signin" } } });
    const a = agent({ browser: ["shop", "work/mail"] }), b = agent({ browser: ["shop"] });
    prepareEnv(row(a.id), project); prepareEnv(row(b.id), project);
    emit({ agent: a.id, type: "AgentConnected", data: { pid: process.pid, session: "s" }, source: "mod" }); emit({ agent: b.id, type: "AgentConnected", data: { pid: process.pid, session: "s2" }, source: "mod" }); flush();
    expect(needs(a.id)).toEqual(["browser-sign-in work/mail open-connections"]); expect(needs(b.id)).toEqual([]);
    bs.updateBrowser("work", { services: { mail: signedIn("https://id.example/signin") } });
    expect(needs(a.id)).toEqual([]);
    bs.updateBrowser("main", { services: { shop: { state: "needs-sign-in", at: 3, reason: "lost", signedOutAt: "https://id.example/signin" } } });
    expect(needs(a.id)).toEqual(["browser-sign-in main/shop open-connections"]); expect(needs(b.id)).toEqual(["browser-sign-in main/shop open-connections"]);
  } finally { off(); }
});

test("a 'sign in with' address: the owner gets one question; No tells the agent, Allow opens the window at that address", async () => {
  const opened: [string, Record<string, unknown>][] = [];
  j.configureJoin({ openSignIn: async (b, body) => { opened.push([b, body]); return { browser: b, state: "open" } as never; } });
  try {
    const a = agent({ browser: ["shop"] }), url = "https://id.example/oauth/authorize?client=shop&state=made-up-state";
    j.setupBrowserGrants.ask!(a.id, "main", "id.example/oauth/authorize", url);
    j.setupBrowserGrants.ask!(a.id, "main", "id.example/oauth/authorize", url); // the tab tries again: still one question
    let r = await call("GET", "/v1/panel/browser-asks");
    r.json.asks = r.json.asks.filter((x: { agent: string }) => x.agent === a.name); // questions of other test files' agents can be open
    expect(r.json.asks).toEqual([{ id: expect.any(String), agent: a.name, browser: "main", service: "shop", label: "Shop", address: "id.example/oauth/authorize", at: expect.any(Number) }]);
    expect(r.text).not.toContain("made-up-state"); // the page shows host and path only
    expect((await call("GET", "/v1/panel/browser-asks", undefined, a.token)).status).toBe(403);
    expect(needs(a.id)).toEqual(["browser-ask id.example/oauth/authorize open-connections"]);
    const id = r.json.asks[0].id as string;
    expect((await call("POST", `/v1/panel/browser-asks/${id}/no`)).status).toBe(200);
    expect((await call("GET", "/v1/panel/browser-asks")).json.asks.filter((x: { agent: string }) => x.agent === a.name)).toEqual([]);
    expect(needs(a.id)).toEqual([]);
    const said = db().query("SELECT body FROM messages WHERE to_agent = ? ORDER BY id").all(a.id) as { body: string }[];
    expect(said.at(-1)!.body).toMatch(/owner said no.*id\.example/i);
    expect(opened).toEqual([]);
    j.setupBrowserGrants.ask!(a.id, "main", "id.example/oauth/authorize", url);
    const id2 = (await call("GET", "/v1/panel/browser-asks")).json.asks.find((x: { agent: string }) => x.agent === a.name).id as string;
    r = await call("POST", `/v1/panel/browser-asks/${id2}/allow`);
    expect(r.status).toBe(202);
    expect(opened).toEqual([["main", { service: "shop", at: url }]]);
    expect(needs(a.id)).toEqual([]);
    expect((db().query("SELECT body FROM messages WHERE to_agent = ? ORDER BY id").all(a.id) as { body: string }[]).at(-1)!.body).toMatch(/owner allowed/i);
    expect((await call("POST", `/v1/panel/browser-asks/${id2}/allow`)).status).toBe(404); // answered
  } finally { j.configureJoin({ openSignIn: undefined }); }
});

test("the sign-in window opens at an asked address only when it is on that service's asks list", async () => {
  await expect(si.openSignIn("main", { service: "shop", at: "https://evil.example/oauth/x" })).rejects.toThrow("asks");
  await expect(si.openSignIn("main", { service: "shop", at: "not an address" })).rejects.toThrow("asks");
});

// ---------------- who may use it ----------------

test("who may use it: per type, tools and browser apart; a change keeps every other field; a changed file is not overwritten; never more than the connection", async () => {
  const setup = { description: "reads mail", skills: ["x"], connections: { mail: "read", other: "all" }, browser: ["shop"], settings: { a: 1 } };
  const a = agent(setup, "reader"); agent({ browser: ["work/mail"] }, "writer");
  expect((await call("GET", "/v1/panel/who?connection=mail&browser=work/mail", undefined, a.token)).status).toBe(403);
  let r = await call("GET", "/v1/panel/who?connection=mail&browser=work/mail");
  expect(r.status).toBe(200); expect(r.json.limit).toBe("read");
  const reader = r.json.types.find((x: { type: string }) => x.type === "reader"), writer = r.json.types.find((x: { type: string }) => x.type === "writer");
  expect(reader).toMatchObject({ tools: "read", browser: "off" }); expect(writer).toMatchObject({ tools: "off", browser: "on" });
  // browser on, then tools off: only those two fields change
  r = await call("PUT", "/v1/panel/who/reader", { version: reader.version, browser: "work/mail", on: true });
  expect(r.status).toBe(200); expect(r.json).toEqual({ type: "reader", browser: "on", version: expect.any(String) }); // the answer shows the changed choice
  r = await call("PUT", "/v1/panel/who/reader", { version: r.json.version, connection: "mail", tools: "off" });
  expect(r.status).toBe(200); expect(r.json).toEqual({ type: "reader", tools: "off", version: expect.any(String) });
  expect((await call("GET", "/v1/panel/who?connection=mail&browser=work/mail")).json.types.find((x: { type: string }) => x.type === "reader")).toMatchObject({ tools: "off", browser: "on" });
  const now = json(a.def);
  expect(now.browser).toEqual(["shop", "work/mail"]); expect(now.connections).toEqual({ other: "all" });
  const { browser: _b, connections: _c, ...rest } = now, { browser: _b2, connections: _c2, ...was } = setup;
  expect(rest).toEqual(was);
  // a type never gets more than the connection: mail is read only
  expect((await call("PUT", "/v1/panel/who/reader", { version: r.json.version, connection: "mail", tools: "all" })).status).toBe(422);
  // the file changed meanwhile: nothing is written
  const old = r.json.version, edited = { ...now, description: "changed by hand" }; put(a.def, edited);
  expect((await call("PUT", "/v1/panel/who/reader", { version: old, browser: "shop", on: false })).status).toBe(409);
  expect(json(a.def)).toEqual(edited);
  expect((await call("PUT", "/v1/panel/who/nobody", { version: "x", browser: "shop", on: true })).status).toBe(404);
  expect((await call("PUT", "/v1/panel/who/reader", { version: "x", browser: "main/nope", on: true })).status).toBe(404);
});

// ---------------- helper hosts are learned by agentnet's own check (a real Chrome) ----------------

const chrome = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY ? null : realChrome(), it = chrome ? test : test.skip;
it("after a sign-in the hosts of the check page and of the sites' first pages are kept as helpers of that service; the service's sites are not", async () => {
  const pic = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(new Uint8Array([71, 73, 70]), { headers: { "content-type": "image/gif" } }) });
  const sess = new Set<string>();
  const site = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(q) {
    const u = new URL(q.url), sid = /(?:^|; )sid=([a-f0-9]+)/.exec(q.headers.get("cookie") ?? "")?.[1];
    const html = (b: string) => new Response(`<!doctype html>${b}`, { headers: { "content-type": "text/html" } });
    if (u.pathname === "/login" && q.method === "POST") { const id = createHash("sha256").update(String(Math.random())).digest("hex").slice(0, 16); sess.add(id); return new Response(null, { status: 302, headers: { location: "/account", "set-cookie": `sid=${id}; HttpOnly; Path=/; Max-Age=86400` } }); }
    if (u.pathname === "/login") return html(`<form method=post><button>Sign in</button></form>${u.searchParams.has("from") ? "" : "<script>setTimeout(()=>document.forms[0].submit(),300)</script>"}`); // the window's own first page signs in; the check's redirect does not
    if (u.pathname === "/account") return sid && sess.has(sid) ? html(`<h1>Signed in</h1><img src="http://localhost:${pic.port}/p.gif">`) : new Response(null, { status: 302, headers: { location: "/login?from=check" } });
    if (u.pathname === "/" && u.hostname === "home.localhost") return html(`<h1>Home</h1><img src="http://art.localhost:${pic.port}/a.gif"><img src="http://127.0.0.1:${u.port}/logo.gif">`);
    if (u.pathname === "/logo.gif") return new Response(new Uint8Array([71, 73, 70]), { headers: { "content-type": "image/gif" } });
    return new Response("no", { status: 404 });
  } });
  const base = `http://127.0.0.1:${site.port}`;
  put(join(t, "agents", "library", "servers.json"), { pics: { browser: { start: `${base}/login`, check: `${base}/account`, sites: ["127.0.0.1", "home.localhost", "gone.localhost", "*.pics.localhost"] } } });
  try {
    expect((await call("POST", "/v1/panel/browsers/pics/sign-in", { service: "pics" })).status).toBe(202);
    for (const t0 = Date.now(); !["signed-in", "closed", "failed", "timeout"].includes(si.signInOf("pics")?.state ?? "") && Date.now() - t0 < 45_000;) await Bun.sleep(200);
    expect(si.signInOf("pics")?.state).toBe("signed-in");
    expect(bs.getBrowser("pics")!.helpers).toEqual({ pics: ["art.localhost", "localhost"] }); // the check page's and the first pages' hosts; a page that fails changes nothing
  } finally { await si.endSignIns(); site.stop(true); pic.stop(true); }
}, 90_000);
