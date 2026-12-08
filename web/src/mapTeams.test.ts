import { describe, expect, test } from "bun:test";
import { ledTeams, treeParent } from "./mapTeams";
import { layoutMap, places, type LNode } from "./mapLayout";

const t = (id: string, lead: string | null, members: string[], state = "active") => ({ id, lead, members, state });
const card = (id: string, kids: LNode[] = [], h = 100): LNode => ({ id, w: 320, h, kids });

describe("which teams the map draws as a block", () => {
  test("only a team whose lead is live and a member; the rest are drawn as single cards", () => {
    const live = new Set(["l1", "a", "b", "c"]);
    const out = ledTeams([t("led", "l1", ["l1", "a"]), t("none", null, ["b", "c"]), t("gone", "dead-1", ["dead-1", "a"]), t("away", "l1", ["a"]), t("old", "l1", ["l1"], "archived")], live, (n) => n);
    expect(out.map((x) => x.id)).toEqual(["led"]);
  });
});

describe("where a team member hangs (AGENT-743)", () => {
  const team = t("T", "lead", ["lead", "lead-c1", "w"]);
  const up = (n: string, boss: string | null) => treeParent(n, boss, team, (x) => x);
  test("under its boss when the boss is in the team", () => expect(up("w", "lead-c1")).toBe("lead-c1"));
  test("under the lead when its boss is outside the team", () => { expect(up("lead-c1", "root")).toBe("lead"); expect(up("w", null)).toBe("lead"); });
  test("the lead keeps its own boss; an agent with no team keeps its boss", () => { expect(up("lead", "root")).toBe("root"); expect(treeParent("a", "root", null, (x) => x)).toBe("root"); });
});

describe("a single card on the map", () => {
  test("has no team field and its trunk to the director is routed from its own card", () => {
    const m = layoutMap(card("dir"), [{ id: "T", root: card("rg:T", [card("lead")]) }, { id: "s:a", solo: true, root: card("a") }], 2);
    expect(m.fields.has("T")).toBe(true); expect(m.fields.has("s:a")).toBe(false);
    const p = places(m, () => ({ w: 320, h: 100 }), "dir");
    expect(p.get("a")!.vy).toBeGreaterThan(0); expect(p.has("f:s:a")).toBe(false);
  });
});
