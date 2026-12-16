// Per agent: Reload plugins (typed into its pane) and Restart (same command, same conversation). Scratch AGENTNET_HOME,
// in-memory store, tmux is a stub: no real session is ever touched here.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Tmux } from "./windows";
import { withChatOrigin } from "./chatOrigin";
import { inputReady } from "../runtime/claude";
import { setTerminal } from "../runtime/terminal";
afterAll(() => setTerminal(null));

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "ar-agentnet-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const { ROOT } = await import("../core/config");
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes"); // before the rest: windows.ts and routes.ts import each other, as at service start
const ar = await import("./agentRestart");
const cs = await import("../runtime/claudeStart");
const resume = (argv: string[], s: string | null, m: string | null, p = ar.RESUME_PROMPT, e: string | null = null) => cs.resumeArgv(argv, s, m, p, e);
const hold = await import("./restartHold");
const lv = await import("./liveness");
const controls = await import("./controls");
const { inAgentd, leaveAgentd, useAgentd } = await import("../agentd/host");
const { ownerPush, ownerReset } = await import("./ownerPlugin");

const RULE = "─".repeat(40), dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
/** A pane as `capture-pane -e` shows it: the input box is the ❯ line between two rules (a no-break space follows the mark). */
const pane = (input: string) => [`⏺ done`, `\x1b[38;5;244m${RULE}\x1b[39m`, input, `\x1b[38;5;244m${RULE}\x1b[39m`, "  ⏸ manual mode on"].join("\n");
const IDLE = pane("\x1b[39m❯ ");
const DIALOG = [" Do you want to proceed?", " \x1b[38;5;153m❯\x1b[39m 1. Yes", "   2. No", " Esc to cancel", RULE].join("\n");

describe("inputReady: keys are typed only into an empty input box", () => {
  test("empty, or only the dim hint Claude Code puts there", () => {
    expect(inputReady(IDLE)).toBe(true);
    expect(inputReady(pane(`\x1b[39m❯ ${dim("Press up to edit queued messages")}`))).toBe(true);
    expect(inputReady(pane(`❯ \x1b[2mTry "fix the tests"\x1b[22m`))).toBe(true);
  });
  test("not over typed text, a dialog, a second input line or a shell", () => {
    expect(inputReady(pane("\x1b[39m❯ half typed draft"))).toBe(false);
    expect(inputReady(DIALOG)).toBe(false);
    expect(inputReady([RULE, "❯ ", "  second line of a draft", RULE].join("\n"))).toBe(false);
    expect(inputReady("bash-3.2$ \n")).toBe(false);
    expect(inputReady("")).toBe(false);
  });
});

describe("resumeArgv: the same command, minus the first prompt, resuming its own conversation", () => {
  test("an older app copy of the plugin is replaced by the current plugin folder", () => {
    const old = join(ROOT, "plugin", "0.0.1");
    const argv = resume(["claude", "--plugin-dir", old], "s", null);
    expect(argv).not.toContain(old);
    expect(argv[argv.indexOf("--plugin-dir") + 1]).toEndWith("/plugin/claude");
  });
  const spawned = ["claude", "--model", "sonnet", "--effort", "medium", "--permission-mode", "acceptEdits", "--plugin-dir", "/p/plugin", "--append-system-prompt-file", "/h/soul.md", "-n", "builder-one", "You are builder-one on the agentnet.\nYour brief: /b.md. Read it and start."];
  const want = (sid: string) => ["claude", ar.RESUME_PROMPT, ...spawned.slice(1, -1), "--resume", sid];
  test("flags stay in order, the first prompt is replaced by a short note, --resume comes last", () => {
    expect(resume(spawned, "sid-1", null)).toEqual(want("sid-1"));
  });
  test("there is always a prompt: without one Claude Code may stop a resumed session at a question about its old, large context", () => {
    expect(resume(["claude"], "s", null)).toEqual(["claude", ar.RESUME_PROMPT, "--resume", "s"]);
    expect(ar.RESUME_PROMPT).toContain("same conversation");
  });
  test("the model it runs now wins over the one it started with", () => {
    expect(resume(spawned, "sid-1", "claude-opus-x")).toContain("claude-opus-x");
    expect(resume(spawned, "sid-1", "claude-opus-x")).not.toContain("sonnet");
    expect(resume(["claude", "--model=sonnet"], "s", "m2")).toEqual(["claude", ar.RESUME_PROMPT, "--model", "m2", "--resume", "s"]);
    expect(resume(["claude"], "s", "m2")).toEqual(["claude", ar.RESUME_PROMPT, "--model", "m2", "--resume", "s"]);
  });
  test("an earlier resume is replaced, not repeated", () => {
    const once = resume(spawned, "sid-1", null);
    expect(resume(once, "sid-2", null)).toEqual(want("sid-2"));
    expect(resume(["claude", "-c", "--fork-session", "--session-id=a"], "s", null)).toEqual(["claude", ar.RESUME_PROMPT, "--resume", "s"]);
  });
});

