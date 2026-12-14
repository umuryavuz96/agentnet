import { expect, test } from "bun:test";
import { agentsUnder, viewOf, buildHomeTree, DIRECTOR_KEY, flatten, groupingOf, GROUPINGS, needsOwner, idleEpicMark, stateWordShown, treeKey, type HomeTree, type TreeNode, type TreeRow } from "./homeTree";

const row = (name: string, boss: string | null, o: Partial<TreeRow> = {}): TreeRow => ({ id: name + "#1", name, boss, life: "live", ...o });
const set = (...rs: TreeRow[]) => Object.fromEntries(rs.map((r) => [r.id, r]));
const goal = (n: number, title = "G" + n) => ({ held: [{ goal: n, title }] });
const GOAL = groupingOf("goal");
/** The tree as text: a director "D", agents by name, groups as "title[...]"; kids in "(...)". */
const show = (rows: Record<string, TreeRow>, ns: TreeNode[]): string[] => ns.map((n) => {
  const kids = n.kids.length ? `(${show(rows, n.kids).join(",")})` : "";
  return n.kind === "agent" ? rows[n.id]!.name + kids : n.kind === "dir" ? "D" + kids : `${n.title}[${show(rows, n.kids).join(",")}]`;
});
const ids = (t: HomeTree) => t.flatMap(agentsUnder).sort();
const ROOT = row("root", null, { director: true });

test("the org chart: the director on top, its reports under it, a lead's people under the lead, by name", () => {
  const R = set(ROOT, row("b", "root"), row("a", "root"), row("lead", "root"), row("dev-2", "lead"), row("dev-1", "lead"), row("sub", "dev-1"));
  const t = buildHomeTree(R, "root");
  expect(show(R, t)).toEqual(["D(a,b,lead(dev-1(sub),dev-2))"]);
  expect((t[0] as { id: string | null }).id).toBe("root#1");
});

test("no director row yet: the director is still the top row and holds the agents", () => {
  const R = set(row("a", "root"));
  const t = buildHomeTree(R, "root");
  expect(show(R, t)).toEqual(["D(a)"]);
  expect((t[0] as { id: string | null }).id).toBeNull();
});

test("a closed lead: its people hang under the next living boss above; the lead sits in Closed", () => {
  const R = set(ROOT, row("top", "root"), row("lead", "top", { life: "gone" }), row("dev", "lead"), row("x", "ghost"));
  expect(show(R, buildHomeTree(R, "root"))).toEqual(["D(top(dev),x)", "Closed[lead]"]);
});

test("a boss loop and a self boss drop a link, never a row; nobody shows twice", () => {
  const R = set(ROOT, row("x", "y"), row("y", "x"), row("z", "z"));
  const t = buildHomeTree(R, "root");
  expect(ids(t)).toEqual(["x#1", "y#1", "z#1"]);
  expect(show(R, t)).toEqual(["D(x(y),z)"]);
  expect(ids(buildHomeTree(R, "root", GOAL))).toEqual(["x#1", "y#1", "z#1"]);
});

test("a failed agent that waits for a sign-in stays in place; a closed one of the same name goes to Closed", () => {
  const need = { needs: [{ kind: "sign-in" }] as unknown as TreeRow["needs"] };
  const R = set(ROOT, row("a", "root", { life: "failed", ...need }), { ...row("b", "root"), id: "b#1", life: "gone" }, { ...row("b", "root"), id: "b#2" });
  expect(show(R, buildHomeTree(R, "root"))).toEqual(["D(a,b)", "Closed[b]"]);
});

test("by goal: one group per goal, newest first; no goal last; the director stays on top alone", () => {
  const R = set(ROOT, row("a", "root", goal(7)), row("b", "root", goal(9)), row("c", "root", goal(7)), row("voice", "root"));
  expect(show(R, buildHomeTree(R, "root", GOAL))).toEqual(["D", "G9[b]", "G7[a,c]", "No goal[voice]"]);
});

test("by goal: a lead's goal holds its people; a child goal sits under its boss's goal; reporting lines stay", () => {
  const R = set(ROOT, row("lead", "root", goal(10)), row("dev-1", "lead", goal(10)), row("dev-2", "lead", goal(11)), row("qa", "lead", goal(11)), row("sub", "dev-2", goal(11)), row("solo", "root", goal(12)));
  expect(show(R, buildHomeTree(R, "root", GOAL))).toEqual(["D", "G12[solo]", "G10[lead(dev-1),G11[dev-2(sub),qa]]"]);
});

