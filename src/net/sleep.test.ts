// Idle agents sleep (process stopped, session kept) and wake in the same conversation. Scratch AGENTNET_HOME, in-memory
// store, tmux is a stub: no real session is ever touched here.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Tmux } from "./windows";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sl-agentnet-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../core/db");
const { tracing } = await import("../core/http");
const { dir, ROOT } = await import("../core/config");
type Env = import("../core/http").Env;
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes"); // before the rest: windows.ts and routes.ts import each other, as at service start
const sleep = await import("./sleep");
const hold = await import("./restartHold");
const lv = await import("./liveness");
const checks = await import("./checks");
const { ownerPush, ownerReset } = await import("./ownerPlugin");
const { accountsDir } = await import("./accounts");
const { saveLaunch } = await import("./launchRecord");
const { inAgentd, leaveAgentd, useAgentd } = await import("../agentd/host");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); routes.agentnetRoutes(api); app.route("/api/v1", api);
const call = (token: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

const MIN = 60_000, LATER = () => Date.now() + 20 * MIN;
let ids: { id: string; token: string };
const connect = (id: string) => { store.emit({ agent: id, type: "AgentConnected", data: { session: "sid-1", pid: 500, model: "claude-sonnet-x" }, source: "mod" }); store.flush(); };
const emit = (type: string, data: Record<string, unknown> = {}) => { store.emit({ agent: ids.id, type, data, source: "hook" }); store.flush(); };
const snap = () => store.get(ids.id)!;
const why = () => sleep.neverSleeps("builder-one", 15 * MIN, LATER());

beforeEach(() => {
  useDatabase(new Database(":memory:")); store._reset(); hold._reset(); lv._reset(); ownerReset(); sleep._reset();
  routes.createAgent({ name: "root", job: "Director", by: "test" });
  ids = routes.createAgent({ name: "builder-one", job: "Builder", boss: "root", by: "root" });
  connect(ids.id);
});

describe("who may sleep", () => {
  test("a live spawned agent with nothing to do, idle past the timeout", () => {
    expect(why()).toBeNull();
  });
  test("not before the timeout", () => {
    expect(sleep.neverSleeps("builder-one", 15 * MIN, Date.now() + 14 * MIN)).toBe("not idle long enough");
  });
});

describe("who never sleeps", () => {
  test("the director, a protected, standing or never-restart row, a member, a terminal session", () => {
    expect(sleep.neverSleeps("root", MIN, LATER())).toBe("role");
    for (const [col, v] of [["protected", 1], ["standing", 1], ["scan", 1], ["restart", "never"], ["kind", "member"], ["origin", "terminal"]] as const) {
      const was = (db().query(`SELECT ${col} AS v FROM agents WHERE id = ?`).get(ids.id) as { v: string | number }).v;
      db().run(`UPDATE agents SET ${col} = ? WHERE id = ?`, [v, ids.id]);
      expect([col, why()]).toEqual([col, "role"]);
      db().run(`UPDATE agents SET ${col} = ? WHERE id = ?`, [was, ids.id]);
    }
  });
  test("a turn or a tool that runs", () => {
    emit("TurnStarted", { turn: "t1" });
    expect(why()).toBe("working");
    emit("ToolStarted", { tool: "Bash" });
    expect(why()).toBe("working");
  });
  test("a running background task, however old its last sign of life", () => {
    emit("BgUpdated", { id: "b1", kind: "shell", state: "running", label: "tests" });
    expect(sleep.neverSleeps("builder-one", 15 * MIN, Date.now() + 5 * 3600_000)).toBe("background task");
  });
  test("a session cron job: it would die with the process", () => {
    emit("ScheduleUpdated", { id: "c1", cron: "7 * * * *", prompt: "check" });
    expect(why()).toBe("background task");
  });
  test("waiting on the owner: a permission, a blocked report, a pending check, a held stop, an owner prompt", () => {
    emit("AwaitingInput");
    expect(why()).toBe("waiting on the owner");
    emit("TurnEnded"); emit("StatusReported", { blockedOn: "the owner's login" });
    expect(why()).toBe("waiting on the owner");
    emit("StatusReported", { doing: "idle" }); emit("TurnEnded");
    expect(why()).toBeNull();
    checks.createCheck({ agent: "builder-one", question: "Does it work?", by: "builder-one" });
    expect(why()).toBe("waiting on the owner");
    db().run("DELETE FROM checks");
    emit("OwnerHeld");
    expect(why()).toBe("waiting on the owner");
    emit("OwnerReleased");
    ownerPush("builder-one", { nonce: "n1", text: "hello", at: Date.now() });
    expect(why()).toBe("waiting on the owner");
  });
  test("an open job with open steps", () => {
    emit("PlanSet", { steps: ["build it"], by: "root" });
    expect(why()).toBe("open work");
  });
  test("unread mail", () => {
    routes.enqueueMessage(routes.PANEL, routes.byName("builder-one")!, "read me", "info", null);
    store.flush();
    expect(why()).toBe("unread messages");
  });
  test("an agent that asked to keep a process", () => {
    db().run("UPDATE agents SET keep_list = ? WHERE id = ?", [JSON.stringify([{ port: 4100, reason: "preview" }]), ids.id]);
    expect(why()).toBe("keeps a process");
  });
  test("one that has no hello yet, is gone, or is asleep already", () => {
    const other = routes.createAgent({ name: "starter", job: "Builder", boss: "root", by: "root" });
    expect(sleep.neverSleeps("starter", MIN, LATER())).toBe("not live");
    expect(other.id).toBeTruthy();
    emit("AgentSlept");
    expect(why()).toBe("asleep");
  });
});

describe("the setting", () => {
  test("15 minutes by default; config/sleep.json changes it; 0 turns it off", () => {
    expect(sleep.sleepIdleMs()).toBe(15 * MIN);
    mkdirSync(dir("config"), { recursive: true });
    const file = join(dir("config"), "sleep.json");
    writeFileSync(file, JSON.stringify({ idle_min: 0.5 }));
    expect(sleep.sleepIdleMs()).toBe(30_000);
    writeFileSync(file, JSON.stringify({ idle_min: 0 }));
    expect(sleep.sleepIdleMs()).toBe(0);
    writeFileSync(file, "{}");
  });
});

// ---------- sleep and wake, over a fake tmux ----------
function world(o: { dies?: boolean; hello?: boolean; paneDead?: boolean; transcript?: boolean } = {}) {
  const sessions = new Map<string, number>([["agentnet-builder-one", 500]]);
  const w = { calls: [] as string[][], starts: 0, script: "", sessions, alive: true, now: Date.now() };
  const tmux: Tmux = { run: (args) => {
    if (args[0] === "list-panes") return { code: 0, out: [...sessions].map(([n, p], i) => `${n} %${i} ${p}`).join("\n") };
    if (args[0] === "has-session") return { code: sessions.has(args[2]!.replace(/^=/, "")) ? 0 : 1, out: "" };
    w.calls.push(args);
    const s = (args[args.indexOf("-t") + 1] ?? "").replace(/^=|:$/g, "");
    if (args[0] === "kill-session") { sessions.delete(s); if (o.dies !== false) w.alive = false; return { code: 0, out: "" }; }
    if (args[0] === "new-session") {
      w.starts++; sessions.set(args[args.indexOf("-s") + 1]!, 900);
      const file = /sh '([^']+)'$/.exec(args[args.indexOf("-c", args.indexOf("sh")) + 1] ?? "")?.[1];
      if (file && existsSync(file)) w.script = readFileSync(file, "utf8");
      return { code: 0, out: "" };
    }
    if (args[0] === "display-message") return { code: 0, out: o.paneDead ? "1 1\n" : "0 \n" };
    return { code: 0, out: "" };
  } };
  const deps = {
    tmux, ppid: () => null, alive: () => w.alive, force: () => {}, now: () => w.now,
    proc: () => ({ argv: ["claude", "--model", "sonnet", "-n", "builder-one", "You are builder-one. Start the job now."], env: { AGENTNET_AGENT: "builder-one", AGENTNET_TOKEN_FILE: "/h/token", MY_API_KEY: "s3cr3t-value" } }),
    cwd: () => "/work/project", transcript: () => o.transcript !== false,
    sleep: async (ms: number) => {
      w.now += ms;
      if (o.hello !== false && w.starts && !o.paneDead) await call(ids.token, "POST", "/hello", { session: "sid-1", pid: 900, model: "claude-sonnet-x" });
    },
  };
  return { w, deps };
}
const send = (text = "wake up") => { const r = routes.enqueueMessage(routes.PANEL, routes.byName("builder-one")!, text, "info", null); store.flush(); return r; };

