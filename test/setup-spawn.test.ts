// AGENT-1262 B0: the setup of an agent on another provider reaches that runtime's applySetup as a SetupBundle; the Claude answer does not change.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-ss-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../src/core/db");
useDatabase(new Database(":memory:"));
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const { ROOT } = await import("../src/core/config");
const st = await import("../src/net/store");
const { db } = await import("../src/core/db");
const rt = await import("../src/net/routes");
const reg = await import("../src/runtime");
type Runtime = import("../src/runtime/types").Runtime;

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = async (who: string, method: string, path: string, body?: unknown) => {
  const r = await app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); return f; };
const keep = Object.fromEntries(["AGENTNET_AGENTS_DIR", "AGENTNET_HOMES"].map((k) => [k, process.env[k]]));
let t = "", project = "", def = "";
const seen: { agent: string; bundle: any }[] = [], prepared: any[] = [];
const spy = (): Runtime => ({
  ...reg.resolveRuntime({ provider: "codex" }), kind: "spy",
  prepareConfig: (_a, setup) => { prepared.push(setup); return { dir: join(t, "spy-dir"), own: true, account: "main", enabled: [], mcpServers: [] }; },
  applySetup: (agent, bundle) => { seen.push({ agent, bundle }); return { applied: { skills: [], mcpServers: [], plugins: [], rules: [], permissions: [], hooks: [] }, dropped: [{ part: "skills", item: "tdd", why: "spy" }], files: [], visible: [] }; },
});
beforeAll(() => {
  t = mkdtempSync(join(tmpdir(), "an-ss-m-")); project = join(t, "app"); mkdirSync(project, { recursive: true });
  process.env.AGENTNET_AGENTS_DIR = join(t, "agents"); process.env.AGENTNET_HOMES = join(mkdtempSync(join(tmpdir(), "an-ss-homes-")), "agents");
  put(join(t, "agents", "library", "skills", "tdd", "SKILL.md"), "tdd"); put(join(t, "agents", "library", "servers.json"), { house: { command: "h" } });
  def = put(join(t, "agents", "types", "builder", "setup.json"), { skills: ["tdd"], servers: ["house"] });
  st._reset(); tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true }).token;
  reg.registerRuntime(spy());
});
afterAll(() => { rmSync(join(ROOT, "accounts"), { recursive: true, force: true }); reg.unregisterRuntime("spy"); for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; });

test("a spy runtime with a setup gets the bundle in applySetup and prepareConfig, and the answer carries the report", async () => {
  rt.createAgent({ name: "cx-1", boss: "root", job: "t", goal: "g", by: "test", project, envDef: { def } }); db().run("UPDATE agents SET provider = ? WHERE name = ?", ["spy", "cx-1"]);
  const r = await call("root", "POST", "/agents/cx-1/prepare-config", { project });
  expect(r.status).toBe(200);
  expect(seen).toHaveLength(1); expect(seen[0]!.agent).toBe("cx-1");
  expect(Object.keys(seen[0]!.bundle.skills)).toEqual(["tdd"]); expect(Object.keys(seen[0]!.bundle.mcpServers)).toEqual(["house"]);
  expect(prepared[0].setup.skills).toEqual(seen[0]!.bundle.skills);
  expect(r.body.setup_report.dropped).toEqual([{ part: "skills", item: "tdd", why: "spy" }]);
  expect(r.body.setup_caps).toEqual(reg.resolveRuntime({ provider: "codex" }).setup);
});

test("an agent of another provider with no setup of its own calls no applySetup", async () => {
  seen.length = 0;
  rt.createAgent({ name: "cx-2", boss: "root", job: "t", goal: "g", by: "test", project }); db().run("UPDATE agents SET provider = ? WHERE name = ?", ["spy", "cx-2"]);
  const r = await call("root", "POST", "/agents/cx-2/prepare-config", { project });
  expect(r.status).toBe(200); expect(seen).toHaveLength(0); expect(r.body.setup_report).toBeUndefined();
});

test("the Claude answer has exactly the keys of main, no setup_report and no setup_caps, and applySetup is not called", async () => {
  seen.length = 0; put(join(ROOT, "accounts", "main", "oauth-token"), "made-up\n");
  rt.createAgent({ name: "cl-1", boss: "root", job: "t", goal: "g", by: "test", project, envDef: { def } });
  const r = await call("root", "POST", "/agents/cl-1/prepare-config", { project });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(Object.keys(r.body).sort()).toEqual(["args", "dir", "env", "file", "fixed", "own", "vars", "work"].concat(Object.keys(r.body).filter((k) => ["branch"].includes(k))).sort());
  expect(r.body.own).toBe(true); expect(seen).toHaveLength(0);
});
