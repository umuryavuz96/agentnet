// AGENT-1075: the owner's edit of a draft body calls /v1. The panel routes answer under /agentnet-panel, so only a /v1 call sees a missing path.
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-body-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../src/core/db");
const st = await import("../src/net/store");
useDatabase(new Database(":memory:")); st._reset(); st.ensureSchema();
type Env = import("../src/core/http").Env;
const { tracing } = await import("../src/core/http");
const rt = await import("../src/net/routes");
const { draftRoutes } = await import("../src/net/works/drafts");
const { makeFetch } = await import("../src/server");

const app = new Hono<Env>(); app.use("*", tracing);
const api = new Hono<Env>();
api.use("*", async (c, next) => { c.set("auth", "token" as never); await next(); }); // the root token: rootOnly passes
rt.agentnetRoutes(api); draftRoutes(api);
app.route("/api/v1", api);
const fetch = makeFetch(app);
const call = async (path: string, method = "GET", body?: unknown, token?: string) => {
  const r = await fetch(new Request(`http://127.0.0.1${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }));
  return { status: r.status, body: (await r.json().catch(() => ({}))) as { id?: number; draft?: { body: string } } };
};

test("/v1: the owner edits the body: the new body is read back", async () => {
  const made = rt.createAgent({ name: "bo-1", boss: "root", job: "t", goal: "g", by: "test" });
  await call("/v1/agent/hello", "POST", undefined, made.token);
  const { id } = (await call("/v1/agent/works/draft", "POST", { op: "open", kind: "text", title: "Edit me", body: "old" }, made.token)).body;
  const r = await call(`/v1/panel/works/${id}/draft/body`, "PUT", { body: "new" });
  expect(r.status).toBe(200);
  expect(r.body.draft!.body).toBe("new");
  expect((await call(`/v1/panel/works/${id}/draft`)).body.draft!.body).toBe("new");
});
