// The Sidekick panel of one work G<n> (docs/plans/work-id-spec-2026-12-06.md 4; lead-layer spec 4): the head (title, description,
// status, agents with their copies, parent and tickets) and, per tab of the panel registry (kinds.ts PANEL_TABS), its count and its
// newest rows from the work_artifacts index. A tab with no rows is left out; a head tab always shows. The detail of a row comes from
// the module that owns it through its kind reader. The root triage list is the index rows with no goal; root binds one to a goal.
import { existsSync, realpathSync } from "node:fs";
import { extname } from "node:path";
import type { Hono } from "hono";
import { db } from "../../core/db";
import { problem, type Env } from "../../core/http";
import { ensureArtifactSchema, workEvent } from "../artifacts/bind";
import { kindById, pageOfShot, PANEL_TABS, readRow, registerKindReader, type ArtifactRow, type PanelTab } from "../artifacts/kinds";
import { goalById, linksOf, rootDone, rootDrop, rootReopen } from "../ownerAsks";
import { agentsOf, jobsOfGoal, queueLimit, ticketsOf, type PanelAgent, type PastJob, type TicketLine } from "../ownerContext";
import { spawnReading, type SpawnReading } from "../leads";
export type { PanelAgent };
import { body } from "../routes";
import { emitWorks } from "./events";
import { latestVersion } from "./pictures";
import { reviewDetail } from "./reviews";
import { Refused, setStatus, workHead } from "./status";

export const PAGE = 50;
export interface GoalHead { id: number; title: string; description: string | null; status: string; created_at: number; updated_at: number;
  agents: PanelAgent[]; parent: { id: number; title: string; status: string } | null; tickets: TicketLine[];
  /** a tracked work W<n> this goal is the id of (one id, spec 2.2): its own views join the panel */ tracked: number | null }
export interface PanelTabOut { id: PanelTab; label: string; head: boolean; /** index rows on the tab; null on a head tab */ count: number | null; rows: ArtifactRow[]; next_cursor: string | null }
export interface GoalPanel { head: GoalHead; tabs: PanelTabOut[]; jobs: PastJob[] }

type Db = { id: number; kind: string; key: string; agent: string | null; job_id: number | null; step_n: number | null; how: string; at: number; data_json: string };
const rowOf = (r: Db): ArtifactRow => ({ id: r.id, kind: r.kind, key: r.key, agent: r.agent, job: r.job_id, step: r.step_n, how: r.how, at: r.at, data: (() => { try { return JSON.parse(r.data_json) as Record<string, unknown>; } catch { return {}; } })() });
const titleOf = (id: number): string => { const g = goalById(id); return g ? g.title?.trim() || g.text.split("\n")[0]!.slice(0, 120) : `G${id}`; };

/** The count of index rows per tab of goal `goal` (one GROUP BY; equals SELECT count(*) ... WHERE goal_id = ? AND tab = ?). */
export function tabCounts(goal: number): Record<string, number> {
  ensureArtifactSchema();
  return Object.fromEntries((db().query("SELECT tab, count(*) AS n FROM work_artifacts WHERE goal_id = ? GROUP BY tab").all(goal) as { tab: string | null; n: number }[]).map((r) => [r.tab ?? "", r.n]));
}
/** One page of a tab, newest first. The cursor is "<at>:<id>" of the last row seen. */
export function tabPage(goal: number, tab: string, cursor: string | null = null, limit = PAGE): { rows: ArtifactRow[]; next_cursor: string | null } {
  ensureArtifactSchema();
  const m = /^(\d+):(\d+)$/.exec(cursor ?? ""), after = m ? [Number(m[1]), Number(m[1]), Number(m[2])] : [];
  const rs = db().query(`SELECT id, kind, key, agent, job_id, step_n, how, at, data_json FROM work_artifacts WHERE goal_id = ? AND tab = ?
    ${m ? "AND (at < ? OR (at = ? AND id < ?))" : ""} ORDER BY at DESC, id DESC LIMIT ?`).all(goal, tab, ...after, limit + 1) as Db[];
  const page = rs.slice(0, limit);
  return { rows: page.map((r) => readRow(rowOf(r), goal)), next_cursor: rs.length > limit ? `${page.at(-1)!.at}:${page.at(-1)!.id}` : null };
}


