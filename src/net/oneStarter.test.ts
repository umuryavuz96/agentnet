// AGENT-1270 part A: a provider agent from the create panel. One starter per spawn, and a connect clears a stale "failed" reason. A fake codex and scratch folders: no real codex.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const top = realpathSync(mkdtempSync(join(tmpdir(), "an-1270-")));
const KEEP = ["HOME", "AGENTNET_HOMES", "AGENTNET_AGENTS_DIR", "AGENTNET_HOME", "AGENTNET_CODEX_BIN", "AGENTNET_CODEX_ACCOUNT_HOME", "FAKE_CODEX_LOG"] as const, was = Object.fromEntries(KEEP.map((k) => [k, process.env[k]]));
process.env.HOME = join(top, "user"); mkdirSync(process.env.HOME, { recursive: true });
process.env.AGENTNET_HOMES = join(top, "homes"); process.env.AGENTNET_AGENTS_DIR = join(top, "agents"); process.env.AGENTNET_HOME = join(top, "home");
const LOG = join(top, "fake.log");
process.env.AGENTNET_CODEX_BIN = join(import.meta.dir, "..", "..", "test", "fixtures", "codex", "fake-codex.ts"); process.env.FAKE_CODEX_LOG = LOG;
process.env.AGENTNET_CODEX_ACCOUNT_HOME = join(top, "account"); mkdirSync(process.env.AGENTNET_CODEX_ACCOUNT_HOME, { recursive: true }); // no auth.json: a start that reaches prepareConfig fails with "not signed in"
afterAll(async () => { (await import("../runtime")).unregisterRuntime("fake-noboot"); for (const k of KEEP) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; } rmSync(top, { recursive: true, force: true }); });
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../core/db");
const { tracing } = await import("../core/http");
const st = await import("./store");
const rt = await import("./routes");
const oc = await import("./ownerChat");
const op = await import("./ownerPlugin");
const { TABLES } = await import("../../plugin/bridge/hook");
type Env = import("../core/http").Env;

useDatabase(new Database(":memory:")); st._reset();
const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); oc.ownerChatRoutes(api, { sleep: async () => {}, tickMs: 20 }); app.route("/api/v1", api);
const director = rt.createAgent({ name: "root", boss: "root", by: "t" });
const call = (token: string, method: string, path: string, body?: unknown) => app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const wait = async (ok: () => boolean, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end && !ok(); ) await Bun.sleep(25); };
const put = (agent: string, type: string, data: Record<string, unknown>) => { st.emit({ agent, type, data, source: "mod", ts: Date.now() } as never); st.flush(); };
const failed = (id: string) => st.get(id)?.life === "failed";

describe("one starter per spawn", () => {
  const spawn = (name: string, extra: Record<string, unknown>) => call(director.token, "POST", "/spawn", { name, job: "j", goal: "the agent starts and reports", provider: "codex", project: join(top, "user"), ...extra });
  test("a protocol runtime (Codex app-server) is started by the route, not by the script", async () => {
    const r = await spawn("cx-launch", {});
    expect(r.status).toBe(201);
    const j = (await r.json()) as { agent: string; service_starts: boolean };
    expect(j.service_starts).toBe(true);
  });
  test("a runtime with no boot script is started by the route and says so; a refused start marks the row failed", async () => {
    const rtm = await import("../runtime"), { apiRuntime } = await import("../runtime/api");
    rtm.registerRuntime({ ...apiRuntime({ config: () => null }), kind: "fake-noboot", async start() { return { state: "failed", detail: "refused" }; } });
    const r = await spawn("gm-direct", { provider: "fake-noboot" });
    expect(r.status).toBe(201);
    const j = (await r.json()) as { agent: string; service_starts: boolean };
    expect(j.service_starts).toBe(true);
    await wait(() => failed(j.agent));
    expect(failed(j.agent)).toBe(true);
  });
});

describe("a connect clears the reason of an earlier failed start", () => {
  test("AgentConnected after AgentFailed leaves no goneReason", () => {
    const a = rt.createAgent({ name: "cx-stale", job: "j", boss: "root", by: "t" });
    put(a.id, "AgentFailed", { reason: "codex lists no hooks for the agentnet plugin" });
    expect(st.get(a.id)?.goneReason).toContain("no hooks");
    put(a.id, "AgentConnected", { session: "s-1", pid: 11 });
    expect(st.get(a.id)).toMatchObject({ life: "live", goneReason: null });
  });
});