describe("sleep", () => {
  test("stops the process, keeps the agent live and its session, and reads asleep", async () => {
    const { w, deps } = world();
    const r = await sleep.sleepAgent("builder-one", deps);
    expect(r).toEqual({ ok: true });
    expect(w.calls.filter((c) => c[0] === "kill-session")).toEqual([["kill-session", "-t", "=agentnet-builder-one"]]);
    expect(w.starts).toBe(0);
    expect(snap().life).toBe("live");
    expect(snap().asleepAt).toBeGreaterThan(0);
    expect(snap().session).toBe("sid-1");
    expect(snap().pid).toBeNull();
    expect(routes.agentRow(snap()).state).toBe("asleep");
    expect(hold.isHeld(ids.id)).toBe(false);
  });
  test("the sweep leaves a sleeping agent alone, and its late goodbye too", async () => {
    const { w, deps } = world();
    await sleep.sleepAgent("builder-one", deps);
    await call(ids.token, "POST", "/bye", { reason: "exit" });
    lv.sweep(Date.now() + 5 * MIN, () => false, { run: () => ({ code: 0, out: "" }) });
    store.flush();
    expect(snap().life).toBe("live");
    expect(snap().asleepAt).toBeGreaterThan(0);
    expect(w.starts).toBe(0);
  });
  test("a sleeping agent that is switched to standing wakes on the next tick", async () => {
    const { deps } = world();
    await sleep.sleepAgent("builder-one", deps);
    db().run("UPDATE agents SET standing = 1 WHERE id = ?", [ids.id]);
    sleep.tick();
    store.flush();
    expect(snap().asleepAt ?? null).toBeNull();
    await sleep.settled();
  });
  test("a process that does not stop is not called asleep", async () => {
    const { deps } = world({ dies: false });
    const r = await sleep.sleepAgent("builder-one", deps);
    expect(r.ok).toBe(false);
    expect(snap().asleepAt ?? null).toBeNull();
  });
  test("without a saved conversation nothing is stopped", async () => {
    const { w, deps } = world({ transcript: false });
    expect((await sleep.sleepAgent("builder-one", deps)).ok).toBe(false);
    expect(w.calls.some((c) => c[0] === "kill-session")).toBe(false);
  });
  test("the launch record keeps no secret", async () => {
    const { deps } = world();
    await sleep.sleepAgent("builder-one", deps);
    const row = db().query("SELECT * FROM agent_launch WHERE agent_id = ?").get(ids.id);
    expect(JSON.stringify(row)).not.toContain("s3cr3t-value");
    expect(JSON.stringify(row)).toContain("sid-1");
  });
  test("a message that lands while it stops wakes it at once", async () => {
    const { w, deps } = world();
    sleep.useDeps(deps);
    const slow = { ...deps, alive: () => { if (!w.alive && !w.starts) send(); return w.alive; } };
    await sleep.sleepAgent("builder-one", slow);
    await sleep.settled();
    expect(w.starts).toBe(1);
  });
});

