import { describe, expect, test, beforeEach, spyOn } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-agentnet-"));
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../core/db");
const st = await import("./store");

const T0 = 1_700_000_000_000;
const spawn = (id = "qa-1", ts = T0) => st.emit({ agent: id, type: "AgentSpawned", data: { id, name: id, gen: 1, job: "test", boss: "root" }, source: "spawn", ts });
beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); });

describe("reduce", () => {
  test("context parts: an own-token figure keeps the last breakdown, a Claude Code figure without parts drops it", () => {
    const parts = [{ id: "system_prompt", name: "System prompt", tokens: 60 }];
    const ev = (data: Record<string, unknown>, ts: number) => ({ type: "ContextMeasured", ts, data, source: "mod" as const });
    let s = st.reduce(null, { type: "AgentSpawned", ts: T0, data: { id: "a", name: "a", boss: "root" }, source: "spawn" })!;
    s = st.reduce(s, ev({ tokens: 100, window: 1000, pct: 10, parts }, T0 + 1))!;
    s = st.reduce(s, ev({ tokens: 130, window: 1000, pct: 13, src: "tokens" }, T0 + 2))!;
    expect(s.context).toEqual({ tokens: 130, window: 1000, pct: 13, parts });
    s = st.reduce(s, ev({ tokens: 120, window: 2000, pct: 6 }, T0 + 3))!; // Claude Code's window, our tokens, no parts
    expect(s.context).toEqual({ tokens: 130, window: 2000, pct: 6.5 });
  });
  test("only AgentSpawned creates a snapshot; unknown types are ignored", () => {
    expect(st.reduce(null, { type: "TurnStarted", ts: T0, data: {}, source: "mod" })).toBeNull();
    const s = st.reduce(null, { type: "AgentSpawned", ts: T0, data: { id: "a", name: "a", boss: "root" }, source: "spawn" })!;
    expect(s.life).toBe("starting"); expect(s.state).toBe("idle");
    expect(st.reduce(s, { type: "Nonsense", ts: T0 + 1, data: {}, source: "mod" })).toEqual({ ...s, lastEventAt: T0 + 1 });
  });
  test("a turn carries the session's model: a switch mid-session reaches the card, a turn without one keeps it", () => {
    let s = st.reduce(null, { type: "AgentSpawned", ts: T0, data: { id: "a", name: "a", model: "claude-sonnet-5-5" }, source: "spawn" })!;
    s = st.reduce(s, { type: "AgentConnected", ts: T0 + 1, data: { session: "sid", pid: 42, model: "claude-sonnet-5-5" }, source: "mod" })!;
    s = st.reduce(s, { type: "TurnStarted", ts: T0 + 2, data: { turn: "t1", model: "claude-opus-5-5" }, source: "mod" })!;
    expect(s.model).toBe("claude-opus-5-5");
    s = st.reduce(s, { type: "TurnStarted", ts: T0 + 3, data: { turn: "t2" }, source: "mod" })!;
    expect(s.model).toBe("claude-opus-5-5");
  });
  test("recentTools: the last distinct tools from stored events, newest last, folded on replay", () => {
    const ev = (tool: string, i: number) => ({ type: "ToolFinished", ts: T0 + 10 + i, data: { tool, ok: true }, source: "mod" as const });
    let s = st.reduce(null, { type: "AgentSpawned", ts: T0, data: { id: "a", name: "a" }, source: "spawn" })!;
    expect(s.recentTools ?? []).toEqual([]);
    ["Bash", "mcp__github__list_prs", "Bash", "Read", "mcp__slack__post"].forEach((t, i) => { s = st.reduce(s, ev(t, i))!; });
    expect(s.recentTools).toEqual(["mcp__github__list_prs", "Bash", "Read", "mcp__slack__post"]);
    for (let i = 0; i < 12; i++) s = st.reduce(s, ev("T" + i, 20 + i))!;
    expect(s.recentTools!.length).toBe(st.RECENT_TOOLS_MAX);
    expect(s.recentTools![s.recentTools!.length - 1]).toBe("T11");
  });
  test("a fold stored before recentTools is filled from its stored ToolFinished events at load", () => {
    spawn("old-1");
    ["Bash", "mcp__github__x", "Bash", "Read"].forEach((tool, i) => st.emit({ agent: "old-1", type: "ToolFinished", data: { tool, ok: true }, source: "mod", ts: T0 + 10 + i }));
    st.flush();
    const d = db();
    const j = JSON.parse((d.query("SELECT json FROM agent_status WHERE agent_id = 'old-1'").get() as { json: string }).json); delete j.recentTools;
    d.run("UPDATE agent_status SET json = ? WHERE agent_id = 'old-1'", [JSON.stringify(j)]);
    st._reset();
    expect(st.get("old-1")?.recentTools).toEqual(["mcp__github__x", "Bash", "Read"]);
  });
  test("turn, tool, status and tasks", () => {
    let s = st.reduce(null, { type: "AgentSpawned", ts: T0, data: { id: "a", name: "a" }, source: "spawn" })!;
    s = st.reduce(s, { type: "AgentConnected", ts: T0 + 1, data: { session: "sid", pid: 42, version: "2.1.319" }, source: "mod" })!;
    expect(s.life).toBe("live"); expect(s.pid).toBe(42);
    s = st.reduce(s, { type: "TurnStarted", ts: T0 + 2, data: { turn: "t1", snippet: "fix the bug" }, source: "mod" })!;
    s = st.reduce(s, { type: "ToolStarted", ts: T0 + 3, data: { tool: "Bash", target: "ls", tool_use_id: "u1" }, source: "mod" })!;
    expect(s.state).toBe("working"); expect(st.doing(s)).toBe("Bash · ls"); expect(s.turn?.tools).toBe(1);
    s = st.reduce(s, { type: "ToolFinished", ts: T0 + 4, data: { tool: "Bash", target: "ls", tool_use_id: "u1", ok: true, ms: 9 }, source: "mod" })!;
    expect(s.action).toBeNull(); expect(s.lastTool?.ms).toBe(9);
    s = st.reduce(s, { type: "TaskAdded", ts: T0 + 5, data: { text: "write tests" }, source: "mcp" })!;
    s = st.reduce(s, { type: "TaskStarted", ts: T0 + 6, data: { id: 1 }, source: "mcp" })!;
    expect(s.tasks).toEqual([{ id: 1, text: "write tests", status: "in_progress", startedAt: T0 + 6 }]);
    s = st.reduce(s, { type: "TaskDone", ts: T0 + 7, data: { id: 1 }, source: "mcp" })!;
    expect(s.tasks).toEqual([{ id: 1, text: "write tests", status: "done", startedAt: T0 + 6, doneAt: T0 + 7 }]);
    s = st.reduce(s, { type: "StatusReported", ts: T0 + 7, data: { doing: "halfway", progress: 50 }, source: "mcp" })!;
    expect(st.doing(s, T0 + 8)).toBe("halfway");
    s = st.reduce(s, { type: "TurnEnded", ts: T0 + 8, data: { reason: "answer" }, source: "mod" })!;
    expect(s.state).toBe("idle"); expect(s.turn).toBeNull();
    s = st.reduce(s, { type: "AgentGone", ts: T0 + 9, data: { reason: "exit" }, source: "service" })!;
    expect(s.life).toBe("gone"); expect(s.goneReason).toBe("exit");
  });
});

