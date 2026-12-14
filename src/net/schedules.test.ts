// Scheduled jobs on a fake clock, with the real queue, database and event store. No process runs: the test plays the plugin.
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db, useDatabase } from "../core/db";

const st = await import("./store");
const rt = await import("./routes");
const op = await import("./ownerPlugin");
const { ownerQueueStore } = await import("./ownerQueueStore");
const { pendingOf } = await import("./ownerChat");
const { withChatOrigin } = await import("./chatOrigin");
const sc = await import("./schedules");

const MIN = 60_000, HOUR = 60 * MIN, T0 = Date.parse("2026-12-14T06:58:00Z"); // Monday 07:58 in Amsterdam
const NAME = "web-dev-1";
const go = (ms: number) => { setSystemTime(new Date(Date.now() + ms)); };
const tick = () => { sc.scheduleTick(); st.flush(); };
let id = "", turn = 0;
const emit = (type: string, data: Record<string, unknown> = {}, agent = id) => { st.emit({ agent, type, data, source: "mod" }); st.flush(); };
const add = (over: Record<string, unknown> = {}) => {
  const r = sc.addJob({ agent: NAME, name: "Morning check", when: "every day at 08:00", tz: "Europe/Amsterdam", prompt: "Read the open work.", ...over });
  if ("error" in r) throw new Error(r.error);
  return r;
};
const runs = (job: number) => sc.runsOf(job).map((r) => [r.state, r.by, r.times, r.detail]);
/** The plugin's next poll: what it is handed. */
const poll = () => op.ownerTake(NAME).map((i) => i.text);
const startTurn = (text: string) => { const t = `t${++turn}`; emit("TurnStarted", { turn: t, by: "chat", snippet: withChatOrigin(text).replace(/\s+/g, " ").slice(0, 200) }); return t; };
const endTurn = (t: string, reason = "answer") => emit("TurnEnded", { turn: t, reason });
/** A service restart: memory is gone, the database stays. The plugin says hello again. */
const restart = () => { op.ownerForget(); op.setOwnerCapable(NAME, true); };

beforeEach(() => {
  setSystemTime(new Date(T0));
  useDatabase(new Database(":memory:")); st._reset(); op.ownerReset(); op.ownerPersist(ownerQueueStore);
  rt.createAgent({ name: "root", job: "Director", by: "test" });
  id = rt.createAgent({ name: NAME, job: "t", boss: "root", by: "test" }).id;
  emit("AgentConnected", { session: "sid-1", pid: 500 });
  op.setOwnerCapable(NAME, true);
});
afterEach(() => { op.ownerPersist(null); setSystemTime(); });

