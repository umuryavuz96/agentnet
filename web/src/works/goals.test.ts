import { describe, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { goalKey, goalOfKey, goalState, loadGoals, goals, loadGoal, rowAgents, rowCounts, rowId, ticketRows, ticketWorks, workRows } = await import("./goals");
type Row = Parameters<typeof workRows>[1][number];
type Work = Parameters<typeof workRows>[0][number];

const row = (id: number, text: string, status: Row["status"], updated_at: number, jobs = 0, title = text): Row =>
  ({ id, text, title, status, source: "telegram", created_at: updated_at, updated_at, counts: { owner: 1, files: 0, features: 0, designs: 0, jobs }, jobs: [] });
const work = (id: number, title: string, state: Work["state"], updatedAt: number, pinned = false): Work =>
  ({ id, title, state, updatedAt, doneAt: state === "done" ? updatedAt : null, pinned, project: null, chats: [], chip: { label: title, questions: 0, percent: null } }) as unknown as Work;
const ids = (gs: ReturnType<typeof workRows>) => gs.map((g) => [g.id, g.list.map((r) => (r.kind === "goal" ? `G${r.g.id}` : `W${r.w.id}`))]);

describe("goal works in the Works list", () => {
  test("a goal's panel key is g<n> and reads back; a work id or another key is not a goal", () => {
    expect(goalKey(12)).toBe("g12");
    expect(goalOfKey("g12")).toBe(12);
    expect(goalOfKey("12")).toBeNull();
    expect(goalOfKey("home")).toBeNull();
  });
  test("open, doing and stuck are active; done and dropped are done; a goal is never paused", () => {
    expect(["open", "doing", "stuck"].map((s) => goalState(s as Row["status"]))).toEqual(["active", "active", "active"]);
    expect(goalState("done")).toBe("done");
    expect(goalState("dropped")).toBe("done");
  });
  test("goals sit in the works' own groups, untracked, by last change; pinned works stay on top", () => {
    const ws = [work(1, "PROJ-1 login page", "active", 250), work(2, "Old ticket", "done", 50), work(3, "Pinned board", "active", 10, true), work(4, "Paused one", "paused", 90)];
    const gs = [row(1, "fix the header please", "done", 100), row(3, "voice transcript about goals", "doing", 300, 2, "Goals as work rows"), row(2, "make the chat faster", "open", 200)];
    expect(ids(workRows(ws, gs, "", "all"))).toEqual([["active", ["W3", "G3", "W1", "G2"]], ["paused", ["W4"]], ["done", ["G1", "W2"]]]);
    expect(workRows(ws, gs, "", "all")[0]!.label).toBe("Active");
    expect(ids(workRows(ws, gs, "", "done"))).toEqual([["done", ["G1", "W2"]]]);
    expect(ids(workRows([], gs, "", "paused"))).toEqual([["paused", []]]);
    expect(rowCounts(ws, gs)).toEqual({ active: 4, paused: 1, done: 2 });
  });
  test("search matches a goal by its title, the owner's words or G<n>, and a work as before", () => {
    const ws = [work(1, "PROJ-1 login page", "active", 250)];
    const gs = [row(3, "voice transcript about goals", "doing", 300, 2, "Goals as work rows"), row(2, "make the chat faster", "open", 200, 0, "Faster chat")];
    expect(ids(workRows(ws, gs, "work rows", "all"))[0]).toEqual(["active", ["G3"]]);
    expect(ids(workRows(ws, gs, "transcript", "all"))[0]).toEqual(["active", ["G3"]]);
    expect(ids(workRows(ws, gs, "g2", "all"))[0]).toEqual(["active", ["G2"]]);
    expect(ids(workRows(ws, gs, "login", "all"))[0]).toEqual(["active", ["W1"]]);
  });
  test("one row standard: id first as text (W<n>, G<n>), and the agents who worked on it, newest first, once each", () => {
    const w = { ...work(60, "PROJ-1 login page", "active", 250), chats: [{ agent: "web-dev-1" }, { agent: "qa-1" }] } as unknown as Work;
    const g = { ...row(524, "goals as rows", "doing", 300), jobs: [{ agent: "web-dev-a", job: 1, state: "done" }, { agent: "web-dev-b", job: 1, state: "open" }, { agent: "web-dev-a", job: 2, state: "open" }] };
    expect(rowId({ kind: "work", w })).toBe("W60");
    expect(rowId({ kind: "goal", g })).toBe("G524");
    expect(rowAgents({ kind: "work", w })).toEqual(["web-dev-1", "qa-1"]);
    expect(rowAgents({ kind: "goal", g })).toEqual(["web-dev-a", "web-dev-b"]);
    // a work with a lead: the lead first, then its copies (lead-layer spec 3.4)
    const led = { ...g, agents: [{ name: "lead-1", lead: true, copyOf: null, live: true }, { name: "lead-1-c2", lead: false, copyOf: "lead-1", live: true }] };
    expect(rowAgents({ kind: "goal", g: led })).toEqual(["lead-1", "lead-1-c2"]);
  });
  test("a work split into 3 tickets: one row for the work, its 3 tickets as child rows; a search for a ticket keeps its work", () => {
    const parent = { ...row(10, "split me", "doing", 500), tickets: { done: 1, total: 3 } };
    const kids = [3, 1, 2].map((k) => ({ ...row(10 + k, `ticket ${k}`, k === 1 ? "done" : "open", 400 + k), parent_id: 10 }));
    const gs = [parent, ...kids, row(20, "other", "open", 100)] as Row[];
    expect(ids(workRows([], gs, "", "all"))[0]).toEqual(["active", ["G10", "G20"]]);
    expect(ticketRows({ kind: "goal", g: parent as Row }, gs).map((t) => t.id)).toEqual([11, 12, 13]);
    expect(ids(workRows([], gs, "ticket 2", "all"))[0]).toEqual(["active", ["G10"]]);
    // a ticket whose work is not in the list stays a row of its own
    expect(ids(workRows([], kids as Row[], "", "all")).flatMap(([, l]) => l as string[]).sort()).toEqual(["G11", "G12", "G13"]);
  });
  test("a ticket with a tracked work: one row, the child under its work, with no top row of its own (G596)", () => {
    const parent = { ...row(10, "split me", "doing", 500), tickets: { done: 0, total: 1 } };
    const ticket = { ...row(11, "ticket one", "doing", 400), parent_id: 10 };
    const w = { ...work(70, "login page", "active", 600), goalId: 11 } as Work;
    const gs = [parent, ticket] as Row[];
    expect(ids(workRows([w], gs, "", "all"))[0]).toEqual(["active", ["G10"]]);
    expect(ids(workRows([w], gs, "login", "all"))[0]).toEqual(["active", ["G10"]]); // the work's words keep the parent row
    expect(ticketWorks([w], gs).get(11)?.id).toBe(70); // the child row carries the work
    expect(rowCounts([w], gs).active).toBe(1); // the nested child adds nothing (G810)
    // the parent is not listed: the work stays the ticket's one row
    expect(ids(workRows([w], [ticket] as Row[], "", "all"))[0]).toEqual(["active", ["W70"]]);
  });
  test("the header counts are the list's group lengths: a nested ticket with a tracked work adds nothing (G810)", () => {
    const parent = { ...row(10, "split me", "doing", 500), tickets: { done: 1, total: 2 } };
    const kids = [{ ...row(11, "ticket one", "doing", 400), parent_id: 10 }, { ...row(12, "ticket two", "done", 300), parent_id: 10 }];
    const ws = [{ ...work(70, "login page", "active", 600), goalId: 11 } as Work, { ...work(71, "old page", "done", 200), goalId: 12 } as Work];
    const gs = [parent, ...kids, row(20, "other", "done", 100)] as Row[];
    expect(rowCounts(ws, gs)).toEqual({ active: 1, paused: 0, done: 1 });
    expect(rowCounts(ws, gs)).toEqual(Object.fromEntries(workRows(ws, gs, "", "all").map((g) => [g.id, g.list.length])) as never);
  });
});

describe("goal reads", () => {
  test("the list read keeps the goals and pages on with next_cursor", async () => {
    const asked: string[] = [];
    const get = (async (p: string) => { asked.push(p); return p.includes("cursor=") ? { goals: [row(1, "a", "done", 1)], next_cursor: null } : { goals: [row(2, "b", "open", 2)], next_cursor: "1" }; }) as never;
    await loadGoals(get);
    expect(asked).toEqual(["v1/panel/goal-works?limit=100", "v1/panel/goal-works?limit=100&cursor=1"]);
    expect(goals.list.map((g) => g.id)).toEqual([2, 1]);
    expect(goals.enabled).toBe(true);
  });
  test("a service without the route leaves the list off, not broken", async () => {
    goals.enabled = null; goals.list = [];
    await loadGoals((async () => { throw new Error("HTTP 404"); }) as never);
    expect(goals.enabled).toBe(false);
  });
  test("one goal's parts are read once and kept by id", async () => {
    let n = 0;
    const get = (async (p: string) => { n++; expect(p).toBe("v1/panel/goal-works/7"); return { goal: { id: 7 }, owner: [], decisions: [], features: [], designs: [], jobs: [] }; }) as never;
    await loadGoal(7, get);
    expect(goals.detail[7]?.goal.id).toBe(7);
    expect(n).toBe(1);
  });
});
