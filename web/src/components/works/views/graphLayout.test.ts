import { describe, expect, test } from "bun:test";
import ELK from "elkjs/lib/elk.bundled.js";
import { elkInput, focusOf, graphModel, nodeW, place, UNTOUCHED_MAX, type Elk } from "./graphLayout";
import type { GraphAnswer, DiffNode } from "../../../../../src/net/works/graphTypes";

const node = (name: string, extra: Partial<DiffNode> = {}): DiffNode => ({ id: `f.ts::${name}`, name, kind: "class", file: "f.ts", line: 1, endLine: 10, group: "src", diff: "ok", n: 0, ...extra });
const answer = (nodes: DiffNode[], extra: Partial<GraphAnswer> = {}): GraphAnswer => ({
  plan: null, approved: null, at: 1, flows: [], sequence: null, note: null,
  diff: { version: "abc", nodes, edges: [], items: [], counts: { ok: 0, missing: 0, unplanned: 0 } }, ...extra,
});
const plan = { rev: 1, at: 1, by: "builder", approvedAt: null, graph: { nodes: [{ name: "A", change: "add" as const, group: "Services" }, { name: "B", group: "Screens" }], edges: [{ from: "B", to: "A" }] } };

describe("graphModel", () => {
  test("each box says what the branch did; differences keep the server's number", () => {
    const m = graphModel(answer([
      node("Changed", { state: "changed", added: 4, removed: 2 }),
      node("Fresh", { state: "new", line: 1, endLine: 12 }),
      node("Near", { state: "neighbour" }),
      node("Gone", { diff: "missing", n: 1, file: undefined, line: undefined, endLine: undefined }),
      node("Extra", { state: "changed", added: 1, removed: 0, diff: "unplanned", n: 2 }),
    ]), false);
    const by = (n: string) => m.nodes.find((x) => x.name === n)!;
    expect(by("Changed")).toMatchObject({ look: "changed", sub: "+4 −2" });
    expect(by("Fresh")).toMatchObject({ look: "new", sub: "new, 12 lines" });
    expect(by("Near")).toMatchObject({ look: "untouched", sub: "untouched" });
    expect(by("Gone")).toMatchObject({ look: "missing", sub: "in the plan only", n: 1 });
    expect(by("Extra")).toMatchObject({ look: "unplanned", n: 2 });
  });

  test("many untouched neighbours fold away until asked for; changed ones never do", () => {
    const many = Array.from({ length: UNTOUCHED_MAX + 1 }, (_, i) => node(`N${i}`, { state: "neighbour" }));
    const a = answer([node("C", { state: "changed" }), ...many]);
    expect(graphModel(a, false)).toMatchObject({ hidden: UNTOUCHED_MAX + 1 });
    expect(graphModel(a, false).nodes.map((n) => n.name)).toEqual(["C"]);
    expect(graphModel(a, true).nodes.length).toBe(UNTOUCHED_MAX + 2);
  });

  test("before approval and before code: the plan alone, dashed intentions", () => {
    const m = graphModel(answer([], { plan }), false);
    expect(m.mode).toBe("plan");
    expect(m.nodes.map((n) => [n.name, n.look, n.sub])).toEqual([["A", "add", "will add"], ["B", "change", "will change"]]);
  });
});

