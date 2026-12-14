// Sidekick routes (docs/plans/sidekick-plan.md 1.4). Panel routes live under /agentnet-panel/ so mount.ts treats writes as panel
// writes; agent routes under /agentnet/.
import { existsSync, readFileSync } from "node:fs";
import type { Context, Hono } from "hono";
import { db } from "../../core/db";
import { IMAGE_TYPES, sniff } from "../imageType";
import { bearer, problem, type Env } from "../../core/http";
import { activeStep, openJob, type Job } from "../jobs";
import { usageToday } from "../lightModel";
import { agentByToken, body, byName } from "../routes";
import { SOURCES, sourcesFor } from "../sources/index";
import { get } from "../store";
import { answerSuggestion } from "./anchors";
import type { Source } from "../sources/types";
import type { Footer, ItemView, ItemsAnswer, ProjectSource, RefAnswer, RefMake, SectionInfo, StepLine, WorkSuggestEvent } from "./api";
import { graphRoutes } from "./graph";
import { objectsRoutes } from "./objects";
import type { Item, Selector, Status, WorkState } from "./model";
import { picturesRoutes } from "./picturesRoutes";
import { draftRoutes } from "./drafts";
import { goalPanelRoutes } from "./goalPanel";
import { projectPanelRoutes } from "./projectPanel";
import { reviewRoutes } from "./reviews";
import { Refused, setStatus, workHead } from "./status";
import { refKinds } from "./refs";
import { ensureWorksSchema } from "./schema";
import { chatsOf, currentItems, listWorks, makeRef, mayReadRef, mergeWork, openSuggestions, patchWork, refById, splitWork, workById, workFolder, workView, type StoredRef } from "./store";
import { startWorksTick } from "./tick";
import { citedWork, joinJob, workStatus } from "./workJobs";
import { canAssign } from "../roles";

/** A reference as the page gets it: without the crop's file path (the page reads the crop from GET refs/{id}/crop). */
const pageRef = ({ cropPath: _file, ...r }: StoredRef) => r;
const notFound = (c: Context) => problem(c, 404, "Not Found", "no such work");
const bad = (c: Context, why: string) => problem(c, 400, "Bad Request", why);
const STATES: WorkState[] = ["active", "paused", "done"];
const STATUS_OF: Record<WorkState, Status> = { active: "open", paused: "closed", done: "done" };

/** Now is the active step of the agent's open job, Next the first pending one. Read live: no model call. */
export function nowNext(job: Job | null, agent: string): { now: StepLine | null; next: StepLine | null } {
  if (!job) return { now: null, next: null };
  const line = (s: { text: string; n: number } | null | undefined): StepLine | null => (s ? { text: s.text, agent, job: job.id, n: s.n } : null);
  return { now: line(activeStep(job)), next: line(job.steps.find((s) => s.status === "pending")) };
}

const HM = (t: number) => new Date(t).toTimeString().slice(0, 5);
/** Today's tokens of every Sidekick model call; the note is a failed read, else the first source note for the work. */
export function footer(workId?: number, sources: Source[] = []): Footer {
  const u = usageToday("works-");
  let note = u.lastFailAt ? `Last read failed ${HM(u.lastFailAt)}, retry at the next tick` : null;
  if (!note && workId !== undefined) for (const s of sources) { try { note = s.note?.(workId) ?? null; } catch { note = null; } if (note) break; }
  return { todayTokens: u.tokens, calls: u.calls, note, cap: null };
}
const itemView = (i: Item): ItemView => ({ id: i.id, kind: i.kind, text: i.text, state: i.state, by: i.by, at: i.at, replaces: i.replaces, data: i.data, ref: { id: i.ref.id, kind: i.ref.kind, source: i.ref.source, label: i.ref.label, target: i.ref.target } });
const suggestEvent = (s: { id: number; agent: string; item: string; label: string; title: string | null; state: "open" | "yes" | "no" }): WorkSuggestEvent => ({ type: "work-suggest", id: s.id, agent: s.agent, item: s.item, label: s.label, title: s.title, state: s.state });

