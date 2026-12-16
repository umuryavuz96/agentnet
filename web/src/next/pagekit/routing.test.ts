import { describe, expect, test } from "bun:test";
import { takeLists } from "../../lists";
import { askedText, ceilingTile, dotChart, modelRanges, pickWord, stepChart, changes, clamp, compactBody, compactDirty, compactDraft, groups, cutText, hText, ladder, modeSteps, paceRows, picks, roleRows, sizeRows, jobRow, type Routing } from "./routing";

// What the server sends as `models` and `efforts` (src/net/routing.ts).
takeLists({ models: ["small", "medium", "big", "top"], efforts: ["low", "medium", "high", "xhigh", "max"] });

// The limits come from the service (the picker works them out): jobs up to 1.5 h on small, the rest on big.
const BANDS = [{ max_hours: 1.5, tier: "small", effort: "low" }, { max_hours: null, tier: "big", effort: "high" }];
const r = {
  fields: [
    { path: "complexity.timeout_s", group: "Job size", type: "int", value: 20 },
    { path: "usage.modes.eco.builder_max_model", group: "Usage modes", type: "enum", value: "medium" },
    { path: "roles.web.light", group: "Roles", type: "bool", value: false },
  ],
  mode: { mode: "eco", usagePct: 60, thresholds: { careful: 30, eco: 50, reserve: 90 }, priority: "balance", bands: BANDS, limits: { balance: BANDS, cost: [{ max_hours: 4, tier: "small", effort: "low" }, { max_hours: null, tier: "big", effort: "high" }] } },
  decisions: [
    { ts: "2026-01-01T00:00:00Z", agent: "a", mode: "eco", tier: "medium", effort: "medium", hours: 3, pct: 96, pieces: [{ n: 1, text: "Find the cause.", minutes: 60, time_band: "1-4 h", pct: 70, like: ["swebench_verified: x__y-1 (15 min - 1 hour)"] }, { n: 2, minutes: 120 }], reason: "3h in 2 pieces, priority balance; risk1 web" },
    { ts: "2026-01-01T00:00:01Z", agent: "b", mode: "eco", tier: "big", effort: "high", hours: 3, reason: "explicit: big" },
    { ts: "2026-01-01T00:00:02Z", agent: "c", mode: "eco", tier: "small", effort: "low", hours: 0.5, reason: "" },
  ],
} as unknown as Routing;

