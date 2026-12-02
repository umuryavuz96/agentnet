import { describe, expect, test } from "bun:test";
import { cliBrand, commands, connectorAction, connectorKey, connectorName, counts, diffCount, diffLines, duration, figure, jobName, latestCall, logoKey, outputOf, rowName, runConnectors, type ToolItem } from "./toolText";

const call = (over: Partial<ToolItem>): ToolItem => ({ id: "1", ts: 0, kind: "step", status: "ok", ...over });

describe("tool names", () => {
  test("a command reads Shell and its first line", () => {
    expect(rowName(call({ tool: "command", title: "Run tests", inp: "bun test\n# more" }))).toEqual({ verb: "Shell", object: "bun test" });
    expect(jobName(call({ tool: "command", title: "Run tests", inp: "bun test", status: "running" }))).toEqual({ verb: "bun test", object: "", mono: true });
  });
  test("a read shows its short path; done verbs are past", () => {
    const i = call({ tool: "read", title: "Reading feed.ts", inp: "/x/y/src/net/feed.ts" });
    expect(rowName(i)).toEqual({ verb: "Read", object: "src/net/feed.ts" });
    expect(jobName(call({ tool: "edit", title: "Editing feed.ts" })).verb).toBe("Edited feed.ts");
  });
  test("an agentnet message names the other agent", () => {
    const i = call({ tool: "agentnet", title: "Sent to root: status" });
    expect(rowName(i)).toEqual({ verb: "Message", object: "to", agent: "root" });
    expect(jobName(i)).toEqual({ verb: "Told", object: "", agent: "root" });
    expect(jobName({ ...i, status: "running" }).verb).toBe("Telling");
  });
  test("a connector call reads its action", () => {
    const i = call({ mcp: { server: "github", tool: "createIssue" } });
    expect(rowName(i)).toEqual({ verb: "Create issue", object: "GitHub" });
    expect(connectorAction("linear", "linear_list_issues")).toBe("List issues");
    expect(connectorName("claude-in-chrome")).toBe("Chrome");
  });
  test("connector keys ignore how the server is spelled", () => {
    expect([connectorKey("claude.ai Notion"), connectorKey("plugin:notion:notion"), connectorKey("Notion MCP Server")]).toEqual(["notion", "notion", "notion"]);
    expect(logoKey("claude-in-chrome")).toBe("chrome");
  });
});

describe("run facts", () => {
  const items = [call({ id: "a" }), call({ id: "b", status: "error" }), call({ id: "c", status: "running" }), call({ id: "t", kind: "thinking" })];
  test("counts leave thoughts out", () => { expect(counts(items)).toEqual({ ok: 1, running: 1, failed: 1 }); });
  test("the latest call is the running one", () => { expect(latestCall(items)!.id).toBe("c"); });
  test("three connectors at most, each once", () => {
    const m = (s: string) => call({ mcp: { server: s, tool: "x" } });
    expect(runConnectors([m("a"), m("b"), m("a"), m("c"), m("d")])).toEqual(["a", "b", "c"]);
  });
});

describe("figures", () => {
  test("a failed command shows its exit code and hides that line from the output", () => {
    const i = call({ tool: "command", status: "error", out: "Exit code 1\nboom" });
    expect(figure(i)).toBe("exit 1");
    expect(outputOf(i)).toBe("boom");
  });
  test("durations", () => { expect([duration(300), duration(4200), duration(130_000)]).toEqual(["300 ms", "4.2s", "2m 10s"]); });
  test("a diff marks removed and added lines", () => {
    expect(diffLines("a\nb\nc", "a\nB\nc\nd").map((l) => l.mark + ":" + l.text)).toEqual(["same:a", "del:b", "add:B", "same:c", "add:d"]);
    expect(diffCount({ path: "x", edits: [{ old: "a\nb\nc", new: "a\nB\nc\nd" }] })).toEqual({ add: 2, del: 1 });
    expect(diffCount({ path: "x", edits: [{ old: "a…", new: "b" }] })).toBeNull();
  });
});

describe("command brands", () => {
  test("splits a script and skips text", () => {
    expect(commands("cd x && git push").map((c) => c.trim()).filter(Boolean)).toEqual(["cd x", "git push"]);
    expect(cliBrand(call({ tool: "command", inp: "cd x && git push" }))).toBe("git");
    expect(cliBrand(call({ tool: "command", inp: "echo 'gh pr list'" }))).toBeNull();
    expect(cliBrand(call({ tool: "command", inp: "cat <<EOF\ngh pr list\nEOF\nls" }))).toBeNull();
    expect(cliBrand(call({ tool: "command", inp: "bash -c \"gh pr list\"" }))).toBe("github");
    expect(cliBrand(call({ tool: "command", inp: "A=1 sudo /usr/bin/xcrun simctl list" }))).toBe("xcode");
  });
});

describe("a thought row", () => {
  test("opens only when the transcript kept its text; with none it is not a button", async () => {
    const { hasDetails } = await import("./toolText");
    expect(hasDetails(call({ kind: "thinking" }))).toBe(false);
    expect(hasDetails(call({ kind: "thinking", text: "hm" }))).toBe(true);
    expect(hasDetails(call({ tool: "command" }))).toBe(false);
  });
});
