// The owner's tap on a question in the chat: the agent's plugin gets it with the question id, the chat gets no owner message.
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, rootToken } from "./helpers";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-answer-"));
const an = await import("../src/net/chatAnswers");
const { buildApp, makeFetch } = await import("../src/server");
const rt = await import("../src/net/routes");
const { sent, FeedParser } = await import("../src/net/feed");
const { ownerHas } = await import("../src/net/ownerPlugin");
const st = await import("../src/net/store");
{ const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../src/core/db"); an.ensureAnswers(); useDatabase(new Database(":memory:")); st._reset(); }
const f = makeFetch(buildApp());
const ROOT_T = await rootToken();
const OWNER = (await Bun.file(join((await import("../src/core/config")).ROOT, "run", "panel.token")).text()).trim();
const mine = rt.createAgent({ name: "qa-1", boss: "root", job: "t", by: "test" }).token;
const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const headers: Record<string, string> = { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const r = await f(new Request(`http://x${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }), LOOP);
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};
const hello = (caps: string[]) => call("POST", "/api/v1/agentnet/hello", { session: "s", caps }, mine);
const poll = (wait = 0) => call("GET", `/api/v1/agentnet/poll?wait=${wait}`, undefined, mine);
const Q = { qid: "u-1:0/0", question: "Deploy now?", answer: "Yes, deploy" };
const answer = (body: unknown = Q, token = OWNER) => call("POST", "/v1/panel/agents/qa-1/answer", body, token);

beforeEach(async () => { an.answersReset(); const { db } = await import("../src/core/db"); db().run("DELETE FROM chat_answers"); await hello(["owner-chat", "ui-answer"]); });

describe("an answer goes to the agent through its plugin", () => {
  test("a waiting poll gets it at once with the question id, until the plugin acks it", async () => {
    const waiting = poll(5), t = Date.now();
    await Bun.sleep(20);
    expect((await answer()).status).toBe(200);
    const got = (await waiting).body;
    expect(Date.now() - t).toBeLessThan(2000);
    expect(got.answers).toHaveLength(1);
    expect(got.answers[0].text).toContain('Question (id u-1:0/0): "Deploy now?"\nAnswer: "Yes, deploy"');
    expect(got.owner).toBeUndefined();
    expect(got.messages).toEqual([]);
    expect((await poll()).body.answers).toHaveLength(1); // not acked: handed out again
    await call("POST", "/api/v1/agentnet/ack", { ids: [], answers: [got.answers[0].id] }, mine);
    expect((await poll()).body.answers).toBeUndefined();
  });
  test("no owner prompt and no pending bubble come of it; the chat keeps the question answered", async () => {
    await answer();
    expect(ownerHas("qa-1")).toBe(false);
    expect(sent.pending("qa-1")).toEqual([]);
    expect(an.answersOf("qa-1")).toEqual({ "u-1:0/0": "Yes, deploy" });
  });
  test("the answers come first on the feed stream, so a reload shows the question answered", async () => {
    await answer();
    const res = await f(new Request("http://x/v1/panel/agents/qa-1/feed", { headers: { authorization: `Bearer ${OWNER}` } }), LOOP);
    const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
    const end = Date.now() + 3000;
    while (!buf.includes("event: reset") && Date.now() < end) { const r = await Promise.race([reader.read(), Bun.sleep(end - Date.now()).then(() => null)]); if (!r || r.done) break; buf += dec.decode(r.value); }
    await reader.cancel();
    expect(buf).toContain('data: {"u-1:0/0":"Yes, deploy"}');
    expect(buf.indexOf("event: answers")).toBeLessThan(buf.indexOf("event: reset"));
  });
  test("the stream also says each answered question's words and time, for the Questions panel", async () => {
    await answer();
    const res = await f(new Request("http://x/v1/panel/agents/qa-1/feed", { headers: { authorization: `Bearer ${OWNER}` } }), LOOP);
    const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
    const end = Date.now() + 3000;
    while (!buf.includes("event: reset") && Date.now() < end) { const r = await Promise.race([reader.read(), Bun.sleep(end - Date.now()).then(() => null)]); if (!r || r.done) break; buf += dec.decode(r.value); }
    await reader.cancel();
    const sent = JSON.parse(/event: answered\ndata: (.*)/.exec(buf)![1]!);
    expect(sent).toEqual([{ ...Q, at: expect.any(Number) }]);
  });
  test("an earlier namesake's answers are not in the new agent's list", () => {
    an.addAnswer("qa-1", Q, 1000);
    expect(an.answeredOf("qa-1", 2000)).toEqual([]);
    expect(an.answeredOf("qa-1")).toHaveLength(1);
  });
  test("one question takes one answer", async () => {
    await answer();
    const again = await answer({ ...Q, answer: "Not yet" });
    expect([again.status, again.body.code]).toEqual([409, "ANSWERED"]);
    expect(an.answersOf("qa-1")).toEqual({ "u-1:0/0": "Yes, deploy" });
  });
  test("only the owner answers", async () => {
    for (const token of [mine, ROOT_T]) expect((await answer(Q, token)).status).toBe(403);
    expect(an.answersOf("qa-1")).toEqual({});
  });
  test("a bad id or an empty answer is refused", async () => {
    expect((await answer({ ...Q, qid: "x" })).status).toBe(422);
    expect((await answer({ ...Q, answer: " " })).status).toBe(422);
  });
  test("an older plugin takes no answer: the page is told to send a prompt", async () => {
    await hello(["owner-chat"]);
    const r = await answer();
    expect([r.status, r.body.code]).toEqual([409, "NO_ANSWER"]);
    expect(an.answersOf("qa-1")).toEqual({});
  });
  test("an earlier namesake's answer never reaches a new agent", () => {
    an.addAnswer("qa-1", Q, 1000);
    expect(an.answersDue("qa-1", 2000)).toEqual([]);
  });
});

describe("the transcript line it becomes", () => {
  const line = (extra: object, content: unknown) => JSON.stringify({ type: "user", uuid: crypto.randomUUID(), timestamp: new Date().toISOString(), origin: { kind: "plugin", name: "agentnet" }, message: { role: "user", content }, ...extra });
  test("is no owner bubble, whether it started a turn or joined a running one", async () => {
    const text = an.answerText(Q), path = join(mkdtempSync(join(tmpdir(), "an-answer-t-")), "s.jsonl");
    await Bun.write(path, [
      line({}, `The agentnet plugin sent a message:\n${text}\n\nThis is how Claude Code surfaces a prompt a plugin submits between turns.`),
      line({ isMeta: true }, [{ type: "text", text }]),
    ].join("\n") + "\n");
    const p = new FeedParser(path, "qa-1"); p.update();
    expect(p.items).toEqual([]);
  });
});
