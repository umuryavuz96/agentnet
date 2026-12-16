// AGENT-1104: the store and the owner-only routes of connections. Folder 0700, files 0600; nothing that leaves the server holds a secret.
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, rootToken } from "../../../test/helpers";
import type { ConnectionEvent } from "./types";
import { keepEnv } from "../../../test/env-keep"; keepEnv(); // the agents folder the file sets goes back at its end

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { ROOT } = await import("../../core/config");
const { buildApp, makeFetch } = await import("../../server");
const { createAgent } = await import("../routes");
const { readChatFile } = await import("../chatFiles");
const s = await import("./store");

const SECRET = "shhh-CLIENTSECRET-short", TOKEN = "shhh-ACCESSTOKEN-" + "x".repeat(40);
const agents = mkdtempSync(join(tmpdir(), "an-conn-")), f = makeFetch(buildApp());
let root = "", answers: string[] = [];
const call = async (method: string, path: string, body?: unknown, token = root) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text(); answers.push(text);
  return { status: r.status, json: text.startsWith("{") ? JSON.parse(text) : null };
};
const P = "/v1/panel/connections", MAIL = { name: "mail", service: "post", rights: "read" };
const mode = (p: string) => statSync(p).mode & 0o777;

beforeAll(async () => {
  root = await rootToken();
  mkdirSync(join(agents, "library"));
  writeFileSync(join(agents, "library", "servers.json"), JSON.stringify({
    post: { type: "http", url: "http://127.0.0.1:9/mcp", label: "Post", scopes: { read: ["r"] }, clientHelp: "https://post.example/help" },
    plain: { type: "http", url: "https://plain.example/mcp", clientHelp: "javascript:alert(1)" },
    keyed: { type: "http", url: "https://keyed.example/mcp", keys: ["K"] }, local: { command: "x" }, odd: { url: "file:///etc/hosts" },
  }));
});
beforeEach(() => { process.env.AGENTNET_AGENTS_DIR = agents; rmSync(s.connectionsDir(), { recursive: true, force: true }); answers = []; });

test("add, list and remove; folder 0700, files 0600", async () => {
  expect((await call("GET", P)).json).toEqual({ connections: [], services: [
    { id: "telegram", label: "Telegram bot", url: "", home: "https://telegram.org", from: "builtin", auth: "key", about: "Send messages and photos as one Telegram bot" }, // built in (builtin/index.ts)
    { id: "post", label: "Post", url: "http://127.0.0.1:9/mcp", from: "own", scopes: { read: ["r"] }, clientHelp: "https://post.example/help" },
    { id: "plain", label: "plain", url: "https://plain.example/mcp", from: "own" }, // a link that is no web address is left out
  ] });
  const add = await call("POST", P, MAIL);
  expect(add.status).toBe(201);
  expect(add.json.connection).toEqual({ ...MAIL, state: "new", reason: null, tools: [], added: expect.any(Number), usedBy: [], signIn: null, running: null });
  expect((await call("POST", P, MAIL)).status).toBe(409);
  s.writeSecret("mail", { tokens: { access: TOKEN } });
  const d = join(ROOT, "connections", "mail");
  expect([mode(join(ROOT, "connections")), mode(d)]).toEqual([0o700, 0o700]);
  expect(readdirSync(d).sort()).toEqual(["connection.json", "secret.json"]);
  for (const n of readdirSync(d)) expect(mode(join(d, n))).toBe(0o600);
  expect((await call("GET", P)).json.connections.map((c: { name: string }) => c.name)).toEqual(["mail"]);
  expect((await call("DELETE", `${P}/mail`)).json).toEqual({ removed: "mail" });
  expect(existsSync(d)).toBe(false);
  expect((await call("DELETE", `${P}/mail`)).status).toBe(404);
});

test("bad input is refused and writes nothing", async () => {
  for (const b of [{ ...MAIL, service: "keyed" }, { ...MAIL, service: "local" }, { ...MAIL, service: "odd" }, { ...MAIL, service: "toString" }, { ...MAIL, rights: "write" }, { name: "mail" }, null, []]) expect((await call("POST", P, b)).status).toBe(422);
  expect(existsSync(s.connectionsDir())).toBe(false);
});

test("a name cannot leave its folder", async () => {
  writeFileSync(join(ROOT, "keep.txt"), "x");
  for (const name of ["..", ".", "", "/etc", "../accounts", "a/b", "a\\b", "a\0", "mail\n", "-a", "Mail", "a".repeat(33), 7, ["mail"]]) expect((await call("POST", P, { ...MAIL, name })).status).toBe(422);
  for (const name of ["..", "%2e%2e", "..%2faccounts", "a%2fb"]) for (const base of [P, "/api/v1/connections"]) expect((await call("DELETE", `${base}/${name}`)).status).toBeGreaterThanOrEqual(400);
  expect(() => s.removeConnection("../accounts")).toThrow("no connection");
  expect(s.getConnection("../connections/mail")).toBeNull();
  expect(existsSync(join(ROOT, "keep.txt"))).toBe(true);
  // a link in place of the folder: nothing is written through it, and a removal takes the link only
  const out = mkdtempSync(join(tmpdir(), "an-conn-out-")); writeFileSync(join(out, "connection.json"), JSON.stringify(MAIL));
  mkdirSync(s.connectionsDir(), { recursive: true }); symlinkSync(out, join(s.connectionsDir(), "linked"));
  expect(() => s.writeSecret("linked", { tokens: { access: TOKEN } })).toThrow("outside");
  s.removeConnection("linked");
  expect(readdirSync(out)).toEqual(["connection.json"]);
});

