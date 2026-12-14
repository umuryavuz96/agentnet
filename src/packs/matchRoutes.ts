// Part "match": search over the installed packs and the packs of the list of repositories.
import type { Hono } from "hono";
import { problem, type Env } from "../core/http";
import { audit } from "../core/logger";
import { findPacks, refreshCatalog } from "./match";

const P = "/agentnet-panel/packs";
export function matchRoutes(api: Hono<Env>) {
  api.get(`${P}/find`, (c) => { const q = c.req.query("q")?.trim(); return q ? c.json(findPacks(q)) : problem(c, 422, "Can't do that", "q is missing: a task or an area.", { field: "q" }); });
  api.post(`${P}/refresh`, async (c) => { const r = await refreshCatalog(); audit(c.get("actor"), "agentnet.pack-refresh", "pack-repos", "ok", c.get("trace"), { read: r.read, errors: r.errors.length }); return c.json(r); });
}
