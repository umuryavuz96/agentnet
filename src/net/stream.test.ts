import { describe, expect, test, beforeAll } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-agentnet-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../core/db");
const st = await import("./store");
const rt = await import("./routes");
const sm = await import("./stream");
type Env = import("../core/http").Env;

const wn = await import("./windows");
// the agent routes are mounted FIRST here on purpose: the panel routes must still answer without an agent token
const app = new Hono<Env>(); const api = new Hono<Env>(); rt.agentnetRoutes(api); sm.agentnetStreamRoutes(api); wn.agentnetWindowRoutes(api); app.route("/api/v1", api);
beforeAll(() => { useDatabase(new Database(":memory:")); st._reset(); });

test("mergePatch: changed keys only, null for removed", () => {
  expect(sm.mergePatch(null, { a: 1 })).toEqual({ a: 1 });
  expect(sm.mergePatch({ a: 1, b: { x: 1 }, c: 3 }, { a: 1, b: { x: 2 } })).toEqual({ b: { x: 2 }, c: null });
});
test("snapshot and stream need no agent token; frames carry id and data.prev; a lost agent is a patch, not a gone frame", async () => {
  const root = rt.createAgent({ name: "root", by: "t" }), w = rt.createAgent({ name: "w-1", boss: "root", by: "t" });
  expect((await app.request("/api/v1/agentnet/agents/w-1/open", { method: "POST" })).status).toBe(404); // panel route reached: no tmux session, not 401
  expect((await app.request("/api/v1/agentnet/windows/close-all", { method: "POST" })).status).toBe(200);
  const snap = await (await app.request("/api/v1/agentnet/snapshot")).json();
  expect(Object.keys(snap.agents).sort()).toEqual(["root#1", "w-1#1"]); expect(snap.seq).toBe(2);
  const res = await app.request("/api/v1/agentnet/stream");
  expect(res.status).toBe(200);
  const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
  const readUntil = async (n: number) => { while ((buf.match(/^event:/gm) ?? []).length < n) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); } };
  const parse = () => buf.split("\n\n").filter((b) => /^event:/m.test(b)).map((b) => ({ id: Number(b.match(/^id: (\d+)/m)?.[1]), event: b.match(/^event: (\w+)/m)![1], data: JSON.parse(b.match(/^data: (.*)/m)![1]) }));
  await readUntil(1);
  expect(parse()[0]).toMatchObject({ id: 2, event: "hello" });
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${w.token}`, "content-type": "application/json" }, body: JSON.stringify({ session: "s", pid: 1 }) });
  await app.request("/api/v1/agentnet/send", { method: "POST", headers: { authorization: `Bearer ${root.token}`, "content-type": "application/json" }, body: JSON.stringify({ to: "w-1", body: "hi" }) });
  await app.request("/api/v1/agentnet/bye", { method: "POST", headers: { authorization: `Bearer ${w.token}`, "content-type": "application/json" }, body: JSON.stringify({ reason: "exit" }) });
  await readUntil(6);
  const rootT = await (await import("../../test/helpers")).rootToken(); // run/root.token = the admin pseudo-row
  await app.request("/api/v1/agentnet/send", { method: "POST", headers: { authorization: `Bearer ${rootT}`, "content-type": "application/json" }, body: JSON.stringify({ to: "root", body: "admin to root: no agent row on either side" }) }, { requestIP: () => ({ address: "127.0.0.1" }) });
  await readUntil(7);
  const frames = parse();
  expect(frames.slice(0, 6).map((f) => f.event)).toEqual(["hello", "agent", "msg", "agent", "agent", "agent"]); // a bye is a loss now, not a removal (presence.ts): no gone frame; msg comes from the send itself, before the sender's row patch
  expect(frames[2].data).toMatchObject({ id: 1, from: "root", to: "w-1", kind: "info", subject: "hi", body: "hi", reply_to: null, state: "queued" }); // the whole row: the page threads it at once
  expect(frames[1].data.patch.life).toBe("live"); expect(frames[1].data.prev).toBe(2); expect(frames[1].id).toBe(3);
  for (let i = 2; i < frames.length; i++) expect(frames[i].data.prev).toBe(frames[i - 1].id);
  expect(frames[5].data).toMatchObject({ id: "w-1#1", patch: { life: "gone", goneReason: "exit", presence: { state: "lost", reason: "exit" } } }); // stays on the board
  expect(frames[6]).toMatchObject({ event: "msg", data: { from: "root", to: "root", state: "queued" } }); // a sender and receiver without rows still make a frame
  await reader.cancel();
});

test("watch topics (G549): a registered kind runs while on (a repeat on restarts it), its frames ride the panel stream, off and stream end stop it", async () => {
  const tp = await import("./topics");
  let runs = 0, stops = 0, emit: ((n: number) => void) | null = null;
  tp.topicKind("tick", (arg, ctx) => { runs++; emit = (n) => ctx.write("tick", { arg, n }); return () => { stops++; emit = null; }; }, (a) => /^[a-z]+$/.test(a));
  const res = await app.request("/api/v1/agentnet/stream");
  const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
  const until = async (re: RegExp) => { const end = Date.now() + 3000; while (!re.test(buf) && Date.now() < end) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); } return re.test(buf); };
  expect(await until(/event: hello\ndata: .*\n/)).toBe(true);
  const cid = JSON.parse(buf.match(/event: hello\ndata: (.*)/)![1]).cid as string;
  const watch = (topic: string, on: boolean, id = cid) => app.request("/api/v1/agentnet/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cid: id, topic, on }) });
  expect((await watch("nope", true)).status).toBe(404); // no such kind
  expect((await watch("tick:a", true, "not-a-stream")).status).toBe(404);
  expect((await watch("tick:BAD", true)).status).toBe(422); // the kind refuses the argument
  expect((await watch("tick:a", true)).status).toBe(200);
  expect(runs).toBe(1);
  expect((await watch("tick:a", true)).status).toBe(200);
  expect([runs, stops]).toEqual([2, 1]); // a repeat "on" starts the run again: a second reader gets a fresh start
  emit!(7);
  expect(await until(/event: tick\ndata: .*"n":7.*\n/)).toBe(true);
  expect(JSON.parse(buf.match(/event: tick\ndata: (.*)/)![1])).toMatchObject({ arg: "a", n: 7 });
  expect((await watch("tick:a", false)).status).toBe(200);
  expect(stops).toBe(2);
  expect((await watch("tick:a", true)).status).toBe(200);
  expect(runs).toBe(3);
  await reader.cancel();
  for (let i = 0; i < 40 && stops < 3; i++) await Bun.sleep(25);
  expect(stops).toBe(3); // the stream ended: its topics stop
});

test("AGENT-1273: a start that failed is a row with startFailed and its reason; Remove (despawn) takes the card away", async () => {
  const w = rt.createAgent({ name: "bad-start", by: "t" });
  st.emit({ agent: w.id, type: "AgentFailed", data: { reason: "could not start the session" }, source: "service" }); st.flush();
  const kept = sm.row(st.get(w.id)!);
  expect(kept).toMatchObject({ life: "failed", desired: "running", startFailed: "could not start the session" });
  const gone = rt.createAgent({ name: "closed-ok", by: "t" });
  st.emit({ agent: gone.id, type: "AgentGone", data: { reason: "exit" }, source: "service" }); st.flush();
  expect(sm.row(st.get(gone.id)!).startFailed).toBeNull();
  rt.retireAgent(rt.byName("bad-start")!, "despawn");
  expect(sm.row(st.get(w.id)!).startFailed).toBeNull();
});

test("the page row carries the provider kind: the composer switches look their runtime up by it (AGENT-1282)", () => {
  const a = rt.createAgent({ name: "kind-1", boss: "root", by: "t" }); const { db } = require("../core/db"); db().run("UPDATE agents SET provider = 'codex' WHERE name = 'kind-1'");
  expect(sm.row(st.get(a.id)!).provider).toBe("codex");
});