test("by goal: an agent with two goals shows once, under its active goal", () => {
  const R = set(ROOT, row("lead", "root", { held: [{ goal: 20, title: "now" }, { goal: 18, title: "paused" }] }), row("x", "root", goal(18)));
  const t = buildHomeTree(R, "root", GOAL);
  expect(show(R, t)).toEqual(["D", "now[lead]", "G18[x]"]);
  expect(ids(t)).toEqual(["lead#1", "x#1"]);
});

test("by goal: a goal loop between two groups hangs one of them at the top", () => {
  const R = set(ROOT, row("a", "b", goal(1)), row("b", "root", goal(2)), row("c", "a", goal(2)));
  const t = buildHomeTree(R, "root", GOAL);
  expect(ids(t)).toEqual(["a#1", "b#1", "c#1"]);
});

test("a status patch keeps the key; a goal, boss or life change moves it", () => {
  const a = row("a", "root", goal(1)), k = treeKey(set(a));
  expect(treeKey(set({ ...a, state: "working", doing: "x", cost: 3 } as TreeRow))).toBe(k);
  expect(treeKey(set({ ...a, ...goal(2) }))).not.toBe(k);
  expect(treeKey(set({ ...a, boss: "lead" }))).not.toBe(k);
  expect(treeKey(set({ ...a, life: "gone" }))).not.toBe(k);
});

test("flatten: Closed folds by default, a folded row hides its people, levels and places for a screen reader", () => {
  const R = set(ROOT, row("lead", "root"), row("dev", "lead"), row("solo", "root"), row("old", "root", { life: "gone" }));
  const t = buildHomeTree(R, "root");
  const f = flatten(t, {});
  expect(f.map((r) => r.key)).toEqual([DIRECTOR_KEY, "a:lead#1", "a:dev#1", "a:solo#1", "closed"]);
  expect(f.map((r) => r.depth)).toEqual([0, 1, 2, 1, 0]);
  expect(f.map((r) => `${r.pos}/${r.size}`)).toEqual(["1/2", "1/2", "1/1", "2/2", "2/2"]);
  expect(f.find((r) => r.key === "closed")!.open).toBe(false);
  expect(flatten(t, { "a:lead#1": false, closed: true }).map((r) => r.key)).toEqual([DIRECTOR_KEY, "a:lead#1", "a:solo#1", "closed", "a:old#1"]);
});

test("needs the owner: a question, a block, a sign-in or a check; a closed agent never", () => {
  const base = { life: "live", state: "idle", name: "a" } as const;
  expect(needsOwner(base)).toBe(false);
  expect(needsOwner({ ...base, state: "waiting" })).toBe(true);
  expect(needsOwner({ ...base, reported: { blockedOn: "x" } as never })).toBe(true);
  expect(needsOwner({ ...base, needs: [{}] as never })).toBe(true);
  expect(needsOwner(base, [{ agent: "a" }])).toBe(true);
  expect(needsOwner({ ...base, life: "gone", state: "waiting" })).toBe(false);
});

test("the groupings: None, Goal, Project and Epic; an unknown id is None", () => {
  expect(GROUPINGS.map((g) => g.id)).toEqual(["none", "goal", "project", "epic"]);
  expect(GROUPINGS.map((g) => g.label)).toEqual(["None", "Goal", "Project", "Epic"]);
  expect(groupingOf("team").id).toBe("none");
});

// A made-up board: project P1 "Garden app" with epics E11 and E12, project P2 "Tide site" with epic E21.
const P1 = { goal: 1, title: "Garden app" }, P2 = { goal: 2, title: "Tide site" };
const E11 = { goal: 11, title: "Seed list" }, E12 = { goal: 12, title: "Watering plan" }, E21 = { goal: 21, title: "Tide tables" };
/** A held goal with its place: a ticket under an epic, the epic itself, or a goal in a project with no epic. */
const at = (n: number, epic: typeof E11 | null, project: typeof P1 | null) => ({ held: [{ goal: n, title: "T" + n, epic, project }] });
const PROJECT = groupingOf("project"), EPIC = groupingOf("epic");
const BOARD = set(ROOT,
  row("lead-a", "root", at(11, E11, P1)), row("dev-a1", "lead-a", at(111, E11, P1)), row("dev-a2", "lead-a", at(112, E11, P1)),
  row("lead-b", "root", at(12, E12, P1)), row("dev-b1", "lead-b", at(121, E12, P1)),
  row("lead-c", "root", at(21, E21, P2)), row("dev-c1", "lead-c", at(211, E21, P2)),
  row("pm", "root", at(1, null, P1)), row("loose", "root", at(30, null, null)), row("voice", "root"),
);

