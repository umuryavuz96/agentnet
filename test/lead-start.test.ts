// A standing lead takes the model of its lead type (hierarchy.json), never a size read from its one-step boot brief.
// The boot brief carries the house rules of a lead.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { Hono } from "hono";

const d = mkdtempSync(join(tmpdir(), "an-leadstart-"));
const saved = { ...process.env };
let brief = "";
let plan: (body: Record<string, unknown>) => Promise<{ model: string; effort: string; audit: string }>;

beforeAll(async () => {
  process.env.AGENTNET_HOME = d;
  process.env.AGENTNET_USAGE_FILE = join(d, "usage.json"); process.env.AGENTNET_USAGE_LIMIT_FILE = join(d, "none");
  // A stub reader that sizes every job as tiny: the routed pick would be the smallest model.
  const bin = join(d, "claude");
  writeFileSync(bin, `#!/bin/sh\ncat > /dev/null\necho '${JSON.stringify({ structured_output: { pieces: [{ n: 1, minutes: 5, new_ground: 1, ambiguity: 1 }], check: 1 }, usage: {}, total_cost_usd: 0 })}'\n`);
  chmodSync(bin, 0o755); process.env.AGENTNET_CLAUDE_BIN = bin;
  const p = Bun.spawnSync(["bun", join(import.meta.dir, "..", "scripts", "lead-start.ts"), "--goal-id", "G1", "--print"], { env: process.env });
  expect(p.exitCode).toBe(0);
  brief = join(d, "run", "briefs", "BRIEF-lead-agentnet.md");

  const { db, useDatabase } = await import("../src/core/db");
  const { tracing } = await import("../src/core/http");
  const st = await import("../src/net/store"), rt = await import("../src/net/routes");
  useDatabase(new Database(":memory:")); st._reset(); void db;
  const app = new Hono<import("../src/core/http").Env>(); app.use("*", tracing);
  const api = new Hono<import("../src/core/http").Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
  const root = rt.createAgent({ name: "root", by: "root", director: true });
  plan = async (body) => ((await (await app.request("/api/v1/agentnet/plan-spawn", { method: "POST", headers: { authorization: `Bearer ${root.token}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as any).plan;
});
afterAll(() => {
  for (const k of ["AGENTNET_HOME", "AGENTNET_USAGE_FILE", "AGENTNET_USAGE_LIMIT_FILE", "AGENTNET_CLAUDE_BIN"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(d, { recursive: true, force: true });
});

const lead = (more: Record<string, unknown> = {}) => ({ name: "lead-agentnet", brief, job: "standing lead", lead: true, lead_type: "product-lead", standing: true, ...more });

test("a standing product lead gets its lead type's model, not the size of the boot brief", async () => {
  const r = await plan(lead());
  expect([r.model, r.effort]).toEqual(["opus", "medium"]);
  expect(r.audit).toContain("lead type product-lead: opus/medium");
});

test("a model the owner names wins over the lead type", async () => {
  const r = await plan(lead({ model: "sonnet" }));
  expect(r.model).toBe("sonnet");
  expect(r.audit).toContain("explicit:sonnet");
});

test("AGENT-1169: a lead of a type that is not standing also gets its lead type's model", async () => {
  const r = await plan(lead({ standing: false }));
  expect([r.model, r.effort]).toEqual(["opus", "medium"]);
  expect(r.audit).toContain("lead type product-lead: opus/medium");
});

test("a member is still sized from its brief", async () => {
  const r = await plan({ name: "backend-7", brief, job: "standing lead" });
  expect(r.model).toBe("haiku");
  expect(r.audit).not.toContain("lead type");
});

test("the boot brief holds the worktree rule and the one-ticket-one-member rule", () => {
  const md = readFileSync(brief, "utf8");
  expect(md).toContain("Work only in worktrees. Never switch the branch of the main checkout.");
  expect(md).toContain("One ticket = one new member. Never send a new ticket to a member that has finished.");
});
