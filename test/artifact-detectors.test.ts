// Work id job 3 (docs/plans/work-id-spec-2026-12-06.md 3.3 channel B, 3.5): the plugin's detectors read a finished tool call
// and post each artifact it made to POST /agentnet/artifacts. A detector never blocks the call and drops its post when the
// service does not answer.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectArtifacts } from "../plugin/shared/artifacts";

const tokenFile = join(mkdtempSync(join(tmpdir(), "an-det-")), "a.token"); writeFileSync(tokenFile, "tok");
type H = (...a: unknown[]) => Promise<unknown>;
let n = 0;
/** A fresh mod and a fake host; `down` makes every POST /artifacts fail. */
async function host(down = false) {
  const { register } = await import(`../plugin/claude/hooks/register.ts?d=${++n}`);
  const handlers: Record<string, H[]> = {}, posts: Record<string, unknown>[] = [];
  register((name: string, ...rest: unknown[]) => { (handlers[name] ??= []).push(rest.at(-1) as H); });
  const $ = {
    env: { get: async (k: string) => (k === "AGENTNET_TOKEN_FILE" ? tokenFile : null) }, fs: { read: async () => "tok" },
    session: { id: async () => "sid", model: async () => "m", version: async () => ({ version: "2.1.331" }), append: async () => {}, cwd: async () => "/work/repo" },
    process: { run: async () => ({ stdout: "" }) }, prompt: { submit: async () => ({}) }, turn: { abort: async () => {} },
    ui: { status: () => {}, log: () => {} }, tool: { register: async () => {} }, clock: { after: () => {}, sleep: async () => {} },
    http: { fetch: async (url: string, init?: { body?: string }) => {
      const path = url.replace(/^.*\/agentnet/, "").split("?")[0]!;
      if (path === "/artifacts") { if (down) throw new Error("ECONNREFUSED"); posts.push(JSON.parse(init!.body!)); return { ok: true, status: 200, text: "{}" }; }
      return { ok: true, status: 200, text: JSON.stringify(path === "/gate" ? { allow: true } : { root: false }) };
    } },
  };
  await handlers["session.start"]![0]!($, {}, async (x: unknown) => x);
  /** One tool call through the general tool.call handler; `answer` is what the tool gave. */
  const call = (e: Record<string, unknown>, answer: Record<string, unknown>) => handlers["tool.call"]!.at(-1)!($, { tool_use_id: `u${++n}`, ...e }, async () => answer);
  return { call, posts };
}
const settle = () => Bun.sleep(30);
const shotPath = "/work/repo/shots/home-1920.png";

describe("channel B: detectors after a tool call", () => {
  test("a commit, a new file, a test run and a screenshot make four posts with the right kind and key", async () => {
    const h = await host();
    await h.call({ tool: "Bash", command: "git commit -m 'feat: x'" },
      { result: { stdout: "[feat/x 1a2b3c4] feat: x\n 1 file changed", stderr: "", interrupted: false, gitOperation: { commit: { sha: "1a2b3c4d5e6f", kind: "committed" } } }, text: "[feat/x 1a2b3c4] feat: x" });
    await h.call({ tool: "Write", file_path: "/work/repo/src/new.ts", content: "x" }, { result: { type: "create", filePath: "/work/repo/src/new.ts", content: "x" }, text: "File created" });
    await h.call({ tool: "Bash", command: "bun test test/a.test.ts" }, { result: { stdout: "", stderr: " 12 pass\n 1 fail\n 2 skip\nRan 15 tests across 1 file. [80ms]", interrupted: false }, text: " 12 pass\n 1 fail\n 2 skip\nRan 15 tests across 1 file.", isError: true });
    await h.call({ tool: "mcp__playwright__browser_take_screenshot", filename: shotPath }, { result: [{ type: "text", text: `Took the screenshot and saved it as ${shotPath}` }], text: `Took the screenshot and saved it as ${shotPath}` });
    await settle();
    expect(h.posts.map((p) => p.kind)).toEqual(["commit", "file", "test", "shot"]);
    expect(h.posts[0]).toMatchObject({ kind: "commit", dir: "/work/repo", sha: "1a2b3c4d5e6f" });
    expect(h.posts[1]).toMatchObject({ kind: "file", path: "/work/repo/src/new.ts", created: true });
    expect(h.posts[2]).toMatchObject({ kind: "test", command: "bun test test/a.test.ts" });
    expect(String(h.posts[2]!.id)).toStartWith("u"); // key = the tool call id
    expect(h.posts[3]).toMatchObject({ kind: "shot", path: shotPath, tool: "mcp__playwright__browser_take_screenshot" });
    expect(typeof h.posts[3]!.since).toBe("number"); // the server keeps only a picture written after the call started
  });

  test("a service that does not answer: the call still returns its result", async () => {
    const h = await host(true);
    const r = await h.call({ tool: "Write", file_path: "/work/repo/b.ts" }, { result: { type: "create", filePath: "/work/repo/b.ts" }, text: "ok" }) as { result: unknown };
    await settle();
    expect(r.result).toEqual({ type: "create", filePath: "/work/repo/b.ts" });
  });
});