test("by project: project groups hold their epic groups; a lead and its members share the epic; no project last", () => {
  const t = buildHomeTree(BOARD, "root", PROJECT);
  expect(show(BOARD, t)).toEqual(["D", "Tide site[Tide tables[lead-c(dev-c1)]]", "Garden app[pm,Watering plan[lead-b(dev-b1)],Seed list[lead-a(dev-a1,dev-a2)]]", "No project[loose,voice]"]);
  const groups = t.filter((n): n is Extract<TreeNode, { kind: "group" }> => n.kind === "group");
  expect(groups.map((g) => [g.num, g.icon])).toEqual([[2, "folder"], [1, "folder"]]);
  const epic = groups[1]!.kids.find((n) => n.kind === "group")!;
  expect(epic).toMatchObject({ kind: "group", num: 12, icon: "target" });
  expect(ids(t)).toEqual(Object.keys(BOARD).filter((k) => k !== "root#1").sort());
});

test("by project: a project never nests inside another project, even when its lead reports to an agent there", () => {
  const R = set(ROOT, row("pm", "root", at(1, null, P1)), row("lead-c", "pm", at(21, E21, P2)));
  expect(show(R, buildHomeTree(R, "root", PROJECT))).toEqual(["D", "Tide site[Tide tables[lead-c]]", "Garden app[pm]"]);
});

test("by epic: epic groups only, newest first, flat; an agent on no epic sits in No epic", () => {
  expect(show(BOARD, buildHomeTree(BOARD, "root", EPIC))).toEqual(["D", "Tide tables[lead-c(dev-c1)]", "Watering plan[lead-b(dev-b1)]", "Seed list[lead-a(dev-a1,dev-a2)]", "No epic[loose,pm,voice]"]);
});

test("the key moves when an agent's epic or project changes, not when a status changes", () => {
  const a = row("a", "root", at(111, E11, P1)), k = treeKey(set(a));
  expect(treeKey(set({ ...a, state: "working" } as TreeRow))).toBe(k);
  expect(treeKey(set({ ...a, ...at(111, E12, P1) }))).not.toBe(k);
  expect(treeKey(set({ ...a, ...at(111, E11, P2) }))).not.toBe(k);
  expect(treeKey(set({ ...a, ...at(111, null, P1) }))).not.toBe(k);
});

test("old Home links open a view that still exists", () => {
  expect(["2d", "3d", "map", "cards", "tree", "x", undefined].map((v) => viewOf(v))).toEqual(["map", "map", "map", "tree", "tree", null, null]);
});

test("the Closed folder row is a fold with its state, folded or open, so the tree item has aria-expanded (G956 finding 10)", () => {
  const rows = set(ROOT, row("a", "root"), row("gone-1", "root", { life: "gone" }));
  const t = buildHomeTree(rows, "root", groupingOf("none"));
  const closed = (fold: Record<string, boolean>) => flatten(t, fold).find((r) => r.node.kind === "closed")!;
  expect(closed({})).toMatchObject({ hasKids: true, open: false }); // HomeTree.vue: aria-expanded = hasKids ? open : undefined
  expect(closed({ closed: true })).toMatchObject({ hasKids: true, open: true });
  // a leaf (the closed agent itself) carries no aria-expanded, as WAI-ARIA asks
  expect(flatten(t, { closed: true }).find((r) => r.key === "a:gone-1#1")).toMatchObject({ hasKids: false });
});

test("a Detailed row says its state word once (G956 finding 9)", () => {
  expect(stateWordShown("Idle", "Idle", "none")).toBe(false); // the first line says it
  expect(stateWordShown("Bash · ls", "Working", "work")).toBe(false); // the plan line says it
  expect(stateWordShown("Bash · ls", "Working", "none")).toBe(true); // nobody else says it
});

test("the idle-epic mark: text and hover with the goal and the age; no mark without it", () => {
  expect(idleEpicMark({ goal: 12, since: 1 }, "12m")).toEqual({ text: "G12 idle 12m", tip: "No agent works on G12 for 12m" });
  expect(idleEpicMark(null, "12m")).toBeNull();
  expect(idleEpicMark(undefined, "2h")).toBeNull();
});
