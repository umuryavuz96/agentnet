// Spawns of one role that run at the same time each plan the same free number: the number is taken again right before the agent is registered.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { Hono } from "hono";
import { tracing, type Env } from "../src/core/http";

const { useDatabase } = await import("../src/core/db");
const store = await import("../src/net/store");
const { agentnetRoutes, createAgent, byName } = await import("../src/net/routes");

test("10 spawns of one role at once get 10 numbers; a name that was asked for is still refused when it is live", async () => {
  useDatabase(new Database(":memory:")); store._reset(); createAgent({ name: "root", job: "Director", by: "test" });
  const app = new Hono<Env>(); app.use("*", tracing); agentnetRoutes(app); const token = readFileSync((byName("root") as unknown as { token_file: string }).token_file, "utf8").trim();
  const spawn = async (b: object) => app.request("/agentnet/spawn", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(b) });
  const all = await Promise.all(Array.from({ length: 10 }, (_, i) => spawn({ role: "backend-dev", job: `part ${i}`, goal: `part ${i} works` })));
  expect(all.map((r) => r.status)).toEqual(Array(10).fill(201));
  const got = await Promise.all(all.map(async (r) => ((await r.json()) as { name?: string; agent?: { name: string } }))), names = got.map((g) => g.name ?? g.agent!.name);
  expect(names.sort()).toEqual(Array.from({ length: 10 }, (_, i) => `backend-dev-${i + 1}`).sort());
  const no = await spawn({ name: "backend-dev-1", job: "x", goal: "x works" }); expect(no.status).toBe(422); expect(await no.text()).toContain("backend-dev-1");
});
