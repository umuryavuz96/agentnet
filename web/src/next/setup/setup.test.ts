import { describe, expect, test } from "bun:test";
import { allDone, answersOf, buttonOf, currentIndex, detailOf, mergeRows, opensByItself, readyCount, startStages, stateWord, titleOf, whyOf, type RowId, type SetupRow } from "./setup";

const row = (id: RowId, state: SetupRow["state"] = "missing", more: Partial<SetupRow> = {}): SetupRow =>
  ({ id, state, action: id === "brew" || id === "signin" ? "terminal" : "install", command: `cmd ${id}`, output: [], ...more });

describe("rows", () => {
  test("one open row: the first that is not done", () => {
    const rows = [row("clt", "done"), row("tmux", "failed"), row("claude", "done"), row("signin")];
    expect([currentIndex(rows), readyCount(rows), allDone(rows)]).toEqual([1, 2, false]);
    expect(allDone([row("clt", "done")])).toBe(true);
    expect(allDone([])).toBe(false);
  });
  test("Homebrew stays listed, as done, after the server drops it", () => {
    const before = [row("clt", "done"), row("brew", "failed", { error: "x", output: ["y"] }), row("tmux")];
    const after = mergeRows(before, [row("clt", "done"), row("tmux", "done")]);
    expect(after.map((r) => [r.id, r.state])).toEqual([["clt", "done"], ["brew", "done"], ["tmux", "done"]]);
    expect([after[1]!.error, after[1]!.output]).toEqual([undefined, []]);
  });
  test("names, reasons and no bun row", () => {
    expect(titleOf("clt", "darwin")).toBe("Command Line Tools");
    expect(titleOf("clt", "linux")).toBe("Python 3");
    expect(whyOf("brew", "darwin")).toBe("Installs tmux.");
  });
});

describe("buttons", () => {
  test("a locked row shows its button disabled; a done or manual row shows none", () => {
    expect(buttonOf(row("tmux"), true, null, false)).toEqual({ label: "Install", disabled: true, primary: false });
    expect(buttonOf(row("tmux", "done"), false, null, false)).toBeNull();
    expect(buttonOf(row("tmux", "missing", { action: "manual" }), false, null, false)).toBeNull();
  });
  test("missing installs, failed retries, one install at a time", () => {
    expect(buttonOf(row("signin"), false, null, false)).toEqual({ label: "Sign in", disabled: false, primary: true });
    expect(buttonOf(row("tmux", "failed"), false, null, false)?.label).toBe("Retry");
    expect(buttonOf(row("tmux"), false, "claude", false)?.disabled).toBe(true);
    expect(buttonOf(row("tmux"), false, null, true)?.disabled).toBe(true);
  });
  test("while installing only the rows that wait for the owner can be opened again", () => {
    expect(buttonOf(row("tmux", "installing"), false, "tmux", false)).toBeNull();
    expect(buttonOf(row("brew", "installing"), false, "brew", false)).toBeNull();
    expect(buttonOf(row("clt", "installing"), false, "clt", false)).toBeNull(); // xcode-select still running
    expect(buttonOf(row("clt", "installing"), false, null, false)?.label).toBe("Open again");
    expect(buttonOf(row("signin", "installing"), false, null, false)?.label).toBe("Open again");
  });
  test("state words", () => {
    expect([stateWord(row("tmux"), false), stateWord(row("tmux"), true), stateWord(row("tmux", "installing"), false), stateWord(row("signin", "installing"), false), stateWord(row("tmux", "done"), false), stateWord(row("tmux", "failed"), false)])
      .toEqual(["Missing", "Waiting", "Installing", "Waiting for you", "Ready", "Failed"]);
  });
});

describe("the output panel", () => {
  test("shows the command before, the live lines during, the error lines after a failure", () => {
    expect(detailOf(row("tmux")).lines).toEqual(["cmd tmux"]);
    expect(detailOf(row("tmux", "installing", { output: ["a", "b"] })).lines).toEqual(["a", "b"]);
    const f = detailOf(row("tmux", "failed", { error: "exit code 1", output: ["boom"] }));
    expect([f.head, f.lines, f.bad, f.command]).toEqual(["exit code 1", ["boom"], true, "cmd tmux"]);
  });
  test("says where a Terminal or manual row runs", () => {
    expect(detailOf(row("brew")).head).toContain("Terminal");
    expect(detailOf(row("signin")).head).toContain("Terminal");
    expect(detailOf(row("clt", "missing", { action: "manual" })).head).toContain("terminal");
    expect(detailOf(row("signin", "missing", { note: "Not signed in." })).head).toBe("Not signed in.");
  });
});

describe("director start", () => {
  const states = (...a: Parameters<typeof startStages>) => startStages(...a).map((s) => s.state);
  test("nothing started, then stage by stage, then all done", () => {
    expect(states(null, false, false)).toEqual(["todo", "todo", "todo", "todo"]);
    expect(states({ state: "idle" }, false, false)).toEqual(["todo", "todo", "todo", "todo"]);
    expect(states(null, false, true)).toEqual(["now", "todo", "todo", "todo"]);
    expect(states({ state: "waiting", stage: "trust" }, false, true)).toEqual(["done", "done", "now", "todo"]);
    expect(states({ state: "connected", stage: "hello" }, true, true)).toEqual(["done", "done", "done", "done"]);
  });
  test("Claude Code stops saying it is starting once it has", () => {
    expect(startStages({ state: "starting", stage: "claude" }, false, true)[1]!.label).toBe("Claude Code is starting");
    expect(startStages({ state: "connected", stage: "hello" }, true, true)[1]!.label).toBe("Claude Code started");
  });
  test("a failed start marks the line it stopped on", () => {
    expect(states({ state: "failed", stage: "claude" }, false, true)).toEqual(["done", "bad", "todo", "todo"]);
    expect(startStages({ state: "failed", stage: "session" }, false, true)[0]!.label).toBe("tmux session failed");
  });
  test("answers", () => {
    expect(answersOf(null)).toEqual([]);
    expect(answersOf({ kind: "trust", title: "t", options: [{ id: "no", label: "No", selected: false }] })).toEqual([{ id: "yes", label: "Trust this folder and continue" }]);
    expect(answersOf({ kind: "pane", title: "t", options: [{ id: "enter", label: "Press Enter", selected: false }] })).toEqual([{ id: "enter", label: "Press Enter" }]);
  });
});

test("the modal opens by itself only before a director ever connected and while none is live", () => {
  expect(opensByItself({ firstRun: true }, false)).toBe(true);
  expect(opensByItself({ firstRun: true }, true)).toBe(false);
  expect(opensByItself({ firstRun: false }, false)).toBe(false);
  expect(opensByItself(null, false)).toBe(false);
});
