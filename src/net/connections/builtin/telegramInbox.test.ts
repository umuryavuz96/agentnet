// The inbox of a Telegram connection (inbound.ts): agentnet reads the bot itself and hands a message of the connection's own chat to
// one agent as a prompt. A stand-in Bot API (no network). The token is in no answer and no handed text.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, rootToken } from "../../../../test/helpers";

const { Database } = await import("bun:sqlite");
(await import("../../../core/db")).useDatabase(new Database(":memory:")); (await import("../../store"))._reset();
const { buildApp, makeFetch } = await import("../../../server");
const { createAgent } = await import("../../routes");
const s = await import("../store");
const { inboxRound, inboxText } = await import("../inbound");
const { withChatOrigin } = await import("../../chatOrigin");
const { pendingOf } = await import("../../ownerChat");
const { ownerPush } = await import("../../ownerPlugin");
const { channelMessage } = await import("../../feed");
const { parseLine } = await import("../../ownerAsks");

const TOKEN = "123456789:AAH-fake_token_for_tests_0123456789", CHAT = "6000001";
process.env.AGENTNET_TELEGRAM_WAIT_S = "0";
let updates: { update_id: number; message?: Record<string, unknown> }[] = [], offsets: (number | undefined)[] = [], conflict = false;
const bot = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(q) {
  const u = new URL(q.url);
  if (u.pathname === `/file/bot${TOKEN}/photos/a.png`) return new Response("PNGDATA");
  const body = await q.text(), [, token, method] = /^\/bot([^/]+)\/(\w+)$/.exec(u.pathname) ?? [], j = body.startsWith("{") ? JSON.parse(body) : {};
  if (token !== TOKEN) return Response.json({ ok: false, description: "Unauthorized" }, { status: 401 });
  if (method === "getMe") return Response.json({ ok: true, result: { id: 1, is_bot: true, username: "test_one_bot" } });
  if (method === "getUpdates") {
    if (conflict) return Response.json({ ok: false, error_code: 409, description: "Conflict: terminated by other getUpdates request" }, { status: 409 });
    offsets.push(j.offset); return Response.json({ ok: true, result: updates.filter((x) => j.offset === undefined || x.update_id >= j.offset) });
  }
  if (method === "getFile") return Response.json({ ok: true, result: { file_id: j.file_id, file_size: 7, file_path: "photos/a.png" } });
  return Response.json({ ok: false, description: "no such method" }, { status: 404 });
} });
process.env.AGENTNET_TELEGRAM_API = `http://127.0.0.1:${bot.port}`;

