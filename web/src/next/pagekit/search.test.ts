import { describe, expect, test } from "bun:test";
import { catOf, filesLine, inCat, marks, merge, repoName, word, type Hit } from "./search";

const h = (id: string, kind: Hit["kind"], title = id): Hit => ({ id, kind, repo: "r", date: "2026-01-01", agent: "a", title, files: [], snippet: "**x** &amp;", checkpoint: "", commit: "" });

describe("search", () => {
  test("kinds", () => {
    expect(catOf(h("1", "checkpoint"))).toBe("commit");
    expect(word(h("1", "checkpoint"))).toBe("checkpoint");
    expect(catOf(h("1", "cass"))).toBe("session");
    expect(inCat([h("1", "note"), h("2", "commit")], "note")).toHaveLength(1);
  });
  test("merge drops repeats and unescapes", () => {
    const m = merge([h("1", "note")], [h("1", "cass"), h("2", "cass")]);
    expect(m.map((x) => x.id)).toEqual(["1", "2"]);
    expect(m[1]!.snippet).toBe("x &");
  });
  test("files and marks", () => {
    expect(filesLine(["a", "b", "c", "d"])).toBe("a  ·  b  ·  c  +1");
    expect(marks("Fix the fixes, prefix", "fix").filter((p) => p.m).map((p) => p.t)).toEqual(["Fix"]);
    expect(marks("two tables", "table").filter((p) => p.m).map((p) => p.t)).toEqual(["tables"]);
  });
  test("repo name", () => {
    expect(repoName("/a/b/agentnet-mac/")).toBe("agentnet-mac");
    expect(repoName("agentnet")).toBe("agentnet");
    expect(repoName("")).toBe("");
  });
});