describe("keptArgs: only the positional prompt and the resume flags are dropped", () => {
  test("variadic flags keep their values; a one-word value of an unknown flag stays; text after -- goes", () => {
    expect(cs.keptArgs(["--channels", "plugin:a@b", "--add-dir", "/x y", "/z", "--model", "m", "do the thing now"])).toEqual(["--channels", "plugin:a@b", "--add-dir", "/x y", "/z", "--model", "m"]);
    expect(cs.keptArgs(["--some-new-flag", "value", "--verbose", "read the brief and start"])).toEqual(["--some-new-flag", "value", "--verbose"]);
    expect(cs.keptArgs(["--settings={}", "--append-system-prompt", "be short and clear", "--", "go on"])).toEqual(["--settings={}", "--append-system-prompt", "be short and clear"]);
    expect(cs.keptArgs(["hello", "--model", "m"])).toEqual(["--model", "m"]);
  });
});

// ---------- a fake world ----------
const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); routes.agentnetRoutes(api); app.route("/api/v1", api);
const call = (token: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const state = (id: number) => (db().query("SELECT state FROM messages WHERE id = ?").get(id) as { state: string }).state;

let ids: { id: string; token: string }, rootId = "";
beforeEach(() => {
  useDatabase(new Database(":memory:")); store._reset(); hold._reset(); lv._reset(); ownerReset();
  rootId = routes.createAgent({ name: "root", job: "Director", by: "test" }).id;
  ids = routes.createAgent({ name: "builder-one", job: "Builder", boss: "root", by: "root" });
  store.emit({ agent: ids.id, type: "AgentConnected", data: { session: "sid-1", pid: 500, model: "claude-sonnet-x" }, source: "mod" }); store.flush();
});

function world(o: { newFails?: boolean; session?: string; screen?: string; paneDead?: boolean; /** an ended session of the name waits until the new one starts */ deadBefore?: boolean; dies?: boolean; hello?: boolean; transcript?: boolean; onSleep?: (tick: number) => unknown } = {}) {
  const sessions = new Map<string, number>([[o.session ?? "agentnet-builder-one", 500]]);
  const w = { calls: [] as string[][], started: [] as string[], scriptText: "", scriptMode: 0, sessions, alive: true, now: 1_000_000, ticks: 0 };
  const tmux: Tmux = { run: (args) => {
    if (args[0] === "list-panes") return { code: 0, out: [...sessions].map(([n, p], i) => `${n} %${i} ${p}`).join("\n") };
    if (args[0] === "has-session") return { code: sessions.has(args[2]!.replace(/^=/, "")) ? 0 : 1, out: "" };
    if (args[0] === "display-message" && args.at(-1) === "#{session_name}") { const i = Number(args[3]!.slice(1)); const n = [...sessions.keys()][i]; return n ? { code: 0, out: `${n}\n` } : { code: 1, out: "" }; }
    w.calls.push(args);
    const s = (args[args.indexOf("-t") + 1] ?? "").replace(/^=|:$/g, "");
    if (args[0] === "capture-pane") return { code: 0, out: args.includes("-e") ? (o.screen ?? IDLE) : "No conversation found\n" };
    if (args[0] === "kill-session") { sessions.delete(s); if (o.dies !== false) w.alive = false; return { code: 0, out: "" }; }
    if (args[0] === "new-session") {
      if (o.newFails) return { code: 1, out: "duplicate session" };
      w.started = args; sessions.set(args[args.indexOf("-s") + 1]!, 900);
      const file = /sh '([^']+)'$/.exec(args[args.indexOf("-c", args.indexOf("sh") ) + 1] ?? "")?.[1];
      if (file && existsSync(file)) { w.scriptText = readFileSync(file, "utf8"); w.scriptMode = statSync(file).mode & 0o777; }
      return { code: 0, out: "" };
    }
    if (args[0] === "display-message") return { code: 0, out: o.paneDead || (o.deadBefore && !w.started.length) ? "1 1\n" : "0 \n" };
    return { code: 0, out: "" };
  } };
  const deps = {
    tmux, ppid: () => null, alive: () => w.alive,
    proc: () => ({ argv: ["claude", "--model", "sonnet", "--effort", "low", "--plugin-dir", "/p/plugin", "-n", "builder-one", "You are builder-one. Start the job now."], env: { AGENTNET_TOKEN_FILE: "/h/token", TMUX: "/old" } }),
    cwd: () => "/work/project", transcript: () => o.transcript !== false, force: () => {}, now: () => w.now,
    sleep: async (ms: number) => {
      w.now += ms; w.ticks++;
      await o.onSleep?.(w.ticks);
      if (o.hello !== false && w.started.length && !o.paneDead) await call(ids.token, "POST", "/hello", { session: "sid-1", pid: 900, model: "claude-sonnet-x" });
    },
  };
  setTerminal({ tmux, sleep: deps.sleep }); // the adapter types through the terminal helpers, not through deps.tmux
  return { w, deps };
}

