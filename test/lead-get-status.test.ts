// AGENT-1171 part 2: a lead reads the status of its own agents (get_status) and of no others. The route checks mayManage; the tool is
// a lead tool in the registry and in the plugin's lead tool list. Scratch home, in-memory DBs.
import { beforeAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-leadstatus-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
type SpawnInput = import("../src/net/routes").SpawnInput;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const { toolsFor } = await import("../src/core/capabilities");
const registerPath = join(import.meta.dir, "..", "plugin/claude/hooks/register.ts"); // a path, not a literal: the typecheck does not follow the plugin (its own types)
const { TOOL_LISTS } = (await import(registerPath)) as { TOOL_LISTS: Record<string, { name: string }[]> };

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const get = (who: string, path: string) => app.request(`/api/v1/agentnet${path}`, { headers: { authorization: `Bearer ${tok[who]}` } });
async function join_(name: string, i: Partial<SpawnInput>) {
  const made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "root", ...i });
  tok[name] = made.token;
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
}

beforeAll(async () => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  await join_("root", { director: true, boss: undefined });
  await join_("lead-s", { lead: true, standing: true });
  await join_("member-s", { boss: "lead-s" });
  await join_("other-s", {});
});

test("a lead reads its own member's status", async () => {
  const r = await get("lead-s", "/agents/member-s?compact=1&events=5");
  expect(r.status).toBe(200);
  const b = await r.json() as { agent: { name: string } };
  expect(b.agent.name).toBe("member-s");
});

test("a lead gets 403 for an agent that is not its own, and for an unknown name", async () => {
  expect((await get("lead-s", "/agents/other-s?compact=1")).status).toBe(403);
  expect((await get("lead-s", "/agents/no-such-agent?compact=1")).status).toBe(403); // no name probing
});

test("a plain worker still gets 403 for another agent; root reads any", async () => {
  expect((await get("member-s", "/agents/other-s?compact=1")).status).toBe(403);
  expect((await get("root", "/agents/other-s?compact=1")).status).toBe(200);
});

test("get_status is a lead tool in the registry and in the plugin's lead tool list", () => {
  expect(toolsFor("lead").map((c) => c.id)).toContain("get_status");
  expect(toolsFor("director").map((c) => c.id)).toContain("get_status");
  expect(toolsFor("worker").map((c) => c.id)).not.toContain("get_status");
  expect(TOOL_LISTS.lead.map((t) => t.name)).toContain("get_status");
  expect(TOOL_LISTS.root.map((t) => t.name)).toContain("get_status");
});
