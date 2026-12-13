// The owner's routes of standing agents and identities (standing.ts; docs/api.md "Standing agents and identities"). Owner only, the reads too.
//   GET    /v1/panel/standing                        the list
//   POST   /v1/panel/standing {name, identity, ...}  makes the files ({agent|team, on} goes on to the standing switch, teamRoutes.ts)
//   GET    /v1/panel/standing/{name}                 its file, texts and what it gets, with the source of each
//   PATCH  /v1/panel/standing/{name}                 {version, set, text?}
//   DELETE /v1/panel/standing/{name}                 moves its folder to agents/.removed
//   POST   /v1/panel/standing/{name}/start           starts it through the launcher of a spawn
//   GET    /v1/panel/standing/{name}/adopt           the dry run of adopt (standingAdopt.ts); POST does it and answers the new row
//   GET    /v1/panel/identities/{id}/setup, PATCH    the same for an identity
//   GET    /v1/panel/base/setup, PATCH               the same for the base: what every agent gets
import type { Context, Hono } from "hono";
import { rootOnly } from "../core/access";
import { problem, type Env } from "../core/http";
import { audit, logEvent } from "../core/logger";
import { DefError } from "./agentHome";
import { ownerAsksOn, rootDrop, rootGoal } from "./ownerAsks";
import { currentLauncher } from "./routes";
import { launchArgv } from "./spawnLaunch";
import { agentFileOf, agentView, baseView, changeAgent, changeBase, changeIdentity, identityView, listStanding, liveOf, makeAgent, removeAgent, StandingError, startArgv } from "./standing";
import { existsSync, readFileSync } from "node:fs";
import { db } from "../core/db";
import { adoptPlan, adoptPreview, adoptRowOf, AdoptRefusal, applyAdopt } from "./standingAdopt";
import { withCounts, withHas } from "./standingHas";

const TITLE: Record<number, string> = { 404: "Not Found", 409: "Conflict", 422: "Can't do that", 502: "Not started" };
type Json = Record<string, unknown>;
const body = async (c: Context<Env>): Promise<Json> => { const j: unknown = await c.req.json().catch(() => null); return (j && typeof j === "object" && !Array.isArray(j) ? j : {}) as Json; };
const guarded = (run: (c: Context<Env>) => Promise<Response> | Response) => async (c: Context<Env>) => {
  try { return await run(c); } catch (e) {
    if (e instanceof StandingError) return problem(c, e.status, TITLE[e.status] ?? "Error", e.message, e.field ? { field: e.field } : undefined);
    if (e instanceof DefError) return problem(c, 422, TITLE[422]!, e.message);
    logEvent("warn", "standing request failed", { error: (e as Error).name });
    return problem(c, 500, "Internal Server Error", "the request failed");
  }
};
const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : undefined);

/** Start a standing agent from its file. A job without a goal of its own gets one made by root, as the map's Create does. */
export async function startStanding(name: string, b: Json) {
  if (!existsSync(agentFileOf(name))) throw new StandingError(`no standing agent ${name}`, 404);
  if (liveOf(name)) throw new StandingError(`${name} runs already`, 409);
  const v = agentView(name); if (v.error) throw new StandingError(v.error, 422);
  const own = JSON.parse(readFileSync(agentFileOf(name), "utf8")) as Json, channel = !!(own.channel && typeof own.channel === "object");
  const goal = str(b.goal), made = !channel && !str(b.goal_id) && ownerAsksOn() ? rootGoal(goal ?? `${name} works as a standing agent: ${String(own.description ?? "")}`) : null;
  if (made && "error" in made) throw new StandingError(made.error, 422);
  const r = await launchArgv(startArgv(name, own, { job: str(b.job), goal, goal_id: str(b.goal_id) ?? (made ? `G${made.id}` : undefined) }), currentLauncher());
  if (!r.ok && made) rootDrop(made.id, "the standing agent did not start");
  if (!r.ok) throw new StandingError(r.output || "the launcher failed", 502);
  return { started: true, name, output: r.output };
}