describe("layout", () => {
  test("the input carries sizes and groups only, never a position", () => {
    const m = graphModel(answer([node("A", { state: "changed" }), node("B", { state: "neighbour", group: "lib" })]), false);
    const json = JSON.stringify(elkInput(m));
    expect(json).not.toMatch(/"x"|"y"/);
    expect(elkInput(m).children!.map((c) => c.id)).toEqual(["group::src", "group::lib"]);
  });

  test("elkjs places every box, inside its group, without overlap; edges get points", async () => {
    const nodes = [node("A", { state: "changed" }), node("B", { state: "new" }), node("C", { state: "neighbour", group: "lib" })];
    const a = answer(nodes);
    a.diff!.edges = [{ id: "e1", from: nodes[0]!.id, to: nodes[1]!.id, kind: "uses", diff: "ok", n: 0 }, { id: "e2", from: nodes[1]!.id, to: nodes[2]!.id, kind: "uses", diff: "ok", n: 0 }];
    const p = await place(graphModel(a, false), new ELK() as unknown as Elk);
    expect(p.nodes.length).toBe(3);
    expect(p.edges.length).toBe(2);
    for (const e of p.edges) expect(e.points.length).toBeGreaterThanOrEqual(2);
    for (const n of p.nodes) {
      expect(n.w).toBe(nodeW(n));
      const g = p.groups.find((x) => x.label === n.group)!;
      expect(n.x >= g.x && n.y >= g.y && n.x + n.w <= g.x + g.w && n.y + n.h <= g.y + g.h).toBe(true);
    }
    const [x, y] = [p.nodes[0]!, p.nodes[1]!];
    expect(x.x + x.w <= y.x || y.x + y.w <= x.x || x.y + x.h <= y.y || y.y + y.h <= x.y).toBe(true);
    expect(p.w).toBeGreaterThan(0);
  });

  test("a chain through groups that reach back into each other draws with fewer and shorter back edges", async () => {
    // screens -> state -> screens: the groups take turns, the types never loop (the sign-in shape)
    const g = (name: string, group: string) => node(name, { state: "changed", group });
    const nodes = [g("LoginView", "Screens"), g("CodeView", "Screens"), g("LoginModel", "State"), g("CodeModel", "State"), g("Auth", "Services"), g("Store", "Services"), g("Api", "app"), g("Reset", "app")];
    const pairs = [["LoginView", "LoginModel"], ["LoginModel", "CodeView"], ["CodeView", "CodeModel"], ["LoginModel", "CodeModel"], ["CodeModel", "Auth"], ["LoginModel", "Auth"], ["Auth", "Store"], ["Auth", "Api"], ["Reset", "Auth"]];
    const a = answer(nodes);
    a.diff!.edges = pairs.map(([f, t], i) => ({ id: "e" + i, from: `f.ts::${f}`, to: `f.ts::${t}`, kind: "uses" as const, diff: "ok" as const, n: 0 }));
    const p = await place(graphModel(a, false), new ELK() as unknown as Elk, 0.95);
    const len = p.edges.reduce((s, e) => s + e.points.slice(1).reduce((t, q, i) => t + Math.abs(q.x - e.points[i]!.x) + Math.abs(q.y - e.points[i]!.y), 0), 0);
    expect(len).toBeLessThan(3200);
  });

  test("a drawing bigger than its box opens on the boxes the branch touched, not on a corner", async () => {
    const many = Array.from({ length: 12 }, (_, i) => node(`N${i}`, { state: "neighbour", group: "far" }));
    const a = answer([node("C", { state: "changed" }), ...many]);
    a.diff!.edges = many.map((n, i) => ({ id: "e" + i, from: n.id, to: "f.ts::C", kind: "uses" as const, diff: "ok" as const, n: 0 }));
    const p = await place(graphModel(a, true), new ELK() as unknown as Elk, 1);
    const c = p.nodes.find((n) => n.name === "C")!;
    expect(focusOf(p)).toEqual({ x: c.x + c.w / 2, y: c.y + c.h / 2 });
    const none = { ...p, nodes: p.nodes.filter((n) => n.look === "untouched") };
    expect(focusOf(none)).toEqual({ x: p.w / 2, y: p.h / 2 }); // nothing touched: the middle
  });

  test("of the two directions, the drawing keeps the one whose shape is closer to the box", async () => {
    // a chain is tall going down and wide going right: a tall box keeps it down, a wide box turns it right
    const nodes = ["A", "B", "C", "D"].map((n) => node(n, { state: "changed" }));
    const a = answer(nodes);
    a.diff!.edges = nodes.slice(1).map((n, i) => ({ id: "e" + i, from: nodes[i]!.id, to: n.id, kind: "uses" as const, diff: "ok" as const, n: 0 }));
    const m = graphModel(a, false), elk = new ELK() as unknown as Elk;
    const tall = await place(m, elk, 0.5), wide = await place(m, elk, 3);
    expect(tall.h).toBeGreaterThan(tall.w);
    expect(wide.w).toBeGreaterThan(wide.h);
  });
});

test("without wrap, the Code tab's call asks elk for the same two layouts as before", async () => {
  const asked: unknown[] = [];
  const elk: Elk = { layout: async (g) => { asked.push(g); return { id: "root", width: 1, height: 1 }; } };
  const m = { nodes: [{ id: "a", name: "A", kind: "type", group: "", look: "keep" as const, sub: "", n: 0 }], edges: [] };
  await place(m, elk, 1.4);
  expect(asked).toEqual([elkInput(m, "DOWN"), elkInput(m, "RIGHT")]);
  expect(JSON.stringify(asked)).not.toContain("wrapping");
});

