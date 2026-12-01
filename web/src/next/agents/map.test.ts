import { expect, test } from "bun:test";
import type { AgentRow, Team } from "../../net";
import { buildTree, centerCam, clampK, fitCam, groupsOf, linkPath, linksOf, messageStack, nodeOf, popoverPlace, quietTeams, screenRect, zoomAt, POP_INSETS } from "./map";

const row = (name: string, boss: string | null = "root", over: Partial<AgentRow> = {}) => ({ id: "id-" + name, name, boss, life: "live", state: "idle", ...over }) as AgentRow;
const team = (id: string, members: string[], over: Partial<Team> = {}) => ({ id, name: id, goal: null, lead: null, project: null, created: 0, state: "active", members, ...over }) as Team;

test("the tree hangs unknown, own and missing bosses under the director and leaves gone agents out", () => {
  const t = buildTree([row("root", null), row("b", "root"), row("c", "b"), row("d", "nobody"), row("e", "e"), row("f", null), row("g", "root", { life: "gone" })], []);
  expect(t.children.get("root")).toEqual(["b", "d", "e", "f"]);
  expect(t.children.get("b")).toEqual(["c"]);
  expect(t.rows.has("g")).toBe(false);
});

test("a boss cycle is cut and every agent still shows once", () => {
  const t = buildTree([row("root", null), row("a", "b"), row("b", "a"), row("c", "a")], []);
  const names: string[] = [];
  const walk = (n: ReturnType<typeof nodeOf>) => { names.push(n.name); n.groups.forEach((g) => g.nodes.forEach(walk)); };
  walk(nodeOf(t));
  expect(names.sort()).toEqual(["a", "b", "c", "root"]);
  // a new team lead can leave two agents reporting to each other: one below them stays under its own boss
  const swap = buildTree([row("root", null), row("atlas", "reef"), row("harbour", "reef"), row("reef", "harbour")], []);
  expect([...swap.children].filter(([, k]) => k.length)).toEqual([["reef", ["atlas"]], ["harbour", ["reef"]], ["root", ["harbour"]]]);
});

test("a boss's reports group by team, the rest after; links go through the team header", () => {
  const teams = [team("web", ["x", "y"], { lead: "x" }), team("old", ["z"], { state: "archived" })];
  const t = buildTree([row("root", null), row("y"), row("x"), row("z")], teams);
  expect(groupsOf(t, "root").map((g) => [g.team?.id ?? null, g.names])).toEqual([["web", ["x", "y"]], [null, ["z"]]]);
  expect(linksOf(t)).toEqual([
    { from: "root", to: "team:web:root", child: null, elbow: false, hue: null },
    { from: "team:web:root", to: "x", child: "x", elbow: true, hue: "x" },
    { from: "team:web:root", to: "y", child: "y", elbow: true, hue: "x" },
    { from: "root", to: "z", child: "z", elbow: false, hue: null },
  ]);
  expect(nodeOf(t).groups[0].team).toMatchObject({ working: 0, count: 2 });
});

test("quiet teams are the active ones with no member on the map", () => {
  const teams = [team("here", ["a"]), team("empty", []), team("left", ["gone"]), team("done", [], { state: "archived" })];
  const t = buildTree([row("root", null), row("a"), row("gone", "root", { life: "gone" })], teams);
  expect(quietTeams(teams, t).map((x) => x.id)).toEqual(["empty", "left"]);
});

test("link paths: straight when aligned, rounded elbows else, into a later member from above", () => {
  const a = { x: 100, y: 0, w: 300, h: 100 };
  expect(linkPath(a, { x: 100, y: 144, w: 300, h: 100 }, false)).toBe("M250 100L250 144");
  expect(linkPath(a, { x: 500, y: 144, w: 300, h: 100 }, false)).toBe("M250 100L250 107.8Q250 119.8 262 119.8L638 119.8Q650 119.8 650 131.8L650 144");
  expect(linkPath(a, { x: 136, y: 124, w: 300, h: 100 }, true)).toBe("M122 100L122 140Q122 152 134 152L136 152");
  expect(linkPath(a, { x: 460, y: 140, w: 300, h: 100 }, true)).toBe("M122 100L122 110Q122 120 132 120L490 120Q500 120 500 130L500 140");
});

