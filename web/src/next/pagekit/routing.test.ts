import { describe, expect, test } from "bun:test";
import { takeLists } from "../../lists";
import { addBand, askedText, ceilingTile, dotChart, modelRanges, pickWord, stepChart, changes, clamp, compactBody, compactDirty, compactDraft, groups, ladder, modeSteps, picks, roleRows, scoreRows, type Routing } from "./routing";

// What the server sends as `models` and `efforts` (src/net/routing.ts).
takeLists({ models: ["haiku", "sonnet", "opus", "fable"], efforts: ["low", "medium", "high", "xhigh", "max"] });

const r = {
  fields: [
    { path: "bands", group: "Score bands", type: "bands", value: [{ max_score: 3, model: "haiku", effort: "low" }, { max_score: null, model: "opus", effort: "high" }] },
    { path: "points.scope_step", group: "Scoring", type: "int", value: 2 },
    { path: "usage.modes.eco.builder_max_model", group: "Usage modes", type: "enum", value: "sonnet" },
    { path: "roles.web.writes", group: "Roles", type: "bool", value: true },
    { path: "roles.web.points", group: "Roles", type: "int", value: 1 },
  ],
  mode: { mode: "eco", usagePct: 60, thresholds: { careful: 30, eco: 50, reserve: 90 } },
  decisions: [
    { ts: "2026-01-01T00:00:00Z", agent: "a", mode: "eco", model: "sonnet", effort: "medium", score: 9, reason: "scope3 risk1" },
    { ts: "2026-01-01T00:00:01Z", agent: "b", mode: "eco", model: "opus", effort: "high", score: 9, reason: "explicit: opus" },
    { ts: "2026-01-01T00:00:02Z", agent: "c", mode: "eco", model: "haiku", effort: "low", score: 1, reason: "" },
  ],
} as unknown as Routing;

describe("routing", () => {
  const p = picks(r);
  test("picks: capped, named, kept", () => { expect(p.map((x) => x.tag)).toEqual(["eco capped", "owner asked opus", ""]); });
  test("ladder: top first, struck above the eco ceiling", () => {
    expect(ladder(r, p).map((x) => [x.range, x.struck, x.n])).toEqual([["4 +", true, 2], ["up to 3", false, 1]]);
    expect(modeSteps(r.mode).map((s) => s.fill)).toEqual([1, 1, 0.25, 0]);
  });
  test("score rows from the reason", () => { expect(scoreRows(r, r.decisions[0]).map((x) => x.value)).toEqual(["+4", "+2"]); });
  test("form: order, changes, limits, bands, roles", () => {
    expect(groups(r.fields).map(([g]) => g)[0]).toBe("Scoring");
    expect(changes(r, { "points.scope_step": 2, "roles.web.points": 3 })).toEqual({ "roles.web.points": 3 });
    expect(clamp({ type: "int", min: 0, max: 5 }, 7.4)).toBe(5);
    expect(addBand(r.fields[0].value)[1]).toEqual({ max_score: 5, model: "opus", effort: "high" });
    expect(roleRows(r.fields.filter((f) => f.group === "Roles"))[0].fields.map((f) => f.path)).toEqual(["roles.web.points", "roles.web.writes"]);
  });
  test("compact window", () => {
    const c = { default: "300k", roles: { web: "400k" }, min: "100k", max: "1000k" }, d = compactDraft(c);
    expect(compactDirty(c, d)).toBe(false);
    d.roles.push({ role: " ", k: 200 }); expect(compactDirty(c, d)).toBe(false);
    d.def = 350; expect(compactDirty(c, d)).toBe(true);
    expect(compactBody(d)).toEqual({ default: "350k", roles: { web: "400k" } });
  });
  test("the ceiling tile reads the saved rules", () => {
    expect(ceilingTile(r)).toEqual({ n: "sonnet", small: "medium effort", foot: "Builders up to sonnet, light roles haiku, one team of three" });
    expect(ceilingTile({ ...r, mode: { ...r.mode, mode: "normal" } }).n).toBe("None");
  });
  test("pick words and the shared ask", () => {
    expect(p.map(pickWord)).toEqual(["Eco capped", "You asked", "Kept its band"]);
    expect(askedText(p)).toBe("");
    expect(askedText(p.slice(0, 2))).toBe("Every pick asked for opus high");
  });
  test("charts: ranges, steps with the cap, dots oldest first", () => {
    expect(modelRanges(r.fields[0]!.value)).toEqual({ haiku: "up to 3", opus: "4 +" });
    const s = stepChart(r, p)!;
    expect(s.ticks.map((t) => t.label)).toEqual(["score 0", "4 +"]);
    expect(s.cappedY).toBe(s.rows[0]!.y);
    expect(s.shade!.x).toBeGreaterThan(164);
    const d = dotChart(p);
    expect(d.dots.map((x) => x.p.d.agent)).toEqual(["c", "b", "a"]);
    expect(d.dots.map((x) => x.y)).toEqual([191, 91, 141]);
    expect(d.marks.at(-1)!.anchor).toBe("end");
  });
});

describe("explicit overrides", () => {
  test("bypassText counts the picks where an explicit model replaced the routed one", async () => {
    const { bypassText } = await import("./routing");
    const d = (override: string | null) => ({ ts: "t", agent: "a", mode: "normal", model: "sonnet", effort: "high", score: 6, reason: "", override });
    const mk = (...o: (string | null)[]) => picks({ ...r, decisions: o.map(d) } as unknown as Routing);
    expect(bypassText(mk(null, null))).toBe("");
    expect(bypassText(mk("fable -> sonnet", null))).toBe("1 pick bypassed routing with an explicit model");
    expect(bypassText(mk("fable -> sonnet", "opus -> sonnet"))).toBe("2 picks bypassed routing with an explicit model");
  });
});

test("a pick raised by the role floor says so, not that the mode changed it", () => {
  const d = { ts: "t", agent: "designer-1", mode: "normal", model: "fable", effort: "high", score: 1, reason: "scope1 nov1 risk0 designer+1 expect:normal; role:designer>=fable" };
  expect(picks({ ...r, decisions: [d] } as unknown as Routing)[0]!.tag).toBe("role floor fable");
});
