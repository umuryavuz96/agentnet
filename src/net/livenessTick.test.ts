// G613: the liveness tick must not hold the service loop. It asked tmux on every socket with spawnSync (one server per
// agent: 2 x N processes each second, over 300 ms with 11 agents).
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-agentnet-"));
delete process.env.AGENTNET_SWEEP; // CI and the release scripts set it to 0 for a whole run; these tests are about the sweep itself
await import("./director"); // load order: director first (windows <-> routes <-> director import cycle)
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
const st = await import("./store");
const lv = await import("./liveness");
const tb = await import("../runtime/tmuxBin");

const pre = `scratch-tick-${process.pid}-`, names = ["a", "b", "c"];
let saved: string | undefined;
beforeEach(() => { saved = process.env.AGENTNET_TMUX_SOCKET_PREFIX; process.env.AGENTNET_TMUX_SOCKET_PREFIX = pre; useDatabase(new Database(":memory:")); st._reset(); lv._reset(); });
afterEach(() => { lv._reset(); if (saved === undefined) delete process.env.AGENTNET_TMUX_SOCKET_PREFIX; else process.env.AGENTNET_TMUX_SOCKET_PREFIX = saved; });
afterAll(() => { for (const n of names) { Bun.spawnSync(["tmux", "-L", pre + n, "kill-server"]); try { unlinkSync(join(tb.socketDir()!, pre + n)); } catch { /* gone */ } } });
const startServers = () => { for (const n of names) tb.runOn(pre + n, ["new-session", "-d", "-s", `agentnet-${n}`, "sleep", "300"]); };

(Bun.which("tmux") ? describe : describe.skip)("the liveness tick and tmux (scratch sockets only)", () => {
  test("the running timer starts no synchronous tmux process", async () => {
    startServers();
    const sync = spyOn(Bun, "spawnSync"), later = spyOn(Bun, "spawn");
    try {
      lv.startLiveness();
      await Bun.sleep(lv.SWEEP_MS + 600);
      const lists = (s: typeof sync | typeof later) => s.mock.calls.filter((c) => JSON.stringify(c).includes('"list-')).length;
      expect(lists(sync)).toBe(0);
      expect(lists(later as never)).toBeGreaterThan(0);
    } finally { lv._reset(); sync.mockRestore(); later.mockRestore(); }
  });
  test("a tick lets the loop run between two process starts", async () => {
    startServers();
    const log: string[] = [];
    let on = true; const turn = () => { log.push("loop"); if (on) setImmediate(turn); };
    tb.setExec(() => { log.push("start"); return { code: 0, out: "", err: "" }; });
    try { setImmediate(turn); await lv.tick(tb.realTmux, () => {}); } finally { on = false; tb.setExec(null); }
    expect(log.filter((x) => x === "start").length).toBe(names.length * 2); // two lists on every socket
    expect(log.join(" ")).not.toContain("start start");
  });
  test("a list over every socket does not wait for one process before it starts the next", async () => {
    startServers();
    const ask = () => tb.realTmux.list!(["list-sessions", "-F", "#{session_name}"]);
    const open: (() => void)[] = [];
    const later = spyOn(Bun, "spawn").mockImplementation((() => ({ stdout: "", stderr: "", exited: new Promise((ok) => open.push(() => ok(0))) })) as never);
    try {
      const p = ask();
      for (let i = 0; i < names.length * 2; i++) await new Promise(setImmediate);
      expect(open.length).toBe(names.length); // all started, none ended
      for (const f of open) f();
      await p;
    } finally { later.mockRestore(); }
    const r = await ask();
    expect(r.code).toBe(0);
    expect(r.out.split("\n").filter(Boolean).sort()).toEqual(names.map((n) => `agentnet-${n}`));
  });
});

test("a tick that comes while the last one still waits for tmux is skipped", async () => {
  let asked = 0; const open: (() => void)[] = [], swept: string[] = [];
  const slow = { run: () => ({ code: 1, out: "" }), list: (a: string[]) => { asked++; return new Promise<{ code: number; out: string }>((ok) => open.push(() => ok({ code: 0, out: `${a[0]}\n` }))); } };
  const run = (t: import("../runtime/tmuxBin").Tmux) => { swept.push(t.run(["list-clients", "-F", "#{session_name}"]).out.trim(), t.run(["list-sessions", "-F", "#{session_name}"]).out.trim()); };
  const first = lv.tick(slow, run);
  await lv.tick(slow, run);
  expect(asked).toBe(2); // one list-clients and one list-sessions, from the first tick only
  expect(swept).toEqual([]);
  for (const f of open.splice(0)) f();
  await first;
  expect(swept).toEqual(["list-clients", "list-sessions"]); // the sweep reads the answers, it asks nothing again
  const third = lv.tick(slow, run);
  expect(asked).toBe(4);
  for (const f of open.splice(0)) f();
  await third;
});
