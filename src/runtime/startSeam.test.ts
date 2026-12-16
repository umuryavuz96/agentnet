// C2 and C3: the config folder and the start steps go through the Runtime. Every file is in a scratch folder: never the real ~/.claude.json.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiRuntime } from "./api";
import { resolveRuntime } from "./index";

const claude = resolveRuntime({ provider: "claude-code" });
const scratch = () => mkdtempSync(join(tmpdir(), "an-seam-"));

describe("Runtime.beforeStart (trust)", () => {
  test("claude answers the folder trust question in the config dir of the env", () => {
    const cfg = scratch(), work = scratch();
    writeFileSync(join(cfg, ".claude.json"), '{"projects":{}}'); // the file is there once Claude Code ran; a missing one is left alone
    expect(claude.beforeStart({ cwd: work, env: { CLAUDE_CONFIG_DIR: cfg }, backupDir: join(cfg, "bak") })).toEqual({});
    const j = JSON.parse(readFileSync(join(cfg, ".claude.json"), "utf8")) as { projects: Record<string, { hasTrustDialogAccepted?: boolean }> };
    expect(Object.values(j.projects).some((p) => p.hasTrustDialogAccepted)).toBe(true);
  });
  test("the api adapter has no folder question", () => {
    expect(apiRuntime({ config: () => null }).beforeStart({ cwd: "/x", env: {} })).toEqual({});
  });
});
describe("Runtime.env", () => {
  test("claude turns a window into its auto-compact variable; no window, no variable", () => {
    expect(claude.env({ contextWindow: 300000 })).toEqual({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: "300k" });
    expect(claude.env({})).toEqual({});
    expect(claude.cmd.passEnv).toContain("CLAUDE_CODE_AUTO_COMPACT_WINDOW");
  });
  test("the api adapter sets nothing", () => {
    const api = apiRuntime({ config: () => null });
    expect(api.env({ contextWindow: 300000 })).toEqual({}); expect(api.cmd.passEnv).toEqual([]);
  });
});
describe("status line", () => {
  test("claude adds agentnet's status line to --settings; api leaves the argv alone", () => {
    const cfg = scratch(), out = claude.cmd.withStatus(["claude"], { CLAUDE_CONFIG_DIR: cfg });
    expect(JSON.parse(out[out.indexOf("--settings") + 1]!).statusLine.command).toContain("agentnet-statusline.py");
    expect(JSON.parse(claude.cmd.statusSettings(cfg)).statusLine.command).toContain("agentnet-statusline.py");
    expect(apiRuntime({ config: () => null }).cmd.withStatus(["x"], {})).toEqual(["x"]);
  });
});
describe("Runtime.prepareConfig", () => {
  test("the api adapter has no config folder", () => {
    expect(() => apiRuntime({ config: () => null }).prepareConfig("a", { project: "/x" })).toThrow("no config folder");
  });
  test("claude has it", () => { expect(typeof claude.prepareConfig).toBe("function"); });
});
