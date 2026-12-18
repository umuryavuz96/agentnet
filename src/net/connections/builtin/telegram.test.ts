// G1067: Telegram bots as a built-in connection service. A stand-in Bot API (no network): add a bot, link agents, grant, send, and the
// refusals. The token is in no answer, no event and no log line.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, rootToken } from "../../../../test/helpers";

const { Database } = await import("bun:sqlite");
(await import("../../../core/db")).useDatabase(new Database(":memory:")); (await import("../../store"))._reset();
const { ROOT } = await import("../../../core/config");
const { buildApp, makeFetch } = await import("../../../server");
const { createAgent } = await import("../../routes");
const { withLinks } = await import("../../agentEnv");
const s = await import("../store");

const TOKEN = "123456789:AAH-fake_token_for_tests_0123456789", BAD = "999999999:AAH-other_token_for_tests_0123456789";
let sent: { method: string; path: string; body: string; type: string }[] = [];
const bot = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(q) {
  const u = new URL(q.url), body = await q.text(), [, token, method] = /^\/bot([^/]+)\/(\w+)$/.exec(u.pathname) ?? [];
  sent.push({ method: method ?? "", path: u.pathname, body, type: q.headers.get("content-type") ?? "" });
  if (token !== TOKEN) return Response.json({ ok: false, error_code: 401, description: "Unauthorized" }, { status: 401 });
  const j = body.startsWith("{") ? JSON.parse(body) : {};
  if (method === "getMe") return Response.json({ ok: true, result: { id: 1, is_bot: true, username: "test_one_bot" } });
  if (method === "sendMessage" && j.text === "boom") return Response.json({ ok: false, error_code: 400, description: `Bad Request: chat not found (${TOKEN})` }, { status: 400 });
  if (method === "setMessageReaction") return Response.json({ ok: true, result: true });
  if (method === "sendMessage" || method === "sendPhoto" || method === "sendDocument") return Response.json({ ok: true, result: { message_id: 42 } });
  if (method === "editMessageText") return Response.json({ ok: true, result: { message_id: j.message_id } });
  return Response.json({ ok: false, description: "no such method" }, { status: 404 });
} });
process.env.AGENTNET_TELEGRAM_API = `http://127.0.0.1:${bot.port}`;