describe("bg rows", () => {
  const base = () => st.reduce(null, { type: "AgentSpawned", ts: T0, data: { id: "a", name: "a" }, source: "spawn" })!;
  const bg = (s: ReturnType<typeof base>, ts: number, d: Record<string, unknown>) => st.reduce(s, { type: "BgUpdated", ts, data: d, source: "hook" })!;
  test("a row keeps the call that started it, and a subagent row turns fork when a later say names it so", () => {
    let s = bg(base(), T0 + 10, { id: "sa:1", kind: "subagent", label: "side thread", state: "running" });
    s = bg(s, T0 + 20, { id: "sa:1", kind: "fork", state: "running", call: "toolu_1" });
    expect(s.bg![0]).toMatchObject({ kind: "fork", call: "toolu_1", startedAt: T0 + 10 });
    s = bg(s, T0 + 30, { id: "sa:1", kind: "subagent", state: "done" });
    expect(s.bg![0]).toMatchObject({ kind: "fork", call: "toolu_1", state: "done" });
  });
  test("running -> done keeps startedAt, sets endedAt; a late running never revives", () => {
    let s = bg(base(), T0 + 10, { id: "b1", kind: "shell", label: "sleep 60", state: "running" });
    expect(s.bg).toEqual([{ id: "b1", kind: "shell", label: "sleep 60", state: "running", startedAt: T0 + 10, endedAt: null }]);
    s = bg(s, T0 + 70, { id: "b1", kind: "shell", state: "done" });
    expect(s.bg![0]).toMatchObject({ label: "sleep 60", state: "done", startedAt: T0 + 10, endedAt: T0 + 70 });
    s = bg(s, T0 + 80, { id: "b1", kind: "shell", state: "running" });
    expect(s.bg![0]!.state).toBe("done");
  });
  test("a raw command keeps cmd; the summary replaces only the label; a repeat of the command does not undo it", () => {
    let s = bg(base(), T0, { id: "b", kind: "shell", label: "until grep -q DONE log", raw: true, state: "running" });
    expect(s.bg![0]).toMatchObject({ label: "until grep -q DONE log", cmd: "until grep -q DONE log", state: "running" });
    s = bg(s, T0 + 5, { id: "b", sum: "Waits for the render to finish" });
    expect(s.bg![0]).toMatchObject({ label: "Waits for the render to finish", cmd: "until grep -q DONE log", state: "running", startedAt: T0 });
    s = bg(s, T0 + 9, { id: "b", kind: "shell", label: "until grep -q DONE log", state: "done" }); // the hook repeats the remembered command
    expect(s.bg![0]).toMatchObject({ label: "Waits for the render to finish", state: "done" });
    expect(bg(s, T0 + 10, { id: "gone", sum: "x" }).bg).toEqual(s.bg); // no such row: ignored
    expect(bg(base(), T0, { id: "d", kind: "shell", label: "Build the site", state: "running" }).bg![0]!.cmd).toBeUndefined(); // a described job has no cmd
  });
  test("finished rows leave after 2 min; bad kind or state is ignored; capped", () => {
    let s = bg(base(), T0, { id: "x", kind: "monitor", label: "m", state: "killed" });
    s = bg(s, T0 + st.BG_KEEP_MS + 1, { id: "y", kind: "subagent", label: "s", state: "running" });
    expect(s.bg!.map((b) => b.id)).toEqual(["y"]);
    expect(bg(s, T0 + 1e6, { id: "z", kind: "nope", state: "running" }).bg).toEqual(s.bg);
    for (let i = 0; i < 20; i++) s = bg(s, T0 + 1e6 + i, { id: "r" + i, kind: "shell", label: "l", state: "running" });
    expect(s.bg!.length).toBe(st.BG_MAX);
  });
});