export function goalHead(id: number, now?: SpawnReading): GoalHead | null {
  const g = goalById(id); if (!g) return null;
  const p = g.parent_id != null ? goalById(g.parent_id) : null;
  const tracked = (() => { try { return (db().query("SELECT id FROM works WHERE kind = 'tracked' AND goal_id = ? AND merged_into IS NULL ORDER BY id LIMIT 1").get(id) as { id: number } | null)?.id ?? null; } catch { return null; } })();
  return { id, title: titleOf(id), description: g.description ?? null, status: g.status, created_at: g.created_at, updated_at: g.updated_at, agents: agentsOf(id),
    parent: p ? { id: p.id, title: titleOf(p.id), status: p.status } : null, tickets: ticketsOf(id, (p) => queueLimit(p, now)), tracked };
}

/** The whole panel of goal `id`: its head, the jobs for Status, and each tab that shows with its first page. */
export function goalPanel(id: number, now?: SpawnReading): GoalPanel | null {
  const head = goalHead(id, now); if (!head) return null;
  const counts = tabCounts(id), jobs = jobsOfGoal(id);
  const tabs = PANEL_TABS.flatMap((t): PanelTabOut[] => {
    const head = "head" in t && t.head === true;
    if (head) return [{ id: t.id, label: t.label, head, count: null, rows: [], next_cursor: null }];
    const n = counts[t.id] ?? 0; if (!n) return [];
    return [{ id: t.id, label: t.label, head, count: n, ...tabPage(id, t.id) }];
  });
  return { head, tabs, jobs };
}

/** Root's triage list (spec 4.4): index rows born with no goal, newest first. */
export function unboundRows(limit = 100): ArtifactRow[] {
  ensureArtifactSchema();
  return (db().query("SELECT id, kind, key, agent, job_id, step_n, how, at, data_json FROM work_artifacts WHERE goal_id IS NULL ORDER BY at DESC, id DESC LIMIT ?").all(limit) as Db[]).map(rowOf);
}
/** Root binds one unbound row to goal `goal`: the row moves (a row the goal has already goes away). The tab reads again. */
export function bindRow(rowId: number, goal: number, now = Date.now()): { error: string; status: 404 | 409 } | { goal: number; kind: string; tab: string } {
  ensureArtifactSchema();
  const r = db().query("SELECT kind, key, agent_id, job_id, tab FROM work_artifacts WHERE id = ?").get(rowId) as { kind: string; key: string; agent_id: string | null; job_id: number | null; tab: string | null } | null;
  if (!r) return { error: `no artifact ${rowId}`, status: 404 };
  if (!goalById(goal)) return { error: `no goal G${goal}`, status: 404 };
  const was = db().query("SELECT goal_id FROM work_artifacts WHERE id = ?").get(rowId) as { goal_id: number | null };
  if (was.goal_id != null) return { error: `artifact ${rowId} is bound to G${was.goal_id}`, status: 409 };
  if (db().query("SELECT 1 FROM work_artifacts WHERE goal_id = ? AND kind = ? AND key = ?").get(goal, r.kind, r.key)) db().run("DELETE FROM work_artifacts WHERE id = ?", [rowId]);
  else db().run("UPDATE work_artifacts SET goal_id = ?, how = 'root' WHERE id = ?", [goal, rowId]);
  const tab = r.tab ?? kindById(r.kind)?.tab ?? r.kind;
  workEvent(goal, "artifact", { agentId: r.agent_id, jobId: r.job_id }, { kind: r.kind, by: "root" }, now);
  emitWorks({ type: "work-artifact", goal, kind: r.kind, tab });
  return { goal, kind: r.kind, tab };
}