const f = makeFetch(buildApp());
let root = "", linked = "", other = "";
const P = "/v1/panel/connections", answers: string[] = [];
const call = async (method: string, path: string, body?: unknown, token = root) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text(); answers.push(text);
  return { status: r.status, json: text.startsWith("{") ? JSON.parse(text) : null };
};
const rpc = async (name: string, token: string, method: string, params: Record<string, unknown> = {}) => {
  const r = await f(new Request(`http://x/connections/${name}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), LOOP);
  const text = await r.text(); answers.push(text);
  return { status: r.status, json: text.startsWith("{") ? JSON.parse(text) : null };
};
const send = (token: string, args: Record<string, unknown>, tool = "send_message", name = "bot") => rpc(name, token, "tools/call", { name: tool, arguments: args });
const sends = () => sent.filter((x) => x.method !== "getMe");
const agents = mkdtempSync(join(tmpdir(), "an-tg-"));

beforeAll(async () => {
  root = await rootToken();
  linked = createAgent({ name: "tg-linked", boss: "root", job: "t", goal: "g", by: "test" }).token;
  other = createAgent({ name: "tg-other", boss: "root", job: "t", goal: "g", by: "test" }).token;
  writeFileSync(join(agents, "x"), "");
});
beforeEach(() => { process.env.AGENTNET_AGENTS_DIR = agents; rmSync(s.connectionsDir(), { recursive: true, force: true }); sent = []; answers.length = 0; });
afterAll(() => { bot.stop(true); });

const addBot = async (chat = "-100200300") => {
  const a = await call("POST", P, { name: "bot", service: "telegram", rights: "all", chat });
  expect(a.status).toBe(201);
  const k = await call("POST", `${P}/bot/key`, { key: TOKEN });
  expect(k.status).toBe(200);
  return k.json.connection;
};

test("the list holds telegram as a built-in service, and no answer holds the token", async () => {
  const list = await call("GET", P);
  expect(list.json.services.find((x: { id: string }) => x.id === "telegram")).toMatchObject({ id: "telegram", from: "builtin", auth: "key", url: "" });
  const c = await addBot();
  expect(c).toMatchObject({ name: "bot", service: "telegram", state: "ready", label: "@test_one_bot", chat: "-100200300", agents: [], tools: [{ name: "send_message" }, { name: "send_file" }, { name: "react" }, { name: "send_photo" }, { name: "edit_message" }] });
  const d = join(ROOT, "connections", "bot");
  expect(JSON.parse(readFileSync(join(d, "connection.json"), "utf8")).chat).toBe("-100200300");
  expect(JSON.parse(readFileSync(join(d, "secret.json"), "utf8")).apiKey).toBe(TOKEN);
  expect(readFileSync(join(d, "connection.json"), "utf8")).not.toContain(TOKEN);
  await call("GET", P);
  expect(answers.join("\n")).not.toContain(TOKEN);
});

test("a bad token or a bad chat is refused and nothing is kept", async () => {
  expect((await call("POST", P, { name: "bot", service: "telegram", rights: "all", chat: "not a chat" })).status).toBe(422);
  expect((await call("POST", P, { name: "bot", service: "post", rights: "all", chat: "1" })).status).toBe(422);
  await call("POST", P, { name: "bot", service: "telegram", rights: "all", chat: "1" });
  for (const key of ["short", BAD]) {
    const r = await call("POST", `${P}/bot/key`, { key });
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.json)).not.toContain(BAD);
  }
  expect(readdirSync(join(ROOT, "connections", "bot"))).toEqual(["connection.json"]);
  expect(s.getConnection("bot")).toMatchObject({ state: "new", tools: [] });
});

test("link and unlink: only root, only known agents, only a built-in service; usedBy and the agent's start follow", async () => {
  await addBot();
  expect((await call("PATCH", `${P}/bot`, { agents: ["tg-linked"] }, linked)).status).toBe(403);
  expect((await call("PATCH", `${P}/bot`, { agents: ["nobody-here"] })).status).toBe(422);
  expect((await call("PATCH", `${P}/bot`, { agents: "tg-linked" })).status).toBe(422);
  expect((await call("PATCH", `${P}/bot`, {})).status).toBe(422);
  const r = await call("PATCH", `${P}/bot`, { agents: ["tg-linked", "tg-linked"] });
  expect(r.json.connection).toMatchObject({ agents: ["tg-linked"], usedBy: [{ type: "agent", agents: 1, agent: "tg-linked" }] });
  const def = { connections: {} } as unknown as Parameters<typeof withLinks>[0];
  expect(withLinks(def, "tg-linked").connections).toEqual({ bot: "all" });
  expect(withLinks(def, "tg-other").connections).toEqual({});
  expect((await call("PATCH", `${P}/bot`, { agents: [] })).json.connection).toMatchObject({ agents: [], usedBy: [] });
  expect(withLinks(def, "tg-linked").connections).toEqual({});
  await call("POST", P, { name: "plain", service: "telegram", rights: "all" }); // a second bot of the same service is allowed
  expect((await call("PATCH", `${P}/plain`, { agents: ["tg-linked"] })).status).toBe(200);
});

test("a linked agent lists the tools and sends to the default chat; an unlinked agent is refused", async () => {
  await addBot();
  await call("PATCH", `${P}/bot`, { agents: ["tg-linked"] });
  const list = await rpc("bot", linked, "tools/list");
  expect(list.json.result.tools.map((t: { name: string }) => t.name)).toEqual(["send_message", "send_file", "react", "send_photo", "edit_message"]);
  expect((await rpc("bot", linked, "initialize", { protocolVersion: "2025-11-25" })).json.result.serverInfo.name).toBe("bot");
  const ok = await send(linked, { text: "hello **there**", format: "markdown" });
  expect(ok.json.result).toEqual({ content: [{ type: "text", text: "sent, message_id 42" }] });
  expect(sends()).toHaveLength(1);
  expect(sends()[0]).toMatchObject({ method: "sendMessage", path: `/bot${TOKEN}/sendMessage` });
  expect(JSON.parse(sends()[0]!.body)).toEqual({ chat_id: "-100200300", text: "hello **there**", parse_mode: "Markdown" });
  // another chat, plain
  await send(linked, { text: "hi", chat: "@some_channel" });
  expect(JSON.parse(sends()[1]!.body)).toEqual({ chat_id: "@some_channel", text: "hi" });
  // refused: not linked, no token, wrong token
  sent = [];
  for (const t of [other, "nonsense", ""]) expect((await send(t, { text: "no" })).status).toBe(403);
  expect((await rpc("bot", other, "tools/list")).status).toBe(403);
  expect(sends()).toEqual([]);
  // unlink: the same agent is refused at once
  await call("PATCH", `${P}/bot`, { agents: [] });
  expect((await send(linked, { text: "no" })).status).toBe(403);
  expect(sends()).toEqual([]);
});

test("a reply to a message, a file and a reaction", async () => {
  await addBot(); await call("PATCH", `${P}/bot`, { agents: ["tg-linked"] });
  expect((await send(linked, { text: "yes", reply_to: 7 })).json.result.content[0].text).toBe("sent, message_id 42");
  expect(JSON.parse(sends().at(-1)!.body)).toMatchObject({ chat_id: "-100200300", text: "yes", reply_parameters: { message_id: 7 } });
  expect((await send(linked, { text: "yes", reply_to: "7" })).json.result.isError).toBe(true);
  const file = join(agents, "notes.txt"); writeFileSync(file, "hello");
  expect((await send(linked, { path: file, caption: "the notes" }, "send_file")).json.result.content[0].text).toBe("sent, message_id 42");
  expect(sends().at(-1)).toMatchObject({ method: "sendDocument" }); expect(sends().at(-1)!.body).toContain("notes.txt");
  expect((await send(linked, { path: "notes.txt" }, "send_file")).json.result.isError).toBe(true);
  expect((await send(linked, { message_id: 7, emoji: "👍" }, "react")).json.result.content[0].text).toBe("reacted");
  expect(JSON.parse(sends().at(-1)!.body)).toEqual({ chat_id: "-100200300", message_id: 7, reaction: [{ type: "emoji", emoji: "👍" }] });
  expect((await send(linked, { message_id: 7 }, "react")).json.result.content[0].text).toBe("reaction taken off");
  expect(answers.join()).not.toContain(TOKEN);
});

test("send_photo and edit_message", async () => {
  await addBot();
  await call("PATCH", `${P}/bot`, { agents: ["tg-linked"] });
  const pic = join(agents, "p.png"); writeFileSync(pic, new Uint8Array([137, 80, 78, 71]));
  expect((await send(linked, { path: pic, caption: "look" }, "send_photo")).json.result.content[0].text).toBe("sent, message_id 42");
  expect(sends()[0]).toMatchObject({ method: "sendPhoto" });
  expect(sends()[0]!.type).toContain("multipart/form-data");
  expect(sends()[0]!.body).toContain("-100200300");
  expect(sends()[0]!.body).toContain("look");
  for (const path of ["relative.png", join(agents, "x"), join(agents, "gone.png"), "/etc/hosts"]) expect((await send(linked, { path }, "send_photo")).json.result.isError).toBe(true);
  expect(sends()).toHaveLength(1);
  const e = await send(linked, { message_id: 42, text: "new text" }, "edit_message");
  expect(e.json.result.content[0].text).toBe("edited");
  expect(JSON.parse(sends()[1]!.body)).toEqual({ chat_id: "-100200300", message_id: 42, text: "new text" });
  expect((await send(linked, { message_id: "x", text: "t" }, "edit_message")).json.result.isError).toBe(true);
});

test("a Bot API error comes back as an error text, never with the token", async () => {
  await addBot();
  await call("PATCH", `${P}/bot`, { agents: ["tg-linked"] });
  const r = await send(linked, { text: "boom" });
  expect(r.status).toBe(200);
  expect(r.json.result.isError).toBe(true);
  expect(r.json.result.content[0].text).toContain("chat not found");
  expect(r.json.result.content[0].text).not.toContain(TOKEN);
  for (const bad of [{}, { text: "x", format: "rtf" }, { text: "x", chat: "bad chat" }]) expect((await send(linked, bad)).json.result.isError).toBe(true);
  expect((await send(linked, { text: "x" }, "drop_tables")).json.result.isError).toBe(true);
  expect(answers.join("\n")).not.toContain(TOKEN);
});

test("a bot that has no key refuses a call as text, and no chat means the caller names one", async () => {
  await call("POST", P, { name: "bot", service: "telegram", rights: "all" });
  await call("PATCH", `${P}/bot`, { agents: ["tg-linked"] });
  expect((await send(linked, { text: "x" })).json.result.isError).toBe(true);
  expect(sends()).toEqual([]);
  await call("POST", `${P}/bot/key`, { key: TOKEN });
  expect((await send(linked, { text: "x" })).json.result.content[0].text).toContain("no chat");
  expect((await send(linked, { text: "x", chat: "77" })).json.result.content[0].text).toBe("sent, message_id 42");
});

test("the token can come from a variable of the owner's env file", async () => {
  const file = join(agents, "keys.env"); writeFileSync(file, `BOT_ONE=${TOKEN}\n`); process.env.AGENTNET_KEYS_FILE = file;
  try {
    await call("POST", P, { name: "bot", service: "telegram", rights: "all", chat: "1" });
    for (const b of [{ from: "env" }, { from: "env", env: "lower" }, { from: "env", env: "NOT_SET" }]) expect((await call("POST", `${P}/bot/key`, b)).status).toBe(422);
    const r = await call("POST", `${P}/bot/key`, { from: "env", env: "BOT_ONE" });
    expect(r.json.connection).toMatchObject({ state: "ready", label: "@test_one_bot" });
    expect(answers.join("\n")).not.toContain(TOKEN);
  } finally { delete process.env.AGENTNET_KEYS_FILE; }
});