describe("reload plugins", () => {
  test("types /reload-plugins and Enter into the agent's own pane, nothing else", async () => {
    const { w, deps } = world();
    const r = await ar.reloadPlugins("builder-one", deps);
    expect(r).toEqual({ ok: true, session: "agentnet-builder-one" });
    expect(w.calls.filter((c) => c[0] === "send-keys")).toEqual([["send-keys", "-t", "=agentnet-builder-one:", "-l", "/reload-plugins"], ["send-keys", "-t", "=agentnet-builder-one:", "Enter"]]);
    expect(w.calls.some((c) => c[0] === "kill-session")).toBe(false);
  });
  test("types nothing over a dialog or a draft, into another session, or for an agent that does not run", async () => {
    for (const o of [{ screen: DIALOG }, { screen: pane("❯ my draft") }, { session: "agentnet-someone-else" }]) {
      const { w, deps } = world(o);
      expect((await ar.reloadPlugins("builder-one", deps)).ok).toBe(false);
      expect(w.calls.some((c) => c[0] === "send-keys")).toBe(false);
    }
    const dead = world(); dead.w.alive = false;
    expect(await ar.reloadPlugins("builder-one", dead.deps)).toMatchObject({ ok: false, code: "not-running" });
    expect(await ar.reloadPlugins("nobody", world().deps)).toMatchObject({ ok: false, code: "not-found" });
  });
  test("the director: its pane is the one that holds its process, whatever the session is called, but never another agent's", async () => {
    store.emit({ agent: rootId, type: "AgentConnected", data: { session: "sr", pid: 500 }, source: "mod" }); store.flush();
    expect(await ar.reloadPlugins("root", world({ session: "my-bot" }).deps)).toEqual({ ok: true, session: "my-bot" });
    expect(await ar.reloadPlugins("root", world({ session: "agentnet-builder-one" }).deps)).toMatchObject({ ok: false, code: "not-in-tmux" });
  });
});