describe("writer", () => {
  test("fold(all events) == agent_status, and duplicates are ignored", () => {
    spawn();
    st.emit({ agent: "qa-1", type: "AgentConnected", data: { session: "s", pid: 7 }, source: "mod", ts: T0 + 1, dedup: "hello:s" });
    st.emit({ agent: "qa-1", type: "AgentConnected", data: { session: "s", pid: 7 }, source: "mod", ts: T0 + 2, dedup: "hello:s" }); // duplicate
    st.emit({ agent: "qa-1", type: "TurnStarted", data: { turn: "t" }, source: "mod", ts: T0 + 3, dedup: "turn:t:start" });
    st.emit({ agent: "qa-1", type: "TaskAdded", data: { text: "a" }, source: "mcp", ts: T0 + 4, dedup: "task:qa-1:op1" });
    st.emit({ agent: "qa-1", type: "TaskAdded", data: { text: "a" }, source: "mcp", ts: T0 + 5, dedup: "task:qa-1:op1" }); // retry
    const patches = st.flush();
    expect(patches).toHaveLength(1);
    const s = st.get("qa-1")!;
    expect(s.v).toBe(4); expect(s.tasks).toHaveLength(1); expect(s.lastEventAt).toBe(T0 + 4);
    const rebuilt = st.rebuild().get("qa-1")!;
    expect(rebuilt).toEqual(s);
    expect(st.events("qa-1")).toHaveLength(4);
  });
  test("out of order: a late ToolStarted after its ToolFinished is dropped; transient starts are not stored", () => {
    spawn();
    st.emit({ agent: "qa-1", type: "ToolFinished", data: { tool: "Read", tool_use_id: "u9", ok: true }, source: "mod", ts: T0 + 2, dedup: "post:u9" });
    st.emit({ agent: "qa-1", type: "ToolStarted", data: { tool: "Read", tool_use_id: "u9" }, source: "mod", ts: T0 + 1, transient: true });
    st.emit({ agent: "qa-1", type: "ToolStarted", data: { tool: "Grep", tool_use_id: "u10" }, source: "mod", ts: T0 + 3, transient: true });
    st.flush();
    const s = st.get("qa-1")!;
    expect(s.action?.tool).toBe("Grep"); expect(s.lastTool?.tool).toBe("Read");
    expect(st.events("qa-1").map((e) => e.type)).toEqual(["AgentSpawned", "ToolFinished"]);
  });
  test("events for an unknown agent are dropped; gone agents leave live()", () => {
    st.emit({ agent: "ghost", type: "TurnStarted", data: {}, source: "mod" });
    spawn("a"); spawn("b");
    st.emit({ agent: "b", type: "AgentGone", data: { reason: "killed" }, source: "service" });
    const seen: string[] = []; const off = st.onPatch((ps) => ps.forEach((p) => seen.push(`${p.id}:${p.removed}`)));
    st.flush(); off();
    expect(st.get("ghost")).toBeNull();
    expect(st.live().map((s) => s.id)).toEqual(["a"]);
    expect(st.all()).toHaveLength(2);
    expect(seen.sort()).toEqual(["a:false", "b:true"]);
    expect(st.lastSeq()).toBe(3);
  });
  test("the timer drains on its own", async () => {
    spawn();
    await Bun.sleep(st.DRAIN_MS + 30);
    expect(st.get("qa-1")?.life).toBe("starting");
  });
});

