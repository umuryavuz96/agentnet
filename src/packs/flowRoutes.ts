// Part "flows": start, list, show and stop a run. Each write is for the owner and the director only (mount.ts isPanelWrite).
import type { Context, Hono } from "hono";
import { problem, type Env } from "../core/http";
import { audit } from "../core/logger";
import { goalNum } from "../net/ownerAsks";
import { body } from "../net/routes";
import { FlowRefused, runById, runs, startRun, stopRun } from "./flows";

const P = "/agentnet-panel/flows", ONE = `${P}/:id{[0-9]{1,15}}`;
export function flowRoutes(api: Hono<Env>) {
  const idOf = (c: Context) => Number(c.req.param("id"));
  const did = (c: Context<Env>, what: string, id: number) => audit(c.get("actor"), `agentnet.flow-${what}`, String(id), "ok", c.get("trace"));
  const refused = (c: Context, e: unknown) => { if (!(e instanceof FlowRefused)) throw e; return problem(c, e.status, e.status === 404 ? "Not Found" : e.status === 409 ? "Can't do that now" : "Can't do that", e.message, e.field ? { field: e.field } : {}); };

  api.get(P, (c) => c.json({ runs: runs() }));
  api.post(P, async (c) => {
    const b = await body(c), goal = b.goal_id == null ? undefined : goalNum(b.goal_id);
    const bad = ["pack", "task", "project"].find((f) => typeof b[f] !== "string") ?? (b.flow != null && typeof b.flow !== "string" ? "flow" : goal === 0 ? "goal_id" : undefined);
    if (bad) return refused(c, new FlowRefused(422, `${bad} is missing or wrong.`, bad));
    try { const run = await startRun({ pack: b.pack as string, flow: (b.flow as string | null) || undefined, task: b.task as string, project: b.project as string, goal_id: goal }); did(c, "start", run.id); return c.json({ run }, 201); } catch (e) { return refused(c, e); }
  });
  api.get(ONE, (c) => { const r = runById(idOf(c)); return r ? c.json(r) : refused(c, new FlowRefused(404, "There is no such run.")); });
  api.post(`${ONE}/stop`, (c) => { try { const run = stopRun(idOf(c)); did(c, "stop", run.id); return c.json({ run }); } catch (e) { return refused(c, e); } });
}