describe("detectArtifacts", () => {
  const at = { id: "c1", t0: 1000, cwd: "/w" };
  test("an Edit and a Write of an existing file count as edits", () => {
    expect(detectArtifacts({ ...at, tool: "Edit", input: { file_path: "/w/a.ts" }, result: { filePath: "/w/a.ts" }, text: "", failed: false })).toEqual([{ kind: "file", path: "/w/a.ts", edits: 1 }]);
    expect(detectArtifacts({ ...at, tool: "Write", input: {}, result: { type: "update", filePath: "/w/a.ts" }, text: "", failed: false })).toEqual([{ kind: "file", path: "/w/a.ts", edits: 1 }]);
  });
  test("a failed call makes nothing; a failed test run still counts", () => {
    expect(detectArtifacts({ ...at, tool: "Write", input: {}, result: "denied", text: "", failed: true })).toEqual([]);
    expect(detectArtifacts({ ...at, tool: "Bash", input: { command: "git commit -m x" }, result: "", text: "nothing to commit", failed: true })).toEqual([]);
    expect(detectArtifacts({ ...at, tool: "Bash", input: { command: "pytest -q" }, result: "", text: "=== 3 failed, 9 passed in 1.2s ===", failed: true }).map((a) => a.kind)).toEqual(["test"]);
  });
  test("a commit in another folder, a merge with no sha, a background command", () => {
    expect(detectArtifacts({ ...at, tool: "Bash", input: { command: "cd /r/two && git commit -qm y" }, result: { stdout: "" }, text: "", failed: false })).toEqual([{ kind: "commit", dir: "/r/two", sha: null }]);
    expect(detectArtifacts({ ...at, tool: "Bash", input: { command: "git -C /r/three merge --no-ff feat/x" }, result: { stdout: "Merge made by the 'ort' strategy." }, text: "", failed: false })).toEqual([{ kind: "commit", dir: "/r/three", sha: null }]);
    expect(detectArtifacts({ ...at, tool: "Bash", input: { command: "bun test" }, result: { backgroundTaskId: "b1" }, text: "", failed: false })).toEqual([]);
  });
  test("text that only looks like a test summary is no test run; an agentnet tool makes nothing", () => {
    expect(detectArtifacts({ ...at, tool: "Bash", input: { command: "git log -3" }, result: {}, text: "fix: 3 passed checks", failed: false })).toEqual([]);
    expect(detectArtifacts({ ...at, tool: "mcp__agentnet__step_done", input: {}, result: {}, text: "shot: /w/a.png", failed: false })).toEqual([]);
  });
  test("claude plugin validate is a test run", () => {
    expect(detectArtifacts({ ...at, tool: "Bash", input: { command: "claude plugin validate plugin" }, result: {}, text: "✔ Validation passed", failed: false })).toEqual([{ kind: "test", id: "c1", command: "claude plugin validate plugin", text: "✔ Validation passed" }]);
  });
});
