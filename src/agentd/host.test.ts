// Which sessions live in agentd, how agentd starts, and one agentd for each home. Everything real, in a folder of its own.
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir as dataDir } from "../core/config";
import * as tb from "../runtime/tmuxBin";
import { agentdHost, agentdPid, inAgentd, leaveAgentd, spawnsInAgentd, stopAgentd, useAgentd } from "./host";
import { testHost, until } from "./testHost";

const S = "agentnet-h", T = `=${S}:`;
const ends: (() => Promise<void>)[] = [];
let h: ReturnType<typeof testHost>;
beforeAll(() => { h = testHost(); process.env.AGENTNET_AGENTD_DIR = h.dir; });
afterEach(() => { tb.setExec(null); });
afterAll(async () => { const p = agentdPid(); if (p) process.kill(p); delete process.env.AGENTNET_AGENTD_DIR; await h.end(); for (const f of ends) await f(); });
const tmuxCalls = (out = "", code = 0) => { const calls: string[][] = []; tb.setExec((_b, a) => { calls.push(a); return { code, out, err: "" }; }); return calls; };

describe("the switch for one session", () => {
  test("off: every call goes to tmux with the arguments it had, and nothing of agentd is made", async () => {
    const calls = tmuxCalls("x\n");
    tb.route(["capture-pane", "-p", "-t", T]); await tb.readSession(S, ["has-session", "-t", `=${S}`]); await tb.realTmux.list!(["list-sessions", "-F", "#{session_name}"]);
    expect(calls[0]).toEqual(["-L", S, "capture-pane", "-p", "-t", T]); expect(calls[1]).toEqual(["-L", S, "has-session", "-t", `=${S}`]);
    expect(calls.slice(2).every((c) => c[0] === "-L" && c[2] === "list-sessions")).toBe(true);
    expect(tb.attachCommand(S)).toBe(`tmux -L ${S} attach -t '=${S}'`);
    expect(readdirSync(h.dir)).toEqual([]);
  });
  test("on: the first start starts agentd, and no call for this session goes to tmux", async () => {
    const calls = tmuxCalls("other\n");
    useAgentd(S); expect(inAgentd(S)).toBe(true); expect(agentdPid()).toBeNull();
    expect(tb.route(["has-session", "-t", `=${S}`]).code).not.toBe(0); expect(agentdPid()).toBeNull(); // a question starts nothing
    expect(tb.route(["new-session", "-d", "-s", S, "cat"]).code).toBe(0);
    expect(agentdPid()).toBeGreaterThan(1); expect(agentdHost()).toEqual([S]);
    expect(tb.route(["has-session", "-t", `=${S}`]).code).toBe(0); expect((await tb.readSession(S, ["display-message", "-p", "-t", T, "#{pane_dead}"])).out).toBe("0\n");
    expect(calls).toEqual([]);
    expect(tb.attachCommand(S)).toMatch(/bin\/agentnet'? attach h$/); expect(tb.attachCommand(S)).toContain(`AGENTNET_HOME=`); expect(tb.attachCommand(S)).not.toContain("tmux");
  });
  test("a list has the sessions of tmux and of agentd", async () => {
    tmuxCalls("other\n");
    const want = (out: string) => { expect(out).toContain("other\n"); expect(out.split("\n").filter((l) => l === S)).toEqual([S]); };
    want(tb.route(["list-sessions", "-F", "#{session_name}"]).out); want((await tb.realTmux.list!(["list-sessions", "-F", "#{session_name}"])).out);
  });
  test("no tmux on this machine: agentd sessions are listed still", async () => {
    expect((await tb.realTmux.list!(["list-sessions", "-F", "#{session_name}"]))).toEqual({ code: 0, out: `${S}\n` }); // under bun test tmux counts as not there
  });
  test("agentd does not answer: the list is unknown, not empty", async () => {
    tmuxCalls("other\n"); const pid = agentdPid()!; process.kill(pid, "SIGSTOP");
    try { expect((await stopAgentd())).toEqual({ ok: false, detail: "agentd does not answer. Nothing was stopped." }); expect((await tb.realTmux.list!(["list-sessions", "-F", "#{session_name}"])).code).toBe(127); } finally { process.kill(pid, "SIGCONT"); }
    expect((await tb.realTmux.list!(["list-sessions", "-F", "#{session_name}"])).code).toBe(0);
  }, 20_000);
  test("off again", () => {
    tb.route(["kill-session", "-t", `=${S}`]);
    leaveAgentd(S, 60_000); expect(inAgentd(S)).toBe(true); // a young mark belongs to a start that came after
    const old = new Date(Date.now() - 120_000); utimesSync(join(h.dir, "on", S), old, old);
    leaveAgentd(S, 60_000); expect(inAgentd(S)).toBe(false); leaveAgentd(S);
    for (let i = 0; i < 200; i++) { useAgentd(S); leaveAgentd(S); expect(inAgentd(S)).toBe(false); } // a file made in this millisecond can read as newer than now
  });
  test("a name that is no session name makes no file", () => { expect(() => useAgentd("../x")).toThrow(); expect(inAgentd("../x")).toBe(false); });
});

describe("the switch for new agents", () => {
  test("off without a file, with a broken one, and with another word", () => {
    const f = join(dataDir("config"), "terminal.json"); mkdirSync(dataDir("config"), { recursive: true });
    expect(spawnsInAgentd()).toBe(false);
    for (const [body, on] of [["{", false], ['{"host":"tmux"}', false], ['{"host":"agentd"}', true]] as const) { writeFileSync(f, body); expect(spawnsInAgentd()).toBe(on); }
    rmSync(f); expect(spawnsInAgentd()).toBe(false);
  });
});

describe("one agentd for a home", () => {
  test("the folder and the socket are the user's alone; a second agentd leaves; a dead one's socket is taken over", async () => {
    const t = testHost(); ends.push(t.end); const first = (await t.start())!, sock = join(t.dir, "agentd.sock");
    expect(statSync(t.dir).mode & 0o777).toBe(0o700); expect(statSync(sock).mode & 0o077).toBe(0);
    const ino = statSync(sock).ino;
    const second = Bun.spawn([process.execPath, join(import.meta.dir, "daemon.ts")], { env: { ...process.env, AGENTNET_AGENTD_DIR: t.dir }, stdout: "ignore", stderr: "ignore" });
    expect(await second.exited).toBe(0); expect(statSync(sock).ino).toBe(ino); expect(readdirSync(t.dir)).toEqual(["agentd.sock"]);
    first.kill("SIGKILL"); await first.exited; expect(existsSync(sock)).toBe(true);
    const third = (await (async () => { const p = Bun.spawn([process.execPath, join(import.meta.dir, "daemon.ts")], { env: { ...process.env, AGENTNET_AGENTD_DIR: t.dir }, stdout: "ignore", stderr: "ignore" }); await until(() => statSync(sock, { throwIfNoEntry: false })?.ino !== ino && existsSync(sock)); return p; })());
    expect((await fetch("http://agentd/list", { unix: sock })).status).toBe(200); expect(readdirSync(t.dir)).toEqual(["agentd.sock"]);
    third.kill(); await third.exited; expect(existsSync(sock)).toBe(false);
  }, 20_000);
  test("the processes end with agentd, also when it is killed", async () => {
    useAgentd(S); tb.route(["new-session", "-d", "-s", S, "sh", "-c", "sleep 300"]);
    const pid = Number(tb.route(["list-panes", "-t", T, "-F", "#{pane_pid}"]).out); expect(pid).toBeGreaterThan(1);
    process.kill(agentdPid()!, "SIGKILL");
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
    expect(tb.route(["new-session", "-d", "-s", S, "cat"]).code).toBe(0); // the next start finds no agentd and starts one
    expect(agentdHost()).toEqual([S]);
  }, 20_000);
  test("stop is refused while a session is left", async () => {
    expect((await stopAgentd()).ok).toBe(false); expect(agentdPid()).not.toBeNull();
    tb.route(["kill-session", "-t", `=${S}`]); leaveAgentd(S);
    expect(await stopAgentd()).toEqual({ ok: true, detail: "agentd stopped." }); expect(agentdPid()).toBeNull();
    expect((await stopAgentd()).ok).toBe(true);
  }, 20_000);
});

test("the launchd job: alive always, its own label for another home, no secret in it", async () => {
  const { plist, label } = await import("./host");
  const x = plist("/data/run/agentd"); expect(x).toContain("<key>KeepAlive</key>\n  <true/>"); expect(x).toContain("<string>/data/run/agentd</string>"); expect(x).toContain("src/agentd/daemon.ts"); expect(x).not.toMatch(/TOKEN|SECRET/);
  expect(label("/a/run/agentd")).not.toBe(label("/b/run/agentd")); expect(label("/a/run/agentd")).toMatch(/^dev\.agentnet\.agentd\.[0-9a-f]{8}$/);
  const f = join(mkdtempSync("/tmp/an-agentd-"), "p.plist"); writeFileSync(f, plist("/tmp/a & b")); ends.push(async () => rmSync(join(f, ".."), { recursive: true }));
  if (process.platform === "darwin") expect(Bun.spawnSync(["plutil", "-lint", f]).exitCode).toBe(0);
});