describe("wake", () => {
  const asleep = async (o: Parameters<typeof world>[0] = {}) => {
    const x = world(o);
    await sleep.sleepAgent("builder-one", x.deps);
    sleep.useDeps(x.deps);
    return x;
  };
  test("a message resumes the SAME session and is then handed to the agent", async () => {
    const { w } = await asleep();
    const sent = send("the build is red");
    expect(sent.state).toBe("queued");
    await sleep.settled();
    expect(w.starts).toBe(1);
    expect(w.script).toContain("'--resume' 'sid-1'");
    expect(w.script).toContain("MY_API_KEY"); // the same environment as before, from memory
    expect(w.script).not.toContain("Start the job now");
    expect(snap().asleepAt ?? null).toBeNull();
    expect(snap().pid).toBe(900);
    const poll = await (await call(ids.token, "GET", "/poll?wait=0")).json() as { messages: { id: number }[] };
    expect(poll.messages.map((m) => m.id)).toEqual([sent.id!]);
  });
  test("the owner's chat words wake it", async () => {
    const { w } = await asleep();
    ownerPush("builder-one", { nonce: "n2", text: "are you there?", at: Date.now() });
    await sleep.settled();
    expect(w.starts).toBe(1);
  });
  test("two messages start one process", async () => {
    const { w } = await asleep();
    send("one"); send("two");
    await sleep.settled();
    expect(w.starts).toBe(1);
  });
  test("nothing to read: it stays asleep", async () => {
    const { w } = await asleep();
    routes.wakeByName("builder-one"); // a poll waker with no mail behind it
    await sleep.settled();
    expect(w.starts).toBe(0);
  });
  test("after a service restart it wakes from the launch record", async () => {
    const { w } = await asleep();
    sleep._reset(); sleep.useDeps(world().deps); // memory is gone
    const y = world(); y.w.alive = false; y.w.sessions.clear(); sleep.useDeps(y.deps);
    db().run("INSERT INTO messages (from_agent, to_agent, body, kind, created_at, state) VALUES ('@panel', ?, 'hi', 'info', ?, 'queued')", [ids.id, Date.now()]);
    sleep.tick(Date.now());
    await sleep.settled();
    expect(y.w.starts).toBe(1);
    expect(y.w.script).toContain("'--resume' 'sid-1'");
    expect(w.starts).toBe(0);
  });
  test("after a service restart: the agent's PATH, its account's token read from the file, none of the service's own settings", async () => {
    db().run("UPDATE agents SET account = 'sleeptest' WHERE id = ?", [ids.id]);
    const acc = join(accountsDir(), "sleeptest");
    mkdirSync(acc, { recursive: true }); writeFileSync(join(acc, "oauth-token"), "tok-from-file\n");
    const x = world();
    const proc = () => ({ argv: ["claude", "-n", "builder-one"], env: { PATH: "/guard/bin:/usr/bin", CLAUDE_CONFIG_DIR: "/h/cfg", CLAUDE_CODE_OAUTH_TOKEN: "tok-from-file" } });
    await sleep.sleepAgent("builder-one", { ...x.deps, proc });
    sleep._reset();
    const y = world(); y.w.sessions.clear(); sleep.useDeps(y.deps);
    process.env.AGENTNET_SLEEP_PROBE = "service-only"; process.env.SLEEP_PROBE_KEY = "service-secret";
    send(); await sleep.settled();
    delete process.env.AGENTNET_SLEEP_PROBE; delete process.env.SLEEP_PROBE_KEY; rmSync(acc, { recursive: true });
    expect(y.w.script).toContain("PATH='/guard/bin:/usr/bin'");
    expect(y.w.script).toContain("CLAUDE_CODE_OAUTH_TOKEN='tok-from-file'");
    expect(y.w.script).not.toContain("service-only");
    expect(y.w.script).not.toContain("service-secret");
  });
  test("after a service restart it still has its agentnet home and command", async () => {
    await sleep.sleepAgent("builder-one", world().deps);
    sleep._reset();
    const y = world(); y.w.sessions.clear(); sleep.useDeps(y.deps);
    send(); await sleep.settled();
    expect(y.w.script).toContain(`AGENTNET_HOME='${ROOT}'`);
    expect(y.w.script).toMatch(/AGENTNET_BIN='[^']*\/bin\/agentnet'/);
  });
  test("a start that dies is a lost agent: its mail waits for a respawn", async () => {
    await asleep({ paneDead: true });
    const sent = send();
    await sleep.settled();
    expect(snap().life).toBe("gone");
    expect(snap().asleepAt ?? null).toBeNull();
    expect((db().query("SELECT state FROM messages WHERE id = ?").get(sent.id!) as { state: string }).state).toBe("held");
  });
});

