import { describe, expect, test } from "bun:test";
import { shortenAt, wrapWords, runText, marksOf, costChars, costLine, costText, hiddenUnder, pushTool, toolMark } from "./cardParts";

describe("cost line", () => {
  test("cost then time, one line", () => { expect(costLine(1.2344, "52s")).toBe("$1.234 · 52s"); });
  test("no cost figure: the time alone", () => { expect(costLine(null, "52s")).toBe("52s"); expect(costText(undefined)).toBeNull(); });
  test("tiny cost", () => { expect(costText(0.0004)).toBe("<$0.001"); expect(costText(0)).toBe("$0.000"); expect(costText(0.004)).toBe("$0.004"); expect(costText(12.3456)).toBe("$12.346"); expect(costText(123.456)).toBe("$123.46"); });
  test("one column per character", () => { expect(costChars("$1.234")).toEqual(["$", "1", ".", "2", "3", "4"]); });
});
describe("tool marks", () => {
  test("a connector gives its logo, a built-in tool an icon, plumbing nothing", () => {
    expect(toolMark("mcp__claude_ai_Notion__search")).toEqual({ key: "logo:Notion", logo: "Notion" });
    expect(toolMark("Bash")).toEqual({ key: "icon:terminal", icon: "terminal" });
    expect(toolMark("Edit")).toEqual({ key: "icon:pen", icon: "pen" });
    expect(toolMark("mcp__agentnet__step_done")).toBeNull();
    expect(toolMark("TaskUpdate")).toBeNull();
    expect(toolMark(null)).toBeNull();
  });
  test("last three different tools, newest last, no empty entry", () => {
    let m = pushTool([], "Bash"); m = pushTool(m, "Edit"); m = pushTool(m, "Bash"); m = pushTool(m, "Read"); m = pushTool(m, "Grep");
    expect(m.map((x) => x.key)).toEqual(["icon:terminal", "icon:file-text", "icon:search"]);
    expect(pushTool([], "mcp__agentnet__x")).toEqual([]);
  });
});
describe("marksOf", () => {
  test("a stored list gives the last three different marks with logos for connectors", () => {
    const m = marksOf(["mcp__github__a", "Bash", "mcp__agentnet__send", "Bash", "Read", "mcp__slack__post", "Edit"]);
    expect(m.map((x) => x.key)).toEqual(["icon:file-text", "logo:slack", "icon:pen"]);
    expect(marksOf(["mcp__github__a", "Bash"]).map((x) => x.key)).toEqual(["logo:github", "icon:terminal"]);
    expect(marksOf(undefined)).toEqual([]);
  });
});
describe("fold", () => {
  const t = [{ id: "a", kids: [{ id: "b", kids: [{ id: "c", kids: [] }] }, { id: "d", kids: [] }] }, { id: "e", kids: [] }];
  test("everything under a folded node is hidden, the node itself is not", () => {
    expect([...hiddenUnder(t, new Set(["a"]))].sort()).toEqual(["b", "c", "d"]);
    expect([...hiddenUnder(t, new Set(["b"]))]).toEqual(["c"]);
    expect(hiddenUnder(t, new Set()).size).toBe(0);
  });
});

// Owner 11928: the running time ticks with seconds.
describe("run time with seconds", () => {
  test("under a minute: seconds", () => { expect(runText(0)).toBe("0s"); expect(runText(42_400)).toBe("42s"); });
  test("minutes and seconds", () => { expect(runText((19 * 60 + 21) * 1000)).toBe("19m 21s"); expect(runText(60_000)).toBe("1m 00s"); });
  test("hours, minutes and seconds, two digits after the hour", () => { expect(runText((3600 + 4 * 60 + 9) * 1000)).toBe("1h 04m 09s"); });
  test("days: the hours keep counting", () => { expect(runText((26 * 3600 + 5) * 1000)).toBe("26h 00m 05s"); });
  test("a clock that lags the start reads 0s", () => { expect(runText(-500)).toBe("0s"); });
});

// G571: no clamp and no ellipsis on the map; the code shortens at a word and the box never clips.
describe("shorten at a word", () => {
  test("a short text stays whole", () => { expect(shortenAt("Run the suite", 20)).toBe("Run the suite"); });
  test("a long text ends at a word with an ellipsis, within the budget", () => { expect(shortenAt("Run the full suite on a clean worktree", 20)).toBe("Run the full suite…"); });
  test("one long word is cut at the budget", () => { expect(shortenAt("a".repeat(30), 10)).toBe("a".repeat(9) + "…"); });
});
describe("wrap by text length", () => {
  test("one line when it fits", () => { expect(wrapWords("bun test", 21, 2)).toEqual(["bun test"]); });
  test("breaks at words", () => { expect(wrapWords("Run the full bun test suite", 21, 2)).toEqual(["Run the full bun test", "suite"]); });
  test("the last line is shortened", () => { const l = wrapWords("Run the full suite on a clean main worktree before the merge", 21, 2); expect(l.length).toBe(2); expect(l[1]!.endsWith("…")).toBe(true); expect(l.every((x) => x.length <= 21)).toBe(true); });
  test("a word longer than a line is split, nothing is lost", () => { expect(wrapWords("x".repeat(30), 21, 2).join("")).toBe("x".repeat(30)); });
  test("one line only: shortened", () => { expect(wrapWords("Run the full bun test suite", 21, 1)).toEqual(["Run the full bun…"]); });
});