describe("restart", () => {
  test("stops only its own session and starts the same name with the same command, resuming its conversation", async () => {
    const { w, deps } = world();
    const r = ar.restartAgent("builder-one", "test", deps);
    expect(r).toMatchObject({ ok: true, session: "agentnet-builder-one" });
    expect(r.ok && await r.done).toEqual({ state: "done" });
    expect(w.calls.filter((c) => c[0] === "kill-session")).toEqual([["kill-session", "-t", "=agentnet-builder-one"]]);
    expect(w.started.slice(0, 5)).toEqual(["new-session", "-d", "-s", "agentnet-builder-one", "-n"]);
    expect(w.started).toContain("/work/project");
    expect(w.scriptMode).toBe(0o600);
    expect(w.scriptText).toContain("export AGENTNET_TOKEN_FILE='/h/token'");
    expect(w.scriptText).not.toContain("export TMUX=");
    expect(w.scriptText).toContain(`exec 'claude' '${ar.RESUME_PROMPT}' '--model' 'claude-sonnet-x' '--effort' 'low' '--plugin-dir' '/p/plugin' '-n' 'builder-one' '--resume' 'sid-1'`);
    expect(w.scriptText).not.toContain("Start the job now");
    expect(hold.isHeld(ids.id)).toBe(false);
    const s = store.get(ids.id)!;
    expect([s.name, s.gen, s.boss, s.life, s.pid, s.session]).toEqual(["builder-one", 1, "root", "live", 900, "sid-1"]);
  });

  test("the director (row property director): the row's model, effort and mode go into the start command, the same session is resumed; an agent's row is not read", async () => {
    store.emit({ agent: rootId, type: "AgentConnected", data: { session: "sr-1", pid: 500, model: "claude-sonnet-x" }, source: "mod" }); store.flush();
    db().run("UPDATE agents SET model = 'claude-opus-x', effort = 'high', permission_mode = 'plan' WHERE id = ?", [rootId]);
    const { w, deps } = world({ session: "agentnet-root", hello: false });
    const r = ar.restartAgent("root", "test", deps); expect(r.ok).toBe(true); if (r.ok) await r.done;
    expect(w.scriptText).toContain("'--model' 'claude-opus-x'"); expect(w.scriptText).toContain("'--effort' 'high'");
    expect(w.scriptText).toContain("'--permission-mode' 'plan'"); expect(w.scriptText).toContain("'--resume' 'sr-1'");
    expect(w.scriptText).not.toContain("'claude-sonnet-x'");
  });
  test("the new process starts through the agent's runtime: its start adds what the provider needs, as a wake does", async () => {
    const rtm = await import("../runtime"), base = rtm.resolveRuntime({});
    const seen: { env: Record<string, string>; conversation: string | null }[] = [];
    rtm.registerRuntime({ ...base, kind: "fake-own-start", async start(spec, deps) {
      seen.push({ env: spec.launch.env, conversation: spec.conversation });
      return ar.startSession({ ...spec, launch: { ...spec.launch, env: { ...spec.launch.env, OWN_HOME: "/agents/builder-one/own" } } }, deps as typeof ar.realDeps);
    } });
    const was = (db().query("SELECT provider FROM agents WHERE name = 'builder-one'").get() as { provider: string }).provider;
    try {
      db().run("UPDATE agents SET provider = 'fake-own-start' WHERE name = 'builder-one'");
      const { w, deps } = world();
      const r = ar.restartAgent("builder-one", "test", deps);
      expect(r.ok && await r.done).toEqual({ state: "done" });
      expect(seen).toHaveLength(1);
      expect(seen[0]!.conversation).toBe("sid-1");
      expect(w.scriptText).toContain("export OWN_HOME='/agents/builder-one/own'"); // live run: an own-home restart lost its home and key and exited at once
    } finally { db().run("UPDATE agents SET provider = ? WHERE name = 'builder-one'", [was]); rtm.unregisterRuntime("fake-own-start"); }
  });

  test("restart prepares the account named by the agent row", async () => {
    const rtm = await import("../runtime"), base = rtm.resolveRuntime({});
    const seen: (string | null | undefined)[] = [];
    rtm.registerRuntime({ ...base, kind: "fake-account-restart", caps: { ...base.caps, protocol: "app-server" },
      prepareConfig: (_name, setup) => { seen.push(setup.account); return { dir: "/scratch", own: true, account: setup.account ?? "main", enabled: [], mcpServers: [] }; },
      start: (spec, deps) => ar.startSession(spec, deps as typeof ar.realDeps) });
    const was = db().query("SELECT provider, account FROM agents WHERE name = 'builder-one'").get() as { provider: string; account: string | null };
    try {
      db().run("UPDATE agents SET provider = ?, account = ? WHERE name = 'builder-one'", ["fake-account-restart", "work"]);
      const { deps } = world(); const r = ar.restartAgent("builder-one", "test", deps);
      expect(r.ok && await r.done).toEqual({ state: "done" });
      expect(seen).toEqual(["work"]);
    } finally { db().run("UPDATE agents SET provider = ?, account = ? WHERE name = 'builder-one'", [was.provider, was.account]); rtm.unregisterRuntime("fake-account-restart"); leaveAgentd("agentnet-builder-one"); }
  });

  test("a protocol runtime (caps.protocol) starts the runner under agentd with its own command after --, never a terminal program", async () => {
    const rtm = await import("../runtime"), base = rtm.resolveRuntime({});
    rtm.registerRuntime({ ...base, kind: "fake-proto", caps: { ...base.caps, protocol: "app-server" }, start: (spec, deps) => ar.startSession(spec, deps as typeof ar.realDeps) });
    const was = (db().query("SELECT provider FROM agents WHERE name = 'builder-one'").get() as { provider: string }).provider;
    try {
      db().run("UPDATE agents SET provider = 'fake-proto' WHERE name = 'builder-one'");
      leaveAgentd("agentnet-builder-one");
      const { w, deps } = world();
      // a restart reads the running process, which is the runner: it is unwrapped, never wrapped twice (live run: `bun app-server` exited at once)
      deps.proc = () => ({ argv: [process.execPath, "--no-env-file", "/r/src/runtime/protocolRun.ts", "fake-proto", "--", "claude", "--model", "sonnet"], env: { AGENTNET_TOKEN_FILE: "/h/token", TMUX: "" } });
      const r = ar.restartAgent("builder-one", "test", deps);
      expect(r.ok && await r.done).toEqual({ state: "done" });
      expect(w.scriptText.match(/protocolRun\.ts/g)).toHaveLength(1);
      expect(w.scriptText).toMatch(/exec '[^']*' '--no-env-file' '[^']*src\/runtime\/protocolRun\.ts' 'fake-proto' '--' 'claude' /);
      expect(inAgentd("agentnet-builder-one")).toBe(true); // the field decides the host, not the machine's switch
    } finally { db().run("UPDATE agents SET provider = ? WHERE name = 'builder-one'", [was]); rtm.unregisterRuntime("fake-proto"); leaveAgentd("agentnet-builder-one"); }
  });

  test("a first start (no hold) is logged as a start; only a held start is logged as a restart (AGENT-1270 round 2)", async () => {
    const { readFileSync, existsSync } = await import("node:fs"), { dir } = await import("../core/config");
    const file = `${dir("logs")}/agentnet.jsonl`, lines = () => (existsSync(file) ? readFileSync(file, "utf8").split("\n") : []).filter((l) => l.includes('"builder-one"'));
    const spec = { id: ids.id, name: "builder-one", session: "agentnet-builder-one", tokenFile: "/h/token", conversation: null, model: null, launch: { argv: ["claude"], env: {}, cwd: "/work/project" }, by: "test" };
    const before = lines().length;
    expect(await ar.startSession(spec, world().deps as never)).toEqual({ state: "done" }); // nobody holds the agent: a first start
    const first = lines().slice(before).join("\n");
    expect(first).toContain("agentnet: agent started"); expect(first).not.toContain("agentnet: agent restarted");
    hold.holdAgent(ids.id, 1); // the restart path holds the agent before it starts
    const mid = lines().length, { deps } = world();
    const run = ar.startSession({ ...spec, conversation: "sid-1" }, deps as never);
    hold.releaseHold(ids.id); // the new process said hello
    expect(await run).toEqual({ state: "done" });
    expect(lines().slice(mid).join("\n")).toContain("agentnet: agent restarted");
  });

  test("an ended session of the same name is cleared before the start, so the name is free", async () => {
    const { w, deps } = world({ deadBefore: true });
    const r = await ar.startSession({ id: ids.id, name: "builder-one", session: "agentnet-builder-one", tokenFile: "/h/token", conversation: "sid-1", model: null, launch: { argv: ["claude"], env: {}, cwd: "/work/project" }, by: "test" }, deps as never);
    expect(r).toEqual({ state: "done" });
    const kill = w.calls.findIndex((c) => c[0] === "kill-session"), made = w.calls.findIndex((c) => c[0] === "new-session");
    expect(kill).toBeGreaterThanOrEqual(0); expect(kill).toBeLessThan(made); // live run: an ended agentd session of an old probe blocked "verify-codex-3"
  });

  test("two starters, one session name: the loser fails alone and never marks the live agent gone", async () => {
    store.emit({ agent: ids.id, type: "AgentConnected", data: { session: "sid-1", pid: 900 }, source: "mod" }); store.flush();
    useAgentd("agentnet-builder-one"); // the configured host of new agents: the error text names it, not tmux
    const { deps } = world({ newFails: true }); // the session of the name exists and its pane runs: the first starter made it
    const r = await ar.startSession({ id: ids.id, name: "builder-one", session: "agentnet-builder-one", tokenFile: "/h/token", conversation: null, model: null, launch: { argv: ["claude"], env: {}, cwd: "/work/project" }, by: "test" }, deps as never);
    expect(r).toMatchObject({ state: "failed", detail: expect.stringContaining("(agentd)") });
    expect(store.get(ids.id)?.life).toBe("live");
    const { deps: d2 } = world({ newFails: true, session: "agentnet-other" }); // no session of the name: a real failure still ends the agent
    expect((await ar.startSession({ id: ids.id, name: "builder-one", session: "agentnet-builder-one", tokenFile: "/h/token", conversation: null, model: null, launch: { argv: ["claude"], env: {}, cwd: "/work/project" }, by: "test" }, d2 as never)).state).toBe("failed");
    expect(store.get(ids.id)?.life).not.toBe("live");
    expect(store.get(ids.id)).toMatchObject({ goneReason: "restart_failed", goneDetail: expect.stringContaining("could not start the session") });
    leaveAgentd("agentnet-builder-one");
  });

  test("mail sent meanwhile waits: the old process gets none, its goodbye is ignored, the sweep leaves the card; the new one gets it all", async () => {
    const before = routes.enqueueMessage(routes.PANEL, routes.byName("builder-one")!, "read before the restart, not opened", "info", null, "earlier").id!;
    await call(ids.token, "POST", "/ack", { ids: [before] });
    expect(state(before)).toBe("delivered");
    let during = 0;
    const seen: unknown[] = [];
    const { deps } = world({ onSleep: async (tick) => {
      if (tick !== 1) return;
      await call(ids.token, "POST", "/bye", { reason: "other" }); // the old process says goodbye
      during = routes.enqueueMessage(routes.PANEL, routes.byName("builder-one")!, "sent mid-restart", "info", null, "mid").id!;
      ownerPush("builder-one", { nonce: "n1", text: "owner words", at: 1 });
      seen.push(await (await call(ids.token, "GET", "/poll?wait=0")).json());
      seen.push(await (await call(ids.token, "POST", "/inbox", {})).json());
      lv.sweep(Date.now() + 600_000, () => false, { run: () => ({ code: 0, out: "" }) });
      seen.push(store.get(ids.id)!.life);
    }, hello: false });
    const slow = { ...deps, sleep: async (ms: number) => { await deps.sleep(ms); if (during) await call(ids.token, "POST", "/hello", { session: "sid-1", pid: 900, caps: ["owner-chat"] }); } };
    await call(ids.token, "POST", "/hello", { session: "sid-1", pid: 500, caps: ["owner-chat"] });
    const r = ar.restartAgent("builder-one", "test", slow);
    expect(r.ok && await r.done).toEqual({ state: "done" });
    expect(seen).toEqual([{ messages: [], text: null }, { messages: [], unread_left: 0 }, "live"]);
    expect(state(during)).toBe("queued");
    const got = await (await call(ids.token, "GET", "/poll?wait=0")).json() as { messages: { id: number }[]; owner?: { text: string }[] };
    expect(got.messages.map((m) => m.id)).toEqual([before, during]);
    expect(got.owner?.map((o) => o.text)).toEqual([withChatOrigin("owner words")]);
  });

  test("the running turn and its session schedules end with the old process", async () => {
    store.emit({ agent: ids.id, type: "TurnStarted", data: { turn: "t1", snippet: "x" }, source: "mod" });
    store.emit({ agent: ids.id, type: "ScheduleAdded", data: { id: "c1", cron: "* * * * *", prompt: "p" }, source: "mod" }); store.flush();
    const r = ar.restartAgent("builder-one", "test", world().deps, undefined, true);
    if (r.ok) await r.done;
    const s = store.get(ids.id)!;
    expect([s.state, s.turn, s.schedules ?? []]).toEqual(["idle", null, []]);
  });

  test("a turn is not cut without a word: refused until it ends or the caller says force", async () => {
    store.emit({ agent: ids.id, type: "TurnStarted", data: { turn: "t1", snippet: "x" }, source: "mod" }); store.flush();
    const { w, deps } = world();
    expect(ar.restartAgent("builder-one", "test", deps)).toMatchObject({ ok: false, code: "working", detail: expect.stringContaining("force") });
    expect([w.calls.some((c) => c[0] === "kill-session"), hold.isHeld(ids.id)]).toEqual([false, false]);
    const a = new Hono<Env>(); a.use("*", tracing); controls.agentRestartRoutes(a, deps);
    const post = (body?: unknown) => a.request("/agentnet/agents/builder-one/restart", { method: "POST", body: JSON.stringify(body ?? null) });
    expect((await post({ host: "agentd" })).status).toBe(409); expect(inAgentd("agentnet-builder-one")).toBe(false);
    expect((await post()).status).toBe(409);
    expect((await post({ force: true })).status).toBe(202); while (hold.isHeld(ids.id)) await Bun.sleep(1);
    expect(store.get(ids.id)!.turn).toBeNull();
  });

  test("a message the agent handled is not sent again: a turn ended after it, or the agent answered it", async () => {
    const send = (text: string) => routes.enqueueMessage(routes.PANEL, routes.byName("builder-one")!, text, "info", null, text).id!;
    const ack = (id: number, at: number) => { db().run("UPDATE messages SET state = 'delivered', delivered_at = ? WHERE id = ?", [at, id]); return id; };
    const now = Date.now(), handled = ack(send("handled"), now - 3000), answered = ack(send("answered"), now - 1000), cut = ack(send("came in the cut turn"), now - 1000);
    store.emit({ agent: ids.id, type: "TurnEnded", data: {}, source: "mod", ts: now - 2000 });
    store.emit({ agent: ids.id, type: "TurnStarted", data: { turn: "t2" }, source: "mod", ts: now - 1500 }); store.flush();
    await call(ids.token, "POST", "/send", { to: "root", body: "pong", kind: "answer", reply_to: answered });
    const r = ar.restartAgent("builder-one", "test", world().deps, undefined, true);
    expect(r.ok && await r.done).toEqual({ state: "done" });
    expect([state(handled), state(answered), state(cut)]).toEqual(["delivered", "read", "queued"]);
  });

  test("after a restart inbox gives the mail that was never opened, and not the answered one", async () => {
    const send = (text: string) => routes.enqueueMessage(routes.PANEL, routes.byName("builder-one")!, text, "info", null, text).id!;
    const answered = send("answered"), unopened = send("never opened"), ended = Date.now() + 1000;
    await call(ids.token, "POST", "/ack", { ids: [answered, unopened] }); // both came as a pointer line
    await call(ids.token, "POST", "/send", { to: "root", body: "pong", kind: "answer", reply_to: answered });
    store.emit({ agent: ids.id, type: "TurnEnded", data: {}, source: "mod", ts: ended }); store.flush();
    const r = ar.restartAgent("builder-one", "test", world().deps);
    expect(r.ok && await r.done).toEqual({ state: "done" });
    const box = await (await call(ids.token, "POST", "/inbox", {})).json() as { messages: { id: number }[]; unread_left: number };
    expect([box.messages.map((m) => m.id), box.unread_left]).toEqual([[unopened], 0]);
  });

  test("the effort the session has now goes on, not the one of the start", async () => {
    store.emit({ agent: ids.id, type: "EffortMeasured", data: { effort: "medium" }, source: "service" }); store.flush();
    const { w, deps } = world(), r = ar.restartAgent("builder-one", "test", deps);
    expect(r.ok && await r.done).toEqual({ state: "done" });
    expect(w.scriptText).toContain("'--effort' 'medium'"); expect(w.scriptText).not.toContain("'low'");
  });

  test("a new process that exits at once: the card goes, mail is held, the output is told", async () => {
    const waiting = routes.enqueueMessage(routes.PANEL, routes.byName("builder-one")!, "still to read", "info", null, "x").id!;
    const { w, deps } = world({ paneDead: true });
    const r = ar.restartAgent("builder-one", "test", deps);
    const end = r.ok ? await r.done : null;
    expect(end).toMatchObject({ state: "failed", detail: expect.stringContaining("No conversation found") });
    expect([store.get(ids.id)!.life, store.get(ids.id)!.goneReason]).toEqual(["gone", "restart_failed"]);
    expect(state(waiting)).toBe("held");
    expect(hold.isHeld(ids.id)).toBe(false);
    expect(w.sessions.has("agentnet-builder-one")).toBe(false);
  });

  test("no hello in time: it says so, keeps the session for a look, and stops holding mail", async () => {
    const { w, deps } = world({ hello: false });
    const r = ar.restartAgent("builder-one", "test", deps);
    expect(r.ok && (await r.done).state).toBe("failed");
    expect(w.sessions.has("agentnet-builder-one")).toBe(true);
    expect(hold.isHeld(ids.id)).toBe(false);
  });

  test("a process that will not die: nothing new is started and the agent goes on", async () => {
    const { w, deps } = world({ dies: false });
    const r = ar.restartAgent("builder-one", "test", deps);
    expect(r.ok && (await r.done).state).toBe("failed");
    expect(w.started).toEqual([]);
    expect([store.get(ids.id)!.life, hold.isHeld(ids.id)]).toEqual(["live", false]);
  });

  test("despawned while it stops: nothing is started again", async () => {
    const { w, deps } = world({ dies: false, onSleep: (tick) => { if (tick !== 1) return; store.emit({ agent: ids.id, type: "AgentGone", data: { reason: "despawn" }, source: "service" }); store.flush(); w.alive = false; } });
    const r = ar.restartAgent("builder-one", "test", deps);
    expect(r.ok && (await r.done).state).toBe("failed");
    expect(w.started).toEqual([]);
  });

  test("refused with nothing stopped: no saved conversation, another session, a second restart", () => {
    for (const [o, code] of [[{ transcript: false }, "no-conversation"], [{ session: "agentnet-someone-else" }, "not-in-tmux"]] as const) {
      const { w, deps } = world(o);
      expect(ar.restartAgent("builder-one", "test", deps)).toMatchObject({ ok: false, code });
      expect(w.calls.some((c) => c[0] === "kill-session")).toBe(false);
      expect(hold.isHeld(ids.id)).toBe(false);
    }
    const { deps } = world();
    expect(ar.restartAgent("builder-one", "test", deps).ok).toBe(true);
    expect(ar.restartAgent("builder-one", "test", deps)).toMatchObject({ ok: false, code: "busy" });
  });
});