describe("a run", () => {
  test("starts at its time, once, and is ran when its turn ends", () => {
    const j = add();
    expect(j).toMatchObject({ cron: "0 8 * * *", text: "every day at 08:00", state: "on", nextAt: T0 + 2 * MIN, lastRun: null });
    tick(); expect(poll()).toEqual([]);
    go(2 * MIN); tick(); tick();
    expect(runs(j.id)).toEqual([["waiting", "schedule", 1, null]]);
    const got = poll(); expect(got).toHaveLength(1);
    expect(got[0]).toContain("Read the open work."); expect(got[0]).toContain("Morning check");
    tick(); expect(runs(j.id)[0]![0]).toBe("running");
    const t = startTurn(got[0]!); go(40_000); tick(); expect(runs(j.id)[0]![0]).toBe("running");
    endTurn(t); go(5_000); tick();
    const r = sc.runsOf(j.id)[0]!;
    expect(r).toMatchObject({ state: "ran", dueAt: T0 + 2 * MIN, startedAt: T0 + 2 * MIN, endedAt: T0 + 2 * MIN + 40_000, ms: 40_000 });
    expect(poll()).toEqual([]);
    expect(sc.jobById(j.id)!.nextAt).toBe(T0 + 2 * MIN + 24 * HOUR);
  });
  test("agentnet's own words: marked, with no line that says the owner typed it, and no owner bubble while it waits", () => {
    add(); go(2 * MIN); tick();
    expect(pendingOf(NAME)).toEqual([]);
    const text = poll()[0]!;
    expect(text.startsWith("[agentnet:schedule] ")).toBe(true);
    expect(withChatOrigin(text)).toBe(text);
  });
  test("another turn that starts first (the wake turn) is not the run", () => {
    const j = add(); go(2 * MIN); tick();
    const text = poll()[0]!; tick();
    const w = startTurn("agentnet woke your session"); endTurn(w); tick();
    expect(runs(j.id)[0]![0]).toBe("running");
    const t = startTurn(text); endTurn(t); tick();
    expect(runs(j.id)[0]![0]).toBe("ran");
  });
  test("a stopped or broken turn is failed", () => {
    const j = add({ when: "every 5 minutes" });
    for (const [reason, why] of [["aborted", "The run was stopped."], ["error", "The turn ended with an error."]] as const) {
      go(5 * MIN); tick(); const t = startTurn(poll()[0]!); endTurn(t, reason); tick();
      expect(sc.runsOf(j.id)[0]).toMatchObject({ state: "failed", detail: why });
    }
  });
  test("the session that ends during the run makes it failed, and it does not start again", () => {
    const j = add(); go(2 * MIN); tick(); startTurn(poll()[0]!); tick();
    emit("AgentRestarted"); go(2 * MIN); tick();
    expect(runs(j.id)).toEqual([["failed", "schedule", 1, "The session ended during the run."]]);
    expect(poll()).toEqual([]);
  });
  test("a prompt that was handed over but starts no turn is failed after 5 minutes", () => {
    const j = add(); go(2 * MIN); tick(); poll(); tick();
    go(4 * MIN); tick(); expect(runs(j.id)[0]![0]).toBe("running");
    go(2 * MIN); tick(); expect(runs(j.id)).toEqual([["failed", "schedule", 1, "The agent did not start it."]]);
  });
});

describe("once, also across a service restart", () => {
  test("a restart just before the time: the job is still due and runs once", () => {
    const j = add(); go(1.9 * MIN); tick(); restart(); go(0.2 * MIN); tick(); tick();
    expect(poll()).toHaveLength(1); expect(poll()).toEqual([]); expect(runs(j.id)).toHaveLength(1);
  });
  test("a restart while the run waits: the same run goes out, once", () => {
    const j = add(); go(2 * MIN); tick(); restart(); tick();
    expect(poll()).toHaveLength(1); restart(); tick(); expect(poll()).toEqual([]);
    expect(runs(j.id)).toEqual([["running", "schedule", 1, null]]);
  });
  test("a restart while the run runs: no second run, and its end still counts", () => {
    const j = add(); go(2 * MIN); tick(); const t = startTurn(poll()[0]!); tick(); restart(); tick();
    expect(poll()).toEqual([]); endTurn(t); tick();
    expect(runs(j.id)).toEqual([["ran", "schedule", 1, null]]);
  });
  test("a queue write that fails leaves no run and no new time: the next tick does all of it", () => {
    const j = add(); go(2 * MIN);
    op.ownerPersist({ ...ownerQueueStore, save() { throw new Error("disk full"); } });
    tick();
    expect(runs(j.id)).toEqual([]); expect(sc.jobById(j.id)!.nextAt).toBe(T0 + 2 * MIN);
    op.ownerForget(); op.ownerPersist(ownerQueueStore); op.setOwnerCapable(NAME, true);
    tick(); expect(poll()).toHaveLength(1); expect(runs(j.id)).toHaveLength(1);
  });
});

