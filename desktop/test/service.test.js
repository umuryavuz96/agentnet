// The launchd service's rules with a fake launchctl: what may be started and stopped, and the quit question.
import { afterAll, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHANNEL, LABEL, createService, jobEnv, labelOf, pidOf, plist, quitHook, serveBridge } from "../src/service.js";

const dir = mkdtempSync(join(tmpdir(), "agentnet-service-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const repo = join(dir, "repo");
mkdirSync(join(repo, "src"), { recursive: true });
writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "agentnet" }));
writeFileSync(join(repo, "src", "server.ts"), "");

/** launchctl and the port as one small world. `dies`: the job exits at once with these words. */
function world({ foreign = null, dies = null, env = {} } = {}) {
  const w = { loaded: false, pid: null, calls: [], foreign, down: [] };
  const run = async (args) => {
    w.calls.push(args[0]);
    if (args[0] === "print") return w.loaded ? { status: 0, out: w.pid ? `  state = running\n\tpid = ${w.pid}\n` : "  state = exited" } : { status: 113, out: "not found" };
    if (args[0] === "bootstrap") w.loaded = true;
    if (args[0] === "kickstart") { w.pid = dies ? null : 4242; if (dies) writeFileSync(service.logPath, dies); }
    if (args[0] === "bootout") { w.loaded = false; w.pid = null; }
    return { status: 0, out: "" };
  };
  const probe = async () => (w.foreign === "other" ? { state: "other" } : w.foreign || w.pid ? { state: "agentnet", health: { name: "agentnet", version: "9.9.9" } } : { state: "none" });
  const service = createService({
    appDir: repo, packaged: false, stateDir: mkdtempSync(join(dir, "state-")), run, probe, uid: 501, startTimeout: 200, stopTimeout: 200, poll: 5,
    env: { HOME: dir, PATH: process.env.PATH, SHELL: "/bin/sh", AGENTNET_REPO: repo, AGENTNET_HOME: join(dir, "data"), AGENTNET_PORT: "3999", ...env }, onDown: (t) => w.down.push(t),
  });
  return { w, service };
}

test("the label is the app's own, or a test run's", () => {
  expect(labelOf({})).toBe(LABEL);
  expect(labelOf({ AGENTNET_DESKTOP_SERVICE_LABEL: "a.b.test" })).toBe("a.b.test");
  expect(labelOf({ AGENTNET_DESKTOP_SERVICE_LABEL: "../x" })).toBe(LABEL);
});

test("the job gets agentnet's settings, a locale, and nothing that names a secret", () => {
  const env = jobEnv({ HOME: "/h", AGENTNET_PORT: "1", AGENTNET_API_TOKEN: "x", AGENTNET_KEY: "x", GITHUB_TOKEN: "x", FOO: "1", TMUX: "t", TMUX_TMPDIR: "/t" }, "/bin", "l");
  expect(env).toEqual({ HOME: "/h", AGENTNET_PORT: "1", TMUX_TMPDIR: "/t", LANG: "en_US.UTF-8", PATH: "/bin", AGENTNET_SERVICE_LABEL: "l" });
});

test("the plist never keeps the job alive or starts it at login, and escapes its values", () => {
  const text = plist({ label: "l", args: ["/a b/bun", "run"], cwd: "/c<&>", env: { A: "1&2" }, log: "/log" });
  expect(text).toContain("<key>RunAtLoad</key><false/>");
  expect(text).toContain("<key>KeepAlive</key><false/>");
  expect(text).toContain("<string>/c&lt;&amp;&gt;</string>");
  expect(text).toContain("<key>A</key><string>1&amp;2</string>");
});

test("the pid comes from launchctl print", () => {
  expect(pidOf("gui/501/l = {\n\tpid = 77\n}")).toBe(77);
  expect(pidOf("state = exited\n\tlast exit code = 1")).toBeNull();
});

