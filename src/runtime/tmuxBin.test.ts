// tmuxBin: one tmux server per agent. Pure routing is tested with a fake exec; a few cases run a real tmux on scratch- sockets only.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, unlinkSync, utimesSync } from "node:fs";
import { join } from "node:path";
import * as tb from "./tmuxBin";

const calls: string[][] = [];
let held: Record<string, string[]> = {}; // socket -> sessions it holds
const fake = (bin: string, args: string[]): tb.Exec => {
  calls.push(args);
  const sock = args[1]!, rest = args.slice(2), sess = held[sock];
  if (!sess) return { code: 1, out: "", err: "no server running on /x" };
  const t = tb.targetOf(rest);
  if (rest[0] === "list-sessions") return { code: 0, out: sess.join("\n") + "\n", err: "" };
  if (t.session) return sess.includes(t.session) ? { code: 0, out: "ok-" + sock + "\n", err: "" } : { code: 1, out: "", err: "can't find session" };
  return { code: 0, out: "", err: "" };
};
 let savedEnv: string | undefined, savedTest: string | undefined;
beforeEach(() => { calls.length = 0; held = {}; tb.setExec(fake); savedEnv = process.env.AGENTNET_TMUX_SOCKET_PREFIX; savedTest = process.env.NODE_ENV; delete process.env.AGENTNET_TMUX_SOCKET_PREFIX; process.env.NODE_ENV = "development"; });
afterEach(() => { tb.setExec(null); if (savedEnv === undefined) delete process.env.AGENTNET_TMUX_SOCKET_PREFIX; else process.env.AGENTNET_TMUX_SOCKET_PREFIX = savedEnv; process.env.NODE_ENV = savedTest; });

describe("tmuxSocketOf", () => {
  test("agent: agentnet-<name>; director: agentnet-root; terminal session: none", () => {
    expect(tb.tmuxSocketOf({ name: "web-dev-8" })).toBe("agentnet-web-dev-8");
    expect(tb.tmuxSocketOf({ name: "root", director: true })).toBe("agentnet-root");
    expect(tb.tmuxSocketOf({ name: "root", director: 1 })).toBe("agentnet-root");
    expect(tb.tmuxSocketOf({ name: "setup-scan" })).toBe("agentnet-setup-scan");
    expect(tb.tmuxSocketOf({ name: "terminal-ab12", origin: "terminal" })).toBeNull();
  });
  test("the test prefix replaces agentnet-", () => {
    process.env.AGENTNET_TMUX_SOCKET_PREFIX = "scratch-77-";
    expect(tb.tmuxSocketOf({ name: "a" })).toBe("scratch-77-a");
    expect(tb.tmuxSocketOf({ name: "x", director: true })).toBe("scratch-77-root");
    expect(tb.socketOfSession("agentnet-b")).toBe("scratch-77-b");
    expect(tb.socketOfSession("main")).toBeNull();
  });
});

describe("routing", () => {
  test("a command about one session runs on that session's own socket only", () => {
    held["agentnet-a"] = ["agentnet-a"];
    expect(tb.realTmux.run(["has-session", "-t", "=agentnet-a"])).toEqual({ code: 0, out: "ok-agentnet-a\n" });
    expect(calls).toEqual([["-L", "agentnet-a", "has-session", "-t", "=agentnet-a"]]);
  });
  test("targets in the `=name:` form and new-session -s route the same way", () => {
    expect(tb.targetOf(["capture-pane", "-p", "-t", "=agentnet-a:"]).session).toBe("agentnet-a");
    expect(tb.targetOf(["new-session", "-d", "-s", "agentnet-b", "-c", "/x", "sh", "-c", "x", ";", "set-option", "-t", "=agentnet-b:", "remain-on-exit", "on"])).toMatchObject({ cmd: "new-session", session: "agentnet-b" });
    expect(tb.targetOf(["send-keys", "-t", "%3", "Enter"])).toMatchObject({ id: true, session: null });
    expect(tb.targetOf(["list-sessions", "-F", "#{session_name}"]).session).toBeNull();
  });
  test("migration: a session still on the shared socket is found there", () => {
    held["default"] = ["agentnet-old", "mine"];
    expect(tb.realTmux.run(["has-session", "-t", "=agentnet-old"]).code).toBe(0);
    expect(calls.map((c) => c[1])).toEqual(["agentnet-old", "default"]);
    expect(tb.realTmux.run(["has-session", "-t", "=agentnet-none"]).code).toBe(1);
  });
  test("new-session is never sent to the shared socket", () => {
    held["default"] = [];
    tb.realTmux.run(["new-session", "-d", "-s", "agentnet-n", "sleep", "1"]);
    expect(calls.map((c) => c[1])).toEqual(["agentnet-n"]);
  });
  test("a pane id and a session that is not ours go to the shared socket only", () => {
    held["default"] = ["main"];
    tb.realTmux.run(["send-keys", "-t", "%3", "x"]); tb.realTmux.run(["has-session", "-t", "=main"]);
    expect(calls.map((c) => c[1])).toEqual(["default", "default"]);
  });
  test("a scratch prefix never touches the shared socket", () => {
    process.env.AGENTNET_TMUX_SOCKET_PREFIX = "scratch-1-";
    held["default"] = ["agentnet-old", "main"];
    expect(tb.realTmux.run(["has-session", "-t", "=agentnet-old"]).code).toBe(1);
    expect(tb.realTmux.run(["has-session", "-t", "=main"]).code).toBe(1);
    expect(tb.realTmux.run(["send-keys", "-t", "%1", "x"]).code).toBe(1);
    expect(calls.every((c) => c[1] !== "default")).toBe(true);
  });
  test("socketHolding: own, else the shared socket, else own", () => {
    held["default"] = ["agentnet-old"];
    expect(tb.socketHolding("agentnet-old")).toBe("default");
    expect(tb.socketHolding("agentnet-fresh")).toBe("agentnet-fresh");
    held["agentnet-old"] = ["agentnet-old"]; expect(tb.socketHolding("agentnet-old")).toBe("agentnet-old");
  });
  test("attachCommand names the socket unless it is the shared one", () => {
    expect(tb.attachCommand("agentnet-a", "agentnet-a")).toBe("tmux -L agentnet-a attach -t '=agentnet-a'");
    expect(tb.attachCommand("agentnet-old", "default")).toBe("tmux attach -t '=agentnet-old'");
  });
});

