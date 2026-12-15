// C1: `provider` on POST /spawn. Default claude-code, a kind that is not registered is a 400 with the list, the kind is stored in agents.provider
// and comes back in the reply; a kind with no channels refuses a channel.
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP } from "./helpers";

const home = mkdtempSync(join(tmpdir(), "an-prov-"));
process.env.AGENTNET_HOME ??= home;
const ENV = ["AGENTNET_USAGE_FILE", "USAGE_GUARD_FILE", "USAGE_OVERRIDE_FILE"];
beforeAll(() => {
  writeFileSync(join(home, "usage.json"), JSON.stringify({ last: { fetchedAt: Date.now() / 1000, windows: [{ key: "five_hour", pct: 10, resetsAt: null, hours: 5 }] } }));
  process.env.AGENTNET_USAGE_FILE = join(home, "usage.json"); process.env.USAGE_GUARD_FILE = join(home, "none"); process.env.USAGE_OVERRIDE_FILE = join(home, "none2");
});
const { buildApp, makeFetch } = await import("../src/server");
const runtime = await import("../src/runtime");
const { apiRuntime } = await import("../src/runtime/api");
const { db } = await import("../src/core/db");
const HOME = (await import("../src/core/config")).ROOT;
const store = await import("../src/net/store");
{ const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../src/core/db"); useDatabase(new Database(":memory:")); store._reset(); }
const CLI = "fake-process", LOOPKIND = "fake-loop", FAILKIND = "fake-fail";
runtime.registerRuntime({ ...apiRuntime({ config: () => null }), kind: CLI, caps: { ...apiRuntime({ config: () => null }).caps, process: true, channels: false } });
runtime.registerRuntime({ ...apiRuntime({ config: () => null }), kind: LOOPKIND, async start() { return { state: "done" }; } });
let inAgentdAtStart: boolean | null = null;
let startedIn = "";
runtime.registerRuntime({ ...apiRuntime({ config: () => null }), kind: "fake-cwd", async start(spec) { startedIn = spec.launch.cwd; return { state: "done" }; } });
runtime.registerRuntime({ ...runtime.resolveRuntime({ provider: "gemini" }), kind: "fake-host", async prepareConfig() { return { dir: home, own: true, account: "main", enabled: [], mcpServers: [] }; }, async start(spec) { inAgentdAtStart = (await import("../src/agentd/host")).inAgentd(spec.session); return { state: "done" }; } });
runtime.registerRuntime({ ...apiRuntime({ config: () => null }), kind: FAILKIND, async start() { return { state: "failed", detail: "Executable not found in $PATH: \"fake\"" }; } });
afterAll(() => { for (const k of ENV) delete process.env[k]; runtime.unregisterRuntime(CLI); runtime.unregisterRuntime(LOOPKIND); runtime.unregisterRuntime(FAILKIND); runtime.unregisterRuntime("fake-cwd"); runtime.unregisterRuntime("fake-host"); });
const f = makeFetch(buildApp());
const ROOT_T = readFileSync(join(HOME, "run/root.token"), "utf8").trim();
const spawn = (b: Record<string, unknown>) => f(new Request("http://x/v1/admin/spawn", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${ROOT_T}` }, body: JSON.stringify({ job: "j", goal: "provider check done", ...b }) }), LOOP);
const rowProvider = (name: string) => (db().query("SELECT provider FROM agents WHERE name = ?").get(name) as { provider: string | null } | null)?.provider;
afterEach(() => { delete process.env.AGENTNET_LOOPBACK_ROOT; });

describe("provider on POST /spawn", () => {
  test("no provider: the default kind, in the reply", async () => {
    const r = await spawn({ name: "prov-default" }); expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ provider: "claude-code" });
  });
  test("an unknown kind is a 400 that lists the registered kinds, and nothing is made", async () => {
    const r = await spawn({ name: "prov-unknown", provider: "nope" }); expect(r.status).toBe(400);
    const text = JSON.stringify(await r.json()); expect(text).toContain("nope"); expect(text).toContain("claude-code"); expect(text).toContain("api");
    expect(rowProvider("prov-unknown")).toBeUndefined();
  });
  test("a kind with a process of its own is stored and answered", async () => {
    const r = await spawn({ name: "prov-proc", provider: CLI }); expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ provider: CLI }); expect(rowProvider("prov-proc")).toBe(CLI);
  });
  test("a kind that is a loop in the server is stored and answered too", async () => {
    const r = await spawn({ name: "prov-loop", provider: LOOPKIND }); expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ provider: LOOPKIND }); expect(rowProvider("prov-loop")).toBe(LOOPKIND);
  });
  test("a channel on a kind with no channels is refused with a clear text; nothing is made", async () => {
    const r = await spawn({ name: "prov-chan", provider: CLI, channel: { spec: "server:x", state: "/tmp/x" } });expect(r.status).toBe(400);
    const text = JSON.stringify(await r.json()); expect(text).toContain("no channels"); expect(text).toContain(CLI);
    expect(rowProvider("prov-chan")).toBeUndefined();
  });
  test("a start that fails puts the row in life failed with the adapter's reason at once, not 'starting' until the hello timeout", async () => {
    const r = await spawn({ name: "prov-fail", provider: FAILKIND }); expect(r.status).toBe(201);
    const id = (await r.json() as { agent: string }).agent;
    for (let i = 0; i < 20 && store.get(id)?.life === "starting"; i++) await Bun.sleep(10);
    expect(store.get(id)?.life).toBe("failed"); expect(store.get(id)?.goneReason).toContain("Executable not found");
  });
  test("an agent with no project starts in its own work folder, never in / (live run: the Gemini CLI started in the root directory)", async () => {
    const r = await spawn({ name: "prov-cwd", provider: "fake-cwd" }); expect(r.status).toBe(201);
    for (let i = 0; i < 20 && !startedIn; i++) await Bun.sleep(10);
    expect(startedIn).not.toBe(""); expect(startedIn).not.toBe("/");
  });
  test("the first start reads the machine's switch for new agents: agentd on, the session starts in agentd", async () => {
    const { mkdirSync } = await import("node:fs");
    mkdirSync(join(HOME, "config"), { recursive: true }); writeFileSync(join(HOME, "config", "terminal.json"), JSON.stringify({ host: "agentd" }));
    inAgentdAtStart = null;
    try {
      const r = await spawn({ name: "prov-host", provider: "fake-host" }); expect(r.status).toBe(201);
      for (let i = 0; i < 20 && inAgentdAtStart === null; i++) await Bun.sleep(10);
      expect(inAgentdAtStart as boolean | null).toBe(true);
    } finally { (await import("node:fs")).rmSync(join(HOME, "config", "terminal.json"), { force: true }); } // the switch is shared by the other test files of this run // live run: a Codex probe started in tmux and a dead old tmux server blocked its session name
  });
});
