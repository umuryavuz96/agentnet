import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "oc-"));
process.env.AGENTNET_HOME ??= dir;
process.env.AGENTNET_CLAUDE_HOME = join(dir, "claude");
delete process.env.TMUX;
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const st = await import("./store");
const rt = await import("./routes");
const oc = await import("./ownerChat");
const wn = await import("./windows");
const op = await import("./ownerPlugin");
const lv = await import("./liveness");
const { sent } = await import("./feed");
const { projectDir } = await import("../runtime/claude");
const { JobFeed, LOOK_WAIT_MS } = await import("../runtime/jobtail");

const calls: string[][] = [], sessions = new Set<string>(["agentnet-oc-1"]);
const tmux: import("./windows").Tmux = { run: (a) => {
  calls.push(a);
  if (a[0] === "has-session") return { code: sessions.has(a[2]!.replace(/^=/, "")) ? 0 : 1, out: "" };
  return { code: 0, out: "" };
} };
const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); oc.ownerChatRoutes(api, { tmux, sleep: async () => {}, tickMs: 20 }); app.route("/api/v1", api);
const post = (name: string, body: unknown) => app.request(`/api/v1/agentnet/agents/${name}/prompt`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  useDatabase(new Database(":memory:")); st._reset(); calls.length = 0; op.ownerReset(); sessions.clear(); sessions.add("agentnet-oc-1");
  rt.createAgent({ name: "oc-1", boss: "root", job: "t", by: "test", project: "/work/oc-proj" });
});

describe("POST /prompt: the agentnet plugin is the only way in", () => {
  const ev = (name: string, type: string) => { const a = st.live().find((x) => x.name === name)!; st.emit({ agent: a.id, type, data: { session: "s", pid: 1, turn: "t1" }, source: "mod", ts: Date.now() } as never); st.flush(); };
  const queued = () => ({ sent: true, via: "plugin" });
  /** Nothing at all asked of tmux: no paste, no keys, not even a session lookup. */
  const noTmux = () => expect(calls).toEqual([]);

  test("idle agent in tmux: queued for its plugin, nothing typed, the page sees it as sending", async () => {
    op.setOwnerCapable("oc-1", true); ev("oc-1", "AgentConnected");
    const r = await post("oc-1", { text: "line one\r\nline two", nonce: "n-1" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ agent: "oc-1", nonce: "n-1", ...queued() });
    noTmux();
    expect(sent.pending("oc-1").map((e) => e.nonce)).toContain("n-1");
    expect(op.ownerTake("oc-1")).toMatchObject([{ nonce: "n-1", text: "line one\nline two" }]);
  });
  test("mid-turn: held in the service, not handed to the plugin; it goes when the turn ends, in order", async () => {
    op.setOwnerCapable("oc-1", true); ev("oc-1", "AgentConnected"); ev("oc-1", "TurnStarted");
    const r = await post("oc-1", { text: "while you work", nonce: "b-1", via: "tmux" }); // an old page's `via` changes nothing
    expect(await r.json()).toEqual({ agent: "oc-1", nonce: "b-1", ...queued(), held: true });
    await post("oc-1", { text: "and then", nonce: "b-2" });
    noTmux();
    expect(op.ownerTake("oc-1")).toEqual([]); // the poll gets nothing: Claude Code holds nothing it could not give back
    expect(op.ownerReady("oc-1")).toBe(false);
    ev("oc-1", "TurnEnded");
    expect(op.ownerReady("oc-1")).toBe(true);
    expect(op.ownerTake("oc-1").map((i) => i.nonce)).toEqual(["b-1", "b-2"]);
  });
  test("the director, with an agentnet-root session or without one: through its plugin", async () => {
    op.setOwnerCapable("root", true);
    for (const inTmux of [false, true]) {
      if (inTmux) sessions.add(wn.rootSession());
      const r = await post("root", { text: `status ${inTmux}`, nonce: `r-${inTmux}` });
      expect(r.status).toBe(200); expect(await r.json()).toEqual({ agent: "root", nonce: `r-${inTmux}`, ...queued() });
      expect(op.ownerTake("root").map((i) => i.text)).toEqual([`status ${inTmux}`]);
    }
    noTmux();
  });
  test("refs: the block of the sent references rides after the text and the agent gets a grant", async () => {
    const ws = await import("./works/store");
    op.setOwnerCapable("oc-1", true); ev("oc-1", "AgentConnected");
    const r1 = ws.makeRef({ kind: "text", source: "chat", target: { agent: "oc-1", item: "m1" }, selector: { type: "quote", exact: "drop it" }, label: "drop it" }, "owner");
    expect((await post("oc-1", { text: "see :ref[" + r1.id + " drop it]", nonce: "f-1", refs: [r1.id] })).status).toBe(200);
    const t = op.ownerTake("oc-1")[0]!.text;
    expect(t.startsWith("see :ref[" + r1.id + " drop it]\n\n<agentnet-refs>\n")).toBe(true);
    expect(t).toContain('"quote":"drop it"');
    expect(ws.mayReadRef(ws.refById(r1.id)!, st.live().find((x) => x.name === "oc-1")!.id)).toBe(true);
  });
  test("plugin not connected: 200 with a `waiting` sentence, held until a plugin that can take it connects", async () => {
    const r = await post("oc-1", { text: "are you there", nonce: "w-1" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ agent: "oc-1", nonce: "w-1", ...queued(), waiting: oc.NO_PLUGIN });
    noTmux();
    expect(op.ownerTake("oc-1")).toEqual([]); // an old plugin's poll must not swallow it
    expect(sent.pending("oc-1").map((e) => e.nonce)).toContain("w-1");
    op.setOwnerCapable("oc-1", true);
    expect(op.ownerTake("oc-1")).toMatchObject([{ nonce: "w-1", text: "are you there" }]);
  });
  test("a director that has gone is waiting, even though its plugin once connected", async () => {
    rt.createAgent({ name: "root", boss: "root", job: "d", by: "test", project: "/work/oc-proj" });
    op.setOwnerCapable("root", true); ev("root", "AgentConnected"); ev("root", "AgentGone");
    expect(await (await post("root", { text: "wake up", nonce: "g-1" })).json()).toMatchObject({ waiting: oc.NO_PLUGIN });
  });
  test("a retry of a nonce that still waits replaces it: the agent gets it once", async () => {
    await post("oc-1", { text: "once only", nonce: "re-1" });
    await post("oc-1", { text: "once only", nonce: "re-1" });
    op.setOwnerCapable("oc-1", true);
    expect(op.ownerTake("oc-1").map((i) => i.text)).toEqual(["once only"]);
    expect(sent.pending("oc-1").filter((e) => e.nonce === "re-1")).toHaveLength(1);
  });
  test("404 unknown agent, 422 empty / over 8 kB / bad name; none of them queues", async () => {
    expect((await post("nobody", { text: "x" })).status).toBe(404);
    expect((await post("oc-1", { text: "   " })).status).toBe(422);
    expect((await post("oc-1", { text: "x".repeat(8193) })).status).toBe(422);
    expect((await post("BAD_NAME", { text: "x" })).status).toBe(422);
    op.setOwnerCapable("oc-1", true); expect(op.ownerHas("oc-1")).toBe(false); noTmux();
  });
});