/** The adopt plan of a standing agent without a file. 404 for a name with no row. */
function planOf(name: string, identity: unknown) {
  const row = adoptRowOf(db(), name); if (!row) throw new StandingError(`no agent ${name}`, 404);
  return adoptPlan(row, { identity: str(identity) });
}
const refusal = (e: unknown) => e instanceof AdoptRefusal || e instanceof DefError;
/** GET: what adopt makes and what differs; a refusal is ok: false with its reason. */
function adoptDry(name: string, identity: unknown) {
  try { return adoptPreview(planOf(name, identity)); } catch (e) {
    if (!refusal(e)) throw e;
    return { name, identity: "", makes: [] as string[], differs: [] as { what: string; before: string; after: string }[], ok: false, reason: (e as Error).message };
  }
}
/** POST: adopt it, then its new row of the list. */
function adoptNow(name: string, identity: unknown) {
  try { applyAdopt(planOf(name, identity), db()); } catch (e) { if (refusal(e)) throw new StandingError((e as Error).message, 422); throw e; }
  const row = listStanding().agents.find((a) => a.name === name); if (!row) throw new StandingError(`${name} has no row after adopt`, 422);
  return row;
}

export function standingRoutes(api: Hono<Env>) {
  api.get("/agentnet-panel/standing", rootOnly, guarded((c) => { const l = listStanding(); return c.json({ ...l, agents: withCounts(l.agents, agentView) }); }));
  api.post("/agentnet-panel/standing", rootOnly, async (c, next) => {
    const b = await body(c); if ("on" in b) return next(); // the standing switch of a live agent or team (teamRoutes.ts)
    return guarded(async () => { const v = makeAgent(b); audit(c.get("actor") ?? "panel", "agentnet.standing.make", v.name, "ok", c.get("trace")); return c.json(v, 201); })(c);
  });
  api.get("/agentnet-panel/standing/:name", rootOnly, guarded((c) => { const name = c.req.param("name")!; return c.json(withHas("agent", name, agentView(name))); }));
  api.patch("/agentnet-panel/standing/:name", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!, v = changeAgent(name, await body(c)); audit(c.get("actor") ?? "panel", "agentnet.standing.change", name, "ok", c.get("trace")); return c.json(withHas("agent", name, v));
  }));
  api.delete("/agentnet-panel/standing/:name", rootOnly, guarded((c) => {
    const name = c.req.param("name")!, v = removeAgent(name); audit(c.get("actor") ?? "panel", "agentnet.standing.remove", name, "ok", c.get("trace")); return c.json(v);
  }));
  api.post("/agentnet-panel/standing/:name/start", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!, v = await startStanding(name, await body(c)); audit(c.get("actor") ?? "panel", "agentnet.standing.start", name, "ok", c.get("trace")); return c.json(v);
  }));
  api.get("/agentnet-panel/standing/:name/adopt", rootOnly, guarded((c) => c.json(adoptDry(c.req.param("name")!, c.req.query("identity")))));
  api.post("/agentnet-panel/standing/:name/adopt", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!, v = adoptNow(name, (await body(c)).identity); audit(c.get("actor") ?? "panel", "agentnet.standing.adopt", name, "ok", c.get("trace")); return c.json(v);
  }));
  api.get("/agentnet-panel/base/setup", rootOnly, guarded((c) => c.json(withHas("base", "base", baseView()))));
  api.patch("/agentnet-panel/base/setup", rootOnly, guarded(async (c) => {
    const v = changeBase(await body(c)); audit(c.get("actor") ?? "panel", "agentnet.base.change", "base", "ok", c.get("trace")); return c.json(withHas("base", "base", v));
  }));
  api.get("/agentnet-panel/identities/:id/setup", rootOnly, guarded((c) => { const id = c.req.param("id")!; return c.json(withHas("identity", id, identityView(id))); }));
  api.patch("/agentnet-panel/identities/:id/setup", rootOnly, guarded(async (c) => {
    const id = c.req.param("id")!, v = changeIdentity(id, await body(c)); audit(c.get("actor") ?? "panel", "agentnet.identity.change", id, "ok", c.get("trace")); return c.json(withHas("identity", id, v));
  }));
}