describe("routing", () => {
  const p = picks(r);
  test("picks: capped, named, kept", () => { expect(p.map((x) => x.tag)).toEqual(["eco capped", "owner asked unknown", ""]); });
  test("ladder: top first, struck above the eco ceiling", () => {
    expect(ladder(r, p).map((x) => [x.range, x.struck, x.n])).toEqual([["1.5 h +", true, 2], ["up to 1.5 h", false, 1]]);
    expect(modeSteps(r.mode).map((s) => s.fill)).toEqual([1, 1, 0.25, 0]);
  });
  test("size rows: one per step the reader estimated, with its place among the public tasks", () => {
    expect(sizeRows(r.decisions[0]!)).toEqual([{ label: "Step 1: Find the cause.", value: "60 min", place: "1-4 h · larger than 70% of the public tasks", like: ["swebench_verified: x__y-1 (15 min - 1 hour)"] }, { label: "Step 2", value: "120 min", place: "", like: [] }]);
    expect(sizeRows(r.decisions[2]!)).toEqual([]); // an old log line or a failed reading: no steps
  });
  test("job row: hours, band, percentile and 2 examples as text", () => {
    const d = { ...r.decisions[0]!, time_band: "1-4 h", like: ["a: x (1 h)", "b: y (2 h)"] };
    expect(jobRow(d)).toEqual({ label: "Job", value: "3 h", place: "1-4 h · larger than 96% of the public tasks", like: ["a: x (1 h)", "b: y (2 h)"] });
  });
  test("step chart ticks never sit closer than the label width", () => {
    const b = [{ max_hours: 0.96, tier: "small", effort: "low" }, { max_hours: 1.66, tier: "medium", effort: "low" }, { max_hours: 2.86, tier: "medium", effort: "high" }, { max_hours: null, tier: "big", effort: "high" }];
    const t = stepChart({ ...r, mode: { ...r.mode, bands: b } } as unknown as Routing, [])!.ticks;
    for (let i = 1; i < t.length; i++) expect(t[i]!.x - t[i - 1]!.x).toBeGreaterThanOrEqual(28);
  });
  test("a pick is judged by the limits of the priority it ran under", () => {
    const d = { ...r.decisions[0]!, tier: "small", effort: "low", priority: "cost" };
    expect(picks({ ...r, decisions: [d] } as unknown as Routing)[0]!.changed).toBe(false); // 3 h is small under cost (limit 4 h)
  });
  test("form: order, changes, limits, roles", () => {
    expect(groups(r.fields).map(([g]) => g)[0]).toBe("Job size");
    expect(changes(r, { "complexity.timeout_s": 20, "roles.web.light": true })).toEqual({ "roles.web.light": true });
    expect(clamp({ type: "int", min: 0, max: 5 }, 7.4)).toBe(5);
    expect(roleRows(r.fields.filter((f) => f.group === "Roles"))[0].fields.map((f) => f.path)).toEqual(["roles.web.light"]);
  });
  test("compact window", () => {
    const c = { default: "300k", roles: { web: "400k" }, min: "100k", max: "1000k" }, d = compactDraft(c);
    expect(compactDirty(c, d)).toBe(false);
    d.roles.push({ role: " ", k: 200 }); expect(compactDirty(c, d)).toBe(false);
    d.def = 350; expect(compactDirty(c, d)).toBe(true);
    expect(compactBody(d)).toEqual({ default: "350k", roles: { web: "400k" } });
  });
  test("the ceiling tile reads the saved rules", () => {
    expect(ceilingTile(r)).toEqual({ n: "medium", small: "medium effort", foot: "Builders up to medium, light roles small, one team of three" });
    expect(ceilingTile({ ...r, mode: { ...r.mode, mode: "normal" } }).n).toBe("None");
  });
  test("pick words and the shared ask", () => {
    expect(p.map(pickWord)).toEqual(["Eco capped", "You asked", "Kept its band"]);
    expect(askedText(p)).toBe("");
    expect(askedText(p.slice(0, 2))).toBe("Every pick asked for big high");
  });
  test("charts: ranges, steps with the cap, dots oldest first", () => {
    expect(modelRanges(BANDS)).toEqual({ small: "up to 1.5 h", big: "1.5 h +" });
    const s = stepChart(r, p)!;
    expect(s.ticks.map((t) => t.label)).toEqual(["0 h", "1.5 +"]);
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
    const d = (override: string | null) => ({ ts: "t", agent: "a", mode: "normal", tier: "medium", effort: "high", hours: 2, reason: "", override });
    const mk = (...o: (string | null)[]) => picks({ ...r, decisions: o.map(d) } as unknown as Routing);
    expect(bypassText(mk(null, null))).toBe("");
    expect(bypassText(mk("top -> medium", null))).toBe("1 pick bypassed routing with an explicit model");
    expect(bypassText(mk("top -> medium", "big -> medium"))).toBe("2 picks bypassed routing with an explicit model");
  });
});

test("a pick raised by the risk floor says so, not that the mode changed it", () => {
  const d = { ts: "t", agent: "backend-1", mode: "normal", tier: "big", effort: "high", hours: 0.5, reason: "0.5h in 1 piece, priority balance; risk3 backend; floor:risk3>=big" };
  expect(picks({ ...r, decisions: [d] } as unknown as Routing)[0]!.tag).toBe("risk floor");
});

describe("pace ratio on the page", () => {
  const m = { mode: "eco", usagePct: 80, thresholds: { careful: 30, eco: 50, reserve: 90 }, cuts: { careful: 1, eco: 0.8 }, paces: [
    { key: "five_hour", pct: 80, hoursLeft: 2.5, stop: 95, h: 0.32, mode: "eco", carefulAt: 47.5, ecoAt: 57 },
    { key: "seven_day", pct: 40, hoursLeft: 96, stop: 95, h: 1.5, mode: "normal", carefulAt: 40, ecoAt: 50 }] } as unknown as Routing["mode"];
  test("H text: two decimals, n/a without a reset time, 10+ when there is room", () => { expect([0.644, null, 99, 1.5].map(hText)).toEqual(["0.64", "n/a", "10+", "1.50"]); });
  test("one row per window with its H, time left and mode", () => {
    expect(paceRows(m).map((x) => [x.name, x.h, x.left, x.mode])).toEqual([["5 hours", "0.32", "2.5 h left", "eco"], ["Week", "1.50", "4.0 days left", "normal"]]);
    expect(cutText(m)).toBe("careful below 1, eco below 0.8");
  });
  test("the track is the week's own used %", () => { expect(modeSteps(m).map((s) => s.fill)).toEqual([1, 0.5, 0, 0]); });
});

test("tier decisions use the final provider and model instead of the picker alias", () => {
  const data = { ...r, mode: { ...r.mode, limits: {}, bands: [{ max_hours: null, tier: "medium", effort: "medium" }] }, decisions: [{ ...r.decisions[0], tier: "medium", provider: "other", model: "actual-model", effort: "medium", hours: 1 }] } as unknown as Routing;
  const pick = picks(data)[0]!;
  expect(pick.changed).toBe(false);
  expect(ladder(data, [pick])[0]!.model).toBe("medium");
});