// A real tmux on scratch sockets (never the default one): a list fans out over sockets, and killing one server leaves the others.
const real = !!Bun.which("tmux");
(real ? describe : describe.skip)("real tmux, one server per agent", () => {
  const pre = `scratch-${process.pid}-`;
  const names = ["a", "b", "c"];
  beforeEach(() => { tb.setExec(null); process.env.AGENTNET_TMUX_SOCKET_PREFIX = pre; });
  afterAll(() => { for (const n of [...names, "dead", "ow"]) { Bun.spawnSync(["tmux", "-L", pre + n, "kill-server"]); try { unlinkSync(join(tb.socketDir()!, pre + n)); } catch { /* gone */ } } });
  test("list-sessions joins every socket; kill-server on one leaves the others (B1 in miniature)", () => {
    for (const n of names) expect(tb.realTmux.run(["new-session", "-d", "-s", `agentnet-${n}`, "sleep", "300"]).code).toBe(0);
    const ls = tb.realTmux.run(["list-sessions", "-F", "#{session_name}"]);
    expect(ls.out.split("\n").filter(Boolean).sort()).toEqual(["agentnet-a", "agentnet-b", "agentnet-c"]);
    expect(Bun.spawnSync(["tmux", "-L", pre + "a", "kill-server"]).exitCode).toBe(0);
    expect(tb.realTmux.run(["has-session", "-t", "=agentnet-a"]).code).toBe(1);
    expect(tb.realTmux.run(["has-session", "-t", "=agentnet-b"]).code).toBe(0);
    expect(tb.realTmux.run(["has-session", "-t", "=agentnet-c"]).code).toBe(0);
  });
  test("Open window: the attach command of a live session names its own socket", () => {
    expect(tb.realTmux.run(["new-session", "-d", "-s", "agentnet-ow", "sleep", "300"]).code).toBe(0);
    expect(tb.attachCommand("agentnet-ow")).toBe(`tmux -L ${pre}ow attach -t '=agentnet-ow'`);
    expect(tb.runOn(`${pre}ow`, ["has-session", "-t", "=agentnet-ow"]).code).toBe(0);
  });
  test("a list over every socket removes the socket file of a server that ended (5 s old)", () => {
    const d = tb.socketDir()!, f = join(d, pre + "gone");
    Bun.spawnSync(["tmux", "-L", pre + "gone", "new-session", "-d", "-s", "x", "sleep", "300"]);
    process.kill(Number(Bun.spawnSync(["tmux", "-L", pre + "gone", "display-message", "-p", "#{pid}"]).stdout.toString().trim()), "SIGKILL"); Bun.sleepSync(100);
    tb.realTmux.run(["list-sessions"]); expect(existsSync(f)).toBe(true);           // young: kept
    const t = new Date(Date.now() - 10_000); utimesSync(f, t, t);
    tb.realTmux.run(["list-sessions"]); expect(existsSync(f)).toBe(false);
  });
  test("the janitor removes a socket with no server behind it that is old, and keeps live and young ones", () => {
    const d = tb.socketDir()!;
    // a dead server leaves its socket file: start one, kill it with SIGKILL on the server pid
    Bun.spawnSync(["tmux", "-L", pre + "dead", "new-session", "-d", "-s", "x", "sleep", "300"]);
    const pid = Number(Bun.spawnSync(["tmux", "-L", pre + "dead", "display-message", "-p", "#{pid}"]).stdout.toString().trim());
    process.kill(pid, "SIGKILL");
    Bun.sleepSync(100);
    expect(existsSync(join(d, pre + "dead"))).toBe(true);
    expect(tb.sweepStaleSockets(Date.now(), 3600_000)).toEqual([]);               // young: kept
    const old2 = new Date(Date.now() - 2 * 3600_000); utimesSync(join(d, pre + "dead"), old2, old2);
    utimesSync(join(d, pre + "b"), old2, old2);                                    // live but old: kept
    expect(tb.sweepStaleSockets()).toEqual([pre + "dead"]);
    expect(existsSync(join(d, pre + "dead"))).toBe(false);
    expect(readdirSync(d)).toContain(pre + "b");
  });
});
