// The events API (docs/research/events.md). The Plane webhook is open on the existing port and checked by its HMAC signature, not by
// the panel's credential. The panel reads are panel auth; POST /agentnet-panel/events/test is a root-only panel write (mount.ts).
import type { Hono } from "hono";
import { problem, type Env } from "../core/http";
import { EVENT_SOURCES, type AgentEvent } from "./eventRules";
import { planeEvent, planeSecret, planeSigned } from "./eventSources";
import { handle, listEvents, unreadRules, whoMatches } from "./events";
import { body } from "./routes";

const RAW_MAX = 1_000_000;

/** POST /v1/events/plane: Plane calls it. 202 with what the event did; 401 on a bad signature; 503 with no secret set. */
export function planeWebhookRoute(app: Hono<Env>) {
  app.post("/v1/events/plane", async (c) => {
    const secret = planeSecret(); if (!secret) return problem(c, 503, "Not set up", "Set AGENTNET_PLANE_WEBHOOK_SECRET to take Plane webhooks.");
    const raw = await c.req.text(); if (raw.length > RAW_MAX) return problem(c, 413, "Too large", "The body is over 1 MB.");
    if (!planeSigned(raw, c.req.header("x-plane-signature") ?? null, secret)) return problem(c, 401, "Unauthorized", "The signature does not match.");
    let json: unknown; try { json = JSON.parse(raw); } catch { return problem(c, 400, "Bad Request", "The body is not JSON."); }
    const delivery = c.req.header("x-plane-delivery"); if (!delivery) return problem(c, 400, "Bad Request", "X-Plane-Delivery is missing.");
    const e = planeEvent(json, delivery.slice(0, 200), Date.now());
    if (!e) return c.json({ ignored: true }, 202);
    return c.json(handle(e), 202);
  });
}

/** A sample event from the page, checked into the one shape. */
function sampleOf(b: Record<string, unknown>): AgentEvent | string {
  const s = (k: string) => (typeof b[k] === "string" ? b[k] as string : "");
  if (!EVENT_SOURCES[s("source")]) return `source must be one of ${Object.keys(EVENT_SOURCES).join(", ")}`;
  if (!s("kind")) return "Give a kind.";
  const f = b.fields && typeof b.fields === "object" ? Object.fromEntries(Object.entries(b.fields as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Record<string, string> : {};
  return { source: s("source"), kind: s("kind"), subject: s("subject") || "sample", id: "test", at: Date.now(), title: s("title") || "sample", fields: f };
}

export function eventRoutes(api: Hono<Env>) {
  api.get("/agentnet-panel/events", (c) => {
    const limit = Number(c.req.query("limit") ?? 50);
    return c.json({ events: listEvents({ agent: c.req.query("agent") || undefined, limit: Number.isFinite(limit) ? limit : 50 }) });
  });
  api.get("/agentnet-panel/events/sources", (c) => c.json({ sources: Object.entries(EVENT_SOURCES).map(([id, s]) => ({ id, ...s })), plane: { url: "/v1/events/plane", ready: !!planeSecret() } }));
  api.post("/agentnet-panel/events/test", async (c) => {
    const e = sampleOf(await body(c)); if (typeof e === "string") return problem(c, 422, "Can't do that", e);
    return c.json({ agents: whoMatches(e), unread: unreadRules() });
  });
}
