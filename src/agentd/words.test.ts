// agentd answers the tmux words of agentnet as tmux does: the same calls run on a real tmux (scratch socket) and on a real agentd.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { askAgentd, askAgentdAsync } from "./words";
import { testHost, until } from "./testHost";

const host = testHost(), sock = `scratch-${process.pid}-words`, TMP = realpathSync("/tmp"); // macOS: /private/tmp
type Answer = { code: number; out: string };
const tmux = (args: string[]): Answer => { const r = Bun.spawnSync(["tmux", "-L", sock, ...args], { stdin: "ignore" }); return { code: r.exitCode, out: r.stdout.toString() }; };
const HOSTS: [string, (args: string[]) => Answer][] = [["agentd", askAgentd]];
if (Bun.which("tmux")) HOSTS.unshift(["tmux", tmux]);

beforeAll(async () => { process.env.AGENTNET_AGENTD_DIR = host.dir; await host.start(); });
afterAll(async () => { Bun.spawnSync(["tmux", "-L", sock, "kill-server"]); delete process.env.AGENTNET_AGENTD_DIR; await host.end(); });

describe.each(HOSTS)("%s", (_name, run) => {
  const S = "agentnet-w", T = `=${S}:`;
  const screen = (...f: string[]) => run(["capture-pane", "-p", ...f, "-t", T]).out;
  const end = () => run(["kill-session", "-t", `=${S}`]);

  test("a session starts, shows its screen, takes keys and ends", async () => {
    expect(run(["has-session", "-t", `=${S}`]).code).not.toBe(0);
    expect(run(["new-session", "-d", "-s", S, "-n", "w", "-x", "100", "-y", "30", "-c", TMP, "sh", "-c", "pwd; stty size; read a; echo \"[$a]\"; cat",
      ";", "set-option", "-t", T, "remain-on-exit", "on", ";", "set-option", "-t", T, "@agentnet_token", "/a b/t.token"]).code).toBe(0);
    await until(() => screen().includes("30 100"));
    expect(screen().startsWith(`${TMP}\n30 100\n`)).toBe(true);
    expect(run(["has-session", "-t", `=${S}`]).code).toBe(0);
    expect(run(["show-options", "-qv", "-t", T, "@agentnet_token"]).out).toBe("/a b/t.token\n");
    expect(run(["show-options", "-qv", "-t", T, "@other"]).out).toBe("");
    expect(run(["list-sessions", "-F", "#{session_name}"]).out.split("\n")).toContain(S);
    expect(run(["list-clients", "-F", "#{session_name}"]).out).toBe("");
    expect(run(["list-panes", "-a", "-F", "#{session_name} #{pane_id} #{pane_pid}"]).out).toMatch(/^agentnet-w %\d+ \d+$/m);
    expect(run(["list-panes", "-t", T, "-F", "#{pane_pid}"]).out).toMatch(/^\d+\n$/);
    expect(run(["display-message", "-p", "-t", T, "#{session_created}"]).out).toMatch(/^\d{10}\n$/);
    expect(run(["display-message", "-p", "-t", T, "#{pane_current_path}"]).out).toBe(`${TMP}\n`);
    expect(run(["new-session", "-d", "-s", S, "true"]).code).not.toBe(0); // the name is taken
    expect(run(["send-keys", "-t", T, "-l", "Enter /x"]).code).toBe(0);
    expect(run(["send-keys", "-t", T, "Enter"]).code).toBe(0);
    await until(() => screen().includes("[Enter /x]"));
    expect(run(["kill-session", "-t", `=${S}`]).code).toBe(0);
    expect(run(["has-session", "-t", `=${S}`]).code).not.toBe(0);
    expect(run(["kill-session", "-t", `=${S}`]).code).not.toBe(0);
  }, 20_000);

  test("keys have the bytes of a terminal", async () => {
    run(["new-session", "-d", "-s", S, "sh", "-c", "stty raw -echo; echo go; dd bs=1 count=13 2>/dev/null | od -An -tx1; cat"]);
    await until(() => screen().includes("go"));
    run(["send-keys", "-t", T, "Escape"]); run(["send-keys", "-t", T, "Down", "Up", "Space", "Enter"]); run(["send-keys", "-t", T, "Left", "x"]);
    await until(() => /78/.test(screen()));
    expect(screen().replace(/\s+/g, " ")).toContain("1b 1b 5b 42 1b 5b 41 20 0d 1b 5b 44 78");
    end();
  }, 20_000);

  test("an ended process keeps its last screen and its exit code", async () => {
    run(["new-session", "-d", "-s", S, "sh", "-c", "sleep 0.3; echo last words; exit 7", ";", "set-option", "-t", T, "remain-on-exit", "on"]);
    expect(run(["display-message", "-p", "-t", T, "#{pane_dead} #{pane_dead_status}"]).out.trim()).toBe("0");
    await until(() => run(["display-message", "-p", "-t", T, "#{pane_dead} #{pane_dead_status}"]).out.trim() === "1 7");
    expect(screen("-S", "-40")).toContain("last words");
    end();
  }, 20_000);

  test("history is above the screen, and colour codes come on request", async () => {
    run(["new-session", "-d", "-s", S, "-x", "80", "-y", "10", "sh", "-c", "i=0; while [ $i -lt 60 ]; do echo line$i; i=$((i+1)); done; printf 'a\\033[2mhint\\033[0m\\342\\235\\257 b   c\\n'; sleep 60"]);
    await until(() => screen().includes("hint"));
    expect(screen()).not.toContain("line20\n"); expect(screen("-S", "-2000")).toContain("line20\n"); expect(screen("-S", "-2000").startsWith("line0\n")).toBe(true);
    expect(screen().split("\n").length).toBe(11); // 10 rows, each with its line end
    expect(screen()).toContain("ahint❯ b   c\n"); expect(screen()).not.toContain("\x1b");
    const line = screen("-e").split("\n").find((l) => l.includes("hint"))!;
    expect(line).toContain("\x1b[2mhint\x1b[0m"); expect(line.replace(/\x1b\[[0-9;]*m/g, "")).toBe("ahint❯ b   c");
    end();
  }, 20_000);

  test("the program has a terminal of its own: /dev/tty works and Ctrl-C reaches it", async () => {
    run(["new-session", "-d", "-s", S, "sh", "-c", "trap 'echo got-int' INT; echo ok >/dev/tty; while :; do sleep 0.1; done"]);
    await until(() => screen().includes("ok"));
    run(["send-keys", "-t", T, "C-c"]);
    await until(() => screen().includes("got-int"));
    const pid = Number(run(["list-panes", "-t", T, "-F", "#{pane_pid}"]).out);
    end();
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
  }, 20_000);
});

test("a list does not hold the loop, and gives the same answer", async () => {
  askAgentd(["new-session", "-d", "-s", "agentnet-l", "sleep 60"]);
  expect((await askAgentdAsync(["list-sessions", "-F", "#{session_name}"])).out).toBe("agentnet-l\n");
  askAgentd(["kill-session", "-t", "=agentnet-l"]);
});
test("a word that agentd does not know is refused, never guessed", () => {
  expect(askAgentd(["kill-server"]).code).not.toBe(0);
  expect(askAgentd(["split-window"]).code).not.toBe(0);
});
