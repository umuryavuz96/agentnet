// Projects for the user (panel) and for the director (agent token, `agentnet project ...`), works-projects spec 2. Both call projects.ts:
// new project, add or remove a folder, archive (done or drop), new epic in a project, move a goal to a project or to none.
// Panel writes are root only (mount.ts isPanelWrite: loopback or the root token), so a panel move is the owner's: its `by` is the actor.
// AGENT-1159: the user assigns an epic to a lead, or moves it to another lead (epicAssign.ts, the same function as `goal assign`).
import type { Context, Hono } from "hono";
import { audit } from "../../core/logger";
import { problem, type Env } from "../../core/http";
import { ADMIN, body } from "../routes";
import { isDirector } from "../roles";
import { goalById, goalNum } from "../ownerAsks";
import { db } from "../../core/db";
import { holdersOf } from "../leads";
import { addFolder, archiveProject, foldersOf, moveGoal, newEpic, newProject, removeFolder } from "../projects";
import type { AgentRow } from "../routes";

type Err = { error: string; status: number };
const fail = (c: Context, e: Err) => problem(c, e.status, e.status === 404 ? "Not Found" : e.status === 409 ? "Conflict" : "Can't do that", e.error);
const g = (id: number) => `G${id}`;
/** One project as a route answers it. */
export const projectView = (id: number) => { const p = goalById(id)!; return { goal: g(id), id, title: p.title ?? p.text, text: p.text, status: p.status, folders: foldersOf(id) }; };
/** The moves a request asks for, run by `by`. Each answers the JSON body or an error. */
const ops = {
  create: (b: Record<string, unknown>, by: string) => { const r = newProject({ title: b.title, text: b.text, folders: b.folders }, by); return "error" in r ? r : { ...projectView(r.id), moved: (r.moved ?? []).map(g) }; },
  folder: (id: number, b: Record<string, unknown>, remove: boolean) => {
    const path = typeof b.path === "string" ? b.path : "";
    if (remove) { const r = removeFolder(id, path); return "error" in r ? r : { goal: g(r.project), folders: r.folders }; }
    const r = addFolder(id, path); return "error" in r ? r : { goal: g(r.project), folders: r.folders, moved: r.moved.map(g) };
  },
  archive: (id: number, b: Record<string, unknown>, by: string) => { const r = archiveProject(id, String(b.as ?? ""), String(b.reason ?? ""), by); return "error" in r ? r : { goal: g(r.id), status: r.status }; },
  epic: (id: number, b: Record<string, unknown>, by: string) => { const r = newEpic(id, String(b.text ?? ""), by, typeof b.title === "string" ? b.title : undefined); return "error" in r ? r : { goal: g(r.id), parent: g(id) }; },
  move: (goal: number, b: Record<string, unknown>, by: string) => {
    const to = b.project == null || b.project === "none" ? null : goalNum(b.project);
    if (to === 0) return { error: "project is G<n>, or none", status: 422 };
    const r = moveGoal(goal, to, by); return "error" in r ? r : { goal: g(r.id), project: r.parent_id != null ? g(r.parent_id) : null };
  },
};
const answer = (c: Context, out: Err | object, code: 200 | 201 = 200) => ("error" in out && typeof (out as Err).status === "number" ? fail(c, out as Err) : c.json(out, code));

/** The panel: list the projects, and the user's writes. */
export function projectPanelRoutes(api: Hono<Env>) {
  const P = "/agentnet-panel/projects";
  const by = (c: Context<Env>) => { const a = c.get("actor"); return a && a !== "anonymous" ? a : "owner"; };
  const done = (c: Context<Env>, what: string, target: string, out: Err | object, code: 200 | 201 = 200) => { if (!("error" in out)) audit(by(c), `agentnet.project-${what}`, target, "ok", c.get("trace")); return answer(c, out, code); };
  api.get(P, (c) => c.json({ projects: (db().query("SELECT id FROM owner_goals WHERE kind = 'project' AND dup_of IS NULL ORDER BY id").all() as { id: number }[]).map((r) => projectView(r.id)) }));
  api.post(P, async (c) => done(c, "new", "project", ops.create(await body(c), by(c)), 201));
  api.post(`${P}/move`, async (c) => { const b = await body(c), id = goalNum(b.goal); return id ? done(c, "move", g(id), ops.move(id, b, by(c))) : answer(c, { error: "goal is G<n>", status: 422 }); });
  api.post(`${P}/:ref{[Gg]?[0-9]+}/folders`, async (c) => done(c, "folder", c.req.param("ref"), ops.folder(goalNum(c.req.param("ref")), await body(c), false)));
  api.post(`${P}/:ref{[Gg]?[0-9]+}/folders/remove`, async (c) => done(c, "folder", c.req.param("ref"), ops.folder(goalNum(c.req.param("ref")), await body(c), true)));
  api.post(`${P}/:ref{[Gg]?[0-9]+}/archive`, async (c) => done(c, "archive", c.req.param("ref"), ops.archive(goalNum(c.req.param("ref")), await body(c), by(c))));
  api.post(`${P}/:ref{[Gg]?[0-9]+}/epics`, async (c) => done(c, "epic", c.req.param("ref"), ops.epic(goalNum(c.req.param("ref")), await body(c), by(c)), 201));
  // Assign: body `lead` (none: a lead starts). Move: body `lead`, and a live lead must hold the epic now. The owner acts as root.
  const assign = async (c: Context<Env>, move: boolean) => {
    const id = goalNum(c.req.param("ref")), b = await body(c), lead = typeof b.lead === "string" ? b.lead.trim() : "";
    if (move && !lead) return answer(c, { error: "name the lead to move the epic to (lead)", status: 422 });
    if (move && !holdersOf(id).length) return answer(c, { error: `no lead holds G${id}: assign it`, status: 409 });
    const { assignEpic } = await import("../epicAssign"); // epicAssign reads mapPanel, which reads routes.ts at load
    return assignEpic(c, ADMIN, id, { ...b, ...(lead ? { lead } : {}) });
  };
  api.post(`${P}/epics/:ref{[Gg]?[0-9]+}/assign`, (c) => assign(c, false));
  api.post(`${P}/epics/:ref{[Gg]?[0-9]+}/move`, (c) => assign(c, true));
}
/** The director's routes under /agentnet (`agentnet project folder|archive|epic|move`; `project new` is POST /goals with kind "project"). Root only. */
export function projectAgentRoutes(r: Hono<never>, agentOf: (c: Context) => AgentRow) {
  const api = r as unknown as Hono<Env>;
  const root = (c: Context, f: (by: string) => Err | object, code: 200 | 201 = 200) => { const a = agentOf(c); return isDirector(a) ? answer(c, f(a.name), code) : problem(c, 403, "Forbidden", "root only"); };
  api.post("/projects/:ref/folders", async (c) => { const b = await body(c); return root(c, () => ops.folder(goalNum(c.req.param("ref")), b, b.remove === true)); });
  api.post("/projects/:ref/archive", async (c) => { const b = await body(c); return root(c, (by) => ops.archive(goalNum(c.req.param("ref")), b, by)); });
  api.post("/projects/:ref/epics", async (c) => { const b = await body(c); return root(c, (by) => ops.epic(goalNum(c.req.param("ref")), b, by), 201); });
  api.post("/goals/:ref/project", async (c) => { const b = await body(c); return root(c, (by) => ops.move(goalNum(c.req.param("ref")), b, by)); });
}
