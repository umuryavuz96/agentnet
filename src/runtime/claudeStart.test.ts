// Move 5 (G1033): the command line and the new session are built in src/runtime. These tests pin the text to what the callers built before the move:
// the tmux arguments of an agent start, a director restart and a first director start, and the flags the helpers add.
import { describe, expect, test } from "bun:test";
import { claudeCommand as cmd } from "./claudeStart";
import { newSession, newSessionArgs, NEW_SESSION } from "./terminal";

describe("newSessionArgs: the arguments the three callers built by hand", () => {
  test("an agent start (agentRestart.ts startSession): window name, size, token on the session", () => {
    expect(newSessionArgs({ session: "agentnet-a", name: "a", cwd: "/w", command: "cmd", token: "/h/token" })).toEqual(
      ["new-session", "-d", "-s", "agentnet-a", "-n", "a", "-x", "220", "-y", "55", "-c", "/w", "sh", "-c", "cmd",
        ";", "set-option", "-t", "=agentnet-a:", "remain-on-exit", "on", ";", "set-option", "-t", "=agentnet-a:", "@agentnet_token", "/h/token", ";", "set-option", "-w", "-t", "=agentnet-a:", "automatic-rename", "off"]);
  });
  test("a director restart (rootRestart.ts): size, no window name, no token", () => {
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
