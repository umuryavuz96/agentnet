// The process helpers of a restart: the command a running process was started with (procRead.ts) and how a start script rebuilds it.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { readProc } = await import("./procRead");
const cs = await import("../runtime/claudeStart");
const { freshPrompt } = await import("./agentFresh");
const qq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const { launchSettings } = await import("../runtime/statusLineSettings");

describe("freshArgv: the same command, minus resume, with the handoff prompt", () => {
  const live = ["/u/.local/bin/claude", "--resume", "11111111-2222-3333", "--plugin-dir", "/p/plugin", "--channels", "plugin:telegram@x", "--model", "fable", "--permission-mode", "bypassPermissions", "--allowed-tools", "mcp__a__b", "--allowed-tools", "mcp__c__d"];
  test("model, flags, channels and plugin dir stay; the prompt goes first so no variadic flag swallows it", () => {
    expect(cs.freshArgv(live, "go")).toEqual(["/u/.local/bin/claude", "go", ...live.slice(3)]);
  });
  test("every way to resume is removed", () => {
    expect(cs.freshArgv(["claude", "-c", "--model", "x"], "go")).toEqual(["claude", "go", "--model", "x"]);
    expect(cs.freshArgv(["claude", "--continue", "-r", "abc", "--resume=def", "--fork-session", "--session-id", "u-1", "--session-id=u-2"], "go")).toEqual(["claude", "go"]);
    expect(cs.freshArgv(["claude", "--resume", "--model", "x"], "go")).toEqual(["claude", "go", "--model", "x"]); // bare --resume keeps the next flag
  });
  test("the prompt of an earlier restart is replaced, not repeated", () => {
    const once = cs.freshArgv(["claude", "--model", "x"], freshPrompt("/h/a"));
    expect(cs.freshArgv(once, freshPrompt("/h/b"))).toEqual(["claude", freshPrompt("/h/b"), "--model", "x"]);
    expect(freshPrompt("/h/b")).toContain("/h/b/handoff-in.md");
  });
  test("the prompt the old process was started with is dropped, whatever it says", () => {
    expect(cs.freshArgv(["claude", "--channels", "plugin:telegram@x", "--model", "opus", "You are the director. Boot now."], "go")).toEqual(["claude", "go", "--channels", "plugin:telegram@x", "--model", "opus"]);
  });
  test("a channel of the development flag stays, with its value", () => {
    expect(cs.freshArgv(["claude", "--dangerously-load-development-channels", "server:stub", "--model", "opus", "old words"], "go")).toEqual(["claude", "go", "--dangerously-load-development-channels", "server:stub", "--model", "opus"]);
  });
  test("run by an interpreter: the prompt goes after the script", () => {
    expect(cs.freshArgv(["/usr/local/bin/node", "/x/cli.js", "-c"], "go")).toEqual(["/usr/local/bin/node", "/x/cli.js", "go"]);
  });
});

describe("readProc and startScript (real processes)", () => {
  test("reads the exact argv and environment of a running process", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rr-")), f = join(dir, "wait.ts");
    writeFileSync(f, "console.log('up'); await Bun.sleep(20000);");
    const p = Bun.spawn([process.execPath, f, "a b", "", "c'd"], { env: { RR_MARK: "x y=z", PATH: process.env.PATH ?? "" }, stdout: "pipe" });
    try {
      await p.stdout.getReader().read();
      const r = readProc(p.pid);
      expect(r?.argv.slice(1)).toEqual([f, "a b", "", "c'd"]);
      expect(r?.env.RR_MARK).toBe("x y=z");
    } finally { p.kill(); }
  });
  test("no such process reads as null", () => { expect(readProc(999_999_99)).toBeNull(); });
  test("the script rebuilds env and argv, deletes itself, and drops the old terminal and session variables", () => {
    const dir = mkdtempSync(join(tmpdir(), "rr-")), f = join(dir, "start.sh");
    const env = { RR_A: "it's $HOME `x`", RR_B: "two\nlines", TMUX: "/old,1,0", TMUX_PANE: "%1", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_CODE_SESSION_ID: "s", CLAUDE_CODE_RELAUNCH_RESUME_HINT_FLAGS: "--resume s", CLAUDE_CONFIG_DIR: "/c", "BAD-NAME": "1", PATH: process.env.PATH ?? "" };
    writeFileSync(f, cs.startScript([process.execPath, "-e", "console.log(JSON.stringify({ env: process.env, argv: process.argv.slice(1) }))", "p q"], env));
    const r = Bun.spawnSync(["/usr/bin/env", "-i", "/bin/sh", f]);
    const out = JSON.parse(new TextDecoder().decode(r.stdout)) as { env: Record<string, string>; argv: string[] };
    expect(out.argv).toContain("p q");
    expect(out.env.RR_A).toBe("it's $HOME `x`");
    expect(out.env.RR_B).toBe("two\nlines");
    expect(out.env.CLAUDE_CONFIG_DIR).toBe("/c");
    for (const k of ["TMUX", "TMUX_PANE", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_RELAUNCH_RESUME_HINT_FLAGS", "BAD-NAME"]) expect(out.env[k]).toBeUndefined();
    expect(existsSync(f)).toBe(false);
  });
});