describe("progressPct", () => {
  const mk = (statuses: Array<"pending" | "in_progress" | "done">, progress: number | null, repTurn = 3, turns = 3) => ({
    tasks: statuses.map((status, i) => ({ id: i + 1, text: "t" + i, status })), turns,
    reported: progress == null ? null : { doing: null, progress, phase: null, blockedOn: null, at: T0, turn: repTurn },
  });
  test("1/8 done + 55% on the current task = 19%", () => {
    expect(st.progressPct(mk(["done", "in_progress", ...Array(6).fill("pending")], 55))).toBe(19);
  });
  test("no tasks = null, even with a self-reported %", () => { expect(st.progressPct(mk([], 55))).toBeNull(); });
  test("all done = 100", () => { expect(st.progressPct(mk(Array(8).fill("done"), 40))).toBe(100); });
  test("a stale report (2+ turns old) or several tasks in progress is ignored", () => {
    expect(st.progressPct(mk(["done", "in_progress", ...Array(6).fill("pending")], 55, 1, 3))).toBe(13);
    expect(st.progressPct(mk(["done", "in_progress", "in_progress", ...Array(5).fill("pending")], 55))).toBe(13);
  });
});

describe("stale reports", () => {
  const base = () => {
    let s = st.reduce(null, { type: "AgentSpawned", ts: T0, data: { id: "a", name: "a" }, source: "spawn" })!;
    s = st.reduce(s, { type: "AgentConnected", ts: T0 + 1, data: {}, source: "mod" })!;
    return st.reduce(s, { type: "TurnStarted", ts: T0 + 2, data: { turn: "t1" }, source: "mod" })!;
  };
  const ev = (s: ReturnType<typeof base>, type: string, ms: number, data: Record<string, unknown> = {}) => st.reduce(s, { type, ts: T0 + ms, data, source: "mod" })!;
  test("blocked clears on a successful tool call more than 60 s after the report, not before", () => {
    let s = ev(base(), "StatusReported", 1000, { doing: "waiting for the iPad", blockedOn: "iPad locked" });
    expect(s.state).toBe("blocked");
    s = ev(s, "ToolFinished", 1000 + 30_000, { tool: "Bash", ok: true }); expect(s.state).toBe("blocked"); // too soon
    s = ev(s, "ToolFinished", 1000 + 61_000, { tool: "Bash", ok: false }); expect(s.state).toBe("blocked"); // failed call does not clear
    s = ev(s, "ToolFinished", 1000 + 62_000, { tool: "Bash", ok: true }); expect(s.state).toBe("working"); expect(s.reported?.blockedOn).toBeNull();
  });
  test("a task start or done supersedes the report; doing falls back to the task, then the tool", () => {
    let s = ev(base(), "TaskAdded", 100, { id: 1, text: "Pedals v3" });
    s = ev(s, "StatusReported", 1000, { doing: "Pedals v2 built; waiting", blockedOn: "iPad locked" });
    expect(st.doing(s, T0 + 2000)).toBe("Pedals v2 built; waiting");
    s = ev(s, "TaskStarted", 5000, { id: 1 });
    expect(s.reported?.expired).toBe(true); expect(s.reported?.blockedOn).toBeNull(); expect(s.state).toBe("working");
    expect(st.doing(s, T0 + 6000)).toBe("Pedals v3 (task)");
  });
  test("more than 3 min of tool activity, or a message acted on, expires it; age alone hides it from doing", () => {
    let s = ev(base(), "StatusReported", 1000, { doing: "refactoring" });
    expect(st.doing(s, T0 + 1000 + 181_000)).not.toBe("refactoring"); // age
    expect(ev(s, "ToolStarted", 1000 + 181_000, { tool: "Edit" }).reported?.expired).toBe(true);
    let m = ev(s, "MessageReceived", 5000, { msg_id: 1, peer: "root", kind: "info" }); expect(m.reported?.expired).toBeFalsy(); // received, not yet acted on
    m = ev(m, "ToolStarted", 6000, { tool: "Read" }); expect(m.reported?.expired).toBe(true);
  });
  test("a new report replaces an expired one", () => {
    let s = ev(base(), "StatusReported", 1000, { doing: "old", blockedOn: "x" });
    s = ev(s, "TaskDone", 2000, { id: 9 }); expect(s.reported?.expired).toBe(true);
    s = ev(s, "StatusReported", 3000, { doing: "new" }); expect(s.reported?.expired).toBeUndefined(); expect(st.doing(s, T0 + 4000)).toBe("new");
  });
});

