// The owner's Asks page (docs/internal/SPEC-asks-ledger.md (d)): goals with their items and proof, and the owner's taps
// (an item is wrong or not wanted, something is missing, a heart). Panel auth; POSTs are root-only writes (mount.ts isPanelWrite).
import type { Context, Hono } from "hono";
import { audit } from "../core/logger";
import { problem, type Env } from "../core/http";
import { body, bad } from "./routes";
import { realpathSync } from "node:fs";
import { extname, join, sep } from "node:path";
import { dir } from "../core/config";
import { held } from "../core/slowLog";
import { goalContext, goalSummaries } from "./ownerContext";
import { spawnReading } from "./leads";
import { goalsView, ownerAsksOn, usageByDay, ownerHeart, ownerMark, ownerMissing } from "./ownerAsks";

const WEEK = 7 * 86_400_000;
/** A goal picture the panel may serve: a real file under data/owner-files or data/work-pictures, else null. */
function servable(p: string): string | null {
  try { const r = realpathSync(p); return [join(dir("data"), "owner-files"), join(dir("data"), "work-pictures")].some((d) => { try { return r.startsWith(realpathSync(d) + sep); } catch { return false; } }) ? r : null; } catch { return null; }
}
const PICTURE = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
/** A proof shot the panel may serve: only a picture file that is there. */
function pictureFile(p: string): string | null {
  if (!PICTURE.has(extname(p).toLowerCase())) return null;
  try { return realpathSync(p); } catch { return null; }
}
/** A shot a linked job of goal `id` gave as proof. It builds the whole goal: for the file route, never once per row of a read. */
function shotOf(id: number, p: string): string | null {
  const f = pictureFile(p); if (!f) return null;
  try { return goalContext(id)?.shots.some((s) => s.path === p) ? f : null; } catch { return null; }
}
type Out = { error: string; status: number } | object;
const fail = (c: Context<Env>, o: { error: string; status: number }) =>
  o.status === 422 ? bad(c as never, o.error) : problem(c, o.status, o.status === 404 ? "Not Found" : "Conflict", o.error);

export function asksPanelRoutes(api: Hono<Env>) {
  api.get("/agentnet-panel/goals", (c) => c.json({ on: ownerAsksOn(), goals: ownerAsksOn() ? goalsView(Date.now() - WEEK) : [] }));
  api.get("/agentnet-panel/goals/usage", (c) => c.json(usageByDay()));
  // the Works tab lists every goal as a work (ownerContext.ts): the list with counts, one goal whole, and its pictures
  // the usage mode and free memory are read once and off the loop; the list itself is one synchronous step
  api.get("/agentnet-panel/goal-works", async (c) => { const now = await spawnReading(); return c.json(held("goal-works list", () => goalSummaries(Math.min(Math.max(Number(c.req.query("limit")) || 50, 1), 200), Number(c.req.query("cursor")) || 0, now))); });
  api.get("/agentnet-panel/goal-works/:id{[0-9]+}", (c) => {
    const id = Number(c.req.param("id")), v = goalContext(id); if (!v) return problem(c, 404, "Not Found", "no such goal");
    const url = (p: string | null | undefined) => (p && servable(p) ? { url: `/api/v1/agentnet-panel/goal-works/${id}/file?path=${encodeURIComponent(p)}` } : {});
    const shotUrl = (p: string) => (pictureFile(p) ? { url: `/api/v1/agentnet-panel/goal-works/${id}/file?path=${encodeURIComponent(p)}` } : {});
    return c.json({ ...v, owner: v.owner.map((m) => ({ ...m, files: m.files.map((f) => ({ ...f, ...url(f.path) })) })), designs: v.designs.map((d) => ({ ...d, ...url(d.path) })), shots: v.shots.map((s) => ({ ...s, ...shotUrl(s.path) })) });
  });
  api.get("/agentnet-panel/goal-works/:id{[0-9]+}/file", (c) => {
    const q = String(c.req.query("path") ?? ""), p = servable(q) ?? shotOf(Number(c.req.param("id")), q); if (!p) return problem(c, 404, "Not Found", "no such file");
    return new Response(Bun.file(p));
  });
  api.post("/agentnet-panel/goals/:id/:op{missing|heart}", async (c) => {
    const id = Number(c.req.param("id")), op = c.req.param("op"), b = await body(c as never);
    const out: Out = op === "missing" ? ownerMissing(id, String(b.text ?? "")) : ownerHeart(id);
    if ("error" in out) return fail(c as never, out as { error: string; status: number });
    audit(c.get("actor"), `agentnet.goal-${op}`, `G${id}`, "ok", c.get("trace"));
    return c.json({ ok: true });
  });
  api.post("/agentnet-panel/items/:id/mark", async (c) => {
    const id = Number(c.req.param("id")), b = await body(c as never), out: Out = ownerMark(id, String(b.mark ?? ""));
    if ("error" in out) return fail(c as never, out as { error: string; status: number });
    audit(c.get("actor"), "agentnet.item-mark", `item ${id}`, "ok", c.get("trace"), { mark: b.mark });
    return c.json({ ok: true });
  });
}