test("the saved conversation is looked for in the agent's own Claude config folder", () => {
  const cfg = mkdtempSync(join(tmpdir(), "ar-cfg-"));
  const { mkdirSync, writeFileSync } = require("node:fs") as typeof import("node:fs");
  mkdirSync(join(cfg, "projects", "-work-my-project"), { recursive: true });
  writeFileSync(join(cfg, "projects", "-work-my-project", "sid-9.jsonl"), "{}\n");
  expect(cs.hasConversation({ CLAUDE_CONFIG_DIR: cfg }, "/work/my.project", "sid-9")).toBe(true);
  expect(cs.hasConversation({ CLAUDE_CONFIG_DIR: cfg }, "/work/other", "sid-9")).toBe(false);
  expect(cs.hasConversation({ HOME: cfg }, "/work/my.project", "sid-9")).toBe(false);
});

describe("panel routes", () => {
  const panel = (deps: Parameters<typeof controls.agentRestartRoutes>[1]) => { const a = new Hono<Env>(); a.use("*", tracing); controls.agentRestartRoutes(a, deps); return (path: string) => a.request(path, { method: "POST" }); };
  test("reload answers 200, restart 202, both tell the boss; refusals say why", async () => {
    const blocked = panel(world({ screen: DIALOG }).deps);
    const r = await blocked("/agentnet/agents/builder-one/reload");
    expect(r.status).toBe(409); expect((await r.json() as { detail: string }).detail).toContain("nothing was typed");
    const { deps } = world(), post = panel(deps);
    const reload = await post("/agentnet/agents/builder-one/reload");
    expect([reload.status, await reload.json()]).toEqual([200, { agent: "builder-one", session: "agentnet-builder-one", told: ["root"] }]);
    const restart = await post("/agentnet/agents/builder-one/restart");
    expect([restart.status, await restart.json()]).toEqual([202, { agent: "builder-one", session: "agentnet-builder-one", told: ["root"] }]);
    expect((await post("/agentnet/agents/builder-one/restart")).status).toBe(409);
    expect((await post("/agentnet/agents/nobody/restart")).status).toBe(404);
  });
  test("restart with a host moves the agent: its old session ends on the old host, the new one starts on the new host", async () => {
    const { w, deps } = world(), S = "agentnet-builder-one", where: string[] = [], run = deps.tmux.run;
    const post = (body: unknown) => { const a = new Hono<Env>(); a.use("*", tracing); controls.agentRestartRoutes(a, { ...deps, tmux: { run: (x) => { if (/^(kill|new)-session$/.test(x[0]!)) where.push(`${x[0]} ${inAgentd(S) ? "agentd" : "tmux"}`); return run(x); } } }); return a.request("/agentnet/agents/builder-one/restart", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); };
    expect((await post({ host: "screen" })).status).toBe(422); expect(where).toEqual([]);
    w.alive = true; expect((await post(null)).status).toBe(202); while (hold.isHeld(ids.id)) await Bun.sleep(1); expect(where.splice(0)).toEqual(["kill-session tmux", "new-session tmux"]); // no host: where it is
    for (const host of ["agentd", "tmux"]) { w.alive = true; expect((await post({ host })).status).toBe(202); while (hold.isHeld(ids.id)) await Bun.sleep(1); }
    expect(where).toEqual(["kill-session tmux", "new-session agentd", "kill-session agentd", "new-session tmux"]);
    expect(w.scriptText).toContain("'--resume' 'sid-1'");
    w.started = []; store.emit({ agent: ids.id, type: "AgentSlept", data: {}, source: "service" }); store.flush();
    const r = await post({ host: "agentd" }); expect([r.status, inAgentd(S), w.started]).toEqual([200, true, []]); // a sleeper has no process: it starts there when it wakes
    leaveAgentd(S);
  });
  test("both are root-only panel writes, on both path forms", async () => {
    const { isPanelWrite, toLegacy } = await import("./mount");
    for (const act of ["reload", "restart"]) {
      expect(isPanelWrite("POST", `/api/v1/agentnet/agents/builder-one/${act}`)).toBe(true);
      expect(toLegacy(`/v1/panel/agents/builder-one/${act}`)).toBe(`/api/v1/agentnet/agents/builder-one/${act}`);
    }
  });
});

// R2: Reload plugins finds a director row's pane and a plain agent row's pane the same way (paneOf.ts).
describe.each([["a director row", "root", true, "agentnet-root", 600], ["a plain agent row", "builder-one", false, "agentnet-builder-one", 500]] as const)("one locator: %s", (_kind, name, director, session, pid) => {
  test("types /reload-plugins into the pane that holds its process; refused when its process sits in another agent's session", async () => {
    if (director) { store.emit({ agent: rootId, type: "AgentConnected", data: { session: "sid-r", pid }, source: "mod" }); store.flush(); }
    const { w, deps } = world({ session });
    w.sessions.set(session, pid);
    expect(await ar.reloadPlugins(name, deps)).toEqual({ ok: true, session });
    expect(w.calls.filter((c) => c[0] === "send-keys").map((c) => c[2])).toEqual([`=${session}:`, `=${session}:`]);
    const other = world({ session: "agentnet-someone-else" }); other.w.sessions.set("agentnet-someone-else", pid);
    expect(await ar.reloadPlugins(name, other.deps)).toMatchObject({ ok: false, code: "not-in-tmux" });
  });
});
