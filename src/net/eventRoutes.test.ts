import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createHmac } from "node:crypto";
import { Hono } from "hono";
import { useDatabase } from "../core/db";
import type { Env } from "../core/http";
import { toLegacy } from "./mount";

const st = await import("./store");
const rt = await import("./routes");
const op = await import("./ownerPlugin");
const evs = await import("./events");
const { eventRoutes, planeWebhookRoute } = await import("./eventRoutes");

const app = new Hono<Env>(); planeWebhookRoute(app); const api = new Hono<Env>(); eventRoutes(api); app.route("/api/v1", api);
const body = JSON.stringify({ event: "issue", action: "created", data: { id: "u", name: "New bug", sequence_id: 3, project_detail: { identifier: "AGENT" } } });
const sign = (raw: string, s = "sec") => createHmac("sha256", s).update(raw).digest("hex");
const post = (headers: Record<string, string>, raw = body) => app.request("/v1/events/plane", { method: "POST", body: raw, headers: { "content-type": "application/json", ...headers } });

beforeEach(() => {
  useDatabase(new Database(":memory:")); st._reset(); op.ownerReset();
  rt.createAgent({ name: "root", job: "Director", by: "test" }); rt.createAgent({ name: "web-dev-1", job: "t", boss: "root", by: "test" });
  evs.setRulesSource(() => [{ name: "web-dev-1", rules: [{ source: "plane", kind: "issue.created" }] }]);
  process.env.AGENTNET_PLANE_WEBHOOK_SECRET = "sec";
});
afterEach(() => { evs.setRulesSource(null); delete process.env.AGENTNET_PLANE_WEBHOOK_SECRET; });

describe("POST /v1/events/plane", () => {
  test("503 with no secret", async () => { delete process.env.AGENTNET_PLANE_WEBHOOK_SECRET; expect((await post({})).status).toBe(503); });
  test("401 on a bad signature, and nothing is recorded", async () => {
    expect((await post({ "x-plane-signature": sign(body, "wrong"), "x-plane-delivery": "d1" })).status).toBe(401);
    expect(evs.listEvents({})).toEqual([]);
  });
  test("202 routes it once; the same delivery again is a duplicate", async () => {
    const h = { "x-plane-signature": sign(body), "x-plane-delivery": "d1" };
    const a = await post(h); expect(a.status).toBe(202);
    expect(await a.json()).toMatchObject({ duplicate: false, routes: [{ agent: "web-dev-1", state: "queued" }] });
    expect(await (await post(h)).json()).toMatchObject({ duplicate: true });
    expect(op.ownerItems("web-dev-1")).toHaveLength(1);
  });
});

describe("panel", () => {
  test("list, sources and test match", async () => {
    await post({ "x-plane-signature": sign(body), "x-plane-delivery": "d1" });
    const list = await (await app.request("/api/v1/agentnet-panel/events?agent=web-dev-1")).json() as { events: { subject: string }[] };
    expect(list.events.map((e) => e.subject)).toEqual(["AGENT-3"]);
    const src = await (await app.request("/api/v1/agentnet-panel/events/sources")).json() as { sources: { id: string }[]; plane: { ready: boolean } };
    expect(src.sources.map((s) => s.id)).toEqual(["plane", "github", "agentnet"]); expect(src.plane.ready).toBe(true);
    const t = await app.request("/api/v1/agentnet-panel/events/test", { method: "POST", body: JSON.stringify({ source: "plane", kind: "issue.created" }), headers: { "content-type": "application/json" } });
    expect(await t.json()).toEqual({ agents: ["web-dev-1"], unread: [] });
    expect((await app.request("/api/v1/agentnet-panel/events/test", { method: "POST", body: JSON.stringify({ source: "mail", kind: "x" }), headers: { "content-type": "application/json" } })).status).toBe(422);
  });
  test("the /v1/panel paths map to the panel routes; the webhook path stays", () => {
    expect(toLegacy("/v1/panel/events")).toBe("/api/v1/agentnet-panel/events");
    expect(toLegacy("/v1/panel/events/sources")).toBe("/api/v1/agentnet-panel/events/sources");
    expect(toLegacy("/v1/panel/events/test")).toBe("/api/v1/agentnet-panel/events/test");
    expect(toLegacy("/v1/events/plane")).toBeNull();
  });
});
