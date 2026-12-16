// An agent that stays: stop keeps it, start brings it back in the same conversation, and a standing one comes back by itself when its
// process dies. Scratch AGENTNET_HOME, in-memory store, a stub terminal: no real session is touched.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Tmux } from "./windows";
import { setTerminal } from "../runtime/terminal";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "keep-agentnet-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes");
const sleep = await import("./sleep");
const hold = await import("./restartHold");
const lv = await import("./liveness");
const { saveLaunch } = await import("./launchRecord");
const controls = await import("./controls"), imp = await import("./agent-import"), { isPanelWrite, toLegacy } = await import("./mount");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); routes.agentnetRoutes(api); app.route("/api/v1", api);
const N = "bot-one", S = `agentnet-${N}`, top = mkdtempSync(join(tmpdir(), "keep-")); afterAll(() => rmSync(top, { recursive: true, force: true }));
let ids: { id: string; token: string };
const bye = (reason: string) => app.request("/api/v1/agentnet/bye", { method: "POST", headers: { authorization: `Bearer ${ids.token}`, "content-type": "application/json" }, body: JSON.stringify({ reason }) });
const snap = () => store.get(ids.id)!, none: Tmux = { run: () => ({ code: 0, out: `${S}\n` }) };
const emit = (type: string, data: Record<string, unknown> = {}) => { store.emit({ agent: ids.id, type, data, source: "hook" }); store.flush(); };
const mail = () => (db().query("SELECT body FROM messages WHERE to_agent LIKE 'root#%'").all() as { body: string }[]).map((m) => m.body);
let n = 0;
const folder = () => { const d = mkdtempSync(join(top, `s${n++}-`)); writeFileSync(join(d, ".env"), `STUB_BOT_TOKEN=t${n}\n`); return d; };

/** A terminal where the agent runs with pid 500; every new start gets the next pid and says hello. */
function world(o: { dead?: () => boolean; transcript?: boolean; screen?: () => string } = {}) {
  const w = { calls: [] as string[][], scripts: [] as string[], session: true, pid: 500, alive: true, now: Date.now() };
  const tmux: Tmux = { run: (args) => {
    if (args[0] === "list-panes") return { code: 0, out: w.session ? `${S} %1 ${w.pid}` : "" };
    if (args[0] === "has-session") return { code: w.session ? 0 : 1, out: "" };
    w.calls.push(args);
    if (args[0] === "kill-session") { w.session = false; w.alive = false; }
    if (args[0] === "new-session") {
      if (w.session) return { code: 1, out: "duplicate session" };
      const file = /sh '([^']+)'$/.exec(args[args.indexOf("-c", args.indexOf("sh")) + 1] ?? "")?.[1];
      w.scripts.push(file && existsSync(file) ? readFileSync(file, "utf8") : ""); w.session = true; w.pid++; w.alive = true;
    }
    if (args[0] === "display-message") return { code: 0, out: o.dead?.() ? "1 1\n" : "0 \n" };
    if (args[0] === "capture-pane") return { code: 0, out: o.screen?.() ?? "" };
    return { code: 0, out: "" };
  } };
  const deps = {
    tmux, ppid: () => 88, alive: () => w.alive, force: () => {}, now: () => w.now, cwd: () => "/work/bot", transcript: () => o.transcript !== false,
    proc: () => ({ argv: ["claude", "--model", "sonnet", "-n", N], env: { AGENTNET_AGENT: N } }),
    sleep: async (ms: number) => {
      w.now += ms;
      if (w.scripts.length && w.session && !o.dead?.() && snap().pid !== w.pid) emit("AgentConnected", { session: /'--resume' '([^']+)'/.exec(w.scripts.at(-1)!)?.[1] ?? `new-${w.pid}`, pid: w.pid }), hold.releaseHold(ids.id);
    },
  };
  sleep.useDeps(deps); setTerminal({ tmux, sleep: deps.sleep });
  return Object.assign(w, { deps });
}
const launch = (argv = ["claude", "--model", "sonnet", "-n", N]) => saveLaunch({ agent_id: ids.id, argv, cwd: "/work/bot", env: { AGENTNET_AGENT: N }, first_prompt: "[agentnet:boot] Say ready.", tmux_session: S });
/** The process dies under a terminal that stays, and the next sweep sees it. */
const crash = async (w: ReturnType<typeof world>, at = Date.now() + 2000) => { w.alive = false; lv.sweep(at, () => false, none); store.flush(); await sleep.settled(); };
const make = (o: { standing?: boolean; channel?: import("./channels").Channel } = {}) => {
  ids = routes.createAgent({ name: N, boss: "root", by: "root", standing: o.standing ?? true, channel: o.channel });
  emit("AgentConnected", { session: "sid-1", pid: 500, model: "sonnet" }); launch();
};
beforeEach(() => {
  useDatabase(new Database(":memory:")); store._reset(); hold._reset(); lv._reset(); sleep._reset();
  routes.createAgent({ name: "root", job: "Director", by: "test" }); make();
});

