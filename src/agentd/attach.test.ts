// agentnet attach: a person's window on a session in agentd. The window itself is a second agentd session, so its screen can be read.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { testHost, until } from "./testHost";
import { askAgentd as ask } from "./words";

const h = testHost(), CLI = join(import.meta.dir, "..", "cli.ts");
beforeAll(async () => { process.env.AGENTNET_AGENTD_DIR = h.dir; await h.start(); });
afterAll(async () => { delete process.env.AGENTNET_AGENTD_DIR; await h.end(); });
const screen = (s: string, ...f: string[]) => ask(["capture-pane", "-p", ...f, "-t", `=${s}:`]).out;
const type = (s: string, ...k: string[]) => ask(["send-keys", "-t", `=${s}:`, ...k]);
const clients = () => ask(["list-clients", "-F", "#{session_name}"]).out.trim().split("\n").filter(Boolean);
const open = (id: string, cols = 90, rows = 20) => expect(ask(["new-session", "-d", "-s", id, "-x", String(cols), "-y", String(rows), process.execPath, CLI, "attach", "job", ";", "set-option", "-t", `=${id}:`, "remain-on-exit", "on"]).code).toBe(0);
const dead = (id: string) => ask(["display-message", "-p", "-t", `=${id}:`, "#{pane_dead} #{pane_dead_status}"]).out.trim();

test("a window shows the screen, types, follows its size, and leaves the program running", async () => {
  const { useAgentd } = await import("./host"); useAgentd("agentnet-job");
  ask(["new-session", "-d", "-s", "agentnet-job", "-x", "60", "-y", "15", "sh", "-c", "printf '\\033[31mred start\\033[0m\\n'; trap 'stty size' WINCH; while :; do read l && echo \"got:$l\"; done"]);
  await until(() => screen("agentnet-job").includes("red start"));
  open("view1"); await until(() => clients().length === 1);
  expect(clients()).toEqual(["agentnet-job"]);
  await until(() => screen("view1", "-e").includes("\x1b[31mred start\x1b[0m")); // what was there before the window opened
  type("view1", "-l", "hello"); type("view1", "Enter");
  await until(() => screen("agentnet-job").includes("got:hello") && screen("view1").includes("got:hello"));
  await until(() => screen("agentnet-job").includes("20 90")); // the program has the size of the window

  open("view2", 70, 18); await until(() => clients().length === 2); // a second window
  type("view2", "-l", "two"); type("view2", "Enter"); await until(() => screen("view1").includes("got:two"));
  type("view2", "C-b", "d"); await until(() => dead("view2") === "1 0"); expect(clients()).toEqual(["agentnet-job"]);
  expect(screen("view2")).toContain("detached");

  ask(["detach-client", "-s", "=agentnet-job"]); await until(() => dead("view1") === "1 0"); // Close window of the app
  expect(clients()).toEqual([]); expect(ask(["has-session", "-t", "=agentnet-job"]).code).toBe(0);
  open("view3"); await until(() => screen("view3").includes("got:two")); // attach again: the same screen
  ask(["kill-session", "-t", "=agentnet-job"]); await until(() => dead("view3") === "1 0"); expect(screen("view3")).toContain("ended");
}, 30_000);

test("answers of the window's own terminal are not typed into the program", async () => {
  const { typed } = await import("./attach"), t = typed();
  expect(t("a\x1b[?62;22c\x1b[12;40Rb\x1b]11;rgb:0000/0000/0000\x07c\x1bP>|iTerm2 3.5\x1b\\d\x1b[?2026;2$y\x1b[?0u")).toEqual({ send: "abcd", detach: false });
  expect(t("\x1b[A\x1b[1;5C\x1b\x1b[200~x\x1b[201~")).toEqual({ send: "\x1b[A\x1b[1;5C\x1b\x1b[200~x\x1b[201~", detach: false });
  expect(t("\x02")).toEqual({ send: "", detach: false }); expect(t("\x02")).toEqual({ send: "\x02", detach: false });
  expect(t("\x02x")).toEqual({ send: "x", detach: false }); expect(t("ab\x02dcd")).toEqual({ send: "ab", detach: true });
});