describe("GET /feed", () => {
  test("reset with the transcript items, then only the new ones; pending shows a send until the transcript has it", async () => {
    const cwd = "/work/oc-proj", pd = projectDir(cwd); mkdirSync(pd, { recursive: true });
    const f = join(pd, "sess-1.jsonl");
    writeFileSync(f, JSON.stringify({ type: "assistant", uuid: "a1", timestamp: "2026-11-10T10:00:00Z", message: { content: [{ type: "text", text: "hello owner" }] } }) + "\n");
    const a = st.live().find((x) => x.name === "oc-1")!;
    st.emit({ agent: a.id, type: "AgentConnected", data: { session: "sess-1", pid: 1 }, source: "mod", ts: Date.now() }); st.flush();
    expect(st.live().find((x) => x.name === "oc-1")).toMatchObject({ session: "sess-1", project: cwd });
    sent.add("oc-1", "next", "nz");
    const res = await app.request("/api/v1/agentnet/agents/oc-1/feed");
    const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
    const until = async (re: RegExp) => { const end = Date.now() + 3000; while (!re.test(buf) && Date.now() < end) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); } return re.test(buf); };
    expect(await until(/event: reset[\s\S]*hello owner/)).toBe(true);
    expect(buf).toContain('"sending":true');
    appendFileSync(f, JSON.stringify({ type: "user", uuid: "u9", timestamp: new Date().toISOString(), origin: { kind: "human" }, message: { content: "next" } }) + "\n");
    expect(await until(/event: items[\s\S]*"nonce":"nz"/)).toBe(true);
    await reader.cancel();
  });
  test("a new transcript line goes out when the file changes, not on the next tick", async () => {
    const cwd = "/work/oc-proj", pd = projectDir(cwd); mkdirSync(pd, { recursive: true });
    const f = join(pd, "sess-w.jsonl");
    writeFileSync(f, JSON.stringify({ type: "assistant", uuid: "w1", timestamp: "2026-11-10T10:00:00Z", message: { content: [{ type: "text", text: "first line" }] } }) + "\n");
    const a = st.live().find((x) => x.name === "oc-1")!;
    st.emit({ agent: a.id, type: "AgentConnected", data: { session: "sess-w", pid: 1 }, source: "mod", ts: Date.now() }); st.flush();
    const appW = new Hono<Env>(); const apiW = new Hono<Env>(); oc.ownerChatRoutes(apiW, { tmux, sleep: async () => {}, tickMs: 60_000 }); appW.route("/api/v1", apiW);
    const res = await appW.request("/api/v1/agentnet/agents/oc-1/feed");
    const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
    // One read stays pending across calls: a read that loses the race to the sleep still gets the next chunk, and that chunk must not be lost.
    let reading: ReturnType<typeof reader.read> | null = null;
    const until = async (re: RegExp, ms: number) => {
      const end = Date.now() + ms;
      while (!re.test(buf) && Date.now() < end) {
        reading ??= reader.read();
        const r = await Promise.race([reading, Bun.sleep(end - Date.now()).then(() => null)]);
        if (!r) break;
        reading = null;
        if (r.done) break; buf += dec.decode(r.value);
      }
      return re.test(buf);
    };
    expect(await until(/event: reset[\s\S]*first line/, 3000)).toBe(true);
    const t0 = performance.now();
    // The tick is 60 s away: a line within 5 s can only come from the watch. A busy macOS fseventsd is late (up to ~1.4 s) or drops an event
    // (the tick covers that in use), so the line is written again each second: every write is a change the watch must report.
    let seen = false;
    for (let i = 0; i < 5 && !seen; i++) {
      appendFileSync(f, JSON.stringify({ type: "assistant", uuid: `w2-${i}`, timestamp: new Date().toISOString(), message: { content: [{ type: "text", text: "second line" }] } }) + "\n");
      seen = await until(/event: items[\s\S]*second line/, 1000);
    }
    expect(seen).toBe(true);
    console.log(`new transcript line reached the stream in ${(performance.now() - t0).toFixed(1)} ms (tick 60 s)`);
    await reader.cancel();
  }, 10_000); // this test only: 3 s for the reset plus 5 s for the line
});