// A real process on a real database file that dies by SIGKILL at one exact moment, then a second one: the service that starts again.
describe("kill -9 of the service", () => {
  const LOAD = `const st = await import("./src/net/store"), rt = await import("./src/net/routes"), op = await import("./src/net/ownerPlugin"), { ownerQueueStore: q } = await import("./src/net/ownerQueueStore");
    const sc = await import("./src/net/schedules"), { db } = await import("./src/core/db"); op.ownerPersist(q); const die = () => process.kill(process.pid, "SIGKILL");`;
  const SETUP = `rt.createAgent({ name: "root", job: "Director", by: "t" }); rt.createAgent({ name: "${NAME}", job: "t", boss: "root", by: "t" }); st.flush();
    const j = sc.addJob({ agent: "${NAME}", name: "Check", when: "every day at 08:00", prompt: "Go." }); db().run("UPDATE schedules SET next_at = ?", [Date.now() - 1000]); op.setOwnerCapable("${NAME}", true);`;
  const AGAIN = `op.setOwnerCapable("${NAME}", true); const got = []; for (let i = 0; i < 3; i++) { sc.scheduleTick(); got.push(...op.ownerTake("${NAME}")); }
    console.log(JSON.stringify({ got: got.length, runs: sc.runsOf(1).map((r) => r.state), future: sc.jobById(1).nextAt > Date.now() }));`;
  const run = async (home: string, code: string) => {
    const p = Bun.spawn([process.execPath, "-e", LOAD + code], { cwd: join(import.meta.dir, "../.."), env: { ...process.env, AGENTNET_HOME: home }, stdout: "pipe", stderr: "pipe" });
    const out = await new Response(p.stdout).text(), err = await new Response(p.stderr).text(); await p.exited;
    return { out, err, signal: p.signalCode };
  };
  for (const [when, die, got] of [
    ["inside the transaction: the job is still due and runs once", `op.ownerPersist({ ...q, save() { die(); } }); sc.scheduleTick();`, 1],
    ["right after the transaction: the queued run goes out, once", `sc.scheduleTick(); die();`, 1],
    ["right after the hand-over to the agent: it is not handed over again", `sc.scheduleTick(); if (op.ownerTake("${NAME}").length === 1) die();`, 0],
  ] as const) test(when, async () => {
    const home = mkdtempSync(join(tmpdir(), "sched-kill-"));
    const a = await run(home, SETUP + die); expect([a.signal, a.err]).toEqual(["SIGKILL", ""]);
    const b = await run(home, AGAIN);
    expect(JSON.parse(b.out)).toEqual({ got, runs: ["running"], future: true });
  }, 20_000);
});

describe("missed times", () => {
  test("service off, back within the hour: the newest time runs late", () => {
    const j = add(); go(50 * MIN); restart(); tick();
    expect(runs(j.id)).toEqual([["waiting", "schedule", 1, null]]);
  });
  test("service off longer: all times are one missed line, and the next time is in the future", () => {
    const j = add(); go(3 * 24 * HOUR + 2 * HOUR); restart(); tick();
    expect(runs(j.id)).toEqual([["missed", "schedule", 4, "agentnet was off."]]);
    expect(sc.jobById(j.id)!.nextAt).toBe(T0 + 2 * MIN + 4 * 24 * HOUR); expect(poll()).toEqual([]);
  });
  test("service off over many times of a frequent job: older ones missed, the newest runs", () => {
    const j = add({ when: "every 15 minutes" }); go(2 * HOUR + 5 * MIN); restart(); tick(); // 08:00 to 10:00 = 9 times
    expect(runs(j.id)).toEqual([["waiting", "schedule", 1, null], ["missed", "schedule", 8, "agentnet was off."]]);
    expect(poll()).toHaveLength(1);
  });
  test("a year off with a job for each minute does not stall the service", () => {
    const j = add({ when: "* * * * *" }); go(365 * 24 * HOUR); restart();
    const t = performance.now(); tick(); expect(performance.now() - t).toBeLessThan(1000);
    expect(sc.runsOf(j.id)).toHaveLength(2); expect(sc.jobById(j.id)!.nextAt).toBeGreaterThan(Date.now());
  });
  test("a busy agent gets the run when its turn ends", () => {
    const j = add(); const t = startTurn("own work"); op.setOwnerBusy((n) => st.live().find((s) => s.name === n)?.state === "working");
    go(2 * MIN); tick(); expect(poll()).toEqual([]);
    go(30 * MIN); tick(); endTurn(t); expect(poll()).toHaveLength(1); tick();
    expect(runs(j.id)[0]![0]).toBe("running");
  });
  test("busy for more than 1 hour: missed, and it never comes later", () => {
    const j = add(); const t = startTurn("long work"); op.setOwnerBusy((n) => st.live().find((s) => s.name === n)?.state === "working");
    go(2 * MIN); tick(); go(61 * MIN); tick();
    expect(runs(j.id)).toEqual([["missed", "schedule", 1, "The agent was busy for 1 hour."]]);
    endTurn(t); expect(poll()).toEqual([]);
  });
  test("an agent that does not connect for 1 hour: missed", () => {
    const j = add(); emit("AgentGone", { reason: "lost" }); go(2 * MIN); tick(); go(61 * MIN); tick();
    expect(runs(j.id)).toEqual([["missed", "schedule", 1, "The agent was not connected for 1 hour."]]);
    expect(sc.jobById(j.id)!.state).toBe("on");
  });
  test("the next time while the last run is open is missed; the same miss in a row is one line", () => {
    const j = add({ when: "every 5 minutes" }); go(5 * MIN); tick(); const t = startTurn(poll()[0]!);
    for (let i = 0; i < 3; i++) { go(5 * MIN); tick(); }
    expect(runs(j.id)).toEqual([["missed", "schedule", 3, "The last run was not finished."], ["running", "schedule", 1, null]]);
    endTurn(t); tick(); go(5 * MIN); tick();
    expect(runs(j.id).map((r) => r[0])).toEqual(["waiting", "missed", "ran"]); expect(poll()).toHaveLength(1);
  });
});

