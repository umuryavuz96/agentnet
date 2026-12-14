// An agent whose runtime has no process (the api adapter) sleeps and wakes through the Runtime: caps decide, no pid, no terminal.
// Scratch AGENTNET_HOME, in-memory store, a fake runtime: no endpoint, no key, no process.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "slapi-agentnet-"));
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../core/db");
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes");
const sleep = await import("./sleep");
const hold = await import("./restartHold");
const runtime = await import("../runtime");
const { registerRuntime, unregisterRuntime } = runtime;
const { apiRuntime } = await import("../runtime/api");
type StartSpec = import("../runtime").StartSpec;

const KIND = "fakeapi";
const log: string[] = [];
let up = false, specs: StartSpec[] = [];
registerRuntime({
  ...apiRuntime({ config: () => null }), kind: KIND,
  async start(spec) { log.push("start"); specs.push(spec); up = true; store.emit({ agent: spec.id, type: "AgentConnected", data: { session: spec.id, pid: null, model: "m" }, source: "mod" }); store.flush(); return { state: "done" }; },
  async stop() { log.push("stop"); const was = up; up = false; return was; },
});

// A headless CLI adapter: sleep, no screen, but a process of its own. Only caps.process decides: it is not a no-process row.
const CLI = "fakecli";
registerRuntime({ ...apiRuntime({ config: () => null }), kind: CLI, caps: { ...apiRuntime({ config: () => null }).caps, process: true } });

afterAll(() => { unregisterRuntime(KIND); unregisterRuntime(CLI); }); // the registry is shared by the test files of one run

let ids: { id: string; token: string }, tokenFile: string;
beforeEach(() => {
  useDatabase(new Database(":memory:")); store._reset(); hold._reset(); sleep._reset(); log.length = 0; specs = []; up = true;
  routes.createAgent({ name: "root", job: "Director", by: "test" });
  ids = routes.createAgent({ name: "apier", job: "Builder", boss: "root", by: "root" });
  tokenFile = (db().query("SELECT token_file FROM agents WHERE id = ?").get(ids.id) as { token_file: string }).token_file;
  db().run("UPDATE agents SET provider = ? WHERE id = ?", [KIND, ids.id]);
  store.emit({ agent: ids.id, type: "AgentConnected", data: { session: ids.id, pid: null, model: "m" }, source: "mod" }); store.flush();
});

describe("an api row sleeps and wakes through its runtime", () => {
  test("sleep stops the loop, needs no pid and shows asleep", async () => {
    expect(await sleep.sleepAgent("apier")).toEqual({ ok: true });
    expect(log).toEqual(["stop"]);
    expect(store.get(ids.id)!.asleepAt).toBeTruthy();
    expect(store.get(ids.id)!.life).toBe("live");
  });
  test("a message to a sleeping row wakes it through Runtime.start, with no wake prompt", async () => {
    await sleep.sleepAgent("apier");
    routes.enqueueMessage(routes.PANEL, routes.byName("apier")!, "wake up", "info", null);
    await sleep.settled();
    expect(log).toEqual(["stop", "start"]);
    expect(specs[0]).toMatchObject({ id: ids.id, name: "apier", tokenFile });
    expect(specs[0]!.prompt).toBeUndefined();
    expect(store.get(ids.id)!.asleepAt).toBeNull();
    expect(hold.isHeld(ids.id)).toBe(false);
  });
  test("a row whose loop is not running is refused, as a claude row with no process", async () => {
    up = false;
    expect(await sleep.sleepAgent("apier")).toMatchObject({ ok: false, code: "not-running" });
    expect(store.get(ids.id)!.asleepAt).toBeFalsy();
  });
  test("a row with a process (the default kind) still needs its pid: refused with no process", async () => {
    db().run("UPDATE agents SET provider = 'claude-code' WHERE id = ?", [ids.id]);
    store.emit({ agent: ids.id, type: "AgentConnected", data: { session: "s", pid: null, model: "m" }, source: "mod" }); store.flush();
    expect(await sleep.sleepAgent("apier")).toMatchObject({ ok: false, code: "not-running" });
    expect(log).toEqual([]);
  });
  test("caps.process decides: sleep with no screen but a process is still a process row", async () => {
    db().run("UPDATE agents SET provider = ? WHERE id = ?", [CLI, ids.id]);
    expect(runtime.runsNoProcess(ids.id)).toBe(false);
    expect(await sleep.sleepAgent("apier")).toMatchObject({ ok: false, code: "not-running" });
    expect(log).toEqual([]);
    db().run("UPDATE agents SET provider = ? WHERE id = ?", [KIND, ids.id]);
    expect(runtime.runsNoProcess(ids.id)).toBe(true);
  });
  test("stop, then start: a stopped api row starts again with no launch record and answers the next message", async () => {
    expect(await sleep.stopAgent("apier")).toEqual({ ok: true });
    expect(store.get(ids.id)!.asleepAt).toBeTruthy();
    expect(log).toEqual(["stop"]);
    const r = await sleep.startAgent("apier");
    expect(r).toMatchObject({ ok: true }); await sleep.settled();
    expect(log).toEqual(["stop", "start"]);
    expect(specs[0]).toMatchObject({ id: ids.id, name: "apier", tokenFile });
    expect(store.get(ids.id)!.asleepAt).toBeNull();
    expect(db().query("SELECT desired FROM agents WHERE id = ?").get(ids.id)).toEqual({ desired: "running" });
    expect(hold.isHeld(ids.id)).toBe(false);
  });
  test("an idle api row sleeps by the tick", async () => {
    sleep.tick(Date.now() + 20 * 60_000); await sleep.settled();
    expect(store.get(ids.id)!.asleepAt).toBeTruthy();
  });
});