describe("waiting on background work", () => {
  const run = (s: ReturnType<typeof st.reduce>, type: string, ts: number, data: Record<string, unknown> = {}) => st.reduce(s, { type, ts, data, source: "mod" })!;
  /** A live agent in a turn that has started one background shell. */
  const inTurn = () => {
    let s = run(null, "AgentSpawned", T0, { id: "a", name: "a" });
    s = run(s, "AgentConnected", T0 + 1, { session: "sid", pid: 42 });
    s = run(s, "TurnStarted", T0 + 2, { turn: "t1" });
    return run(s, "BgUpdated", T0 + 3, { id: "bg:1", kind: "shell", label: "tests", state: "running" });
  };
  const ended = () => run(inTurn(), "TurnEnded", T0 + 10, { reason: "answer" });

  test("a turn that ends on a running shell stays busy and says what it waits on", () => {
    expect(inTurn().waitingOn).toBeUndefined(); // in a turn it is simply working
    const s = ended();
    expect(s).toMatchObject({ state: "working", waitingOn: "Waiting on 1 shell", stateSince: T0 + 10, turn: null });
  });
  test("the words count the jobs, by kind or all together; the wait keeps its start", () => {
    let s = run(ended(), "BgUpdated", T0 + 20, { id: "bg:2", kind: "shell", label: "build", state: "running" });
    expect(s).toMatchObject({ waitingOn: "Waiting on 2 shells", stateSince: T0 + 10 });
    s = run(s, "BgUpdated", T0 + 30, { id: "sa:3", kind: "subagent", label: "review", state: "running" });
    expect(s.waitingOn).toBe("Waiting on 3 jobs");
  });
  test("the last job ending makes it idle; an earlier one does not", () => {
    let s = run(ended(), "BgUpdated", T0 + 20, { id: "bg:2", kind: "shell", label: "build", state: "running" });
    s = run(s, "BgUpdated", T0 + 30, { id: "bg:1", kind: "shell", state: "done" });
    expect(s).toMatchObject({ state: "working", waitingOn: "Waiting on 1 shell" });
    s = run(s, "BgUpdated", T0 + 40, { id: "bg:2", kind: "shell", state: "failed" });
    expect(s).toMatchObject({ state: "idle", waitingOn: null, stateSince: T0 + 40 });
  });
  test("the turn that the job's end starts is plain working", () => {
    let s = run(ended(), "BgUpdated", T0 + 20, { id: "bg:1", kind: "shell", state: "done" });
    s = run(s, "TurnStarted", T0 + 21, { turn: "t2" });
    expect(s).toMatchObject({ state: "working", waitingOn: null });
    s = run(s, "TurnEnded", T0 + 30);
    expect(s).toMatchObject({ state: "idle", waitingOn: null });
  });
  test("a turn that opens while a job runs drops the words", () => {
    const s = run(ended(), "TurnStarted", T0 + 20, { turn: "t2" });
    expect(s).toMatchObject({ state: "working", waitingOn: null });
  });
  test("a gone agent's leftover rows never keep it busy; the same process coming back waits again", () => {
    let s = run(ended(), "AgentGone", T0 + 20, { reason: "lost" });
    expect(s).toMatchObject({ life: "gone", state: "idle", waitingOn: null });
    s = run(s, "BgUpdated", T0 + 25, { id: "bg:9", kind: "shell", label: "late", state: "running" }); // a late hook post
    expect(s).toMatchObject({ state: "idle", waitingOn: null });
    s = run(s, "AgentConnected", T0 + 30, { session: "sid", pid: 42 });
    expect(s.state).toBe("working");
    s = run(s, "AgentConnected", T0 + 40, { session: "new", pid: 43 }); // another process: the old jobs are not watched
    expect(s).toMatchObject({ state: "idle", waitingOn: null });
  });
  test("an activity reconcile to idle does not flip a waiting agent back", () => {
    const s = run(ended(), "ActivityReconciled", T0 + 20, { state: "idle" });
    expect(s).toMatchObject({ state: "working", waitingOn: "Waiting on 1 shell", stateSince: T0 + 10 });
  });
  test("a row running for an hour is stale and keeps nobody busy", () => {
    const s = run(ended(), "ActivityReconciled", T0 + 3 + st.BG_STALE_MS, { state: "idle" });
    expect(s).toMatchObject({ state: "idle", waitingOn: null });
  });
  test("a blocked report wins over the wait", () => {
    let s = run(inTurn(), "StatusReported", T0 + 5, { blockedOn: "a password" });
    s = run(s, "TurnEnded", T0 + 10);
    expect(s.state).toBe("idle"); expect(s.waitingOn ?? null).toBeNull();
  });
});