describe("the reset says if a job look is pending (G819)", () => {
  /** The data of the first `reset` frame, with the job look answering after `ms`. */
  const reset = async (ms: number) => {
    const look = spyOn(JobFeed.prototype, "look").mockImplementation(async () => { await Bun.sleep(ms); return []; });
    try {
      const res = await app.request("/api/v1/agentnet/agents/oc-1/feed");
      const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "", m: RegExpMatchArray | null = null;
      while (!(m = buf.match(/event: reset\ndata: (.*)\n/))) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); }
      await reader.cancel();
      return JSON.parse(m![1]!) as { jobsPending?: boolean };
    } finally { look.mockRestore(); }
  };
  test("false when the look answered within LOOK_WAIT_MS", async () => { expect((await reset(0)).jobsPending).toBe(false); });
  test("true when it did not", async () => { expect((await reset(LOOK_WAIT_MS + 200)).jobsPending).toBe(true); });
});

describe("the feed as a panel stream topic (G549)", () => {
  test("watch feed:<agent> sends its feed frames on the panel stream; off stops them; a bad name is refused like /feed", async () => {
    const sm = await import("./stream");
    const cwd = "/work/oc-proj", pd = projectDir(cwd); mkdirSync(pd, { recursive: true });
    const f = join(pd, "sess-p.jsonl");
    writeFileSync(f, JSON.stringify({ type: "assistant", uuid: "p1", timestamp: "2026-11-10T10:00:00Z", message: { content: [{ type: "text", text: "panel hello" }] } }) + "\n");
    const a = st.live().find((x) => x.name === "oc-1")!;
    st.emit({ agent: a.id, type: "AgentConnected", data: { session: "sess-p", pid: 1 }, source: "mod", ts: Date.now() }); st.flush();
    const appP = new Hono<Env>(); const apiP = new Hono<Env>(); oc.ownerChatRoutes(apiP, { tmux, sleep: async () => {}, tickMs: 20 }); sm.agentnetStreamRoutes(apiP); appP.route("/api/v1", apiP);
    const res = await appP.request("/api/v1/agentnet/stream");
    const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
    const until = async (re: RegExp) => { const end = Date.now() + 3000; while (!re.test(buf) && Date.now() < end) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); } return re.test(buf); };
    expect(await until(/event: hello\ndata: .*\n/)).toBe(true);
    const cid = JSON.parse(buf.match(/event: hello\ndata: (.*)/)![1]).cid as string;
    const watch = (topic: string, on: boolean) => appP.request("/api/v1/agentnet/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cid, topic, on }) });
    expect((await watch("feed:BAD_NAME", true)).status).toBe(422);
    expect((await watch("feed:oc-1", true)).status).toBe(200);
    expect(await until(/event: feed\ndata: .*panel hello.*\n/)).toBe(true);
    // a `sites` frame goes ahead of the reset once any read of the sites ended
    const frame = JSON.parse(buf.match(/event: feed\ndata: (.*"event":"reset".*)/)![1]);
    expect(frame).toMatchObject({ agent: "oc-1", event: "reset", data: { chat: "sess-p", items: [expect.objectContaining({ text: "panel hello" })] } });
    appendFileSync(f, JSON.stringify({ type: "assistant", uuid: "p2", timestamp: new Date().toISOString(), message: { content: [{ type: "text", text: "panel second" }] } }) + "\n");
    expect(await until(/event: feed\ndata: .*"event":"items".*panel second/)).toBe(true);
    expect(buf).not.toMatch(/"event":"ping"/); // the panel stream has its own ping
    expect((await watch("feed:oc-1", false)).status).toBe(200);
    const cut = buf.length;
    appendFileSync(f, JSON.stringify({ type: "assistant", uuid: "p3", timestamp: new Date().toISOString(), message: { content: [{ type: "text", text: "panel third" }] } }) + "\n");
    await Bun.sleep(200);
    await Promise.race([until(/panel third/), Bun.sleep(300)]);
    expect(buf.slice(cut)).not.toContain("panel third");
    await reader.cancel();
  });
});

