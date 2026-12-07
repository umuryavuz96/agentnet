// Bind at birth (docs/plans/work-id-spec-2026-12-06.md 3.1, 3.3, 5.1): every channel ends in bindArtifact, which writes one
// work_artifacts row per goal of the agent's open job (owner_links), one work_events row, and one stream event. The detail stays
// in the table that owns it; `key` points at it.
import { db, schema } from "../../core/db";
import { emitWorks } from "../works/events";
import { jobsOf, openJob } from "../jobs";
import { get } from "../store";
import { ARTIFACT_KINDS, gitPass, kindById, kindByEvidence, type Git } from "./kinds";
import type { Evidence } from "../jobs";

export const ARTIFACT_DDL = [
  `CREATE TABLE IF NOT EXISTS work_artifacts (id INTEGER PRIMARY KEY AUTOINCREMENT, goal_id INTEGER, kind TEXT NOT NULL, key TEXT NOT NULL,
     agent_id TEXT, agent TEXT, job_id INTEGER, step_n INTEGER, how TEXT NOT NULL, data_json TEXT NOT NULL DEFAULT '{}', at INTEGER NOT NULL, tab TEXT)`,
  "CREATE UNIQUE INDEX IF NOT EXISTS work_artifacts_one ON work_artifacts (coalesce(goal_id, 0), kind, key)",
  "CREATE INDEX IF NOT EXISTS work_artifacts_goal ON work_artifacts (goal_id, kind, at)",
  `CREATE TABLE IF NOT EXISTS work_events (goal_id INTEGER NOT NULL, type TEXT NOT NULL, at INTEGER NOT NULL, agent_id TEXT, job_id INTEGER,
     data_json TEXT NOT NULL DEFAULT '{}')`,
  "CREATE INDEX IF NOT EXISTS work_events_goal ON work_events (goal_id, at)",
];
let ddl = false;
/** Registered on first use only (importing never adds tables: store.ts note). The `tab` column is the kind's tab, written at birth so the
 *  panel's counts are one GROUP BY; on start every row takes its kind's tab from the registry again (a kind that moved tab). */
export function ensureArtifactSchema() {
  if (ddl) return; ddl = true; schema(...ARTIFACT_DDL);
  try { db().run("ALTER TABLE work_artifacts ADD COLUMN tab TEXT"); } catch { /* fresh or already added */ }
  db().run("CREATE INDEX IF NOT EXISTS work_artifacts_tab ON work_artifacts (goal_id, tab, at)");
  for (const k of ARTIFACT_KINDS) db().run("UPDATE work_artifacts SET tab = ? WHERE kind = ? AND tab IS NOT ?", [k.tab, k.id, k.tab]);
}

export type WorkEventType = "created" | "job_linked" | "job_closed" | "owner_msg" | "reopened" | "repeat" | "done" | "dropped" | "merged" | "artifact";
/** One line of a work's history (spec 5.1), next to the code that changes the work. It also tells the open panel to read the work
 *  again (a joined agent, a closed job, a new status). An "artifact" line does not: its writer names the tab that changed. */
export function workEvent(goal: number, type: WorkEventType, who: { agentId?: string | null; jobId?: number | null } = {}, data: Record<string, unknown> = {}, at = Date.now()) {
  ensureArtifactSchema();
  db().run("INSERT INTO work_events (goal_id, type, at, agent_id, job_id, data_json) VALUES (?, ?, ?, ?, ?, ?)", [goal, type, at, who.agentId ?? null, who.jobId ?? null, JSON.stringify(data)]);
  if (type !== "artifact") emitWorks({ type: "work-artifact", goal, kind: type, tab: "work" });
}

/** Who made the artifact: an agent (its open job, else the job named) or an explicit goal (a cite; null = unbound, for root). */
export type BindFrom = { agentId: string; jobId?: number; step?: number } | { goal: number | null };
export interface BindOut { kind: string; key: string; goals: (number | null)[]; added: (number | null)[] }

/** The goals of an agent's job: its owner_links rows. */
function goalsOfJob(agentId: string, jobId: number): number[] {
  try { return (db().query("SELECT goal_id FROM owner_links WHERE agent_id = ? AND job_id = ? ORDER BY at").all(agentId, jobId) as { goal_id: number }[]).map((r) => r.goal_id); }
  catch { return []; } // owner_links not made yet: no goals
}

