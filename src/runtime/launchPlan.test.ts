// C1: the launch plan. The adapter turns a plan into argv, env and files with no I/O; `agentnet launch-plan` prints the launch record.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { apiRuntime } from "./api";
import { launchRecord, parsePlan, programOf } from "./launchPlan";
import { resolveRuntime } from "./index";
import type { LaunchPlan } from "./types";

const PLAN: LaunchPlan = { name: "bot", job: "J", boss: "root", url: "http://h/api", tokenFile: "/t/token", mod: "/m/plugin", soulFile: "/s/soul.md", model: "opus", effort: "high", permissionMode: "plan",
  settings: '{"a":1}', leanFile: "", leanChrome: "--no-chrome", channel: "", channelFlag: "", extraArgs: [], compactWindow: "300k", configDir: "", project: "/p", firstPrompt: "hello", session: "agentnet-bot", lang: "en_US.UTF-8" };
const claude = () => resolveRuntime({ provider: "claude-code" });

describe("the Claude adapter's launch", () => {
  test("flags in the order the launcher always wrote them; the program is claude", () => {
    expect(claude().launch(PLAN).argv).toEqual(["claude", "--model", "opus", "--effort", "high", "--permission-mode", "plan", "--settings", '{"a":1}', "--plugin-dir", "/m/plugin", "--append-system-prompt-file", "/s/soul.md", "-n", "bot"]);
  });
  test("empty fields add no flag", () => {
    expect(claude().launch({ ...PLAN, model: "", effort: "", permissionMode: "", settings: "" }).argv).toEqual(["claude", "--plugin-dir", "/m/plugin", "--append-system-prompt-file", "/s/soul.md", "-n", "bot"]);
  });
  test("lean file, channel and the flags of the setup sit between the settings and the plugin folder", () => {
    const a = claude().launch({ ...PLAN, leanFile: "/l.mcp.json", channel: "server:x", channelFlag: "--dangerously-load-development-channels", extraArgs: ["--add-dir", "/x y"] }).argv;
    expect(a.slice(7, 17)).toEqual(["--settings", '{"a":1}', "--no-chrome", "--strict-mcp-config", "--mcp-config", "/l.mcp.json", "--dangerously-load-development-channels", "server:x", "--add-dir", "/x y"]);
    expect(a.slice(17, 19)).toEqual(["--plugin-dir", "/m/plugin"]);
  });
  test("the environment: agentnet's variables and the compact window; a config folder only when the agent has one", () => {
    const o = claude().launch(PLAN);
    expect(o.env).toEqual({ AGENTNET_AGENT: "bot", AGENTNET_JOB: "J", AGENTNET_BOSS: "root", AGENTNET_URL: "http://h/api", AGENTNET_TOKEN_FILE: "/t/token", AGENTNET_MOD: "/m/plugin", CLAUDE_CODE_AUTO_COMPACT_WINDOW: "300k", LANG: "en_US.UTF-8" });
    expect(o.files).toEqual(["/s/soul.md"]);
    expect(claude().launch({ ...PLAN, configDir: "/c" }).env.CLAUDE_CONFIG_DIR).toBe("/c");
  });
  test("it is pure: the same plan gives the same answer and the plan is not changed", () => {
    const before = JSON.stringify(PLAN); expect(claude().launch(PLAN)).toEqual(claude().launch(PLAN)); expect(JSON.stringify(PLAN)).toBe(before);
  });
  test("bin: claude, or AGENTNET_CLAUDE_BIN for a scratch stub", () => {
    expect(claude().cmd.bin({})).toBe("claude"); expect(claude().cmd.bin({ AGENTNET_CLAUDE_BIN: "/s/stub" })).toBe("/s/stub"); expect(programOf("claude-code", {})).toBe("claude");
  });
});
test("the api adapter has no command line: launch throws, bin is empty", () => {
  const api = apiRuntime({ config: () => null }); expect(() => api.launch(PLAN)).toThrow("no command line"); expect(api.cmd.bin({})).toBe("");
});
describe("parsePlan and launchRecord", () => {
  test("missing fields are empty; a wrong type names the field", () => {
    expect(parsePlan("{}")).toEqual({ ...Object.fromEntries(Object.keys(PLAN).map((k) => [k, ""])), extraArgs: [] } as unknown as LaunchPlan);
    expect(() => parsePlan('{"model": 3}')).toThrow("model"); expect(() => parsePlan('{"extraArgs": [1]}')).toThrow("extraArgs"); expect(() => parsePlan("[]")).toThrow("object"); expect(() => parsePlan("x")).toThrow("JSON");
  });
  test("the record: argv, first prompt, cwd, env, files and the session, in that order", () => {
    const r = launchRecord("claude-code", PLAN);
    expect(Object.keys(r)).toEqual(["argv", "first_prompt", "cwd", "env", "files", "tmux_session"]);
    expect(r).toMatchObject({ first_prompt: "hello", cwd: "/p", files: ["/s/soul.md"], tmux_session: "agentnet-bot" });
  });
  test("an unknown kind is an error that lists the kinds", () => { expect(() => launchRecord("nope", PLAN)).toThrow(/nope.*claude-code/); });
});
describe("agentnet launch-plan", () => {
  const run = (args: string[], stdin = "") => { const p = Bun.spawnSync([process.execPath, join(import.meta.dir, "..", "cli.ts"), "launch-plan", ...args], { stdin: new TextEncoder().encode(stdin), env: { PATH: process.env.PATH!, AGENTNET_HOME: process.env.AGENTNET_HOME! } }); return { out: p.stdout.toString(), err: p.stderr.toString(), code: p.exitCode }; };
  test("prints the record of the plan on stdin", () => {
    const r = run(["--provider", "claude-code"], JSON.stringify(PLAN)); expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toEqual(launchRecord("claude-code", PLAN)); expect(run([], JSON.stringify(PLAN)).out).toBe(r.out); // no flag: the default kind
  });
  test("--bin prints the program; an unknown kind or a bad plan exits 1 with a text", () => {
    expect(run(["--bin"]).out.trim()).toBe("claude");
    const u = run(["--provider", "nope"], "{}"); expect(u.code).toBe(1); expect(u.err).toContain("nope");
    const b = run([], "{"); expect(b.code).toBe(1); expect(b.err).toContain("JSON");
  });
});