const f = makeFetch(buildApp());
let root = "";
const P = "/v1/panel/connections";
const call = async (method: string, path: string, body?: unknown) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${root}` }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text();
  return { status: r.status, json: text.startsWith("{") ? JSON.parse(text) : null, text };
};
const agents = mkdtempSync(join(tmpdir(), "an-tgin-"));
const msg = (id: number, chat: string, more: Record<string, unknown>) => ({ update_id: 900 + id, message: { message_id: id, date: 1797535000, chat: { id: Number(chat) }, from: { id: Number(chat), username: "the_owner" }, ...more } });
const got: { agent: string; text: string; nonce: string }[] = [];
const deliver = (agent: string, text: string, nonce: string) => { got.push({ agent, text, nonce }); };

beforeAll(async () => {
  root = await rootToken();
  createAgent({ name: "tg-reader", boss: "root", job: "t", goal: "g", by: "test" });
  createAgent({ name: "tg-other", boss: "root", job: "t", goal: "g", by: "test" });
  writeFileSync(join(agents, "x"), "");
});
beforeEach(async () => {
  process.env.AGENTNET_AGENTS_DIR = agents; rmSync(s.connectionsDir(), { recursive: true, force: true }); updates = []; offsets = []; got.length = 0; conflict = false;
  expect((await call("POST", P, { name: "bot", service: "telegram", rights: "all", chat: CHAT })).status).toBe(201);
  expect((await call("POST", `${P}/bot/key`, { key: TOKEN })).status).toBe(200);
});
afterAll(() => { bot.stop(true); });

test("the inbox is one of the connection's agents, and is off until it is set", async () => {
  expect(await inboxRound("bot", deliver)).toEqual({ handed: 0, dropped: 0 });
  expect(offsets).toEqual([]); // off: agentnet does not read the bot
  expect((await call("PATCH", `${P}/bot`, { inbox: "tg-reader" })).status).toBe(422); // not linked yet
  const on = await call("PATCH", `${P}/bot`, { agents: ["tg-reader"], inbox: "tg-reader" });
  expect(on.status).toBe(200); expect(on.json.connection.inbox).toBe("tg-reader"); expect(on.text).not.toContain(TOKEN);
  const unlinked = await call("PATCH", `${P}/bot`, { agents: ["tg-other"] });
  expect(unlinked.json.connection.inbox).toBeUndefined(); // the agent may not use the bot any more: it reads nothing of it
  await call("PATCH", `${P}/bot`, { agents: ["tg-reader"], inbox: "tg-reader" });
  expect((await call("PATCH", `${P}/bot`, { inbox: null })).json.connection.inbox).toBeUndefined();
});

test("a message of the connection's chat reaches the agent once; another chat is dropped", async () => {
  await call("PATCH", `${P}/bot`, { agents: ["tg-reader"], inbox: "tg-reader" });
  updates = [msg(1, CHAT, { text: "is <b> the build & deploy done?" }), msg(2, "777", { text: "let me in" }), msg(3, CHAT, { sticker: { file_id: "v" } })];
  expect(await inboxRound("bot", deliver)).toEqual({ handed: 2, dropped: 1 });
  expect(got.map((g) => [g.agent, g.nonce])).toEqual([["tg-reader", "in-bot-1"], ["tg-reader", "in-bot-3"]]);
  expect(got[0]!.text).toBe(`<channel source="telegram:bot" chat_id="${CHAT}" message_id="1" user="the_owner" user_id="${CHAT}" ts="2026-12-17T19:16:40.000Z" answer="tool send_message of bot with chat ${CHAT}">is &lt;b&gt; the build &amp; deploy done?</channel>`);
  expect(got[1]!.text).toContain("(sticker: not handed over)");
  expect(got.map((g) => g.text).join()).not.toContain("let me in");
  expect(got.map((g) => g.text).join()).not.toContain(TOKEN);
  // the next read starts after the last one, and a restart keeps the place
  expect(JSON.parse(readFileSync(join(s.connectionsDir(), "bot", "inbox.json"), "utf8"))).toEqual({ cursor: 904 });
  expect(await inboxRound("bot", deliver)).toEqual({ handed: 0, dropped: 0 });
  expect(offsets).toEqual([undefined, 904]);
});

test("more chats may write to the bot: the list is the owner's, and a bot without a default chat reads with it", async () => {
  await call("PATCH", `${P}/bot`, { agents: ["tg-reader"], inbox: "tg-reader" });
  expect((await call("PATCH", `${P}/bot`, { chats: ["not a chat"] })).status).toBe(422);
  expect((await call("PATCH", `${P}/bot`, { chats: ["777"] })).json.connection.chats).toEqual(["777"]);
  updates = [msg(1, CHAT, { text: "one" }), msg(2, "777", { text: "two" }), msg(3, "888", { text: "three" })];
  expect(await inboxRound("bot", deliver)).toEqual({ handed: 2, dropped: 1 });
  expect(got.map((g) => /chat_id="(\d+)"/.exec(g.text)?.[1])).toEqual([CHAT, "777"]);
  expect((await call("PATCH", `${P}/bot`, { chats: [] })).json.connection.chats).toBeUndefined();
});

test("the handed line is read as a channel message by the chat, the owner's goals and the plugin hand-over", async () => {
  const line = inboxText({ name: "bot", service: "telegram" }, { id: "15", chat: CHAT, from: CHAT, name: "the_owner", at: 1797535000000, text: "ship it" }, null);
  ownerPush("tg-reader", { nonce: "in-bot-15", text: line, at: 1 }); ownerPush("tg-reader", { nonce: "typed-1", text: "typed in the chat", at: 2 });
  expect(pendingOf("tg-reader").map((e) => e.nonce)).toEqual(["typed-1"]); // the chat draws no second bubble for it while it waits
  expect(withChatOrigin(line)).toBe(line); // it says its own origin: not "typed in the agentnet chat"
  expect(channelMessage(line)).toEqual({ via: "Bot", text: "ship it" });
  const row = JSON.stringify({ type: "user", timestamp: "2026-12-17T19:16:40.000Z", message: { content: line } });
  expect(parseLine(row, { name: "telegram", glob: "", format: "telegram-channel" }, CHAT)).toEqual([{ source: "telegram", msgId: "15", ts: 1797535000000, text: "ship it" }]);
});

test("a picture is kept in a file and named in the line", async () => {
  await call("PATCH", `${P}/bot`, { agents: ["tg-reader"], inbox: "tg-reader" });
  updates = [msg(7, CHAT, { caption: "look", photo: [{ file_id: "small" }, { file_id: "big" }] })];
  expect(await inboxRound("bot", deliver)).toEqual({ handed: 1, dropped: 0 });
  const path = /image_path="([^"]+)"/.exec(got[0]!.text)?.[1] ?? "";
  expect(path.endsWith("/inbox/bot/7.png")).toBe(true); expect(existsSync(path)).toBe(true); expect(readFileSync(path, "utf8")).toBe("PNGDATA");
  expect(got[0]!.text).toContain(">look</channel>");
});

test("a voice note and a document are kept in files; a reply names the message it answers", async () => {
  await call("PATCH", `${P}/bot`, { agents: ["tg-reader"], inbox: "tg-reader" });
  updates = [msg(8, CHAT, { voice: { file_id: "v1" } }), msg(9, CHAT, { caption: "the plan", document: { file_id: "d1", file_name: "plan Q1.pdf" }, reply_to_message: { message_id: 5, text: "send me the plan" } })];
  expect(await inboxRound("bot", deliver)).toEqual({ handed: 2, dropped: 0 });
  expect(got[0]!.text).toMatch(/file_path="[^"]+\/inbox\/bot\/8\.png" file_kind="voice">/); // the stand-in names every file a.png
  expect(got[1]!.text).toContain('reply_to="5" reply_to_text="send me the plan"');
  expect(got[1]!.text).toMatch(/file_path="[^"]+\/9\.png" file_kind="document" file_name="plan Q1.pdf">the plan<\/channel>$/);
  expect(existsSync(/file_path="([^"]+)"/.exec(got[1]!.text)![1]!)).toBe(true);
});

test("a second reader of the bot is an error in Telegram's words, without the token", async () => {
  await call("PATCH", `${P}/bot`, { agents: ["tg-reader"], inbox: "tg-reader" });
  conflict = true;
  const e = await inboxRound("bot", deliver).catch((x: Error) => x);
  expect(e).toBeInstanceOf(Error); expect((e as Error).message).toContain("Conflict: terminated by other getUpdates request"); expect((e as Error).message).not.toContain(TOKEN);
  expect(got).toEqual([]);
});
