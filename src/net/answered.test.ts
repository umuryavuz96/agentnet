// A message its receiver answered is handled: inbox, the poll, the unread count and the sleep check leave it out. Anything else stays. In-memory store.
import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "answered-agentnet-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes");
const sleep = await import("./sleep");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); routes.agentnetRoutes(api); app.route("/api/v1", api);
type Who = { id: string; token: string };
type Box = { messages: { id: number }[]; unread_left: number };
const call = (w: Who, method: string, path: string, body?: unknown) => app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${w.token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const state = (id: number) => (db().query("SELECT state FROM messages WHERE id = ?").get(id) as { state: string }).state;
const inbox = async (w: Who) => { const b = await (await call(w, "POST", "/inbox", {})).json() as Box; return [b.messages.map((m) => m.id), b.unread_left]; };
const send = (to: string, text: string) => routes.enqueueMessage(routes.PANEL, routes.byName(to)!, text, "info", null).id!;
const reply = (w: Who, to: string, id: number) => call(w, "POST", "/send", { to, body: "pong", kind: "answer", reply_to: id });
const why = () => sleep.neverSleeps("w-1", 60_000, Date.now() + 3_600_000);

let root: Who, w1: Who, w2: Who;
beforeEach(() => {
  useDatabase(new Database(":memory:")); store._reset();
  root = routes.createAgent({ name: "root", job: "Director", by: "test" });
  w1 = routes.createAgent({ name: "w-1", boss: "root", by: "root" }); w2 = routes.createAgent({ name: "w-2", boss: "root", by: "root" });
  for (const w of [root, w1, w2]) store.emit({ agent: w.id, type: "AgentConnected", data: { session: "s", pid: 500 }, source: "mod" });
  store.flush();
});

test("an answered message leaves the inbox, the poll and the unread count", async () => {
  const delivered = send("w-1", "one"), queued = send("w-1", "two"), open = send("w-1", "three"); await call(w1, "POST", "/ack", { ids: [delivered, open] });
  await reply(w1, "root", delivered); await reply(w1, "root", queued);
  expect((await (await call(w1, "GET", "/poll?wait=0")).json() as Box).messages).toEqual([]);
  expect(await inbox(w1)).toEqual([[open], 0]);
});
test("an answered message does not keep its agent awake, an unopened one does", async () => {
  const a = send("w-1", "one"), b = send("w-1", "two"); await call(w1, "POST", "/ack", { ids: [a, b] });
  await reply(w1, "root", a); expect(why()).toBe("unread messages");
  await reply(w1, "root", b); expect(why()).not.toBe("unread messages");
});
test("only the receiver's own stored answer counts: no other mail is lost", async () => {
  const m = send("w-1", "one"), n = send("w-2", "two"); await call(w1, "POST", "/ack", { ids: [m] });
  await reply(w2, "root", m); // another agent names its id
  expect((await reply(w1, "nobody", m)).status).toBe(404); // an answer that was not sent
  await reply(w1, "root", n); // it names the mail of another agent
  expect([state(m), state(n)]).toEqual(["delivered", "queued"]);
  expect(await inbox(w1)).toEqual([[m], 0]);
});
test("a message that was read as a line and acted on without an answer comes once more, then never", async () => {
  const m = send("w-1", "drop your steps"); await call(w1, "POST", "/ack", { ids: [m] });
  store.emit({ agent: w1.id, type: "TurnEnded", data: {}, source: "mod", ts: Date.now() + 1000 }); store.flush();
  expect(await inbox(w1)).toEqual([[m], 0]); expect(await inbox(w1)).toEqual([[], 0]);
});
test("the director's answer closes the mail that came to the service", async () => {
  const m = routes.enqueueMessage(routes.byName("w-1")!, routes.ADMIN, "done?", "question", null).id!; await reply(root, "w-1", m);
  expect(state(m)).toBe("read");
});
test("messages answered before this rule are read after a service start; the rest keeps its state", () => {
  const row = (from: string, to: string, st: string, replyTo: number | null = null) => Number(db().run("INSERT INTO messages (from_agent, to_agent, body, reply_to, created_at, state) VALUES (?, ?, 'x', ?, 1, ?)", [from, to, replyTo, st]).lastInsertRowid);
  const answered = ["delivered", "queued", "held"].map((s) => row(root.id, w1.id, s)), admin = row(w1.id, "@admin", "delivered");
  const open = ["delivered", "queued", "held"].map((s) => row(root.id, w1.id, s)), other = row(root.id, w1.id, "delivered"), expired = row(root.id, w1.id, "expired");
  for (const id of [...answered, expired]) row(w1.id, root.id, "read", id);
  row(root.id, w1.id, "read", admin); row(w2.id, root.id, "read", other);
  store._reset(); store.ensureSchema(); // the service starts
  expect([...answered, admin].map(state)).toEqual(["read", "read", "read", "read"]);
  expect([...open, other, expired].map(state)).toEqual(["delivered", "queued", "held", "delivered", "expired"]);
});