/** Bind one artifact to its works. Throws on an unknown kind or a raw value with no key. */
export function bindArtifact(kindId: string, raw: Record<string, unknown>, from: BindFrom, how: string, now = Date.now()): BindOut {
  ensureArtifactSchema();
  const kind = kindById(kindId); if (!kind) throw new Error(`unknown artifact kind "${kindId}"`);
  const key = kind.keyOf(raw); if (!key) throw new Error(`${kindId}: no key in the raw value`);
  let goals: (number | null)[], agentId: string | null = null, agent: string | null = null, jobId: number | null = null, step: number | null = null;
  if ("goal" in from) goals = [from.goal];
  else {
    agentId = from.agentId; const s = get(agentId); agent = s?.name ?? null;
    jobId = from.jobId ?? (s ? (openJob(s) ?? jobsOf(s).at(-1))?.id ?? null : null); step = from.step ?? null;
    const gs = jobId == null ? [] : goalsOfJob(agentId, jobId);
    goals = gs.length ? gs : [null];
  }
  const data = JSON.stringify(kind.dataOf(raw)), added: (number | null)[] = [];
  for (const g of goals) {
    const r = db().run("INSERT OR IGNORE INTO work_artifacts (goal_id, kind, key, agent_id, agent, job_id, step_n, how, data_json, at, tab) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [g, kind.id, key, agentId, agent, jobId, step, how, data, now, kind.tab]);
    if (!r.changes) {
      if (!kind.merge) continue; // the row keeps its data; a kind that merges (a file's edits) updates it and the tab reads again
      const was = db().query(`SELECT data_json FROM work_artifacts WHERE coalesce(goal_id, 0) = ? AND kind = ? AND key = ?`).get(g ?? 0, kind.id, key) as { data_json: string } | null;
      db().run("UPDATE work_artifacts SET data_json = ? WHERE coalesce(goal_id, 0) = ? AND kind = ? AND key = ?", [JSON.stringify(kind.merge(JSON.parse(was?.data_json ?? "{}"), JSON.parse(data))), g ?? 0, kind.id, key]);
      if (g != null) emitWorks({ type: "work-artifact", goal: g, kind: kind.id, tab: kind.tab });
      continue;
    }
    added.push(g);
    if (g != null) { workEvent(g, "artifact", { agentId, jobId }, { kind: kind.id }, now); emitWorks({ type: "work-artifact", goal: g, kind: kind.id, tab: kind.tab }); }
  }
  return { kind: kind.id, key, goals, added };
}

/** Spec 3.6: a job linked to a goal after its artifacts were born. Each artifact of the job gets a row on the goal (how = job), its
 *  unbound row (goal_id null) goes, and a draft or review of the job with no goal gets works.goal_id. Returns the rows added. */
export function rebindJob(agentId: string, jobId: number, goal: number, now = Date.now()): number {
  ensureArtifactSchema();
  type Row = { kind: string; key: string; agent: string | null; step_n: number | null; data_json: string; at: number };
  const rows = db().query("SELECT kind, key, agent, step_n, data_json, min(at) AS at FROM work_artifacts WHERE agent_id = ? AND job_id = ? GROUP BY kind, key").all(agentId, jobId) as Row[];
  let added = 0;
  for (const r of rows) {
    if (!db().run("INSERT OR IGNORE INTO work_artifacts (goal_id, kind, key, agent_id, agent, job_id, step_n, how, data_json, at, tab) VALUES (?, ?, ?, ?, ?, ?, ?, 'job', ?, ?, ?)",
      [goal, r.kind, r.key, agentId, r.agent, jobId, r.step_n, r.data_json, r.at, kindById(r.kind)?.tab ?? null]).changes) continue;
    added++;
    workEvent(goal, "artifact", { agentId, jobId }, { kind: r.kind, late: true }, now);
    emitWorks({ type: "work-artifact", goal, kind: r.kind, tab: kindById(r.kind)?.tab ?? r.kind });
    const w = /^(?:draft|review):W(\d+)$/.exec(r.key);
    if (w) try { db().run("UPDATE works SET goal_id = ? WHERE id = ? AND goal_id IS NULL", [goal, Number(w[1])]); } catch { /* no works table */ }
  }
  db().run("DELETE FROM work_artifacts WHERE agent_id = ? AND job_id = ? AND goal_id IS NULL", [agentId, jobId]);
  return added;
}

/** The kind a proof line binds as: none for a line that is no artifact, or one the check did not find. */
const boundKind = (e: Evidence) => { const kind = kindByEvidence(e.kind); return kind && (e.ok !== false || kind.keepsFailed) ? kind : null; };

/** What the binds of these proof lines would ask a process for, read off the service loop. step_done hands it to bindEvidence. */
export async function prepareEvidence(project: string | null, evidence: Evidence[], git: Git): Promise<Map<Evidence, Record<string, unknown>>> {
  const out = new Map<Evidence, Record<string, unknown>>();
  for (const e of evidence) {
    const add = await boundKind(e)?.prepare?.({ value: e.value, project }, git).catch(() => null); // a failure here: the bind asks itself
    if (add) out.set(e, add);
  }
  return out;
}

/** Channel A, step_done: each proof line whose kind the registry names binds on the job's goals; a path or commit that is not found
 *  binds nothing. A bind that fails never stops the step. */
export function bindEvidence(agentId: string, jobId: number, step: number, project: string | null, evidence: Evidence[], now = Date.now(), prepared?: Map<Evidence, Record<string, unknown>>): BindOut[] {
  const out: BindOut[] = [];
  evidence.forEach((e, i) => {
    const kind = boundKind(e); if (!kind) return;
    const raw = kind.proofRaw ? kind.proofRaw(e.value, { agentId, jobId, step, i, project }) : { value: e.value, path: e.value.split(/\s+/)[0], project, step };
    try { out.push(bindArtifact(kind.id, { ...raw, ...prepared?.get(e) }, { agentId, jobId, step }, "job", now)); } catch { /* no key: nothing to bind */ }
  });
  return out;
}

/** Channel B, POST /agentnet/artifacts: a plugin detector's post, checked by its kind (fromTool), bound on the agent's open job.
 *  Returns the bind, or why it was refused. */
export async function artifactPosted(agentId: string, post: Record<string, unknown>, now = Date.now()): Promise<BindOut | { refused: string }> {
  const kind = typeof post.kind === "string" ? kindById(post.kind) : null;
  if (!kind?.fromTool) return { refused: `agentnet: no detector posts for kind "${String(post.kind)}"` };
  let raw: Record<string, unknown> | null;
  try { const git = gitPass(); raw = await kind.fromTool(post, git); if (raw && kind.prepare) raw = { ...raw, ...(await kind.prepare(raw, git)) }; } catch { raw = null; }
  if (!raw) return { refused: `agentnet: ${kind.id} not found, not new, or in a temp folder` };
  try { return bindArtifact(kind.id, raw, { agentId }, "job", now); } catch (e) { return { refused: `agentnet: ${(e as Error).message}` }; }
}
