// One id migration (docs/plans/work-id-spec-2026-12-06.md 2.2): every tracked work W<n> and every draft maps onto a goal G<n>
// (works.goal_id), and every work_jobs row is in owner_links on its work's goal. scripts/one-id-migrate.ts runs it (dry run first).
// It never writes owner_goals.updated_at of a goal that exists: links go in with plain inserts, not link(), which moves a goal's
// status and stamp. A second run changes nothing.
import { db } from "../../core/db";
import { bindArtifact, ensureArtifactSchema, rebindJob, workEvent } from "../artifacts/bind";
import { jobsOf } from "../jobs";
import { ensureSchema as ensureGoals } from "../ownerAsks";
import { get } from "../store";
import { ensureSchema } from "./store";
import { WORK_JOBS_DDL } from "./workJobs";

export interface OneIdCounts { goals: number; tracked: number; trackedNoGoal: number; drafts: number; draftsNoGoal: number; workJobs: number; workJobsNotLinked: number; index: number }
export interface OneIdOut { goalsMade: number; linksAdded: number; worksBound: number; draftsBound: number; indexRows: number }

const ready = () => { ensureSchema(); ensureGoals(); ensureArtifactSchema(); db().run(WORK_JOBS_DDL); };
const n = (sql: string) => (db().query(sql).get() as { n: number }).n;
export function oneIdCounts(): OneIdCounts {
  ready();
  return {
    goals: n("SELECT count(*) AS n FROM owner_goals"),
    tracked: n("SELECT count(*) AS n FROM works WHERE kind = 'tracked' AND merged_into IS NULL"),
    trackedNoGoal: n("SELECT count(*) AS n FROM works WHERE kind = 'tracked' AND merged_into IS NULL AND goal_id IS NULL"),
    drafts: n("SELECT count(*) AS n FROM works WHERE kind != 'tracked'"),
    draftsNoGoal: n("SELECT count(*) AS n FROM works WHERE kind != 'tracked' AND goal_id IS NULL"),
    workJobs: n("SELECT count(*) AS n FROM work_jobs"),
    workJobsNotLinked: n(`SELECT count(*) AS n FROM work_jobs wj JOIN works w ON w.id = wj.work_id
      WHERE NOT EXISTS (SELECT 1 FROM owner_links l WHERE l.agent_id = wj.agent_id AND l.job_id = wj.job_id AND l.goal_id = w.goal_id)`),
    index: n("SELECT count(*) AS n FROM work_artifacts"),
  };
}

interface WorkRow { id: number; kind: string; title: string; status: string; parent: number | null; goal_id: number | null; created_at: number }
interface WjRow { agent_id: string; agent: string; job_id: number; how: string; at: number }

/** A new root goal for a tracked work with no goal or several: the work's title, its end state carried over. */
function goalForWork(w: WorkRow, now: number): number {
  const status = w.status === "done" ? "done" : w.status === "closed" ? "dropped" : "open";
  const id = Number(db().run(`INSERT INTO owner_goals (source, msg_id, text, status, created_at, updated_at, level_at, unlinked_pinged, desc_due, title, title_by, done_at, drop_reason)
    VALUES ('root', ?, ?, ?, ?, ?, ?, 1, 1, ?, 'root', ?, ?)`,
    [`oneid-W${w.id}`, `Tracked work W${w.id}: ${w.title}`, status, now, now, now, w.title.slice(0, 120), status === "done" ? now : null, status === "dropped" ? "tracked work closed" : null]).lastInsertRowid);
  workEvent(id, "created", {}, { source: "root", work: w.id }, now);
  return id;
}

/** Bind one work's pictures and object mappings into the index on its goal (spec 2.2 step 2; graphs have no kind yet). */
function bindDesigns(work: number, goal: number, now: number): number {
  let added = 0;
  const q = <T>(sql: string): T[] => { try { return db().query(sql).all(work) as T[]; } catch { return []; } }; // a table its module never made
  for (const p of q<{ id: number; name: string }>("SELECT id, name FROM work_pictures WHERE work_id = ?"))
    added += bindArtifact("design", { key: `picture:${p.id}`, name: p.name }, { goal }, "migrate", now).added.length;
  for (const o of q<{ picture_id: number }>("SELECT DISTINCT picture_id FROM work_objects WHERE work_id = ?"))
    added += bindArtifact("object", { key: `objects:W${work}:${o.picture_id}`, frame: o.picture_id }, { goal }, "migrate", now).added.length;
  return added;
}