describe("stop", () => {
  test("ends the process, keeps the agent, and nothing but start wakes it", async () => {
    const w = world(); expect(await sleep.stopAgent(N)).toEqual({ ok: true });
    expect(w.session).toBe(false); expect(snap().life).toBe("live"); expect(snap().asleepAt).toBeGreaterThan(0);
    expect(routes.agentRow(snap()).state).toBe("stopped");
    routes.enqueueMessage(routes.PANEL, routes.byName(N)!, "hello", "info", null); store.flush();
    for (let i = 0; i < 3; i++) { sleep.tick(); await sleep.settled(); }
    expect(sleep.wakeAgent(N)).toBeNull(); expect(w.scripts).toEqual([]);
  });
  test("one that sleeps already, or whose process died, is stopped too", async () => {
    const w = world(); w.alive = false; expect(await sleep.stopAgent(N)).toEqual({ ok: true });
    await crash(w); expect(w.scripts).toEqual([]); expect(snap().life).toBe("live"); expect(snap().asleepAt).toBeGreaterThan(0);
  });
  test("a running turn is not cut without force", async () => {
    const w = world(); emit("TurnStarted", { turn: "t1" });
    expect(await sleep.stopAgent(N)).toMatchObject({ ok: false, code: "working" }); expect(w.session).toBe(true);
    expect((db().query("SELECT desired FROM agents WHERE id = ?").get(ids.id) as { desired: string }).desired).toBe("running");
    expect(await sleep.stopAgent(N, { force: true })).toEqual({ ok: true }); expect(w.session).toBe(false);
  });
});
describe("start", () => {
  test("goes on in the same conversation", async () => {
    const w = world(); await sleep.stopAgent(N);
    expect(await sleep.startAgent(N)).toMatchObject({ ok: true }); await sleep.settled();
    expect(w.scripts).toHaveLength(1); expect(w.scripts[0]).toContain("'--resume' 'sid-1'"); expect(snap().asleepAt ?? null).toBeNull(); expect(snap().pid).toBe(501);
  });
  test("--fresh begins a new conversation with the first prompt of the spawn, also from a running agent", async () => {
    const w = world(); expect(await sleep.startAgent(N, { fresh: true })).toMatchObject({ ok: true }); await sleep.settled();
    expect(w.scripts).toHaveLength(1); expect(w.scripts[0]).not.toContain("--resume"); expect(w.scripts[0]).toContain("[agentnet:boot] Say ready."); expect(snap().session).toBe("new-501");
  });
  test("--fresh gives the new conversation the mail that was never opened, and not the answered one", async () => {
    world(); const send = (body: string) => routes.enqueueMessage(routes.PANEL, routes.byName(N)!, body, "info", null).id!;
    const post = async (path: string, body: unknown) => await (await app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${ids.token}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json() as { messages: { id: number }[] };
    const answered = send("answered"), unopened = send("never opened"); await post("/ack", { ids: [answered, unopened] });
    await post("/send", { to: "root", body: "pong", kind: "answer", reply_to: answered });
    store.emit({ agent: ids.id, type: "TurnEnded", data: {}, source: "mod", ts: Date.now() + 1000 }); store.flush();
    expect(await sleep.startAgent(N, { fresh: true })).toMatchObject({ ok: true }); await sleep.settled();
    expect((await post("/inbox", {})).messages.map((m) => m.id)).toEqual([unopened]);
  });
  test("a job agent whose process died is gone; start brings back its conversation", async () => {
    routes.retireAgent(routes.byName(N)!, "despawn", Date.now(), () => {}); make({ standing: false });
    const w = world(); await crash(w); expect(snap().life).toBe("gone"); expect(w.scripts).toEqual([]);
    expect(await sleep.startAgent(N)).toMatchObject({ ok: true }); await sleep.settled();
    expect(w.scripts[0]).toContain("'--resume' 'sid-1'"); expect(snap().life).toBe("live");
  });
  test("refused: it runs, no such agent, no launch record, its conversation is gone", async () => {
    world(); expect(await sleep.startAgent(N)).toMatchObject({ ok: false, code: "running" });
    expect(await sleep.startAgent("nobody-1")).toMatchObject({ ok: false, code: "not-found" });
    world(); await sleep.stopAgent(N); world({ transcript: false });
    const r = await sleep.startAgent(N); expect(r).toMatchObject({ ok: false, code: "no-conversation" }); expect(JSON.stringify(r)).toContain("--fresh");
    db().run("DELETE FROM agent_launch"); expect(await sleep.startAgent(N, { fresh: true })).toMatchObject({ ok: false });
  });
});
describe("a standing agent whose process dies", () => {
  test("comes back in the same conversation, and the old terminal is closed first", async () => {
    const w = world(); await crash(w);
    expect(w.scripts).toHaveLength(1); expect(w.scripts[0]).toContain("'--resume' 'sid-1'"); expect(snap().life).toBe("live"); expect(snap().pid).toBe(501);
  });
  test("three times in ten minutes, then one message to its boss and a wait; later it tries again", async () => {
    const w = world();
    for (let i = 0; i < 6; i++) { await crash(w); for (let k = 0; k < 3; k++) { sleep.tick(); await sleep.settled(); } }
    expect(w.scripts).toHaveLength(3); expect(snap().asleepAt).toBeGreaterThan(0); expect(snap().life).toBe("live");
    expect(mail().filter((m) => m.includes(N))).toHaveLength(1);
    sleep.tick(Date.now() + 11 * 60_000); await sleep.settled(); expect(w.scripts).toHaveLength(4);
  });
  test("a start that dies at once counts too, and the agent is not lost", async () => {
    const w = world({ dead: () => w.scripts.length > 0 }); await crash(w);
    for (let k = 0; k < 6; k++) { sleep.tick(); await sleep.settled(); }
    expect(w.scripts).toHaveLength(3); expect(snap().life).toBe("live"); expect(mail()).toHaveLength(1);
  });
  test("its conversation file is missing: a new conversation, and its boss hears it", async () => {
    const w = world({ transcript: false }); await crash(w);
    expect(w.scripts).toHaveLength(1); expect(w.scripts[0]).not.toContain("--resume"); expect(w.scripts[0]).toContain("Say ready."); expect(mail().join()).toContain("new conversation");
  });
  test("Claude Code does not find the conversation: the same", async () => {
    let w: ReturnType<typeof world>; w = world({ dead: () => w.scripts.length === 1, screen: () => "No conversation found with session ID: sid-1" }); await crash(w);
    expect(w.scripts).toHaveLength(2); expect(w.scripts[1]).not.toContain("--resume"); expect(mail()).toHaveLength(1); expect(snap().pid).toBe(502);
  });
  test("a signal is no goodbye; a person who quits it is", async () => {
    const w = world(); await bye("other"); expect(snap().life).toBe("live"); await crash(w); expect(w.scripts).toHaveLength(1);
    await bye("prompt_input_exit"); expect(snap().life).toBe("gone");
  });
});
describe("an agent with a channel", () => {
  const channel = (extra = {}, spec = "server:stub") => { routes.retireAgent(routes.byName(N)!, "despawn", Date.now(), () => {}); const state = folder(); make({ channel: { spec, state, ...extra } }); return state; };
  test("start is refused while another process has the channel, and works when it is free", async () => {
    const state = channel(), w = world(); await sleep.stopAgent(N); writeFileSync(join(state, "run.pid"), `${process.pid}\n`);
    expect(await sleep.startAgent(N)).toMatchObject({ ok: false, detail: expect.stringContaining("run.pid") }); expect(w.scripts).toEqual([]);
    rmSync(join(state, "run.pid")); expect(await sleep.startAgent(N)).toMatchObject({ ok: true }); await sleep.settled(); expect(w.scripts).toHaveLength(1);
  });
  test("a return after a crash waits for the old poller to end", async () => {
    const state = channel(), w = world(), f = join(state, "bot.pid"); writeFileSync(f, `${process.pid}\n`);
    let left = 3; const was = w.deps.sleep; sleep.useDeps({ ...w.deps, sleep: async (ms) => { if (--left === 0) rmSync(f); return was(ms); } });
    await crash(w); expect(left).toBeLessThan(0); expect(w.scripts).toHaveLength(1);
  });
  test("every start reads its env file again, and never takes a token or a state folder from it", async () => {
    const env = join(top, "bot.env"); writeFileSync(env, "export A_KEY='one two'\nSTUB_BOT_TOKEN=other-bot\nSTUB_STATE_DIR=/other\nAGENTNET_AGENT=other\n");
    channel({ env_file: env }); const w = world(); await crash(w);
    expect(w.scripts[0]).toContain("A_KEY='one two'"); expect(w.scripts[0]).not.toContain("other"); expect(w.scripts[0]).toContain(`AGENTNET_AGENT='${N}'`);
    writeFileSync(env, "A_KEY=three\n"); await crash(w); expect(w.scripts[1]).toContain("A_KEY='three'");
  });
  test("the development question of Claude Code is answered at each start", async () => {
    channel(); launch(["claude", "--dangerously-load-development-channels", "server:stub", "-n", N]);
    const w = world({ screen: () => "  WARNING: Loading development channels\n  Channels: server:stub\n  ❯ 1. I am using this for local development\n    2. Exit\n  Enter to confirm · Esc to cancel" });
    let waits = 0; sleep.useDeps({ ...w.deps, sleep: async (ms) => { if (w.scripts.length && ++waits < 3) return; if (waits === 3) sleep.tick(); return w.deps.sleep(ms); } });
    await crash(w); expect(w.scripts[0]).toContain("'--dangerously-load-development-channels' 'server:stub'");
    expect(w.calls.filter((c) => c[0] === "send-keys")).toEqual([["send-keys", "-t", `=${S}:`, "Enter"]]);
  });
});

describe("the route and the start of the service", () => {
  const post = (name: string, body: unknown) => { const a = new Hono<Env>(); a.use("*", tracing); controls.agentRestartRoutes(a); return a.request(`/agentnet/agents/${name}/desired`, { method: "POST", body: JSON.stringify(body) }); };
  test("POST desired stops and starts; a refusal says why; it is a panel write", async () => {
    const w = world(); const r = await post(N, { state: "stopped" }); expect(r.status).toBe(200); expect(await r.json()).toEqual({ agent: N, state: "stopped" }); expect(w.session).toBe(false);
    expect((await post(N, { state: "running" })).status).toBe(202); await sleep.settled(); expect(w.scripts).toHaveLength(1);
    const no = await post(N, { state: "running" }); expect(no.status).toBe(409); expect(await no.json()).toMatchObject({ code: "running" });
    expect((await post(N, { state: "running", fresh: true })).status).toBe(202); await sleep.settled(); expect(w.scripts[1]).not.toContain("--resume");
    expect((await post(N, { state: "asleep" })).status).toBe(422); expect((await post("nobody-1", { state: "stopped" })).status).toBe(404); expect((await post("root", { state: "stopped" })).status).toBe(403);
    expect(isPanelWrite("POST", `/api/v1/agentnet/agents/${N}/desired`)).toBe(true); expect(toLegacy(`/v1/panel/agents/${N}/desired`)).toBe(`/api/v1/agentnet/agents/${N}/desired`);
  });
  test("AGENT-1273r3: Retry (POST restart) on a failed start starts the agent again; it does not answer 404", async () => {
    const w = world(); w.alive = w.session = false; emit("AgentFailed", { reason: "no hello" }); expect(snap().life).toBe("failed");
    const a = new Hono<Env>(); a.use("*", tracing); controls.agentRestartRoutes(a);
    const r = await a.request(`/agentnet/agents/${N}/restart`, { method: "POST", body: JSON.stringify({ force: true }) });
    expect(r.status).toBe(202); await sleep.settled(); expect(w.scripts).toHaveLength(1);
  });
  test("after a start of the machine a standing agent goes on in its conversation; one that was stopped does not start", async () => {
    const real = { ...imp.importSeams }, spawned: string[] = []; Object.assign(imp.importSeams, { hasSession: () => false, spawn: async (d: { name: string }) => { spawned.push(d.name); return { ok: true }; } });
    try {
      const w = world(); w.alive = w.session = false; expect(await imp.restartStanding()).toEqual([N]); await sleep.settled();
      expect(spawned).toEqual([]); expect(w.scripts).toHaveLength(1); expect(w.scripts[0]).toContain("'--resume' 'sid-1'");
      await sleep.stopAgent(N); expect(await imp.restartStanding()).toEqual([]); await sleep.settled(); expect(w.scripts).toHaveLength(1);
    } finally { Object.assign(imp.importSeams, real); }
  });
});