describe("closing a sleeper", () => {
  test("a despawned sleeping agent is gone, not asleep, and nothing starts it", async () => {
    const x = world(); sleep.useDeps(x.deps);
    await sleep.sleepAgent("builder-one", x.deps);
    routes.retireAgent(routes.byName("builder-one")!, "despawn");
    store.flush(); await sleep.settled();
    expect(snap().life).toBe("gone");
    expect(snap().asleepAt ?? null).toBeNull();
    expect(x.w.starts).toBe(0);
  });
});

describe("the tick", () => {
  test("puts an eligible agent to sleep, and leaves a busy one", async () => {
    const x = world(); sleep.useDeps(x.deps);
    emit("TurnStarted", { turn: "t1" });
    sleep.tick(LATER()); await sleep.settled();
    expect(x.w.calls.some((c) => c[0] === "kill-session")).toBe(false);
    emit("TurnEnded");
    sleep.tick(LATER()); await sleep.settled();
    expect(snap().asleepAt).toBeGreaterThan(0);
  });
});

describe("Restart and Reload on a sleeper", () => {
  for (const [action, status] of [["restart", 202], ["reload", 200]] as const) {
    test(`${action} wakes it in the same conversation instead of 409`, async () => {
      const x = world();
      await sleep.sleepAgent("builder-one", x.deps);
      sleep.useDeps(x.deps);
      const controls = await import("./controls");
      const panel = new Hono<Env>(); panel.use("*", tracing); controls.agentRestartRoutes(panel, x.deps);
      const r = await panel.request(`/agentnet/agents/builder-one/${action}`, { method: "POST" });
      expect(r.status).toBe(status);
      expect(await r.json()).toMatchObject({ agent: "builder-one", session: "agentnet-builder-one" });
      await sleep.settled();
      expect(x.w.starts).toBe(1);
      expect(x.w.script).toContain("'--resume' 'sid-1'");
      expect(snap().asleepAt ?? null).toBeNull();
    });
  }
  // AGENT-1176: the owner stopped it, then pressed Restart after a sign-in: the button starts it, as Start does
  const panelOf = async (deps: Parameters<typeof sleep.useDeps>[0]) => { const p = new Hono<Env>(); p.use("*", tracing); (await import("./controls")).agentRestartRoutes(p, deps); return p; };
  const desired = () => (db().query("SELECT desired FROM agents WHERE id = ?").get(ids.id) as { desired: string }).desired;
  test("restart of a stopped agent starts it in its conversation, and it then wants to run", async () => {
    const x = world(); sleep.useDeps(x.deps);
    expect(await sleep.stopAgent("builder-one")).toEqual({ ok: true });
    expect(desired()).toBe("stopped");
    const r = await (await panelOf(x.deps)).request("/agentnet/agents/builder-one/restart", { method: "POST", body: JSON.stringify({ force: true }) });
    expect(r.status).toBe(202);
    expect(await r.json()).toMatchObject({ agent: "builder-one", session: "agentnet-builder-one" });
    await sleep.settled();
    expect(x.w.starts).toBe(1);
    expect(x.w.script).toContain("'--resume' 'sid-1'");
    expect(desired()).toBe("running");
    expect(snap().asleepAt ?? null).toBeNull();
  });
  test("restart of a stopped agent keeps the real refusals: no conversation", async () => {
    const x = world(); sleep.useDeps(x.deps);
    await sleep.stopAgent("builder-one");
    sleep.useDeps({ ...x.deps, transcript: () => false });
    const r = await (await panelOf(x.deps)).request("/agentnet/agents/builder-one/restart", { method: "POST" });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ code: "no-conversation" });
    expect(x.w.starts).toBe(0);
    expect(desired()).toBe("stopped");
  });
  test("a move of the terminal host does not start a stopped agent", async () => {
    const x = world(); sleep.useDeps(x.deps);
    await sleep.stopAgent("builder-one");
    const r = await (await panelOf(x.deps)).request("/agentnet/agents/builder-one/restart", { method: "POST", body: JSON.stringify({ host: "tmux" }) });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ asleep: true });
    await sleep.settled();
    expect(x.w.starts).toBe(0);
    expect(desired()).toBe("stopped");
  });
});

