// AGENT-1088: the Loaded tab of the details panel.
import { describe, expect, test } from "bun:test";
import { faultOf, faultsOf, groupsOf, nameOf, summaryOf, type LoadedRow } from "./loaded";

const row = (o: Partial<LoadedRow>): LoadedRow => ({ kind: "skill", name: "x", from: "base", defined: true, loaded: true, ...o });
describe("what is wrong", () => {
  test("only a plain false is a fault", () => {
    expect(faultOf(row({ loaded: false }))).toBe("missing");
    expect(faultOf(row({ defined: false }))).toBe("extra");
    for (const r of [row({}), row({ loaded: null }), row({ defined: null }), row({ defined: null, loaded: null, state: "when a file it is for is read" })]) expect(faultOf(r)).toBeNull();
  });
  test("the two kinds of fault are apart", () => {
    const f = faultsOf([row({ name: "a", loaded: false }), row({ name: "b", defined: false }), row({ name: "c", loaded: null })]);
    expect([f.missing.map((r) => r.name), f.extra.map((r) => r.name)]).toEqual([["a"], ["b"]]);
  });
});
describe("the groups", () => {
  const rows = [row({ kind: "permission", name: "allow Read" }), row({ name: "s2", from: "repo" }), row({ name: "s1" }), row({ kind: "server", name: "docs", from: "type", state: "needs-auth" }), row({ kind: "hook", name: "Stop: x", loaded: null }), row({ name: "odd", from: "new-word" as never })];
  test("every row is in one group, with its source", () => {
    const g = groupsOf(rows);
    expect(g.map((x) => [x.label, x.n])).toEqual([["Server", 1], ["Skills", 3], ["Hook", 1], ["Permission", 1]]);
    expect(g.flatMap((x) => x.parts.flatMap((p) => p.rows)).length).toBe(rows.length);
    expect(g[1]!.parts.map((p) => [p.word, p.rows.length])).toEqual([["Base", 1], ["Repository", 1], ["new-word", 1]]); // a word this page does not know shows as it is
    expect(g.map((x) => x.untold)).toEqual([false, false, true, false]);
  });
  test("the filter reads the name, the source and the state", () => {
    expect(groupsOf(rows, "sign-in").map((x) => x.kind)).toEqual(["server"]);
    expect(groupsOf(rows, " REPOSITORY ").flatMap((x) => x.parts.flatMap((p) => p.rows.map((r) => r.name)))).toEqual(["s2"]);
    expect(groupsOf(rows, "nothing has this")).toEqual([]);
  });
});
test("a file shows its name and its folder apart", () => {
  expect(nameOf(row({ kind: "rule", name: "/a/b/CLAUDE.md" }))).toEqual({ name: "CLAUDE.md", folder: "/a/b" });
  expect(nameOf(row({ kind: "memory", name: "/a/memory/" }))).toEqual({ name: "memory", folder: "/a" });
  expect(nameOf(row({ kind: "permission", name: "allow Read(/etc/x)" }))).toEqual({ name: "allow Read(/etc/x)", folder: "" });
});
test("the line at the top", () => {
  expect(summaryOf({ at: 1, setup: "/s.json", rows: [row({}), row({ loaded: false })] })).toBe("2 things, 1 to look at.");
  expect(summaryOf({ at: 1, setup: "/s.json", rows: [row({})] })).toBe("1 thing. All of it is as its setup says.");
  expect(summaryOf({ at: 1, setup: null, rows: [row({ defined: null })] })).toBe("This agent has no setup file. It loaded 1 thing.");
  expect(summaryOf({ at: null, setup: "/s.json", rows: [] })).toStartWith("The agent has not said yet");
});
