// G1000 J3b: the session tools take no agent name; the server uses the caller of the token.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-sr-"));
const { Database } = await import("bun:sqlite"), { Hono } = await import("hono"), { useDatabase } = await import("../core/db"), { tracing } = await import("../core/http");
const st = await import("./store"), rt = await import("./routes"), h = await import("./agentHome");
type Env = import("../core/http").Env;
const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
useDatabase(new Database(":memory:")); st._reset();
process.env.AGENTNET_HOMES = join(realpathSync(mkdtempSync(join(tmpdir(), "an-sr-h-"))), "homes");
const be3 = rt.createAgent({ name: "backend-dev-3", by: "t" }).token, be4 = rt.createAgent({ name: "backend-dev-4", by: "t" }).token;
const call = async (tok: string, path: string, body: unknown) => (await app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>;
const sess = (name: string, dir: string, secret: string) => { h.makeHome(name); const p = join(h.agentRoot(name), dir); mkdirSync(p, { recursive: true }); writeFileSync(join(p, "handoff.md"), secret); writeFileSync(join(p, ".session.json"), "{}"); };
sess("backend-dev-3", "2026-12-12-0905", "three knows the heron"); sess("backend-dev-4", "2026-12-12-0905", "four knows the owl");

test("each token sees only its own sessions, whatever the body says", async () => {
  expect(((await call(be3, "/sessions/list", {})).sessions as unknown[]).length).toBe(1);
  expect(JSON.stringify(await call(be3, "/sessions/read", { session: "2026-12-12-0905", agent: "backend-dev-4", name: "backend-dev-4" }))).toContain("heron");
  expect(JSON.stringify(await call(be3, "/sessions/read", { session: "2026-12-12-0905", agent: "backend-dev-4" }))).not.toContain("owl");
  const hit = ((await call(be3, "/sessions/search", { query: "heron" })).hits as { id: number }[])[0]!.id; expect(JSON.stringify(await call(be3, "/sessions/read", { hit }))).toContain("heron");
  expect(JSON.stringify(await call(be4, "/sessions/read", { hit }))).not.toContain("heron"); // a hit id of another agent opens nothing
  expect(JSON.stringify(await call(be4, "/sessions/search", { query: "heron", agent: "backend-dev-3" }))).not.toContain("heron");
  expect(JSON.stringify(await call(be4, "/sessions/search", { query: "owl" }))).toContain("owl");
});
test("a path is refused; a link in a session to another agent is not followed", async () => {
  expect(JSON.stringify(await call(be3, "/sessions/read", { session: "../backend-dev-4/2026-12-12-0905" }))).not.toContain("owl");
  const link = join(h.agentRoot("backend-dev-3"), "2026-12-30-0000"); symlinkSync(join(h.agentRoot("backend-dev-4"), "2026-12-12-0905"), link);
  expect(JSON.stringify(await call(be3, "/sessions/read", { session: "2026-12-30-0000" }))).not.toContain("owl"); expect(JSON.stringify(await call(be3, "/sessions/list", {}))).not.toContain("2026-12-30");
});
test("the director's token reaches no worker's folder, and a worker's none of the director's", async () => {
  const root = rt.createAgent({ name: "root", by: "t" }).token;
  expect(JSON.stringify(await call(root, "/sessions/search", { query: "heron" }))).not.toContain("heron"); expect(JSON.stringify(await call(be3, "/sessions/search", { query: "root" }))).not.toContain("director");
});
