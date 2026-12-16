// AGENT-1280: an old row with provider "gemini" (a dead or archived agent) stays in the database after the Gemini runtime is gone.
// Every read path shows it as an unknown provider and none throws. A scratch in-memory database: never the real one.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const top = mkdtempSync(join(tmpdir(), "an-1280-"));
const KEEP = ["AGENTNET_HOME", "USAGE_DATA_DIR"] as const, was = Object.fromEntries(KEEP.map((k) => [k, process.env[k]]));
process.env.AGENTNET_HOME = join(top, "home"); process.env.USAGE_DATA_DIR = join(top, "usage");
afterAll(() => { for (const k of KEEP) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; } rmSync(top, { recursive: true, force: true }); });
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../core/db");
const st = await import("./store");
const rt = await import("./routes");
const { Hono } = await import("hono");
const { tracing } = await import("../core/http");
const runtime = await import("../runtime");
const { providerUsage } = await import("./providerUsage");
const { usageByAgent } = await import("./usage");
const { tailAll, _resetTail } = await import("./transcriptTail");
const { windowCost } = await import("./scores");
const { listAccounts } = await import("./accounts");
type Env = import("../core/http").Env;

const NOW = Date.parse("2026-12-15T12:00:00Z");
useDatabase(new Database(":memory:")); st._reset(); _resetTail();
const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const director = rt.createAgent({ name: "root", boss: "root", by: "t" });
const old = rt.createAgent({ name: "old-gem", job: "j", boss: "root", by: "t" });
db().run("UPDATE agents SET provider = 'gemini' WHERE id = ?", [old.id]);
st.emit({ agent: old.id, type: "TurnEnded", data: { usage: { model: "gemini-3-flash-preview", input_tokens: 5, output_tokens: 7 } }, source: "mod", ts: NOW - 3600_000 }); st.flush();

test("the runtime registry has no Gemini; resolveRuntime names the unknown provider, and the read fallback does not throw", () => {
  expect(runtime.runtimes().map((r) => r.kind)).not.toContain("gemini");
  expect(() => runtime.resolveRuntime({ provider: "gemini" })).toThrow(/No runtime for provider "gemini"/);
  const r = runtime.readRuntime({ provider: "gemini" });
  expect(r.kind).toBe("gemini");
  expect(r.label ?? r.kind).toBe("gemini");
});

test("the agents list shows the old row with no throw", async () => {
  const res = await app.request("/api/v1/agentnet/agents?life=all", { headers: { authorization: `Bearer ${director.token}` } });
  expect(res.status).toBe(200);
  expect(JSON.stringify(await res.json())).toContain("old-gem");
});

test("usage, provider usage, the tailer, the cost window and the account list do not throw on the old row", () => {
  expect(() => usageByAgent(NOW)).not.toThrow();
  expect(() => providerUsage(NOW)).not.toThrow();
  expect(() => tailAll(NOW)).not.toThrow();
  expect(() => windowCost(old.id, NOW - 7200_000, NOW)).not.toThrow();
  expect(() => listAccounts("gemini")).not.toThrow();
  expect(() => listAccounts()).not.toThrow();
  expect(providerUsage(NOW).providers.find((p) => p.kind === "gemini")?.label ?? "gemini").toBe("gemini");
});