export function worksRoutes(api: Hono<Env>) {
  ensureWorksSchema();
  startWorksTick();
  const P = "/agentnet-panel";

  // `works`: the tracked works as the Works page lists them; `heads`: the head of every work of every kind (drafts too), the one
  // store the page's chips, header and Sidekick panel read (docs/plans/sidekick-architecture.md 5)
  api.get(`${P}/works`, (c) => c.json({ works: listWorks("tracked").map((w) => workView(w, sourcesFor(workFolder(w.id)))), heads: listWorks().map((w) => workHead(w.id)).filter((h) => h !== null), suggestions: openSuggestions().map(suggestEvent) }));
  api.get(`${P}/works/usage`, (c) => c.json(footer()));
  api.post(`${P}/works/suggestions/:id{[0-9]+}/:op{yes|no|undo}`, (c) => {
    const op = c.req.param("op") as "yes" | "no" | "undo";
    const id = Number(c.req.param("id"));
    const s = db().query("SELECT agent FROM work_suggestions WHERE id = ?").get(id) as { agent: string } | null;
    if (!s) return problem(c, 404, "Not Found", "no such suggestion");
    const a = answerSuggestion(id, op, SOURCES, byName(s.agent)?.id);
    return a ? c.json(a) : problem(c, 404, "Not Found", "no such suggestion");
  });
  // one id (work-id spec 2.1, 2.2): W<n> of a tracked work bound to a goal redirects to G<n>; any other work to its own panel
  api.get(`${P}/works/:ref{[Ww][0-9]+}`, (c) => {
    const id = Number(c.req.param("ref").slice(1)), w = db().query("SELECT kind, goal_id FROM works WHERE id = ?").get(id) as { kind: string; goal_id: number | null } | null;
    if (!w) return notFound(c);
    return c.redirect(`${c.req.path.slice(0, c.req.path.lastIndexOf("/"))}/${w.kind === "tracked" && w.goal_id != null ? `G${w.goal_id}` : id}`, 308);
  });
  goalPanelRoutes(api); // one panel per work G<n> (goalPanel.ts)
  projectPanelRoutes(api); // projects in the goal tree: new, folders, archive, epics, move (projectPanel.ts)
  api.get(`${P}/works/:id{[0-9]+}`, (c) => { const w = workById(Number(c.req.param("id"))); return w ? c.json({ work: workView(w, sourcesFor(workFolder(w.id))) }) : notFound(c); });
  api.patch(`${P}/works/:id{[0-9]+}`, async (c) => {
    const b = await body(c);
    if (b.title !== undefined && (typeof b.title !== "string" || !b.title.trim() || b.title.length > 200)) return bad(c, "title: 1 to 200 characters");
    if (b.pinned !== undefined && typeof b.pinned !== "boolean") return bad(c, "pinned: true or false");
    if (b.state !== undefined && !STATES.includes(b.state as WorkState)) return bad(c, "state: active, paused or done");
    const id = Number(c.req.param("id"));
    if (!workById(id)) return notFound(c);
    // Mark done, Pause, Reopen: the old state words name a status move, checked by the transition table
    if (b.state !== undefined && b.state !== workById(id)!.state) {
      try { setStatus(id, STATUS_OF[b.state as WorkState], "owner", `marked ${b.state}`); }
      catch (e) { if (e instanceof Refused) return problem(c, e.status, "Conflict", e.message, e.extra); throw e; }
    }
    const w = patchWork(id, { title: (b.title as string | undefined)?.trim(), pinned: b.pinned as boolean | undefined });
    return w ? c.json({ work: workView(w, sourcesFor(workFolder(w.id))) }) : notFound(c);
  });
  api.post(`${P}/works/:id{[0-9]+}/:op{merge|split}`, async (c) => {
    const id = Number(c.req.param("id")), b = await body(c);
    if (!workById(id)) return notFound(c);
    if (c.req.param("op") === "merge") {
      const into = Number(b.into);
      if (!mergeWork(id, into)) return bad(c, "into: another work's id");
      const w = workById(into)!; return c.json({ work: workView(w, sourcesFor(workFolder(w.id))) });
    }
    const items = Array.isArray(b.items) ? b.items.map(Number).filter(Number.isInteger) : [];
    const n = splitWork(id, items);
    return n ? c.json({ work: workView(n, sourcesFor(workFolder(n.id))) }) : bad(c, "items: the ids of lines to move");
  });
  api.get(`${P}/works/:id{[0-9]+}/items`, (c) => {
    const w = workById(Number(c.req.param("id")));
    if (!w) return notFound(c);
    const sources = sourcesFor(workFolder(w.id)), seen = new Set<string>(), kinds = sources.flatMap((s) => s.kinds);
    const tabOnly = new Set(kinds.filter((k) => k.section === false).map((k) => k.id));
    const sections: SectionInfo[] = kinds.filter((k) => !tabOnly.has(k.id) && !seen.has(k.id) && seen.add(k.id))
      .map((k) => ({ kind: k.id, label: k.label, order: k.order ?? 100, open: k.open ?? [] })).sort((a, b) => a.order - b.order);
    // Now and Next come from the jobs joined to the work (workJobs.ts), never from whichever chat is attached
    const { decisions, ...status } = workStatus(w.id);
    const drafts = (db().query("SELECT id FROM works WHERE parent = ? ORDER BY id").all(w.id) as { id: number }[]).map((r) => workHead(r.id, sources)!).filter(Boolean);
    const items = [...currentItems(w.id).filter((i) => !tabOnly.has(i.kind)).map(itemView), ...decisions];
    const answer: ItemsAnswer = { work: workView(w, sources), drafts, sections, items, now: status.now[0] ?? null, next: status.next[0] ?? null, footer: footer(w.id, sources), status };
    return c.json(answer);
  });

  // ---------- which sources are on for a project ----------
  api.get(`${P}/projects/sources`, (c) => {
    const project = c.req.query("project") ?? "", on = new Set(sourcesFor(project || null).map((s) => s.id));
    const rows = new Set((db().query("SELECT source FROM project_sources WHERE project = ?").all(project) as { source: string }[]).map((r) => r.source));
    const list: ProjectSource[] = SOURCES.map((s) => ({ project, source: s.id, on: on.has(s.id), byDetect: !rows.has(s.id) }));
    return c.json({ sources: list });
  });
  api.put(`${P}/projects/sources`, async (c) => {
    const b = await body(c);
    if (typeof b.project !== "string" || typeof b.source !== "string" || typeof b.on !== "boolean" || !SOURCES.some((s) => s.id === b.source)) return bad(c, "body: {project, source, on}");
    db().run("INSERT OR REPLACE INTO project_sources (project, source, enabled) VALUES (?, ?, ?)", [b.project, b.source, b.on ? 1 : 0]);
    return c.json({ ok: true });
  });

  // ---------- references (job 2 server side) ----------
  api.post(`${P}/refs`, async (c) => {
    const b = await body(c) as Partial<RefMake>;
    const kinds = refKinds(SOURCES);
    if (typeof b.kind !== "string" || !kinds.has(b.kind) || typeof b.source !== "string" || !b.target || typeof b.target !== "object") return bad(c, "body: {kind (a registered ref kind), source, target, selector?, label?}");
    const target = Object.fromEntries(Object.entries(b.target).map(([k, v]) => [k, String(v).slice(0, 300)]));
    if (b.workId !== undefined && !workById(Number(b.workId))) return notFound(c);
    const label = String(b.label ?? kinds.get(b.kind)!.fallbackLabel?.({ kind: b.kind, source: b.source, target, label: "" }) ?? b.kind).slice(0, 120);
    const draft = { kind: b.kind, source: b.source, target, selector: b.selector as Selector | undefined, version: b.version, label };
    // a picture kind keeps the crop it showed when the reference was made, so an old chip still shows the old pixels
    let cropPath: string | null = null;
    try { cropPath = (await kinds.get(b.kind)!.makeCrop?.(draft)) ?? null; } catch { cropPath = null; }
    const r = makeRef({ ...draft, workId: b.workId ?? null, cropPath }, "owner");
    return c.json({ ref: pageRef(r), label: r.label, tag: kinds.get(b.kind)!.tag ?? b.kind });
  });
  // a kind with resolve says how the thing looks now (an older version, removed); its crop goes out as a page address, never a file path
  api.get(`${P}/refs/:id{[A-Za-z0-9]{12}}`, async (c) => {
    const r = refById(c.req.param("id"));
    if (!r) return problem(c, 404, "Not Found", "no such reference");
    const kind = refKinds(SOURCES).get(r.kind);
    if (!kind?.resolve) return c.json({ ref: pageRef(r), label: r.label });
    let resolved: RefAnswer["resolved"];
    try { const { picture: _file, ...rest } = await kind.resolve(r); resolved = { ...rest, ...(r.cropPath ? { picture: `v1/panel/refs/${r.id}/crop` } : {}) }; }
    catch (e) { resolved = { available: false, reason: (e as Error).message }; }
    return c.json({ ref: pageRef(r), label: r.label, resolved });
  });
  api.get(`${P}/refs/:id{[A-Za-z0-9]{12}}/crop`, (c) => {
    const r = refById(c.req.param("id"));
    const bytes = r?.cropPath && existsSync(r.cropPath) ? readFileSync(r.cropPath) : null, type = bytes ? sniff(bytes) : null;
    if (!bytes || !type) return problem(c, 404, "Not Found", "this reference has no crop");
    // a reference never changes: its crop is the pixels it showed when it was made
    return c.body(bytes, 200, { "Content-Type": IMAGE_TYPES[type], "Cache-Control": "private, max-age=31536000, immutable" });
  });
  api.get("/agentnet/refs/:id{[A-Za-z0-9]{12}}", (c) => {
    const a = agentByToken(bearer(c) ?? "");
    if (!a) return problem(c, 401, "Unauthorized", "agentnet: unknown or revoked agent token");
    const r = refById(c.req.param("id"));
    if (!r) return problem(c, 404, "Not Found", "no such reference");
    if (!mayReadRef(r, a.id)) return problem(c, 403, "Forbidden", "this reference was not sent to you and your chat is not in its work");
    return c.json({ ref: r, label: r.label });
  });

  // a boss (or the director) puts a report's open job on a work: the same join a `work: <id>` on job_open makes
  api.post("/agentnet/works/:id{[0-9]+}/jobs", async (c) => {
    const a = agentByToken(bearer(c) ?? "");
    if (!a) return problem(c, 401, "Unauthorized", "agentnet: unknown or revoked agent token");
    const wid = Number(c.req.param("id")), b = await body(c), t = typeof b.agent === "string" ? byName(b.agent) : null;
    if (!t) return bad(c, "agent: the name of a live agent");
    if (!canAssign(a, t)) return problem(c, 403, "Forbidden", "only the agent's boss or the director puts its job on a work");
    if (citedWork("", wid) == null) return bad(c, "the work is not an open tracked work");
    const s = get(t.id), j = s ? openJob(s) : null;
    if (!s || !j) return bad(c, "the agent has no open job");
    const joined = joinJob(wid, t.id, t.name, j.id, "cited");
    return c.json({ work: wid, agent: t.name, job: j.id, joined });
  });

  draftRoutes(api);
  reviewRoutes(api);
  picturesRoutes(api);
  graphRoutes(api);
  objectsRoutes(api);
}
