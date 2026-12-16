import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { setTerminal } from "../runtime/terminal";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "sd-controls-"));
process.env.AGENTNET_HOME ??= dir;
process.env.AGENTNET_JOBS_JSON = join(dir, "jobs.json");
process.env.AGENTNET_ALL_CRON = join(dir, "all.cron");
writeFileSync(process.env.AGENTNET_JOBS_JSON, JSON.stringify({ "digest-job": { agent: "ctl-agent", about: "x" }, "other-job": { agent: "someone-else" }, "no-line": { agent: "ctl-agent" } }));
writeFileSync(process.env.AGENTNET_ALL_CRON, [
  "# comment", "0 10,17 * * * /Users/x/scripts/lib/cron_wrap.sh \"digest-job\" /usr/bin/python3 /x/digest.py --pct 5\\%",
  "*/5 * * * * /Users/x/scripts/lib/cron_wrap.sh --always other-job /bin/true", "",
].join("\n"));

const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const st = await import("./store");
const rt = await import("./routes");
const ct = await import("./controls");
const { nextRun } = await import("./cron");
const op = await import("./ownerPlugin");
const { pollOpened } = await import("./liveness");
const { sent } = await import("./feed");

const spawned: string[] = [], exits: ((code: number) => void)[] = [], keys: string[][] = [], sessions = new Set<string>(["agentnet-ctl-agent"]);
const tmux: import("./windows").Tmux = { run: (a) => { keys.push(a); if (a[0] === "has-session") return { code: sessions.has(a[2]!.replace(/^=/, "")) ? 0 : 1, out: "" }; return { code: 0, out: "" }; } };
setTerminal({ tmux }); afterAll(() => setTerminal(null));
const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); const typed: string[] = []; let typeRefusal: { ok: false; code: "input-busy"; detail: string } | null = null;
let askWaitMs: number | undefined;
let simulated: import("./liveTerminal").LiveTermDeps["type"];
ct.agentControlRoutes(api, { get askWaitMs() { return askWaitMs; }, spawn: (c, onExit) => { spawned.push(c); if (onExit) exits.push(onExit); }, tmux, kill: () => {}, mode: async (name, mode) => { if (typeRefusal) return { ok: false, code: "failed", detail: typeRefusal.detail }; typed.push(`${name}: mode ${mode}`); return { ok: true }; }, type: async (name, key, command) => { if (simulated) return simulated(name, key, command); if (typeRefusal) return typeRefusal; typed.push(`${name}: ${command}`); return { ok: true, session: "agentnet-ctl-agent" }; }, }); app.route("/api/v1", api);
const req = (method: string, path: string, body?: unknown) => app.request(`/api/v1/agentnet/agents/ctl-agent${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const inbox = (to: string) => (rt.nameMap(), (useDatabaseRows(to)));
let dbh: InstanceType<typeof Database>;
const useDatabaseRows = (to: string) => (dbh.query("SELECT m.* FROM messages m WHERE m.to_agent = ? ORDER BY id").all(to) as { from_agent: string; kind: string; subject: string; body: string }[]);
const aid = (n: string) => st.live().find((s) => s.name === n)!.id;

beforeEach(() => {
  typed.length = 0; typeRefusal = null;
  dbh = new Database(":memory:"); useDatabase(dbh); st._reset(); op.ownerReset(); spawned.length = 0; keys.length = 0; sessions.clear(); sessions.add("agentnet-ctl-agent");
  rt.createAgent({ name: "lead-1", boss: "root", job: "t", by: "test" });
  rt.createAgent({ name: "ctl-agent", boss: "lead-1", job: "t", by: "test" });
});

/** The /bg route as the hooks call it, through the agent's own token. */
const bg = async (item: Record<string, unknown>) => {
  const a = new Hono<Env>(); a.use("*", tracing); const x = new Hono<Env>(); rt.agentnetRoutes(x); a.route("/api/v1", x);
  const tokenFile = (dbh.query("SELECT token_file FROM agents WHERE name = 'ctl-agent'").get() as { token_file: string }).token_file;
  const token = (await Bun.file(tokenFile).text()).trim();
  const r = await a.request("/api/v1/agentnet/bg", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ items: [item] }) });
  st.flush(); return r;
};

describe("schedule capture (POST /bg kind schedule)", () => {
  test("CronCreate adds a session cron, CronDelete removes it, bad items are dropped", async () => {
    expect(((await (await bg({ id: "a91709ac", kind: "schedule", state: "active", cron: "*/10 * * * *", prompt: "check mail ".repeat(40), recurring: true })).json()) as { accepted: number }).accepted).toBe(1);
    const s = st.get(aid("ctl-agent"))!;
    expect(s.schedules).toHaveLength(1); expect(s.schedules![0]!.id).toBe("a91709ac"); expect(s.schedules![0]!.cron).toBe("*/10 * * * *");
    expect(s.schedules![0]!.prompt.length).toBe(200); expect(s.schedules![0]!.recurring).toBe(true);
    expect(((await (await bg({ id: "x", kind: "schedule", state: "bogus" })).json()) as { accepted: number }).accepted).toBe(0);
    await bg({ id: "a91709ac", kind: "schedule", state: "gone" });
    expect(st.get(aid("ctl-agent"))!.schedules).toEqual([]);
  });
  test("an agent that goes away loses its session crons", async () => {
    await bg({ id: "j1", kind: "schedule", state: "active", cron: "* * * * *", prompt: "p" });
    const id = aid("ctl-agent");
    st.emit({ agent: id, type: "AgentGone", data: { reason: "exit" }, source: "mod" }); st.flush();
    expect(st.get(id)!.schedules).toEqual([]);
  });
});

describe("schedulesOf", () => {
  const snap = (extra: Partial<import("./store").Snapshot>) => ({ ...st.get(aid("ctl-agent"))!, ...extra });
  test("session cron: next run from the expression; a one-shot that fired and a 7-day-old recurring job are hidden", () => {
    const now = new Date(2026, 10, 9, 14, 3).getTime();
    const mk = (id: string, cron: string, recurring: boolean, createdAt: number) => ({ id, cron, prompt: `do ${id}`, recurring, createdAt });
    const out = ct.schedulesOf(snap({ schedules: [mk("a", "*/15 * * * *", true, now - 3600_000), mk("old", "*/15 * * * *", true, now - 8 * 86_400_000), mk("fired", "0 9 * * *", false, now - 3600_000 * 9), mk("pending", "0 18 * * *", false, now - 60_000)] }), now);
    const sc = out.filter((x) => x.kind === "session-cron");
    expect(sc.map((x) => x.id)).toEqual(["a", "pending"]);
    expect(sc[0]!).toMatchObject({ kind: "session-cron", cron: "*/15 * * * *", nextRunAt: new Date(2026, 10, 9, 14, 15).getTime(), canRun: false, source: "CronCreate" });
    expect(sc[1]!.nextRunAt).toBe(new Date(2026, 10, 9, 18, 0).getTime());
  });
  test("monitor: only running ones, with start time and no run now", () => {
    const out = ct.schedulesOf(snap({ bg: [{ id: "bg:m1", kind: "monitor", label: "tail log", state: "running", startedAt: 1000, endedAt: null }, { id: "bg:m2", kind: "monitor", label: "old", state: "done", startedAt: 1, endedAt: 2 }, { id: "bg:s1", kind: "shell", label: "sh", state: "running", startedAt: 1, endedAt: null }] }));
    expect(out.filter((x) => x.kind === "monitor")).toEqual([{ id: "bg:m1", kind: "monitor", label: "tail log", startedAt: 1000, source: "Monitor", canRun: false }]);
  });
  test("cron job: linked by the jobs.json agent field, schedule from all.cron; no line = no next run, not runnable", () => {
    const now = new Date(2026, 10, 9, 9, 0).getTime();
    const out = ct.schedulesOf(snap({}), now);
    expect(out.map((x) => x.id).sort()).toEqual(["cron:digest-job", "cron:no-line"]);
    expect(out.find((x) => x.id === "cron:digest-job")!).toMatchObject({ kind: "cron-job", label: "digest-job", cron: "0 10,17 * * *", nextRunAt: nextRun("0 10,17 * * *", now), canRun: true });
    expect(out.find((x) => x.id === "cron:no-line")!).toMatchObject({ canRun: false, nextRunAt: undefined });
  });
  test("cronLines reads the job name with and without quotes and flags", () => {
    expect(ct.cronLines().map((l) => l.job)).toEqual(["digest-job", "other-job"]);
  });
});

let pressed = 0;
afterAll(async () => { (await import("../runtime")).unregisterRuntime("fake-nohook"); });
describe("routes", () => {
  test("GET schedules lists them; unknown agent is 404", async () => {
    await bg({ id: "j1", kind: "schedule", state: "active", cron: "*/5 * * * *", prompt: "ping" });
    const r = await req("GET", "/schedules"); expect(r.status).toBe(200);
    const b = (await r.json()) as { schedules: { id: string; nextRunAt: number }[] };
    expect(b.schedules.map((x) => x.id)).toContain("j1"); expect(b.schedules.find((x) => x.id === "j1")!.nextRunAt).toBeGreaterThan(Date.now());
    expect((await app.request("/api/v1/agentnet/agents/nobody-here/schedules")).status).toBe(404);
  });
  test("Run now, session cron: not offered and refused, because only the session has the whole prompt", async () => {
    await bg({ id: "j1", kind: "schedule", state: "active", cron: "*/5 * * * *", prompt: "ping the build" });
    const b = (await (await req("GET", "/schedules")).json()) as { schedules: { id: string; canRun: boolean }[] };
    expect(b.schedules.find((x) => x.id === "j1")).toMatchObject({ canRun: false });
    expect((await req("POST", "/run-schedule", { id: "j1" })).status).toBe(422);
    expect(inbox(aid("ctl-agent"))).toHaveLength(0); expect(inbox(aid("lead-1"))).toHaveLength(0);
  });
  test("Run now, cron job: runs the exact all.cron command (\\% unescaped), nothing for a monitor or unknown id", async () => {
    const r = await req("POST", "/run-schedule", { id: "cron:digest-job" }); expect(r.status).toBe(200);
    expect(spawned).toEqual(["/Users/x/scripts/lib/cron_wrap.sh \"digest-job\" /usr/bin/python3 /x/digest.py --pct 5%"]);
    expect(inbox(aid("lead-1")).at(-1)!.body).toContain("triggered job digest-job on ctl-agent");
    expect((await req("POST", "/run-schedule", { id: "cron:no-line" })).status).toBe(404); // not runnable: no all.cron line
    expect((await req("POST", "/run-schedule", { id: "cron:other-job" })).status).toBe(404); // linked to another agent
    expect((await req("POST", "/run-schedule", { id: "nope" })).status).toBe(404);
    await bg({ id: "bg:m1", kind: "monitor", state: "running", label: "m" });
    expect(spawned).toHaveLength(1);
    exits.splice(0).forEach((f) => f(0));
  });
  test("Run now, cron job: shows running at once, refuses a second run, then reports the last run", async () => {
    expect((await req("POST", "/run-schedule", { id: "cron:digest-job" })).status).toBe(200);
    const row = async () => ((await (await app.request("/api/v1/agentnet/agents/ctl-agent/schedules")).json()) as { schedules: import("./controls").Schedule[] }).schedules.find((x) => x.id === "cron:digest-job")!;
    expect(await row()).toMatchObject({ running: true }); expect((await row()).startedAt).toBeGreaterThan(0);
    expect((await req("POST", "/run-schedule", { id: "cron:digest-job" })).status).toBe(409);
    exits.splice(0).forEach((f) => f(1));
    const r = await row(); expect(r.running).toBeUndefined(); expect(r.lastRun).toMatchObject({ ok: false });
  });
  test("Stop: one Escape to the agent's tmux pane, boss told, agent stays live", async () => {
    const r = await req("POST", "/stop"); expect(r.status).toBe(200);
    expect(keys).toContainEqual(["send-keys", "-t", "=agentnet-ctl-agent:", "Escape"]);
    expect(keys.filter((k) => k[0] === "send-keys")).toHaveLength(1);
    expect(inbox(aid("lead-1")).at(-1)!).toMatchObject({ subject: "admin: interrupt ctl-agent", from_agent: "@panel" });
    expect(inbox(aid("lead-1")).at(-1)!.body).toMatch(/^The owner interrupted the turn of ctl-agent from the agentnet panel at /);
    expect(st.get(aid("ctl-agent"))!.life).not.toBe("gone");
    sessions.clear(); expect((await req("POST", "/stop")).status).toBe(404); // no session, nothing sent
  });
  test("Stop with a plugin that can end the turn: the plugin gets it, no key is pressed, queued owner messages stay", async () => {
    op.ownerReset(); op.setOwnerCapable("ctl-agent", true); op.setOwnerAbortable("ctl-agent", true); pollOpened(aid("ctl-agent"));
    st.emit({ agent: aid("ctl-agent"), type: "TurnStarted", data: { turn: "t9" }, source: "mod", ts: Date.now() }); st.flush();
    sent.add("ctl-agent", "queued", "stop-1"); sessions.clear(); // no tmux session needed
    const r = await req("POST", "/stop"); expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ stopped: true, wasWorking: true });
    expect(op.cutEndsCommands("ctl-agent")).toBe(true); expect(op.ownerTakeCut("ctl-agent")).toBe("t9");
    expect(keys.filter((k) => k[0] === "send-keys")).toEqual([]);
    expect(sent.pending("ctl-agent").find((e) => e.nonce === "stop-1")!.failed).toBeUndefined();
    expect(inbox(aid("lead-1")).at(-1)!.subject).toBe("admin: interrupt ctl-agent");
    op.ownerReset(); sent.drop("ctl-agent", "stop-1");
  });
  test("Stop by Escape (an older plugin) drops what the agent had queued: those sends show as failed", async () => {
    op.ownerReset();
    st.emit({ agent: aid("ctl-agent"), type: "TurnStarted", data: { turn: "t9" }, source: "mod", ts: Date.now() }); st.flush();
    sent.add("ctl-agent", "queued", "stop-2");
    expect((await req("POST", "/stop")).status).toBe(200);
    expect(keys.filter((k) => k[0] === "send-keys")).toHaveLength(1);
    expect(sent.pending("ctl-agent").find((e) => e.nonce === "stop-2")!.failed).toBe(true);
    sent.drop("ctl-agent", "stop-2");
  });
  test("Stop of an agent whose CLI has no Escape hook (caps.interruptHook false): the turn ends in the store", async () => {
    op.ownerReset();
    const db = (await import("../core/db")).db;
    const rtm = await import("../runtime"), base = rtm.resolveRuntime({ provider: "codex" }); pressed = 0;
    rtm.registerRuntime({ ...base, kind: "fake-nohook", caps: { ...base.caps, interruptHook: false }, interrupt: async () => { pressed++; return true; } });
    db().run("UPDATE agents SET provider = 'fake-nohook' WHERE name = 'ctl-agent'");
    st.emit({ agent: aid("ctl-agent"), type: "TurnStarted", data: { turn: "t-gem" }, source: "mod", ts: Date.now() }); st.flush();
    expect(st.get(aid("ctl-agent"))!.state).toBe("working");
    expect((await req("POST", "/stop")).status).toBe(200);
    expect(pressed).toBe(1);
    const s = st.get(aid("ctl-agent"))!; expect(s.turn).toBeNull(); expect(s.state).toBe("idle");
    expect(db().query("SELECT data FROM agent_events WHERE agent_id = ? AND type = 'TurnEnded'").all(aid("ctl-agent")).map((r: any) => JSON.parse(r.data).reason)).toEqual(["interrupted-by-owner"]);
  });
  test("Stop of an idle agent whose adapter presses nothing: a 200 no-op, not 'Stop failed' (live run 2026-12-15)", async () => {
    op.ownerReset();
    const rtm = await import("../runtime"), db = (await import("../core/db")).db;
    rtm.registerRuntime({ ...rtm.resolveRuntime({ provider: "fake-nohook" }), kind: "fake-idle", interrupt: async () => false });
    try {
      db().run("UPDATE agents SET provider = 'fake-idle' WHERE name = 'ctl-agent'");
      expect(st.get(aid("ctl-agent"))!.state).toBe("idle");
      const r = await req("POST", "/stop"); expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ stopped: false, wasWorking: false, denied: 0 });
    } finally { db().run("UPDATE agents SET provider = 'fake-nohook' WHERE name = 'ctl-agent'"); rtm.unregisterRuntime("fake-idle"); }
  });
  test("Stop on an agent that only waits on a background job: no turn was running, queued owner messages stay", async () => {
    op.ownerReset();
    for (const [type, data] of [["AgentConnected", {}], ["BgUpdated", { id: "bg:w", kind: "shell", label: "tests", state: "running" }], ["TurnEnded", {}]] as const) st.emit({ agent: aid("ctl-agent"), type, data, source: "mod", ts: Date.now() });
    st.flush(); expect(st.get(aid("ctl-agent"))!.waitingOn).toBe("Waiting on 1 shell");
    sent.add("ctl-agent", "queued", "stop-3");
    expect(await (await req("POST", "/stop")).json()).toMatchObject({ stopped: true, wasWorking: false });
    expect(sent.pending("ctl-agent").find((e) => e.nonce === "stop-3")!.failed).toBeUndefined();
    sent.drop("ctl-agent", "stop-3");
    st.emit({ agent: aid("ctl-agent"), type: "BgUpdated", data: { id: "bg:w", kind: "shell", state: "done" }, source: "hook", ts: Date.now() }); st.flush();
  });
  test("Close: despawns the agent, boss and root hear about it, event log has the action", async () => {
    const id = aid("ctl-agent");
    const r = await req("POST", "/despawn"); expect(r.status).toBe(200);
    expect(((await r.json()) as { told: string[] }).told).toEqual(["lead-1", "root"]);
    expect(st.get(id)!.life).toBe("gone"); expect(st.get(id)!.goneReason).toBe("despawn");
    expect(inbox(aid("lead-1")).at(-1)!.body).toMatch(/^The owner closed ctl-agent from the agentnet panel at /);
    expect(inbox(rt.ADMIN.id).at(-1)!.subject).toBe("admin: close ctl-agent"); // no live root: the pseudo-row gets the copy
    expect(st.events(id).some((e) => e.type === "AdminAction" && (e.data as { action: string }).action === "close")).toBe(true);
    expect((await req("POST", "/despawn")).status).toBe(404);
  });
  test("Close: the last live member leaving archives its team, a team with a live member stays open", async () => {
    const { createTeam, getTeam } = await import("./teams");
    createTeam({ id: "ctl-team", name: "ctl-team", lead: "ctl-agent" });
    createTeam({ id: "ctl-shared", name: "ctl-shared", lead: "lead-1", members: ["ctl-agent"] });
    const r = (await (await req("POST", "/despawn")).json()) as { teams_archived?: string[] };
    expect(r.teams_archived).toEqual(["ctl-team"]);
    expect(getTeam("ctl-team")!.state).toBe("archived"); expect(getTeam("ctl-shared")!.state).toBe("active");
  });
  test("root cannot be stopped or closed from the panel; the message shows as from admin", async () => {
    rt.createAgent({ name: "root", job: "director", by: "test", kind: "member" }); // its row says director + protected (roles.ts)
    for (const p of ["/stop", "/despawn"]) expect((await app.request(`/api/v1/agentnet/agents/root${p}`, { method: "POST" })).status).toBe(403);
    expect(rt.nameMap().get("@panel")).toBe("admin");
  });
});

describe("live settings route: Claude Code takes /model and /effort typed into the running session", () => {
  const live = (body: unknown) => req("POST", "/live-settings", body);
  const row = () => dbh.query("SELECT model, effort FROM agents WHERE name = 'ctl-agent'").get() as { model: string | null; effort: string | null };
  for (const result of ["confirmed", "declined", "timeout", "wrong model"]) test("a model question: " + result, async () => {
    const { permitsOf, onPermits, clearPermits } = await import("./permits");
    const { screen } = await import("../../test/fixtures/dialogs/fake");
    const name = "ctl-agent", runtime = (await import("../runtime")).runtimeFor(aid(name));
    const h = { agent: name, session: "test", terminal: "%1", conversation: null, project: null, pid: null };
    const was = row(), idle = "──────────\n❯ \n──────────\n  Haiku 5.5 · 7d 89%";
    let pane = idle, error = "";
    const sent: string[] = [], off = onPermits(name, (why) => { if (why) error = why; });
    setTerminal({ sleep: async () => {}, tmux: { run(args) {
      if (args[0] === "capture-pane") return { code: 0, out: pane };
      const key = args.at(-1)!;
      sent.push(key);
      if (key === "Escape") pane = idle;
      if (key === "Enter") pane = pane === idle ? screen("model-switch") : result === "confirmed" ? idle.replace("Haiku", "Sonnet") : "Set model to Other";
      return { code: 0, out: "" };
    } } });
    simulated = async (_, key, line) => {
      const r = await runtime.liveType!(h, key, line);
      return r.ok ? { ...r, session: h.session } : { ok: false, code: "failed", detail: r.reason };
    };
    askWaitMs = result === "timeout" ? 5 : 1000;
    try {
      const model = runtime.models().find(m => m.family === "sonnet" && m.id?.endsWith("5-5"))!.id!, r = await live({ model });
      expect(r.status).toBe(202);
      expect(await r.json()).toMatchObject({ from: "asked", detail: "waiting for your answer" });
      expect(row()).toEqual(was);
      const card = permitsOf(name)[0]!;
      expect(card.title).toBe("Switch model?");
      expect(card.options.map(o => o.label)).toEqual(["Yes, switch to Sonnet 5.5", "No, go back"]);
      expect(sent).toEqual(["/model " + model, "Enter"]);
      if (result !== "timeout") {
        const n = result === "declined" ? 1 : 0, option = card.options[n]!.id;
        const chat = new Hono<Env>();
        chat.use("*", tracing);
        (await import("./ownerChat")).ownerChatRoutes(chat, { tmux });
        const tap = await chat.request("/agentnet/agents/ctl-agent/permission", { method: "POST", body: JSON.stringify({ id: card.id, option }) });
        expect(tap.status).toBe(200);
      }
      await Bun.sleep(result === "timeout" ? 25 : 1);
      expect(permitsOf(name)).toEqual([]);
      expect(sent.slice(2)).toEqual([result === "timeout" || result === "declined" ? "Escape" : "Enter"]);
      expect(row()).toEqual(result === "confirmed" ? { ...was, model } : was);
      if (result === "confirmed") expect(st.get(aid(name))!.model).toBe(model); // the card shows it now, not after the next turn
      if (result === "timeout") expect(error).toContain("timed out");
    } finally { off(); clearPermits(name); simulated = undefined; askWaitMs = undefined; setTerminal({ tmux }); }
  });
  test("model and effort are typed as slash commands, model first; the row takes them", async () => {
    const r = await live({ model: "claude-sonnet-5-5", effort: "high" }); expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ applied: { model: "claude-sonnet-5-5", effort: "high" }, from: "session" });
    expect(typed).toEqual(["ctl-agent: /model claude-sonnet-5-5", "ctl-agent: /effort high"]);
    expect(row()).toEqual({ model: "claude-sonnet-5-5", effort: "high" });
    expect(st.get(aid("ctl-agent"))).toMatchObject({ model: "claude-sonnet-5-5", effort: "high" }); // the card, before any turn
  });
  test("one field types one command", async () => {
    expect((await live({ effort: "low" })).status).toBe(200); expect(typed).toEqual(["ctl-agent: /effort low"]);
  });
  test("a failed send is a plain error: the row keeps its values", async () => {
    const was = row(); typeRefusal = { ok: false, code: "input-busy", detail: "the terminal shows a dialog" };
    const r = await live({ model: "claude-sonnet-5-5" }); expect(r.status).toBe(409);
    expect(JSON.stringify(await r.json())).toContain("the terminal shows a dialog"); expect(row()).toEqual(was);
  });
  test("a mode is asked of the session after model and effort; the row takes it; a refusal is a plain error", async () => {
    const dbMode = () => (dbh.query("SELECT permission_mode FROM agents WHERE name = 'ctl-agent'").get() as { permission_mode: string | null }).permission_mode;
    expect((await live({ mode: "plan", effort: "low" })).status).toBe(200);
    expect(typed).toEqual(["ctl-agent: /effort low", "ctl-agent: mode plan"]); expect(dbMode()).toBe("plan");
    typeRefusal = { ok: false, code: "input-busy", detail: "the mode never showed" }; typed.length = 0;
    const r = await live({ mode: "acceptEdits" }); expect(r.status).toBe(409); expect(JSON.stringify(await r.json())).toContain("the mode never showed"); expect(dbMode()).toBe("plan");
  });
  test("a runtime with no live setting answers 409 with a plain reason; nothing is typed or stored", async () => {
    const rtm = await import("../runtime");
    rtm.registerRuntime({ ...rtm.runtimeFor(aid("ctl-agent")), kind: "fake-no-live", liveSettings: undefined });
    try {
      dbh.run("UPDATE agents SET provider = 'fake-no-live' WHERE name = 'ctl-agent'");
      const r = await live({ mode: "plan" }); expect(r.status).toBe(409);
      const text = JSON.stringify(await r.json()); expect(text).toMatch(/cannot change mode in a running session/); expect(text).not.toMatch(/restart/i); expect(typed).toEqual([]);
    } finally { rtm.unregisterRuntime("fake-no-live"); }
  });
  test("an unsafe model text is refused before any key is typed", async () => {
    const r = await live({ model: "x\n/exit" }); expect(r.status).toBe(422); expect(typed).toEqual([]);
  });
});

describe("live settings route", () => {
  const live = (body: unknown) => req("POST", "/live-settings", body);
  const row = () => dbh.query("SELECT model, effort, permission_mode FROM agents WHERE name = 'ctl-agent'").get() as { model: string | null; effort: string | null; permission_mode: string | null };
  const asCodex = () => dbh.run("UPDATE agents SET provider = 'codex', model = 'gpt-5.5' WHERE name = 'ctl-agent'");
  test("an unknown agent is 404, an empty body 422", async () => {
    expect((await app.request("/api/v1/agentnet/agents/nobody-here/live-settings", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(404);
    asCodex(); expect((await live({})).status).toBe(422);
  });
  test("a value the runtime does not offer answers 422 with the reason", async () => {
    asCodex();
    for (const b of [{ mode: "auto" }, { mode: "bypassPermissions" }, { mode: "bypass" }, { effort: "ultra" }, { mode: "acceptEdits" }]) { const r = await live(b); expect(r.status).toBe(422); expect(JSON.stringify(await r.json()).length).toBeGreaterThan(30); }
    expect(row().permission_mode).toBeNull();
  });
  test("a good patch answers 200, stores model, effort and mode on the row and queues the wire values for the host", async () => {
    asCodex();
    const r = await live({ mode: "default", model: "gpt-5.5", effort: "high" }); expect(r.status).toBe(200);
    expect(row()).toEqual({ model: "gpt-5.5", effort: "high", permission_mode: "default" });
  });
  test("pending values survive a server restart until the adapter acks them", async () => {
    asCodex(); const ls = await import("./liveSettings"), id = aid("ctl-agent");
    expect((await live({ mode: "plan", model: "gpt-5.5", effort: "high" })).status).toBe(200);
    const want = { model: "gpt-5.5", effort: "high", approval: "on-request", sandbox: "read-only" };
    expect(ls.liveTake(id)).toEqual({ rev: 1, wire: want }); expect(ls.liveTake(id)).toBeNull(); // handed out once per module life
    ls._liveReset(); // the server restarted: the module forgets what it sent, the DB keeps the values
    expect(ls.liveReady(id)).toBe(true); expect(ls.liveTake(id)).toEqual({ rev: 1, wire: want });
    await live({ effort: "low" }); ls.liveAck(id, 1); // a newer patch stays after an ack of the older one
    expect(ls.liveTake(id)).toEqual({ rev: 2, wire: { ...want, effort: "low" } });
    ls.liveAck(id, 2); ls._liveReset(); expect(ls.liveReady(id)).toBe(false); expect(ls.liveTake(id)).toBeNull();
  });
});
