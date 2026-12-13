// G1000 J3: the routes and the flag of a fresh restart (the run itself is in test/agentFresh.test.ts).
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "af-agentnet-"));
const { Database } = await import("bun:sqlite"), { Hono } = await import("hono"), { useDatabase } = await import("../core/db"), { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const store = await import("./store"); useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes"), controls = await import("./controls"), f = await import("./agentFresh"), { dir } = await import("../core/config");

const app = () => { const a = new Hono<Env>(); a.use("*", tracing); controls.agentRestartRoutes(a); return a; };
test("GET fresh answers the state of an agent; an unknown name is 404", async () => {
  const a = routes.createAgent({ name: "web-dev-4", job: "t", by: "t" }); expect(a.id).toBeTruthy();
  const r = await app().request("/agentnet/agents/web-dev-4/fresh"); expect(r.status).toBe(200);
  expect(await r.json()).toMatchObject({ agent: "web-dev-4", state: "idle", handoff: null, wrote: null });
  expect((await app().request("/agentnet/agents/nobody-1/fresh")).status).toBe(404);
});
test("POST restart with fresh: true goes to freshRestart: a stopped name answers its refusal", async () => {
  const r = await app().request("/agentnet/agents/nobody-1/restart", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fresh: true }) });
  expect(r.status).toBe(404);
});
test("config/restart.json: fresh_rotate is off by default; fresh_wait_s sets the wait", () => {
  expect(f.freshConfig()).toEqual({ rotate: false, waitMs: 90_000 });
  mkdirSync(dir("config"), { recursive: true }); writeFileSync(join(dir("config"), "restart.json"), JSON.stringify({ fresh_rotate: true, fresh_wait_s: 30 }));
  expect(f.freshConfig()).toEqual({ rotate: true, waitMs: 30_000 });
});
test("the two prompts are marked: the chat shows them as notes", async () => {
  const { autoKind } = await import("../core/autoPrompts");
  expect(autoKind(f.askText("/x", 90_000))?.kind).toBe("handoff-ask"); expect(autoKind(f.freshPrompt("/x"))?.kind).toBe("handoff-agent"); expect(f.freshPrompt("/x")).toContain("/x/handoff-in.md");
});