describe("a background agent that outlives the first look", () => {
  const run = (s: ReturnType<typeof st.reduce>, type: string, ts: number, data: Record<string, unknown> = {}) => st.reduce(s, { type, ts, data, source: "hook" })!;
  const sa = { id: "sa:1", kind: "subagent", label: "review" };
  const waiting = () => {
    let s = run(null, "AgentSpawned", T0, { id: "a", name: "a" });
    s = run(s, "AgentConnected", T0 + 1, { session: "sid", pid: 42 });
    s = run(s, "BgUpdated", T0 + 2, { ...sa, state: "running" });
    return run(s, "TurnEnded", T0 + 3, { reason: "answer" });
  };
  test("a row said running again counts past the hour; a silent one still goes stale", () => {
    const s = run(waiting(), "BgUpdated", T0 + st.BG_STALE_MS - 1000, { ...sa, state: "running" });
    expect(st.waitingOn(s, T0 + st.BG_STALE_MS + 60_000)).toBe("Waiting on 1 subagent");
    expect(st.waitingOn(s, T0 + 2 * st.BG_STALE_MS)).toBeNull();
    expect(st.waitingOn(waiting(), T0 + st.BG_STALE_MS + 60_000)).toBeNull();
    expect(s.bg![0]!.startedAt).toBe(T0 + 2); // the age shown stays the real one
  });
  test("a resumed agent runs again under its id; without the flag a late running still revives nothing", () => {
    const done = run(waiting(), "BgUpdated", T0 + 10, { ...sa, state: "done" });
    expect(run(done, "BgUpdated", T0 + 20, { ...sa, state: "running" }).bg![0]!.state).toBe("done");
    const again = run(done, "BgUpdated", T0 + 20, { ...sa, state: "running", resumed: true });
    expect(again.bg![0]).toMatchObject({ state: "running", startedAt: T0 + 20, endedAt: null });
    expect(again).toMatchObject({ state: "working", waitingOn: "Waiting on 1 subagent" });
    expect(run(again, "BgUpdated", T0 + 30, { ...sa, state: "done" }).bg![0]!.endedAt).toBe(T0 + 30);
  });
});