test("zoom keeps the anchor and stays within .4 to 2", () => {
  const c = zoomAt({ x: 10, y: 20, k: 1 }, 1.2, { x: 100, y: 100 });
  expect(c.k).toBeCloseTo(1.2);
  // the tree point under the anchor before and after
  expect((100 - c.x) / c.k).toBeCloseTo(90); expect((100 - c.y) / c.k).toBeCloseTo(80);
  expect(zoomAt(c, 100, { x: 0, y: 0 }).k).toBe(2);
  expect(zoomAt(c, 0.001, { x: 0, y: 0 }).k).toBe(0.4);
  expect(clampK(1)).toBe(1);
});

test("fit shows the whole tree between .5 and 1, centred; centre puts a card in the middle", () => {
  expect(fitCam({ w: 1000, h: 800 }, { w: 500, h: 400 })).toEqual({ k: 1, x: 250, y: 0 });
  expect(fitCam({ w: 1000, h: 800 }, { w: 1600, h: 400 })).toEqual({ k: 0.625, x: 0, y: 0 });
  expect(fitCam({ w: 1000, h: 800 }, { w: 9000, h: 400 }).k).toBe(0.5);
  // under the folded rail: only a tree that would reach it moves into the width beside it
  expect(fitCam({ w: 1000, h: 800 }, { w: 500, h: 400 }, 60)).toEqual({ k: 1, x: 250, y: 0 });
  expect(fitCam({ w: 1000, h: 800 }, { w: 1600, h: 400 }, 60)).toEqual({ k: 0.5875, x: 60, y: 0 });
  expect(fitCam({ w: 1000, h: 800 }, { w: 9000, h: 400 }, 60)).toEqual({ k: 0.5, x: 60, y: 0 });
  const cam = centerCam({ x: 0, y: 0, k: 0.5 }, { x: 400, y: 200, w: 300, h: 100 }, { w: 1000, h: 800 });
  const r = screenRect({ x: 400, y: 200, w: 300, h: 100 }, cam);
  expect(r.x + r.w / 2).toBe(500); expect(r.y + r.h / 2).toBe(400);
});

test("the popover goes right of the card, else left, and never covers it", () => {
  const view = { w: 1200, h: 800 }, size = { w: 300, h: 400 };
  const right = popoverPlace({ x: 200, y: 200, w: 300, h: 120 }, [], size, view);
  expect(right).toEqual({ x: 514, y: 160, maxH: null });
  const left = popoverPlace({ x: 850, y: 200, w: 300, h: 120 }, [], size, view);
  expect(left.x).toBe(850 - 14 - 300);
  const card = { x: 450, y: 200, w: 300, h: 120 };
  for (const p of [popoverPlace(card, [{ x: 780, y: 100, w: 300, h: 500 }], size, view), popoverPlace(card, [], { w: 300, h: 900 }, view)]) {
    const h = p.maxH ?? size.h;
    expect(p.x + size.w <= card.x + 2 || p.x >= card.x + card.w - 2 || p.y + h <= card.y + 2 || p.y >= card.y + card.h - 2).toBe(true);
    expect(p.y).toBeGreaterThanOrEqual(POP_INSETS.top);
  }
  expect(popoverPlace(card, [{ x: 780, y: 100, w: 300, h: 500 }], size, view).x).toBeLessThan(card.x);
});

test("the message stack holds the newest first and five earlier", () => {
  const m = Array.from({ length: 9 }, (_, i) => ({ id: i, from: "a", to: "b", kind: "info", body: "", at: i }));
  expect(messageStack(m).map((x) => x.id)).toEqual([8, 7, 6, 5, 4, 3]);
});