// ---------- the terminal host (src/agentd) ended, and the agent's process with it ----------
describe("agentd ended: the agent is asleep, not lost", () => {
  const S = "agentnet-builder-one", none: Tmux = { run: () => ({ code: 0, out: "" }) };
  const launch = () => saveLaunch({ agent_id: ids.id, argv: ["claude", "-n", "builder-one"], cwd: "/work/project", tmux_session: S });
  const lose = (tmux = none, at = Date.now() + 5000) => { lv.sweep(at, () => false, tmux); store.flush(); };
  const ready = () => { const x = world(); x.w.sessions.clear(); x.w.alive = false; sleep.useDeps(x.deps); launch(); return x; };
  beforeEach(() => useAgentd(S));
  afterEach(() => leaveAgentd(S));

  test("with nothing to do it stays asleep, and a message resumes the same conversation", async () => {
    const { w } = ready(); lose(); await sleep.settled();
    expect(snap().life).toBe("live"); expect(snap().asleepAt).toBeGreaterThan(0); expect(w.starts).toBe(0);
    send(); await sleep.settled();
    expect(w.starts).toBe(1); expect(w.script).toContain("'--resume' 'sid-1'");
  });
  test("in the middle of work it goes on at once, told to carry on, with the tmux guard first on its PATH", async () => {
    const { w } = ready(); emit("TurnStarted", { turn: "t1" }); lose(); await sleep.settled();
    expect(w.starts).toBe(1); expect(w.script).toContain("restarted your session"); expect(w.script).toMatch(/PATH='[^':]*\/scripts\/shims:/);
    expect(snap().asleepAt ?? null).toBeNull(); expect(snap().life).toBe("live");
  });
  test("an agent in tmux wakes as before: with no saved PATH it gets the PATH of the service", async () => {
    for (const saved of [null, ""]) {
      const { w } = ready(); leaveAgentd(S); db().run("CREATE TABLE IF NOT EXISTS agent_sleep (agent_id TEXT PRIMARY KEY, path TEXT NOT NULL)");
      if (saved !== null) db().run("INSERT OR REPLACE INTO agent_sleep (agent_id, path) VALUES (?, ?)", [ids.id, saved]);
      emit("AgentSlept"); send(); await sleep.settled(); expect(w.starts).toBe(1); expect(w.script).toContain(`PATH='${process.env.PATH}'`);
    }
  });
  test("a message it was handed and never opened comes again", async () => {
    ready(); const m = send(); db().run("UPDATE messages SET state = 'delivered' WHERE id = ?", [m.id!]);
    lose(); await sleep.settled();
    expect((await (await call(ids.token, "GET", "/poll?wait=0")).json() as { messages: { id: number }[] }).messages.map((x) => x.id)).toEqual([m.id!]);
  });
  test("its goodbye on the way out does not close it", async () => {
    ready(); await call(ids.token, "POST", "/bye", { reason: "exit" }); await sleep.settled();
    expect(snap().life).toBe("live"); expect(snap().asleepAt).toBeGreaterThan(0);
  });
  test("three times in ten minutes, then it waits for a message", async () => {
    const { w } = ready();
    for (let i = 0; i < 5; i++) { emit("TurnStarted", { turn: `t${i}` }); lose(); await sleep.settled(); }
    expect(w.starts).toBe(3); expect(snap().asleepAt).toBeGreaterThan(0);
  });
  test("not a host loss: the session is there, the process lives, agentd does not answer, or the agent is in tmux", () => {
    ready();
    lv.sweep(Date.now() + 5000, () => true, none); store.flush(); expect(snap().asleepAt ?? null).toBeNull();
    lv.sweep(Date.now() + 5000, () => true, { run: () => ({ code: 127, out: "" }) }); store.flush(); expect(snap().asleepAt ?? null).toBeNull();
    leaveAgentd(S); lose(); expect(snap().life).toBe("gone"); expect(snap().goneReason).toBe("killed");
  });
  test("its own exit inside a running agentd is an exit", () => { ready(); lose({ run: () => ({ code: 0, out: `${S}\n` }) }); expect(snap().life).toBe("gone"); });
  test("no conversation to resume, or a row that is never restarted: gone, as in tmux", () => {
    lose(); expect(snap().life).toBe("gone");
    ids = routes.createAgent({ name: "builder-one", job: "Builder", boss: "root", by: "root" }); connect(ids.id); launch();
    db().run("UPDATE agents SET restart = 'never' WHERE id = ?", [ids.id]); lose(); expect(snap().life).toBe("gone");
  });
  test("once the agent is closed, its session name belongs to tmux again", async () => {
    const { startSessionReaper } = await import("./windows"), sweepEnv = process.env.AGENTNET_SWEEP; delete process.env.AGENTNET_SWEEP;
    const stop = startSessionReaper(none, 20); if (sweepEnv !== undefined) process.env.AGENTNET_SWEEP = sweepEnv;
    await Bun.sleep(30); routes.retireAgent(routes.byName("builder-one")!, "despawn", Date.now(), () => {}); store.flush(); await Bun.sleep(60);
    expect(inAgentd(S)).toBe(false); (stop as (() => void) | undefined)?.();
  });
});
