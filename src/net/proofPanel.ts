// The proof setting from the owner's setup page (proofSetting.ts). Panel auth, so the owner's browser session works; PUT is a root-only
// panel write (mount.ts isPanelWrite covers the /agentnet-panel/ prefix). Agents use /v1/agent/agents/{name}/proof (self, boss, root).
import type { Hono } from "hono";
import { problem, type Env } from "../core/http";
import { audit } from "../core/logger";
import { parseProof, proofOf, setAgentProof } from "./proofSetting";
import { body, byName } from "./routes";

const ONE = "/agentnet-panel/agents/:name{[a-z0-9-]{1,40}}/proof";

export function proofPanelRoutes(api: Hono<Env>) {
  api.get(ONE, (c) => { const row = byName(c.req.param("name")); return row ? c.json(proofOf(row.name)) : problem(c, 404, "Not Found", "no such agent"); });
  api.put(ONE, async (c) => {
    const row = byName(c.req.param("name")); if (!row) return problem(c, 404, "Not Found", "no such agent");
    const b = await body(c); if (!("proof" in b)) return problem(c, 422, "Can't do that", 'give {"proof": {...}} or {"proof": null}');
    const p = b.proof === null ? null : parseProof(b.proof); if (p && "error" in p) return problem(c, 422, "Can't do that", p.error);
    setAgentProof(row.name, p); audit(c.get("actor") ?? "panel", "agentnet.proof.set", row.name, "ok", c.get("trace"));
    return c.json(proofOf(row.name));
  });
}