// ---------- kind readers: what a row shows beside its key ----------
const PICTURE = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const fileUrl = (goal: number, row: ArtifactRow) => `/api/v1/agentnet-panel/works/G${goal}/artifact/${row.id}`;
const pictureOf = (row: ArtifactRow): string | null => { if (!PICTURE.has(extname(row.key).toLowerCase())) return null; try { return existsSync(row.key) ? realpathSync(row.key) : null; } catch { return null; } };
/** The page of a shot row: the one stored at birth, else the one its file name gives (a row born before pages). */
const pageOfRow = (key: string, data: Record<string, unknown>): string => pageOfShot({ page: data.page }, key);
/** The version of each shot of a goal per page: 1, 2, 3 by time (ties by id). Kept per goal until the rows change. */
const versions = new Map<number, { sig: string; of: Map<number, number> }>();
function shotVersions(goal: number): Map<number, number> {
  const sig = db().query("SELECT count(*) || ':' || coalesce(max(id), 0) AS s FROM work_artifacts WHERE goal_id = ? AND kind = 'shot'").get(goal) as { s: string };
  const hit = versions.get(goal); if (hit?.sig === sig.s) return hit.of;
  const next = new Map<string, number>(), of = new Map<number, number>();
  for (const r of db().query("SELECT id, key, data_json FROM work_artifacts WHERE goal_id = ? AND kind = 'shot' ORDER BY at, id").all(goal) as { id: number; key: string; data_json: string }[]) {
    let d: Record<string, unknown> = {}; try { d = JSON.parse(r.data_json); } catch { /* no data */ }
    const page = pageOfRow(r.key, d), v = (next.get(page) ?? 0) + 1; next.set(page, v); of.set(r.id, v);
  }
  versions.set(goal, { sig: sig.s, of }); return of;
}
// a shot whose file is gone keeps its page and version, with url null: the tab draws it as a missing file
registerKindReader("shot", (row, goal) => ({ url: pictureOf(row) ? fileUrl(goal, row) : null, page: pageOfRow(row.key, row.data), version: shotVersions(goal).get(row.id) ?? 1 }));
registerKindReader("design", (row, goal) => {
  const m = /^picture:(\d+)$/.exec(row.key);
  if (!m) return pictureOf(row) ? { url: fileUrl(goal, row) } : null;
  const p = db().query("SELECT work_id, name FROM work_pictures WHERE id = ?").get(Number(m[1])) as { work_id: number; name: string } | null;
  const v = p && latestVersion(Number(m[1])); // the image route needs a version
  return p && v ? { url: `/api/v1/agentnet-panel/works/${p.work_id}/pictures/${m[1]}/image?version=${v.id}`, name: p.name, work: p.work_id } : null;
});
registerKindReader("object", (row) => { const m = /^objects:W(\d+):(\d+)$/.exec(row.key); return m ? { work: Number(m[1]), picture: Number(m[2]) } : null; });
const workOfKey = (key: string) => { const m = /^(?:draft|review):W(\d+)$/.exec(key); return m ? Number(m[1]) : null; };
registerKindReader("draft", (row) => { const w = workOfKey(row.key), h = w != null ? workHead(w) : null; return h ? { work: h.id, title: h.title, kind: h.kind, status: h.status } : null; });
registerKindReader("review", (row) => {
  const w = workOfKey(row.key), r = w != null ? reviewDetail(w) : null; if (!r) return null;
  const items = r.draft.items.map((f) => ({ id: String(f.id), kind: String(f.kind ?? ""), text: String(f.text ?? ""), file: typeof f.file === "string" ? f.file : null, line: typeof f.line === "number" ? f.line : null,
    comment: typeof f.asked === "string" ? f.asked : null }));
  return { work: w, title: r.draft.title, pr: r.card.pr || null, status: r.draft.status, verdict: r.state.verdict, decision: r.state.decision, findings: items.length, comments: items.filter((f) => f.comment).length, items };
});

/** A work's page address from a report or a chat ("/agentnet-panel/works/G535", ".../W2"): the app's assets are relative, so the page
 *  cannot start at that path. It moves to the Works page with the panel open on that work; the app resolves W<n> to its goal through
 *  the authed route above. No database read here: the page route has no credential. */
