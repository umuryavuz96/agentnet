// The scheduled job editor's API (docs/schedules.md). Writes are root only: POST and PATCH through mount.ts isPanelWrite, DELETE here.
import type { Context, Hono } from "hono";
import { rootOnly } from "../core/access";
import { problem, type Env } from "../core/http";
import { audit } from "../core/logger";
import { body } from "./routes";
import { addJob, editJob, jobById, listJobs, pauseJob, previewWhen, removeJob, resumeJob, runNow, runsOf, type Refused } from "./schedules";
import { serviceZone } from "./scheduleTime";

const P = "/agentnet-panel/schedules", ONE = `${P}/:id{[0-9]{1,15}}`;

export function scheduleRoutes(api: Hono<Env>) {
  const idOf = (c: Context) => Number(c.req.param("id"));
  const refused = (c: Context, r: Refused) => problem(c, r.status, r.status === 404 ? "Not Found" : r.status === 409 ? "Can't do that now" : "Can't do that", r.error, r.field ? { field: r.field } : {});
  const gone = (c: Context) => problem(c, 404, "Not Found", "There is no such job.");
  const did = (c: Context<Env>, what: string, target: number) => audit(c.get("actor"), `agentnet.schedule-${what}`, String(target), "ok", c.get("trace"));

  api.get(P, (c) => c.json({ now: Date.now(), tz: serviceZone(), jobs: listJobs(c.req.query("agent")) }));
  api.post(P, async (c) => { const r = addJob(await body(c)); if ("error" in r) return refused(c, r); did(c, "add", r.id); return c.json({ job: r }, 201); });
  api.post(`${P}/preview`, async (c) => { const r = previewWhen(await body(c)); return "error" in r ? refused(c, r) : c.json(r); });
  api.get(ONE, (c) => { const job = jobById(idOf(c)); return job ? c.json({ job, runs: runsOf(job.id) }) : gone(c); });
  api.patch(ONE, async (c) => { const r = editJob(idOf(c), await body(c)); if ("error" in r) return refused(c, r); did(c, "change", r.id); return c.json({ job: r }); });
  api.delete(ONE, rootOnly, (c) => { const id = idOf(c); if (!removeJob(id)) return gone(c); did(c, "delete", id); return c.json({ deleted: id }); });
  for (const [op, act] of [["pause", pauseJob], ["resume", resumeJob]] as const)
    api.post(`${ONE}/${op}`, (c) => { const r = act(idOf(c)); if ("error" in r) return refused(c, r); did(c, op, r.id); return c.json({ job: r }); });
  api.post(`${ONE}/run`, (c) => { const r = runNow(idOf(c)); if ("error" in r) return refused(c, r); did(c, "run", r.job.id); return c.json(r, 202); });
}