test("owner only: an agent token gets 403, no token 401, the reads too", async () => {
  await call("POST", P, MAIL);
  const agent = createAgent({ name: "conn-user", boss: "root", job: "t", goal: "g", by: "test" }).token;
  const all = [["GET", P], ["POST", P, { ...MAIL, name: "evil" }], ["POST", `${P}/finish`, { address: "http://x/?code=1" }], ["POST", `${P}/mail/sign-in`, { client: { id: "i" } }], ["DELETE", `${P}/mail`]] as const;
  for (const [m, p, b] of all) for (const path of [p, p.replace("/v1/panel", "/api/v1")]) {
    expect((await call(m, path, b, agent)).status).toBe(403);
    expect((await call(m, path, b, "")).status).toBe(401);
  }
  expect(readdirSync(s.connectionsDir())).toEqual(["mail"]);
  expect(readdirSync(join(s.connectionsDir(), "mail"))).toEqual(["connection.json"]);
});

test("the stream tells the page each change, once; a late write does not bring a removed connection back", async () => {
  const { startTopic } = await import("../topics"), got: ConnectionEvent[] = [];
  const t = startTopic("connections", { cid: "c", auth: "session", write: (event, data) => { expect(event).toBe("connection"); got.push(data as unknown as ConnectionEvent); } });
  await call("POST", P, MAIL);
  s.updateConnection("mail", { state: "ready" });
  s.updateConnection("mail", { state: "ready" }); // no change, no event
  s.updateConnection("mail", { tools: [{ name: "find", readOnly: true }, { name: "send", readOnly: false }] });
  s.updateConnection("mail", { state: "needs-sign-in", reason: "the service refused the refresh" });
  expect(s.getConnection("mail")).toMatchObject({ reason: "the service refused the refresh", tools: [{ name: "find" }, { name: "send" }] });
  expect(s.updateConnection("mail", { state: "ready" }).reason).toBeNull();
  await call("DELETE", `${P}/mail`);
  expect(got).toEqual(["new", "ready", "ready", "needs-sign-in", "ready", null].map((state) => ({ name: "mail", state }) as ConnectionEvent));
  expect(() => s.writeSecret("mail", { tokens: { access: TOKEN } })).toThrow("no connection");
  expect(() => s.updateConnection("mail", { state: "ready" })).toThrow("no connection");
  expect(readdirSync(s.connectionsDir())).toEqual([]);
  (t as { stop: () => void }).stop();
  await call("POST", P, MAIL);
  expect(got).toHaveLength(6);
});

test("no answer, event, log or file route holds a secret", async () => {
  const off = s.onConnection((e) => answers.push(JSON.stringify(e)));
  await call("POST", P, { ...MAIL, client: { id: "i", secret: SECRET } }); // not a field of add
  expect((await call("POST", `${P}/mail/sign-in`, { client: { id: "i", secret: SECRET } })).status).toBeGreaterThanOrEqual(500); // nothing listens at the service
  expect(s.readSecret("mail")).toEqual({ client: { id: "i", secret: SECRET, returnTo: expect.stringMatching(/\/connections\/callback$/) } }); // the address it was made for
  for (const client of [{ secret: SECRET }, { id: `${SECRET} ${SECRET}` }, { id: "i", secret: `${SECRET} x` }, SECRET]) expect((await call("POST", `${P}/mail/sign-in`, { client })).status).toBe(422);
  expect((await call("POST", `${P}/none/sign-in`, { client: { id: "i", secret: SECRET } })).status).toBe(404);
  expect((await call("POST", `${P}/finish`, { address: SECRET })).status).toBe(422);
  expect((await call("POST", `${P}/finish`, { address: `http://127.0.0.1/connections/callback?code=${SECRET}` })).status).toBeGreaterThanOrEqual(400);
  await call("GET", `/connections/callback?code=${SECRET}`, undefined, "");
  s.writeSecret("mail", { tokens: { access: TOKEN, refresh: TOKEN } });
  s.updateConnection("mail", { state: "error", reason: `bad answer: token=${TOKEN}` });
  await call("GET", P);
  const file = join(s.connectionsDir(), "mail", "secret.json");
  for (const p of [file, "connections/mail/secret.json", "connections/mail"]) expect(readChatFile(ROOT, p)).toBeNull();
  await call("DELETE", `${P}/mail`); off();
  const logs = readdirSync(join(ROOT, "logs")).map((n) => readFileSync(join(ROOT, "logs", n), "utf8")).join("\n");
  expect(logs).toContain("connection added"); // the log is the one this test wrote to
  for (const text of [...answers, logs]) { expect(text).not.toContain("CLIENTSECRET"); expect(text).not.toContain("ACCESSTOKEN"); }
});

test("the address for agents is mounted and never answers 401", async () => {
  for (const m of ["GET", "POST"]) expect((await call(m, "/connections/mail/mcp", m === "POST" ? {} : undefined, "")).status).not.toBeOneOf([200, 401, 404]); // 200: the web app's page, 404: not mounted
});