export function workPageRoute(app: Hono<Env>) {
  app.get("/agentnet-panel/works/:ref{[GgWw][0-9]+}", (c) => c.redirect(`../../#/works?work=${c.req.param("ref").toLowerCase()}`, 302));
}

const STATE_OPS = {
  done: { goal: (id: number) => rootDone(id, "closed in Sidekick", Date.now(), "owner"), work: "done" },
  drop: { goal: (id: number) => rootDrop(id, "dropped by the owner in Sidekick"), work: "closed" },
  reopen: { goal: (id: number) => rootReopen(id, "owner", "reopened in Sidekick"), work: "open" },
} as const;

export function goalPanelRoutes(api: Hono<Env>) {
  const P = "/agentnet-panel/works";
  const goalOf = (ref: string) => Number(ref.slice(1));
  api.get(`${P}/:ref{[Gg][0-9]+}`, async (c) => { const now = await spawnReading(), v = goalPanel(goalOf(c.req.param("ref")), now); return v ? c.json(v) : problem(c, 404, "Not Found", "no such goal"); });
  api.get(`${P}/:ref{[Gg][0-9]+}/tab/:tab{[a-z]+}`, (c) => {
    const id = goalOf(c.req.param("ref")), tab = c.req.param("tab");
    if (!goalById(id)) return problem(c, 404, "Not Found", "no such goal");
    if (!PANEL_TABS.some((t) => t.id === tab && !("head" in t))) return problem(c, 404, "Not Found", `no index tab "${tab}"`);
    return c.json({ id: tab, count: tabCounts(id)[tab] ?? 0, ...tabPage(id, tab, c.req.query("cursor") ?? null) });
  });
  // a picture row's file: only a picture the index holds on this goal
  api.get(`${P}/:ref{[Gg][0-9]+}/artifact/:id{[0-9]+}`, (c) => {
    const r = db().query("SELECT id, kind, key, agent, job_id, step_n, how, at, data_json FROM work_artifacts WHERE id = ? AND goal_id = ?").get(Number(c.req.param("id")), goalOf(c.req.param("ref"))) as Db | null;
    const p = r ? pictureOf(rowOf(r)) : null;
    return p ? new Response(Bun.file(p)) : problem(c, 404, "Not Found", "no such picture");
  });
  // the owner closes and reopens a work by hand: the same functions as `agentnet goal done|drop|reopen`
  api.post(`${P}/:ref{[Gg][0-9]+}/state`, async (c) => {
    const id = goalOf(c.req.param("ref")), op = String((await body(c)).op ?? "") as keyof typeof STATE_OPS;
    if (!Object.hasOwn(STATE_OPS, op)) return problem(c, 400, "Bad Request", "op: done, drop or reopen");
    const out = STATE_OPS[op].goal(id);
    if ("error" in out) return problem(c, out.status, out.status === 404 ? "Not Found" : "Conflict", out.error);
    // a tracked work of this goal shows the same state
    for (const w of db().query("SELECT id FROM works WHERE goal_id = ?").all(id) as { id: number }[]) {
      try { setStatus(w.id, STATE_OPS[op].work, "owner", `goal ${op}`); } catch (e) { if (!(e instanceof Refused)) throw e; } // already there
    }
    return c.json({ goal: out.id, status: out.status });
  });
  api.get(`${P}/unbound`, (c) => c.json({ rows: unboundRows() }));
  api.post(`${P}/unbound/:id{[0-9]+}/bind`, async (c) => {
    const b = await body(c), g = /^[Gg]?(\d+)$/.exec(String(b.goal ?? "").trim());
    if (!g) return problem(c, 400, "Bad Request", "goal: G<n>");
    const out = bindRow(Number(c.req.param("id")), Number(g[1]));
    return "error" in out ? problem(c, out.status, out.status === 404 ? "Not Found" : "Conflict", out.error) : c.json(out);
  });
}