describe("an agent that may not be woken", () => {
  test("stopped: missed at once, not queued; the job goes on after Start", () => {
    const j = add(); db().run("UPDATE agents SET desired = 'stopped' WHERE id = ?", [id]);
    go(2 * MIN); tick();
    expect(runs(j.id)).toEqual([["missed", "schedule", 1, "The agent is stopped."]]); expect(op.ownerItems(NAME)).toEqual([]);
    db().run("UPDATE agents SET desired = 'running' WHERE id = ?", [id]);
    go(24 * HOUR); tick(); expect(poll()).toHaveLength(1);
  });
  test("stopped while the run waits: it is taken back", () => {
    const j = add(); go(2 * MIN); tick(); db().run("UPDATE agents SET desired = 'stopped' WHERE id = ?", [id]); tick();
    expect(runs(j.id)).toEqual([["missed", "schedule", 1, "The agent is stopped."]]); expect(poll()).toEqual([]);
  });
  test("waits for the owner after Stop: missed, the hold stays", () => {
    const j = add(); rt.holdForOwner(rt.byName(NAME)!); go(2 * MIN); tick();
    expect(runs(j.id)).toEqual([["missed", "schedule", 1, "The agent waits for you after a Stop."]]);
    expect(st.get(id)!.ownerHoldAt).toBeTruthy(); expect(poll()).toEqual([]);
  });
  test("gone: missed, and the job pauses itself with the reason", () => {
    const j = add(); db().run("UPDATE agents SET archived_at = 1, desired = 'retired' WHERE id = ?", [id]);
    go(2 * MIN); tick();
    expect(runs(j.id)).toEqual([["missed", "schedule", 1, "The agent is gone."]]);
    expect(sc.jobById(j.id)).toMatchObject({ state: "paused", pausedWhy: "The agent is gone.", nextAt: null });
  });
  test("a new agent of the same name gets the job only when it is standing", () => {
    const j = add(), k = add({ name: "Second" });
    db().run("UPDATE agents SET archived_at = 1, desired = 'retired' WHERE id = ?", [id]);
    const next = rt.createAgent({ name: NAME, job: "t", boss: "root", by: "test" }).id; op.setOwnerCapable(NAME, true);
    go(2 * MIN); tick(); expect(sc.jobById(j.id)!.state).toBe("paused"); expect(poll()).toEqual([]);
    db().run("UPDATE agents SET standing = 1 WHERE id = ?", [next]);
    db().run("UPDATE schedules SET paused = 0, next_at = ? WHERE id = ?", [Date.now(), k.id]);
    tick(); expect(sc.jobById(k.id)!.state).toBe("on"); expect(poll()).toHaveLength(1);
  });
});

