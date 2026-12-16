// Move 5 (G1033): the command line and the new session are built in src/runtime. These tests pin the text to what the callers built before the move:
// the tmux arguments of an agent start, a director restart and a first director start, and the flags the helpers add.
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeCommand as cmd, transcriptSlug } from "./claudeStart";
import { newSession, newSessionArgs, NEW_SESSION } from "./terminal";

describe("newSessionArgs: the arguments the three callers built by hand", () => {
  test("an agent start (agentRestart.ts startSession): window name, size, token on the session", () => {
    expect(newSessionArgs({ session: "agentnet-a", name: "a", cwd: "/w", command: "cmd", token: "/h/token" })).toEqual(
      ["new-session", "-d", "-s", "agentnet-a", "-n", "a", "-x", "220", "-y", "55", "-c", "/w", "sh", "-c", "cmd",
        ";", "set-option", "-t", "=agentnet-a:", "remain-on-exit", "on", ";", "set-option", "-t", "=agentnet-a:", "@agentnet_token", "/h/token", ";", "set-option", "-w", "-t", "=agentnet-a:", "automatic-rename", "off"]);
  });
  test("a director restart (agentRestart.ts): size, no window name, no token", () => {
    expect(newSessionArgs({ session: "agentnet-root", cwd: "/d", command: "cmd" })).toEqual(
      ["new-session", "-d", "-s", "agentnet-root", "-x", "220", "-y", "55", "-c", "/d", "sh", "-c", "cmd", ";", "set-option", "-t", "=agentnet-root:", "remain-on-exit", "on"]);
  });
  test("the first director start (director.ts): tmux's own size", () => {
    expect(newSessionArgs({ session: "agentnet-root", cwd: "/d", command: "cmd", size: false })).toEqual(
      ["new-session", "-d", "-s", "agentnet-root", "-c", "/d", "sh", "-c", "cmd", ";", "set-option", "-t", "=agentnet-root:", "remain-on-exit", "on"]);
  });
  test("newSession runs those arguments on the tmux it is given", () => {
    const seen: string[][] = [];
    expect(newSession({ run: (a) => { seen.push(a); return { code: 0, out: "" }; } }, { session: "s", cwd: "/", command: "c" })).toEqual({ code: 0, out: "" });
    expect(seen[0]![0]).toBe(NEW_SESSION);
  });
});

describe("the command helpers", () => {
  test("the director start flags: --resume first when there is a conversation, then the settings", () => {
    expect(cmd.directorFlags("sid", "/s.json")).toEqual(["--resume", "sid", "--settings", "/s.json"]);
    expect(cmd.directorFlags(undefined, "/s.json")).toEqual(["--settings", "/s.json"]);
  });
  test("pickFlags writes model, effort and mode as the program's flags; an empty field changes nothing", () => {
    expect(cmd.pickFlags(["claude", "--model", "a", "-n", "x"], { model: "b", effort: "high", mode: "plan" })).toEqual(["claude", "--permission-mode", "plan", "--effort", "high", "--model", "b", "-n", "x"]);
    expect(cmd.pickFlags(["claude", "-n", "x"], { model: null, effort: undefined, mode: null })).toEqual(["claude", "-n", "x"]);
  });
  test("setFlag replaces the value in place, else puts the flag in front of the flags, and leaves an empty value alone", () => {
    expect(cmd.setFlag(["claude", "--model", "a", "-n", "x"], "--model", "b")).toEqual(["claude", "--model", "b", "-n", "x"]);
    expect(cmd.setFlag(["claude", "-n", "x"], "--effort", "low")).toEqual(["claude", "--effort", "low", "-n", "x"]);
    expect(cmd.setFlag(["bun", "run.ts", "-n", "x"], "--effort", "low")).toEqual(["bun", "run.ts", "--effort", "low", "-n", "x"]);
    expect(cmd.setFlag(["claude"], "--effort", undefined)).toEqual(["claude"]);
  });
  test("launcherArgs keeps the old model and the prompt; without a model `--` guards the prompt", () => {
    expect(cmd.launcherArgs(["claude", "--model", "fable"], "go", "/s")).toEqual(["--model", "fable", "--settings", "/s", "go"]);
    expect(cmd.launcherArgs(["claude", "--model=x"], "go", "/s")).toEqual(["--model", "x", "--settings", "/s", "go"]);
    expect(cmd.launcherArgs(["claude"], "go", "/s")).toEqual(["--settings", "/s", "--", "go"]);
  });
  test("the sign-in question is the claude auth status command", () => { expect(cmd.authStatus).toBe("claude auth status"); });
  test("resumeArgv needs the prompt and puts --resume last", () => {
    expect(cmd.resumeArgv(["claude", "--model", "a"], "s1", "b", "hi", "low")).toEqual(["claude", "hi", "--model", "b", "--effort", "low", "--resume", "s1"]);
    expect(cmd.resumeArgv(["claude"], null, null, "hi")).toEqual(["claude", "hi"]);
  });
});

describe("hasConversation: keyed on the real folder, as Claude Code's cwd is (G1035 G1, G2)", () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "an-hasconv-")));
  const cfg = join(scratch, "cfg"), env = { CLAUDE_CONFIG_DIR: cfg, HOME: join(scratch, "user") };
  const save = (realDir: string, id: string) => { const d = join(cfg, "projects", transcriptSlug(realDir)); mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${id}.jsonl`), "{}\n"); };
  test("unmoved: a real folder gives the same answer as before", () => {
    const real = join(scratch, "u", "repo"); mkdirSync(real, { recursive: true }); save(real, "s-u");
    expect(cmd.hasConversation(env, real, "s-u")).toBe(true);
    expect(cmd.hasConversation(env, real, "other")).toBe(false);
  });
  test("Way B: work -> repo (real). The transcript is under the slug of repo, so the stored work path says yes", () => {
    const repo = join(scratch, "b", "repo"); mkdirSync(repo, { recursive: true }); symlinkSync("repo", join(scratch, "b", "work")); save(repo, "s-b");
    expect(cmd.hasConversation(env, join(scratch, "b", "work"), "s-b")).toBe(true);
    expect(cmd.hasConversation(env, repo, "s-b")).toBe(true);
  });
  test("trap: repo -> work (moved). The transcript is under the slug of the old repo path, claude looks under work: no", () => {
    const old = join(scratch, "t", "repo"); mkdirSync(old, { recursive: true }); save(old, "s-t");
    renameSync(old, join(scratch, "t", "work")); symlinkSync("work", old);
    expect(cmd.hasConversation(env, old, "s-t")).toBe(false);
  });
  test("a path that does not exist keeps its own slug", () => {
    const gone = join(scratch, "nope", "x"); save(gone, "s-g");
    expect(cmd.hasConversation(env, gone, "s-g")).toBe(true);
  });
  test("ensureConversation resolves the same way", () => {
    const repo = join(scratch, "e", "repo"); mkdirSync(repo, { recursive: true }); symlinkSync("repo", join(scratch, "e", "work"));
    const legacy = join(scratch, "user", ".claude", "projects", transcriptSlug(repo)); mkdirSync(legacy, { recursive: true }); writeFileSync(join(legacy, "s-e.jsonl"), "{}\n");
    expect(cmd.ensureConversation(join(scratch, "e", "work"), "s-e", null, join(scratch, "user"))).toBe(true);
  });
});