describe("service", () => {
  test("start loads and kicks our job, stop boots it out", async () => {
    const { w, service } = world();
    expect((await service.status()).state).toBe("stopped");
    const up = await service.start();
    expect(up).toMatchObject({ state: "running", owned: true, pid: 4242, version: "9.9.9", address: "http://127.0.0.1:3999" });
    expect(readFileSync(service.plistPath, "utf8")).toContain("<string>--no-env-file</string>");
    expect(await service.owns()).toBe(true);
    expect((await service.stop()).state).toBe("stopped");
    expect(w.loaded).toBe(false);
  });

  test("restart gives a running job of ours again, and does nothing without one", async () => {
    const { w, service } = world();
    expect((await service.restart()).state).toBe("stopped");
    expect(w.calls).not.toContain("bootstrap");
    await service.start();
    expect((await service.restart()).state).toBe("running");
    expect(w.calls.filter((c) => c === "bootstrap").length).toBe(2);
  });

  test("a server somebody else runs is used and never touched", async () => {
    const { w, service } = world({ foreign: true });
    expect((await service.ensure()).name).toBe("agentnet");
    for (const act of ["start", "stop", "restart"]) expect(await service[act]()).toMatchObject({ state: "external", owned: false });
    expect(w.calls.every((c) => c === "print")).toBe(true);
  });

  test("another program on the port is reported, nothing is started", async () => {
    const { w, service } = world({ foreign: "other" });
    await expect(service.ensure()).rejects.toThrow("Another program uses this port");
    expect(w.calls).not.toContain("bootstrap");
  });

  test("a server that dies at start gives its last words, without sign-in codes, and is unloaded", async () => {
    const { w, service } = world({ dies: "boom: no database\nhttp://x/login?code=abc123\n" });
    const error = await service.ensure().catch((e) => e);
    expect(error.message).toBe("The agentnet server did not start");
    expect(error.detail).toContain("boom: no database");
    expect(error.detail).not.toContain("abc123");
    expect(w.loaded).toBe(false);
  });

  test("a Stop holds until a Start or Retry: the window does not start it again", async () => {
    const { service } = world();
    await service.ensure(); await service.stop();
    await expect(service.ensure()).rejects.toThrow("agentnet is stopped");
    service.resume();
    expect((await service.ensure()).name).toBe("agentnet");
  });

  test("our service dying by itself is told once; a Stop is not", async () => {
    const { w, service } = world();
    await service.start(); await service.tick();
    w.pid = null; await service.tick(); await service.tick();
    expect(w.down.length).toBe(1);
    await service.start(); await service.tick(); await service.stop(); await service.tick();
    expect(w.down.length).toBe(1);
  });
});

test("the bridge serves only the app's own origin and the known controls", async () => {
  const { service } = world();
  let handler;
  serveBridge({ ipcMain: { handle: (c, h) => { expect(c).toBe(CHANNEL); handler = h; } }, service, origin: service.origin, openPath: async () => "", appVersion: "1.2.3" });
  const from = (url) => ({ senderFrame: { url } });
  const own = from(`${service.origin}/#/next/settings`);
  expect(await handler(own, "status")).toMatchObject({ state: "stopped", appVersion: "1.2.3" });
  expect((await handler(own, "start")).state).toBe("running");
  expect((await handler(own, "openLog")).state).toBe("running");
  await expect(handler(from("file:///x.html"), "stop")).rejects.toThrow("not allowed");
  await expect(handler(own, "tail")).rejects.toThrow("unknown action");
  expect((await service.status()).state).toBe("running");
});

describe("quit", () => {
  function app() {
    const a = new EventEmitter();
    a.quits = 0; a.exited = false;
    a.quit = () => { let stopped = false; a.emit("before-quit", { preventDefault: () => { stopped = true; } }); a.quits++; if (!stopped) a.exited = true; };
    return a;
  }
  const dialog = (response) => ({ asked: [], showMessageBox(...args) { this.asked.push(args.at(-1)); return Promise.resolve({ response }); } });
  const until = () => new Promise((r) => setTimeout(r, 60));
  async function quit(response, { start = true, silent } = {}) {
    const { w, service } = world({ foreign: start ? null : true });
    if (start) await service.start();
    const a = app(), d = dialog(response);
    const hook = quitHook({ app: a, dialog: d, service, getWindow: () => null });
    if (silent) hook.silently(silent);
    a.quit(); await until();
    return { w, a, d };
  }

  test("Keep Running quits and leaves the service", async () => {
    const { w, a, d } = await quit(0);
    expect(d.asked[0].buttons).toEqual(["Keep Running", "Stop agentnet", "Cancel"]);
    expect([a.exited, w.loaded]).toEqual([true, true]);
  });
  test("Stop agentnet stops it, then quits", async () => {
    const { w, a } = await quit(1);
    expect([a.exited, w.loaded]).toEqual([true, false]);
  });
  test("Cancel stays", async () => {
    const { w, a } = await quit(2);
    expect([a.exited, w.loaded]).toEqual([false, true]);
  });
  test("a service this app did not start is not asked about", async () => {
    const { a, d } = await quit(1, { start: false });
    expect([a.exited, d.asked.length]).toEqual([true, 0]);
  });
  test("a signal stops without asking, a shutdown asks nothing", async () => {
    const signal = await quit(0, { silent: "stop" });
    expect([signal.a.exited, signal.d.asked.length, signal.w.loaded]).toEqual([true, 0, false]);
    const off = await quit(0, { silent: "leave" });
    expect([off.a.exited, off.d.asked.length, off.w.loaded]).toEqual([true, 0, true]);
  });
});