describe("the owner's actions", () => {
  test("pause stops the times and takes a waiting run back; resume starts from now", () => {
    const j = add(); go(2 * MIN); tick(); expect(sc.pauseJob(j.id)).toMatchObject({ state: "paused", pausedWhy: null, nextAt: null });
    expect(runs(j.id)).toEqual([["missed", "schedule", 1, "You paused the job."]]); expect(poll()).toEqual([]);
    go(3 * 24 * HOUR); tick(); expect(runs(j.id)).toHaveLength(1);
    expect(sc.resumeJob(j.id)).toMatchObject({ state: "on", nextAt: T0 + 2 * MIN + 4 * 24 * HOUR });
    tick(); expect(runs(j.id)).toHaveLength(1);
  });
  test("a job with a new time forgets the old one; a new name or prompt keeps the time", () => {
    const j = add(); expect(sc.editJob(j.id, { name: "Other", prompt: "Do this." })).toMatchObject({ name: "Other", prompt: "Do this.", nextAt: T0 + 2 * MIN });
    expect(sc.editJob(j.id, { when: "every day at 09:00" })).toMatchObject({ cron: "0 9 * * *", nextAt: T0 + 62 * MIN });
    expect(sc.editJob(j.id, { tz: "UTC" })).toMatchObject({ tz: "UTC", nextAt: T0 + 122 * MIN });
    go(2 * MIN); tick(); expect(runs(j.id)).toEqual([]);
  });
  test("run now: at once, next to the schedule, also for a paused job; a second one waits for the first", () => {
    const j = add(); sc.pauseJob(j.id);
    expect(sc.runNow(j.id)).toMatchObject({ job: { state: "paused" }, run: { state: "waiting", by: "owner" } });
    expect(sc.runNow(j.id)).toMatchObject({ status: 409 });
    expect(poll()).toHaveLength(1); expect(sc.runNow(j.id)).toMatchObject({ status: 409 });
  });
  test("run now on an agent that waits after Stop is the owner's word; on a stopped or gone agent it is refused", () => {
    const j = add(); rt.holdForOwner(rt.byName(NAME)!); expect("run" in sc.runNow(j.id)).toBe(true);
    expect(st.get(id)!.ownerHoldAt).toBeNull(); tick(); const t = startTurn(poll()[0]!); endTurn(t); tick();
    db().run("UPDATE agents SET desired = 'stopped' WHERE id = ?", [id]); expect(sc.runNow(j.id)).toMatchObject({ status: 409, error: "The agent is stopped." });
    db().run("UPDATE agents SET archived_at = 1 WHERE id = ?", [id]); expect(sc.runNow(j.id)).toMatchObject({ status: 409, error: "The agent is gone." });
  });
  test("delete takes the job, its runs and a waiting prompt", () => {
    const j = add(); go(2 * MIN); tick(); expect(sc.removeJob(j.id)).toBe(true);
    expect(poll()).toEqual([]); expect(sc.jobById(j.id)).toBeNull(); expect(sc.runsOf(j.id)).toEqual([]); expect(sc.removeJob(j.id)).toBe(false);
  });
  test("the history keeps the newest 50 runs", () => {
    const j = add({ when: "every 5 minutes" });
    for (let i = 0; i < 60; i++) { go(5 * MIN); tick(); const t = startTurn(poll()[0]!); endTurn(t); tick(); }
    expect(db().query("SELECT COUNT(*) AS n FROM schedule_runs WHERE job_id = ?").get(j.id)).toEqual({ n: 50 });
  });
  test("a wrong field is refused with its name", () => {
    const bad = (o: Record<string, unknown>) => sc.addJob({ agent: NAME, name: "a", when: "every hour", prompt: "p", ...o });
    expect(bad({ agent: "nobody" })).toMatchObject({ status: 404, field: "agent" });
    expect(bad({ name: " " })).toMatchObject({ status: 422, field: "name" }); expect(bad({ name: "x".repeat(81) })).toMatchObject({ field: "name" });
    expect(bad({ prompt: "" })).toMatchObject({ status: 422, field: "prompt" }); expect(bad({ prompt: "é".repeat(5000) })).toMatchObject({ field: "prompt" });
    expect(bad({ when: "soon" })).toMatchObject({ status: 422, field: "when" }); expect(bad({ tz: "Mars/Base" })).toMatchObject({ status: 422, field: "tz" });
  });
});