/** The job of the draft's opener that was open when the draft was made, with its first goal. */
function openerJob(work: number, at: number): { agentId: string; jobId: number; goal: number } | null {
  const d = (() => { try { return db().query("SELECT agent_id FROM work_drafts WHERE work_id = ?").get(work) as { agent_id: string } | null; } catch { return null; } })();
  const s = d ? get(d.agent_id) : null;
  const j = s ? jobsOf(s).filter((x) => x.openedAt <= at && (x.closedAt == null || x.closedAt >= at)).at(-1) : undefined;
  const l = j ? db().query("SELECT goal_id FROM owner_links WHERE agent_id = ? AND job_id = ? ORDER BY at LIMIT 1").get(d!.agent_id, j.id) as { goal_id: number } | null : null;
  return l ? { agentId: d!.agent_id, jobId: j!.id, goal: l.goal_id } : null;
}

export function migrateOneId(now = Date.now()): OneIdOut {
  ready();
  const out: OneIdOut = { goalsMade: 0, linksAdded: 0, worksBound: 0, draftsBound: 0, indexRows: 0 };
  // 1. tracked works: the one goal of their joined jobs, else a new root goal; then their work_jobs rows into owner_links
  for (const w of db().query("SELECT * FROM works WHERE kind = 'tracked' AND merged_into IS NULL ORDER BY id").all() as WorkRow[]) {
    let goal = w.goal_id;
    if (goal == null) {
      const gs = (db().query(`SELECT DISTINCT coalesce(g.dup_of, g.id) AS id FROM work_jobs wj JOIN owner_links l ON l.agent_id = wj.agent_id AND l.job_id = wj.job_id
        JOIN owner_goals g ON g.id = l.goal_id WHERE wj.work_id = ? AND g.status != 'dropped'`).all(w.id) as { id: number }[]).map((r) => r.id);
      if (gs.length === 1) goal = gs[0]!; else { goal = goalForWork(w, now); out.goalsMade++; }
      db().run("UPDATE works SET goal_id = ? WHERE id = ?", [goal, w.id]); out.worksBound++;
      out.indexRows += bindDesigns(w.id, goal, now);
    }
    for (const j of db().query("SELECT agent_id, agent, job_id, how, at FROM work_jobs WHERE work_id = ?").all(w.id) as WjRow[]) {
      if (!db().run("INSERT OR IGNORE INTO owner_links (goal_id, agent_id, agent, job_id, how, at) VALUES (?, ?, ?, ?, ?, ?)", [goal, j.agent_id, j.agent, j.job_id, j.how, j.at]).changes) continue;
      out.linksAdded++;
      workEvent(goal, "job_linked", { agentId: j.agent_id, jobId: j.job_id }, { how: j.how, from: `W${w.id}` }, now);
      out.indexRows += rebindJob(j.agent_id, j.job_id, goal, now);
    }
  }
  // 2. drafts and reviews: the parent's goal, else the goal of the opener's job at the time; else they stay null (root triage)
  for (const w of db().query("SELECT * FROM works WHERE kind != 'tracked' AND goal_id IS NULL ORDER BY id").all() as WorkRow[]) {
    const parent = w.parent != null ? (db().query("SELECT goal_id FROM works WHERE id = ?").get(w.parent) as { goal_id: number | null } | null)?.goal_id ?? null : null;
    const opener = parent == null ? openerJob(w.id, w.created_at) : null, goal = parent ?? opener?.goal ?? null;
    if (goal == null) continue;
    db().run("UPDATE works SET goal_id = ? WHERE id = ?", [goal, w.id]); out.draftsBound++;
    const d = (() => { try { return db().query("SELECT meta_json FROM work_drafts WHERE work_id = ?").get(w.id) as { meta_json: string } | null; } catch { return null; } })();
    const pr = w.kind === "review" ? (JSON.parse(d?.meta_json ?? "{}") as { pr?: string }).pr ?? null : null;
    const raw = w.kind === "review" ? { work: w.id, pr } : { work: w.id, kind: w.kind, title: w.title };
    out.indexRows += bindArtifact(w.kind === "review" ? "review" : "draft", raw, opener ? { agentId: opener.agentId, jobId: opener.jobId } : { goal }, "migrate", now).added.length;
  }
  return out;
}