test("onBoard drops retired agents with one agents statement", () => {
  for (const id of ["retired", "kept", "lost", "bare"]) spawn(id);
  for (const id of ["kept", "lost"]) st.emit({ agent: id, type: "AgentGone", data: { reason: "exit" }, source: "service" });
  st.flush();
  const row = db().query("INSERT INTO agents (id, name, gen, spawned_at, desired) VALUES (?, ?, 1, ?, ?)");
  row.run("retired", "retired", T0, "retired");
  row.run("kept", "kept", T0, "running"); // gone, but the row says running: stays
  const query = spyOn(db(), "query");
  const ids = st.onBoard().map((s) => s.id);
  const asked = query.mock.calls.filter((c) => /FROM agents\b/.test(String(c[0]))).length;
  query.mockRestore();
  expect(ids).toEqual(["kept", "bare"]); // no row: "lost" is gone so it leaves, "bare" stays
  expect(asked).toBe(1);
});

describe("a TurnEnded for a turn that is not open (AGENT-1265)", () => {
  const run = (s: ReturnType<typeof st.reduce>, type: string, ts: number, data: Record<string, unknown> = {}) => st.reduce(s, { type, ts, data, source: "mod" })!;
  test("on an idle agent it changes nothing visible: state, turns and since", () => {
    let s = run(null, "AgentSpawned", T0, { id: "a", name: "a" });
    s = run(s, "AgentConnected", T0 + 1, { session: "sid", pid: 42 });
    s = run(s, "TurnStarted", T0 + 2, { turn: "t1" });
    s = run(s, "TurnEnded", T0 + 5, { turn: "t1", reason: "answer" });
    const before = JSON.stringify({ state: s.state, since: s.stateSince, turns: s.turns, turn: s.turn, action: s.action, cost: s.cost, lastMsg: s.lastMsg });
    const again = run(s, "TurnEnded", T0 + 9, { turn: "no-such-turn@123", reason: "answer", text: "x" });
    expect(JSON.stringify({ state: again.state, since: again.stateSince, turns: again.turns, turn: again.turn, action: again.action, cost: again.cost, lastMsg: again.lastMsg })).toBe(before);
  });
});
