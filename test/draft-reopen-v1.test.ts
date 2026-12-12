// AGENT-1075: Undo of a Discard calls /v1. The panel routes answer under /agentnet-panel, so only a /v1 call sees a missing path.
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-reopen-"));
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
  return { status: r.status, body: (await r.json().catch(() => ({}))) as { id?: number; draft?: { status: string } } };
};

test("/v1: discard, then reopen: the draft is live again", async () => {
  const made = rt.createAgent({ name: "ro-1", boss: "root", job: "t", goal: "g", by: "test" });
  await call("/v1/agent/hello", "POST", undefined, made.token);
  const { id } = (await call("/v1/agent/works/draft", "POST", { op: "open", kind: "checklist", title: "Undo me", items: [{ id: "c1", text: "one" }] }, made.token)).body;
  expect((await call(`/v1/panel/works/${id}/draft/close`, "POST")).body.draft!.status).toBe("closed");
  const r = await call(`/v1/panel/works/${id}/draft/reopen`, "POST");
  expect(r.status).toBe(200);
  expect(r.body.draft!.status).toBe("open");
  expect((await call(`/v1/panel/works/${id}/draft`)).body.draft!.status).toBe("open");
});
