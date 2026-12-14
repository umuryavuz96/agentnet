import { describe, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { epicAgents, goalKey, goalOfKey, goalState, levelOf, loadGoals, goals, loadGoal, projectGroups, projectLast, projectOpenByDefault, projectLine, rowAgents, rowCounts, rowId, ticketRows, ticketWorks, workRows } = await import("./goals");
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

describe("the Works list by project (AGENT-1161)", () => {
  // made-up data: two projects (one done), epics with tickets, and goals in no project
  const tree = (): Row[] => [
    { ...row(100, "Garden planner", "doing", 900), kind: "project", tickets: { done: 0, total: 2 }, leaves: { done: 1, total: 3 } },
    { ...row(101, "Seed list page", "doing", 800), parent_id: 100, project_id: 100, lead: "lead-a", tickets: { done: 1, total: 2 }, leaves: { done: 1, total: 2 } },
    { ...row(102, "Watering reminders", "open", 850), parent_id: 100, project_id: 100, lead: null, tickets: null, leaves: { done: 0, total: 1 } },
    { ...row(103, "Seed list layout", "done", 700), parent_id: 101, project_id: 100 },
    { ...row(104, "Seed list search", "doing", 750), parent_id: 101, project_id: 100 },
    { ...row(110, "Old bird feeder app", "done", 300), kind: "project", tickets: { done: 1, total: 1 }, leaves: { done: 1, total: 1 } },
    { ...row(111, "Feeder map", "done", 290), parent_id: 110, project_id: 110 },
    row(120, "fix the footer colour", "doing", 950),
    row(121, "old cleanup", "done", 100),
  ] as Row[];
  const shape = (g: ReturnType<typeof projectGroups>) => ({
    projects: g.projects.map((s) => [s.id, s.list.map((n) => [`G${n.p.id}`, n.epics.map((e) => rowId(e))])]),
    none: g.none.map(rowId),
  });
  test("levels: a project, its epics, their tickets; a goal with no parent has none", () => {
    const gs = tree(), by = new Map(gs.map((g) => [g.id, g]));
    expect([100, 101, 103, 120].map((id) => levelOf(by.get(id)!, by))).toEqual(["project", "epic", "ticket", null]);
  });
  test("projects sit in their state groups with their epics, live epics first, newest activity first; the rest is one last No project list", () => {
    expect(shape(projectGroups([], tree(), "", "all"))).toEqual({
      projects: [["active", [["G100", ["G102", "G101"]]]], ["paused", []], ["done", [["G110", ["G111"]]]]],
      none: ["G120", "G121"],
    });
  });
  test("the state filter keeps projects and no-project rows of that state", () => {
    expect(shape(projectGroups([], tree(), "", "done"))).toEqual({ projects: [["done", [["G110", ["G111"]]]]], none: ["G121"] });
    expect(shape(projectGroups([], tree(), "", "active"))).toEqual({ projects: [["active", [["G100", ["G102", "G101"]]]]], none: ["G120"] });
  });
  test("search: a project name keeps all its epics; an epic or a ticket word keeps only that epic", () => {
    expect(shape(projectGroups([], tree(), "garden", "all")).projects[0]).toEqual(["active", [["G100", ["G102", "G101"]]]]);
    expect(shape(projectGroups([], tree(), "watering", "all")).projects[0]).toEqual(["active", [["G100", ["G102"]]]]);
    expect(shape(projectGroups([], tree(), "layout", "all")).projects[0]).toEqual(["active", [["G100", ["G101"]]]]);
    expect(shape(projectGroups([], tree(), "footer", "all"))).toEqual({ projects: [["active", []], ["paused", []], ["done", []]], none: ["G120"] });
  });
  test("an epic with a tracked work is that work's row; the work leaves the No project list", () => {
    const w = { ...work(9, "Seed list work", "active", 990), goalId: 101 } as Work;
    const g = projectGroups([w, work(8, "loose work", "active", 10)], tree(), "", "all");
    expect(g.projects[0]!.list[0]!.epics.map((r) => [rowId(r), r.kind])).toEqual([["G101", "work"], ["G102", "goal"]]); // the work's 990 is newer than G102's 850 // a work is named by its goal (one id)
    expect(g.none.map(rowId)).toEqual(["G120", "W8", "G121"]);
  });
  test("the epic's tickets are its child rows; its agents start with the lead, then the ticket agents, once each", () => {
    const gs = tree();
    gs[1] = { ...gs[1]!, agents: [{ name: "lead-a", lead: true, copyOf: null, live: true }] };
    gs[3] = { ...gs[3]!, ticket: { agent: "dev-b" } } as Row; gs[4] = { ...gs[4]!, ticket: { agent: "dev-c" } } as Row;
    const epic = projectGroups([], gs, "", "all").projects[0]!.list[0]!.epics.find((r) => r.g!.id === 101)!;
    expect(ticketRows(epic, gs).map((t) => t.id)).toEqual([103, 104]);
    expect(epicAgents(epic, gs)).toEqual(["lead-a", "dev-b", "dev-c"]);
  });
  test("under All a dropped goal in no project is left out (so not counted); under Done it shows", () => {
    const gs = [...tree(), row(122, "dropped idea", "dropped", 960)] as Row[];
    expect(projectGroups([], gs, "", "all").none.map(rowId)).toEqual(["G120", "G121"]);
    expect(projectGroups([], gs, "", "done").none.map(rowId)).toEqual(["G122", "G121"]);
  });
  test("an open project: live epics, then done epics behind their own list; each newest first", () => {
    const gs = [...tree(), { ...row(105, "Old seed import", "done", 990), parent_id: 100, project_id: 100 }, { ...row(106, "Old seed export", "done", 200), parent_id: 100, project_id: 100 }] as Row[];
    const n = projectGroups([], gs, "", "all").projects[0]!.list[0]!;
    expect([n.live.map(rowId), n.done.map(rowId)]).toEqual([["G102", "G101"], ["G105", "G106"]]);
    expect(n.epics.map(rowId)).toEqual(["G102", "G101", "G105", "G106"]);
  });
  test("a project's last activity is its newest goal; projects sort by it; only one with a live epic starts open", () => {
    const gs = tree();
    gs[7] = { ...gs[7]!, updated_at: 10 }; gs[6] = { ...gs[6]!, updated_at: 5000 }; // the done project's epic changed last
    expect(projectLast(gs[5]!, gs)).toBe(5000);
    const g = projectGroups([], gs, "", "all");
    expect(g.projects[0]!.list.map((n) => [n.p.id, n.last, projectOpenByDefault(n)])).toEqual([[100, 900, true]]);
    expect(g.projects[2]!.list.map((n) => [n.p.id, n.last, projectOpenByDefault(n)])).toEqual([[110, 5000, false]]);
    const all = projectGroups([], gs.map((x) => (x.kind === "project" ? { ...x, status: "doing" } : x)) as Row[], "", "all").projects[0]!.list;
    expect(all.map((n) => n.p.id)).toEqual([110, 100]);
  });
  test("the head line counts projects and epics; with no project it stays the flat count", () => {
    expect(projectLine(tree())).toBe("1 project, 2 epics active, 1 project done");
    expect(projectLine([row(1, "a", "open", 1)])).toBeNull();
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