describe("the queue above the composer: cancel and send now take one held message", () => {
  const ev = (type: string, name = "oc-1") => { const a = st.live().find((x) => x.name === name)!; st.emit({ agent: a.id, type, data: { session: "s", pid: 1, turn: "t1" }, source: "mod", ts: Date.now() } as never); st.flush(); return a.id; };
  const to = (name: string, route: string, body: unknown) => app.request(`/api/v1/agentnet/agents/${name}/${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const busy = async () => { op.setOwnerCapable("oc-1", true); op.setOwnerAbortable("oc-1", true); ev("AgentConnected"); lv.pollOpened(ev("TurnStarted")); await post("oc-1", { text: "first", nonce: "q-1" }); await post("oc-1", { text: "second", nonce: "q-2" }); };

  test("the feed lists held sends as held, not sending", async () => {
    await busy();
    const r = await app.request("/api/v1/agentnet/agents/oc-1/feed"); const reader = r.body!.getReader(); const dec = new TextDecoder(); let text = "";
    while (!/event: reset[\s\S]*\n\n/.test(text)) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value); }
    await reader.cancel();
    const d = JSON.parse(/event: reset\ndata: (.*)/.exec(text)![1]!) as { pending: { nonce: string; held?: boolean; sending?: boolean }[] };
    expect(d.pending.filter((p) => p.nonce.startsWith("q-")).map((p) => [p.nonce, p.held, p.sending])).toEqual([["q-1", true, undefined], ["q-2", true, undefined]]);
  });
  test("cancel: the message is gone for good, the other stays, the agent never gets the text", async () => {
    await busy();
    const r = await to("oc-1", "cancel", { nonce: "q-1" });
    expect(r.status).toBe(200); expect(await r.json()).toEqual({ agent: "oc-1", nonce: "q-1", cancelled: true });
    expect(sent.pending("oc-1").map((e) => e.nonce).filter((n) => n?.startsWith("q-"))).toEqual(["q-2"]);
    ev("TurnEnded");
    expect(op.ownerTake("oc-1").map((i) => i.text)).toEqual(["second"]);
  });
  test("cancel after the plugin took it: 409 TAKEN, nothing removed", async () => {
    op.setOwnerCapable("oc-1", true); ev("AgentConnected"); await post("oc-1", { text: "idle send", nonce: "q-3" }); // idle: not held
    const r = await to("oc-1", "cancel", { nonce: "q-3" });
    expect(r.status).toBe(409); expect((await r.json() as { code: string }).code).toBe("TAKEN");
    expect(op.ownerTake("oc-1")).toHaveLength(1);
  });
  test("send now on one row: the turn is cut and only that message is released; the other keeps waiting", async () => {
    await busy();
    const r = await to("oc-1", "send-now", { nonce: "q-2" });
    expect(await r.json()).toMatchObject({ interrupted: true });
    expect(op.ownerTakeCut("oc-1")).toBe("t1");
    expect(op.ownerTake("oc-1").map((i) => i.nonce)).toEqual(["q-2"]);
    expect(op.ownerHeld("oc-1").map((i) => i.nonce)).toEqual(["q-1"]);
  });
  test("send now refused by an older plugin: the message stays queued", async () => {
    op.setOwnerCapable("oc-1", true); ev("AgentConnected"); lv.pollOpened(ev("TurnStarted")); await post("oc-1", { text: "x", nonce: "q-4" });
    expect((await to("oc-1", "send-now", { nonce: "q-4" })).status).toBe(409);
    expect(op.ownerHeld("oc-1").map((i) => i.nonce)).toEqual(["q-4"]);
  });
  test("bad nonce 422, unknown agent 404", async () => {
    expect((await to("oc-1", "cancel", {})).status).toBe(422);
    expect((await to("nobody-9", "cancel", { nonce: "z" })).status).toBe(404);
  });
});

describe("POST /send-now: the plugin ends the turn, nothing is pressed", () => {
  const now = (name: string, body: unknown) => app.request(`/api/v1/agentnet/agents/${name}/send-now`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const ev = (type: string, name = "oc-1") => { const a = st.live().find((x) => x.name === name)!; st.emit({ agent: a.id, type, data: { session: "s", pid: 1, turn: "t1" }, source: "mod", ts: Date.now() } as never); st.flush(); return a.id; };
  /** A connected plugin that can end a turn, on an agent in a turn. */
  const working = () => { op.setOwnerCapable("oc-1", true); op.setOwnerAbortable("oc-1", true); ev("AgentConnected"); lv.pollOpened(ev("TurnStarted")); };

  test("working: one cut for the running turn, no tmux at all", async () => {
    working(); sent.add("oc-1", "what is 2+2", "sn-1");
    const r = await now("oc-1", { nonce: "sn-1" });
    expect(r.status).toBe(200); expect(await r.json()).toEqual({ agent: "oc-1", nonce: "sn-1", interrupted: true });
    expect(op.cutEndsCommands("oc-1")).toBe(false); // a running command goes on
    expect(op.ownerTakeCut("oc-1")).toBe("t1");
    expect(calls).toEqual([]);
  });
  test("two clicks end one turn", async () => {
    working(); sent.add("oc-1", "twice", "sn-2");
    await now("oc-1", { nonce: "sn-2" }); op.ownerTakeCut("oc-1");
    expect(await (await now("oc-1", { nonce: "sn-2" })).json()).toMatchObject({ interrupted: false, already: true });
    expect(op.ownerTakeCut("oc-1")).toBeNull();
  });
  test("idle agent: nothing to end", async () => {
    op.setOwnerCapable("oc-1", true); op.setOwnerAbortable("oc-1", true); lv.pollOpened(ev("AgentConnected"));
    sent.add("oc-1", "hello", "sn-3");
    expect(await (await now("oc-1", { nonce: "sn-3" })).json()).toEqual({ agent: "oc-1", nonce: "sn-3", interrupted: false });
    expect(op.ownerTakeCut("oc-1")).toBeNull();
  });
  test("waiting on a background job: no turn to end", async () => {
    op.setOwnerCapable("oc-1", true); op.setOwnerAbortable("oc-1", true); const id = ev("AgentConnected"); lv.pollOpened(id);
    st.emit({ agent: id, type: "BgUpdated", data: { id: "bg:w", kind: "shell", label: "tests", state: "running" }, source: "hook", ts: Date.now() }); ev("TurnEnded");
    expect(st.get(id)!.state).toBe("working");
    sent.add("oc-1", "while you wait", "sn-w");
    expect(await (await now("oc-1", { nonce: "sn-w" })).json()).toEqual({ agent: "oc-1", nonce: "sn-w", interrupted: false });
    expect(op.ownerTakeCut("oc-1")).toBeNull();
    st.emit({ agent: id, type: "BgUpdated", data: { id: "bg:w", kind: "shell", state: "done" }, source: "hook", ts: Date.now() }); st.flush();
  });
  test("a plugin that cannot end a turn: 409 NO_ABORT and no Escape, which would drop the message", async () => {
    op.setOwnerCapable("oc-1", true); ev("AgentConnected"); lv.pollOpened(ev("TurnStarted"));
    sent.add("oc-1", "old", "sn-4");
    const r = await now("oc-1", { nonce: "sn-4" });
    expect(r.status).toBe(409); expect(await r.json()).toMatchObject({ code: "NO_ABORT", detail: oc.NO_ABORT });
    expect(calls).toEqual([]);
    expect(sent.pending("oc-1").find((e) => e.nonce === "sn-4")!.failed).toBeUndefined();
  });
  test("the director too: its plugin ends the turn, nothing reaches its terminal", async () => {
    op.setOwnerCapable("root", true); op.setOwnerAbortable("root", true); lv.pollOpened(rt.ADMIN.id);
    sent.add("root", "to the director", "sn-5");
    expect(await (await now("root", { nonce: "sn-5" })).json()).toMatchObject({ interrupted: true });
    expect(op.ownerTakeCut("root")).toBe(""); // no card: whatever turn runs
    expect(calls).toEqual([]);
  });
  test("409 TAKEN once the transcript has the message or Claude Code dropped it", async () => {
    working(); sent.add("oc-1", "taken one", "sn-6"); sent.claim("oc-1", "taken one", Date.now());
    sent.add("oc-1", "dropped one", "sn-7"); sent.fail("oc-1", "sn-7");
    for (const nonce of ["sn-6", "sn-7"]) { const r = await now("oc-1", { nonce }); expect(r.status).toBe(409); expect((await r.json() as { code: string }).code).toBe("TAKEN"); }
    expect(op.ownerTakeCut("oc-1")).toBeNull();
  });
  test("bad nonce 422, unknown agent 404", async () => {
    expect((await now("oc-1", {})).status).toBe(422);
    expect((await now("nobody", { nonce: "x" })).status).toBe(404);
  });
});

describe("a dropped send", () => {
  test("shows in the feed as failed, not as sending", async () => {
    sent.add("oc-1", "dropped by a stop", "dr-1"); sent.fail("oc-1", "dr-1");
    const res = await app.request("/api/v1/agentnet/agents/oc-1/feed");
    const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
    const end = Date.now() + 3000;
    while (!/event: reset[^\n]*\n[^\n]*dr-1/.test(buf) && Date.now() < end) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); }
    await reader.cancel();
    const data = JSON.parse(buf.split("event: reset")[1]!.split("\n").find((l) => l.startsWith("data: "))!.slice(6)) as { pending: Record<string, unknown>[] };
    const item = data.pending.find((i) => i.nonce === "dr-1")!;
    expect(item.failed).toBe(true); expect(item.sending).toBeUndefined();
  });
});

describe("history across a compact boundary", () => {
  // Claude Code writes the /compact as a system line with parentUuid null, then a summary line; the turns before it stay in the file
  const f = join(dir, "hist-compact.jsonl");
  const say = (id: string, text: string) => JSON.stringify({ type: "assistant", uuid: id, timestamp: "2026-12-06T08:00:00Z", message: { content: [{ type: "text", text }] } }) + "\n";
  const lines = [
    ...Array.from({ length: 30 }, (_, i) => say(`pre${i}`, `before the compact ${i} ${"x".repeat(2000)}`)),
    JSON.stringify({ type: "system", subtype: "compact_boundary", uuid: "cb1", parentUuid: null, timestamp: "2026-12-06T08:30:00Z" }) + "\n",
    JSON.stringify({ type: "user", uuid: "sum1", isCompactSummary: true, timestamp: "2026-12-06T08:30:01Z", message: { role: "user", content: "summary" } }) + "\n",
    ...Array.from({ length: 5 }, (_, i) => say(`post${i}`, `after the compact ${i}`)),
  ];
  writeFileSync(f, lines.join(""));
  test("a page that starts after the boundary reaches the turns before it", async () => {
    const cache = new Map();
    const a = await oc.historyPage(cache, f, "root", "post0:0", 20, 8_000);
    expect(a.items.map((i) => i.id)).toContain("cb1");
    expect(a.items.some((i) => i.id.startsWith("pre"))).toBe(true);
    const all = await oc.historyPage(cache, f, "root", "post4:0", 100, 8_000);
    expect(all.items.map((i) => i.id)).toEqual([...Array.from({ length: 30 }, (_, i) => `pre${i}:0`), "cb1", ...Array.from({ length: 4 }, (_, i) => `post${i}:0`)]);
  });
});

describe("history page reads a window of the transcript, never the whole file", () => {
  const f = join(dir, "hist-win.jsonl");
  // 400 replies of about 1 kB each: a 40 kB window holds about 40 of them
  writeFileSync(f, Array.from({ length: 400 }, (_, i) => JSON.stringify({ type: "assistant", uuid: `h${i}`, timestamp: "2026-11-10T10:00:00Z", message: { content: [{ type: "text", text: `reply ${i} ${"x".repeat(1000)}` }] } }) + "\n").join(""));
  test("first page, next page, end", async () => {
    const cache = new Map();
    const p1 = await oc.historyPage(cache, f, "a", "h390:0", 10, 40_000);
    expect(p1.items.map((i) => i.id)).toEqual(Array.from({ length: 10 }, (_, k) => `h${380 + k}:0`));
    expect(p1.more).toBe(true);
    const p2 = await oc.historyPage(cache, f, "a", "h20:0", 10, 40_000); // far back: the window widens until it reaches it
    expect(p2.items.map((i) => i.id)).toEqual(Array.from({ length: 10 }, (_, k) => `h${10 + k}:0`));
    const end = await oc.historyPage(cache, f, "a", "h5:0", 10, 40_000);
    expect(end.items.map((i) => i.id)).toEqual(["h0:0", "h1:0", "h2:0", "h3:0", "h4:0"]);
    expect(end.more).toBe(false);
    expect(await oc.historyPage(cache, f, "a", "nope", 10, 40_000)).toEqual({ items: [], more: false });
  });
  test("a page near the end parses only the window", async () => {
    const cache = new Map<string, { p: { start: number }; at: number }>();
    await oc.historyPage(cache as never, f, "a", "h395:0", 10, 40_000);
    expect([...cache.values()][0]!.p.start).toBeGreaterThan(300_000);
  });
});

describe("a long history read leaves the service loop free (G600)", () => {
  const f = join(dir, "hist-long.jsonl");
  // about 6 MB of replies with two-byte letters, and one reply longer than a read chunk
  const text = (i: number) => `yanıt ${i} ${"ğ".repeat(i === 100 ? 2_000_000 : 500)}`;
  writeFileSync(f, Array.from({ length: 2000 }, (_, i) => JSON.stringify({ type: "assistant", uuid: `l${i}`, timestamp: "2026-12-07T10:00:00Z", message: { content: [{ type: "text", text: text(i) }] } }) + "\n").join(""));
  test("the loop turns while the whole file is parsed, and no letter breaks at a chunk edge", async () => {
    let turns = 0, on = true;
    const beat = () => { if (on) { turns++; setImmediate(beat); } };
    setImmediate(beat);
    const p = await oc.historyPage(new Map(), f, "a", "l1999:0", 2000, 40_000); // the whole file
    on = false;
    expect(turns).toBeGreaterThanOrEqual(5); // one turn for each megabyte at least
    expect(p.items.length).toBe(1999);
    expect(p.items.every((i, k) => i.id === `l${k}:0`)).toBe(true);
    expect(p.items.some((i) => i.text!.includes("\uFFFD"))).toBe(false);
  });
});

describe("the director's chat after a reset", () => {
  const cwd = "/work/director-proj", folder = projectDir(cwd, "root");
  const line = (type: "user" | "assistant", uuid: string, text: string) => JSON.stringify({ type, uuid, timestamp: new Date().toISOString(), message: { content: type === "user" ? text : [{ type: "text", text }] } }) + "\n";
  const connect = (session: string | null) => {
    rt.createAgent({ name: "root", boss: "root", job: "d", by: "test", project: cwd });
    if (session) { st.emit({ agent: st.all().find((a) => a.name === "root")!.id, type: "AgentConnected", data: { session }, source: "mod", ts: Date.now() } as never); st.flush(); }
  };
  /** The feed stream, one event at a time. */
  async function feed() {
    const res = await app.request("/api/v1/agentnet/agents/root/feed");
    const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "", pending: Promise<{ done: boolean; value?: Uint8Array }> | null = null;
    const next = async (ms = 1500) => {
      const end = Date.now() + ms;
      for (;;) {
        const cut = buf.indexOf("\n\n");
        if (cut >= 0) {
          const ev = buf.slice(0, cut); buf = buf.slice(cut + 2);
          const type = /^event: (.*)$/m.exec(ev)?.[1], data = /^data: (.*)$/m.exec(ev)?.[1];
          if (type === "reset" || type === "items") { const d = JSON.parse(data!); return { type, chat: type === "reset" ? d.chat : undefined, texts: ((type === "reset" ? d.items : d) as { text?: string }[]).map((i) => i.text) }; }
          continue;
        }
        pending ??= reader.read();
        const r = await Promise.race([pending, Bun.sleep(Math.max(0, end - Date.now())).then(() => null)]);
        if (!r || r.done) return null;
        pending = null; buf += dec.decode(r.value);
      }
    };
    return { next, close: () => reader.cancel() };
  }
  beforeEach(() => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "before-reset.jsonl"), line("user", "o1", "old question") + line("assistant", "o2", "old answer"));
    writeFileSync(join(folder, "hook-side-call.jsonl"), line("user", "t1", "Hi") + line("assistant", "t2", '{"kind":"chat"}'));
  });

  test("a new chat shows nothing until the new session writes, then only its own lines", async () => {
    connect("after-reset-1");
    const f = await feed();
    expect(await f.next()).toEqual({ type: "reset", chat: "after-reset-1", texts: [] });
    writeFileSync(join(folder, "after-reset-1.jsonl"), line("user", "n1", "Hi") + line("assistant", "n2", "Hello there"));
    expect(await f.next()).toEqual({ type: "reset", chat: "after-reset-1", texts: ["Hi", "Hello there"] });
    await f.close();
  });

  test("an open chat is told about the new session before its first line", async () => {
    connect("before-reset");
    const f = await feed();
    expect(await f.next()).toEqual({ type: "reset", chat: "before-reset", texts: ["old question", "old answer"] });
    rt.retireAgent(rt.byName("root")!, "reset"); st.flush(); st.forgetByName("root"); // what resetDirector does
    expect(await f.next()).toEqual({ type: "reset", chat: null, texts: [] });
    connect(null); // joined, not connected yet: no session to name
    expect(await f.next(150)).toBeNull();
    st.emit({ agent: st.all().find((a) => a.name === "root")!.id, type: "AgentConnected", data: { session: "after-reset-2" }, source: "mod", ts: Date.now() } as never); st.flush();
    expect(await f.next()).toEqual({ type: "reset", chat: "after-reset-2", texts: [] });
    await f.close();
  });
});

describe("GET /feed: the activity line", () => {
  test("TurnStarted clears Sending and wakes the chat feed before its next tick", async () => {
    const { activityOf, onActivity, promptTaken, promptDropped } = await import("./activity");
    const name = "oc-1", at = Date.now(), agent = st.live().find((a) => a.name === name)!.id;
    const line = () => activityOf(name, null, null, () => "", () => [])?.text ?? null;
    const updates: (string | null)[] = [];
    const off = onActivity(name, () => updates.push(line()));
    try {
      promptTaken(name, at);
      expect(updates).toEqual(["Sending"]);
      const start = (ts: number) => {
        st.emit({ agent, type: "TurnStarted", ts, data: { turn: String(ts) }, source: "mod" });
        st.flush();
      };
      start(at - 1); // an earlier turn cannot clear this delivery
      expect(line()).toBe("Sending");
      start(at);
      expect(line()).toBeNull();
      expect(updates).toEqual(["Sending", null]);
    } finally { off(); promptDropped(name); }
  });

  test("the stream says what runs, and null when it ends", async () => {
    const { setActivity } = await import("./activity");
    const res = await app.request("/api/v1/agentnet/agents/oc-1/feed"), reader = res.body!.getReader(), dec = new TextDecoder();
    let text = "";
    const until = async (re: RegExp) => { while (!re.test(text)) { const r = await reader.read(); if (r.done) break; text += dec.decode(r.value); } return re.exec(text); };
    await until(/event: reset/);
    setActivity("oc-1", "boot", 1, [{ id: "model", kind: "think", since: 1000 }]);
    expect(await until(/event: activity\ndata: (\{[^\n]*"Thinking"[^\n]*\})/)).toBeTruthy();
    setActivity("oc-1", "boot", 2, []);
    text = "";
    expect(await until(/event: activity\ndata: null/)).toBeTruthy();
    await reader.cancel();
  });
});

// R2 (docs/audits/general-not-patches-2026-12-02.md): the chat routes find a director row and a plain agent row the same way.
describe.each([["a director row", "boss", true, "agentnet-root"], ["a plain agent row", "oc-2", false, "agentnet-oc-2"]] as const)("one locator: %s", (_kind, name, director, session) => {
  beforeEach(() => {
    rt.createAgent({ name, by: "test", project: "/work/twin", ...(director ? { director: true } : {}) });
    const a = st.live().find((x) => x.name === name)!;
    st.emit({ agent: a.id, type: "AgentConnected", data: { session: "twin-1", pid: 77 }, source: "mod", ts: Date.now() } as never); st.flush();
    sessions.add(session);
  });
  test("prompt queues for its plugin; its pane is its home session; history reads its transcript", async () => {
    op.setOwnerCapable(name, true);
    expect(await (await post(name, { text: "hi", nonce: "t-1" })).json()).toEqual({ agent: name, nonce: "t-1", sent: true, via: "plugin" });
    expect(oc.terminalOf(name, { tmux })).toBe(`=${session}:`);
    const pd = projectDir("/work/twin", name); mkdirSync(pd, { recursive: true });
    writeFileSync(join(pd, "twin-1.jsonl"), ["t1", "t2"].map((u) => JSON.stringify({ type: "assistant", uuid: u, timestamp: "2026-11-10T10:00:00Z", message: { content: [{ type: "text", text: u }] } })).join("\n") + "\n");
    const h = await (await app.request(`/api/v1/agentnet/agents/${name}/history?before=t2:0&n=5`)).json() as { items: { id: string }[] };
    expect(h.items.map((i) => i.id)).toEqual(["t1:0"]);
  });
  test("gone: the session is no pane any more, and an unknown name is 404 for both", async () => {
    sessions.delete(session);
    expect(oc.terminalOf(name, { tmux })).toBeNull();
    expect((await post(`${name}-x`, { text: "hi" })).status).toBe(404);
  });
});

// BRIEF-queue-lost-message-2026-12-03: a held prompt to root vanished. The service restarted 2 s after it was held (both lists
// lived in memory), the page still showed its own copy, Send now answered TAKEN and the page dropped the row.
describe("no owner message is lost: every path of the queue", () => {
  const ev = (type: string, name = "oc-1") => { const a = st.live().find((x) => x.name === name)!; st.emit({ agent: a.id, type, data: { session: "s", pid: 1, turn: "t1" }, source: "mod", ts: Date.now() } as never); st.flush(); return a.id; };
  const to = (name: string, route: string, body: unknown) => app.request(`/api/v1/agentnet/agents/${name}/${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const hello = (name = "oc-1") => { op.setOwnerCapable(name, true); op.setOwnerAbortable(name, true); };
  const busy = async (name = "oc-1") => { hello(name); ev("AgentConnected", name); lv.pollOpened(ev("TurnStarted", name)); await post(name, { text: "first", nonce: "L-1" }); await post(name, { text: "second", nonce: "L-2" }); };
  /** The service process ends and starts again: memory is gone, the database stays, the plugin has not said hello yet. */
  const restart = () => { op.ownerForget(); for (const n of ["L-1", "L-2", "L-3"]) sent.drop("oc-1", n); };
  beforeEach(() => { for (const a of ["oc-1", "boss"]) for (const n of ["L-1", "L-2", "L-3"]) sent.drop(a, n); });
  const resetPending = async (name = "oc-1") => {
    const r = await app.request(`/api/v1/agentnet/agents/${name}/feed`); const reader = r.body!.getReader(); const dec = new TextDecoder(); let text = "";
    while (!/event: reset[\s\S]*\n\n/.test(text)) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value); }
    await reader.cancel();
    return (JSON.parse(/event: reset\ndata: (.*)/.exec(text)![1]!) as { pending: { nonce: string; held?: boolean; text: string }[] }).pending.filter((p) => p.nonce.startsWith("L-"));
  };

  test("service restart while held: the rows are still shown as held and go when the turn ends, in order", async () => {
    await busy(); restart();
    expect((await resetPending()).map((p) => [p.nonce, p.held, p.text])).toEqual([["L-1", true, "first"], ["L-2", true, "second"]]);
    hello(); ev("TurnEnded");
    expect(op.ownerTake("oc-1").map((i) => i.text)).toEqual(["first", "second"]);
    expect(op.ownerTake("oc-1")).toEqual([]); // exactly once
  });
  test("service restart, then Send now on a held row: the turn is cut and that one goes", async () => {
    await busy(); restart(); hello();
    const r = await to("oc-1", "send-now", { nonce: "L-2" });
    expect(r.status).toBe(200); expect(await r.json()).toMatchObject({ interrupted: true });
    expect(op.ownerTake("oc-1").map((i) => i.nonce)).toEqual(["L-2"]);
    expect(op.ownerHeld("oc-1").map((i) => i.nonce)).toEqual(["L-1"]);
  });
  test("service restart, then Cancel: removed for good, the agent never gets it", async () => {
    await busy(); restart(); hello();
    expect((await to("oc-1", "cancel", { nonce: "L-1" })).status).toBe(200);
    restart(); hello(); ev("TurnEnded");
    expect(op.ownerTake("oc-1").map((i) => i.text)).toEqual(["second"]);
  });
  test("pictures ride with a held message through a restart, Send now and the turn's end; a cancelled one's never reach the agent (BRIEF-queue-images-2026-12-03)", async () => {
    const pic = (n: number) => `[image: /home/x/.local/share/agentnet/data/chat-images/oc-1/p${n}.png]`;
    const withPics = `look at these\n${pic(1)}\n${pic(2)}`, onlyPic = pic(3), dropped = `not this one\n${pic(4)}`;
    hello(); ev("AgentConnected"); lv.pollOpened(ev("TurnStarted"));
    for (const [text, nonce] of [[withPics, "L-1"], [onlyPic, "L-2"], [dropped, "L-3"]]) expect((await (await post("oc-1", { text, nonce })).json() as { held?: boolean }).held).toBe(true);
    restart(); hello();
    expect((await resetPending()).map((p) => [p.nonce, p.held, p.text])).toEqual([["L-1", true, withPics], ["L-2", true, onlyPic], ["L-3", true, dropped]]);
    expect((await to("oc-1", "cancel", { nonce: "L-3" })).status).toBe(200);
    expect((await to("oc-1", "send-now", { nonce: "L-2" })).status).toBe(200);
    expect(op.ownerTake("oc-1").map((i) => i.text)).toEqual([onlyPic]);
    restart(); hello(); ev("TurnEnded");
    expect(op.ownerTake("oc-1").map((i) => i.text)).toEqual([withPics]);
    expect(op.ownerTake("oc-1")).toEqual([]);
  });
  test("a message the service does not have: Send now says UNKNOWN (the page sends it again), never TAKEN", async () => {
    hello(); ev("AgentConnected"); lv.pollOpened(ev("TurnStarted"));
    const r = await to("oc-1", "send-now", { nonce: "never-seen" });
    expect(r.status).toBe(409); expect((await r.json() as { code: string }).code).toBe("UNKNOWN");
    expect(op.ownerTakeCut("oc-1")).toBeNull();
  });
  test("a message the plugin took before a restart: Send now still says TAKEN, it is not sent twice", async () => {
    hello(); ev("AgentConnected"); await post("oc-1", { text: "idle one", nonce: "L-3" });
    expect(op.ownerTake("oc-1")).toHaveLength(1);
    restart(); hello(); lv.pollOpened(ev("TurnStarted"));
    const r = await to("oc-1", "send-now", { nonce: "L-3" });
    expect(r.status).toBe(409); expect((await r.json() as { code: string }).code).toBe("TAKEN");
  });
  test("held longer than the page-send list keeps an entry (30 min): still held, Send now still works", async () => {
    await busy();
    const old = Date.now() - 31 * 60_000; for (const [n, t] of [["L-1", "first"], ["L-2", "second"]] as const) { sent.drop("oc-1", n); sent.add("oc-1", t, n, old); }
    expect((await resetPending()).map((p) => [p.nonce, p.held])).toEqual([["L-1", true], ["L-2", true]]);
    const r = await to("oc-1", "send-now", { nonce: "L-1" });
    expect(r.status).toBe(200); expect(await r.json()).toMatchObject({ interrupted: true });
    expect(op.ownerTake("oc-1").map((i) => i.nonce)).toEqual(["L-1"]);
  });
  test("a long hold, then the turn ends: the transcript line still claims the send, so the page does not keep a ghost row", async () => {
    hello(); ev("AgentConnected"); lv.pollOpened(ev("TurnStarted")); await post("oc-1", { text: "held for a long turn", nonce: "L-1" });
    const old = Date.now() - 31 * 60_000; sent.drop("oc-1", "L-1"); sent.add("oc-1", "held for a long turn", "L-1", old);
    ev("TurnEnded"); expect(op.ownerTake("oc-1").map((i) => i.nonce)).toEqual(["L-1"]);
    expect(sent.claim("oc-1", "held for a long turn", Date.now())).toEqual({ nonce: "L-1" });
  });
  test("Send now refused (a plugin that cannot end a turn): the row stays held and the answer says why", async () => {
    op.setOwnerCapable("oc-1", true); ev("AgentConnected"); lv.pollOpened(ev("TurnStarted")); await post("oc-1", { text: "x", nonce: "L-1" });
    const r = await to("oc-1", "send-now", { nonce: "L-1" });
    expect(r.status).toBe(409); expect(await r.json()).toMatchObject({ code: "NO_ABORT", detail: oc.NO_ABORT });
    expect((await resetPending()).map((p) => [p.nonce, p.held])).toEqual([["L-1", true]]);
  });
  test("Send now with no turn to cut: the message goes in, nothing is cut", async () => {
    hello(); lv.pollOpened(ev("AgentConnected")); await post("oc-1", { text: "x", nonce: "L-1" });
    expect(await (await to("oc-1", "send-now", { nonce: "L-1" })).json()).toMatchObject({ interrupted: false });
    expect(op.ownerTakeCut("oc-1")).toBeNull(); expect(op.ownerTake("oc-1").map((i) => i.nonce)).toEqual(["L-1"]);
  });
  test("the director while it works: held, Send now cuts its turn and releases only that row", async () => {
    rt.createAgent({ name: "boss", by: "test", project: "/work/dir", director: true });
    await busy("boss");
    expect(op.ownerHeld("boss").map((i) => i.nonce)).toEqual(["L-1", "L-2"]);
    expect(await (await to("boss", "send-now", { nonce: "L-1" })).json()).toMatchObject({ interrupted: true });
    expect(op.ownerTakeCut("boss")).toBe("t1"); expect(op.ownerTake("boss").map((i) => i.nonce)).toEqual(["L-1"]);
  });
  test("agent gone while a row is held: Send now is 404 and the message stays queued for its return", async () => {
    await busy();
    ev("AgentGone");
    expect((await to("oc-1", "send-now", { nonce: "L-1" })).status).toBe(404);
    expect(op.ownerHas("oc-1")).toBe(true);
  });
});
