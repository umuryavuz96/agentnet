// What ties a job to a tracked work (docs/plans/sidekick-architecture.md 15.3), and the Status a work shows from its joined
// jobs (15.4, 15.5). A job joins by an explicit link only: cited (`work: <id>` or a brief line `Work: W<id>`), inherited
// (the boss's open job is on the work), or tracker (`work_draft track` joins the caller's open job). Never by matching words.
import type { Database } from "bun:sqlite";
import { db, schema } from "../../core/db";
import { logEvent } from "../../core/logger";
import { activeStep, jobsOf, openJob, type Job, type Step } from "../jobs";
import { goalById, goalOfWork, link, proofOf } from "../ownerAsks";
import { get, live, type Snapshot } from "../store";
import { notesOfJob } from "../trails";
import type { ItemView, StepLine, WorkStatusView } from "./api";
import { addWorksMigration } from "./schema";
import { ensureSchema } from "./store";

export const WORK_JOBS_DDL = "CREATE TABLE IF NOT EXISTS work_jobs (work_id INTEGER NOT NULL, agent_id TEXT NOT NULL, agent TEXT NOT NULL, job_id INTEGER NOT NULL, how TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (work_id, agent_id, job_id))";
/** Runs once, when work_jobs is made (docs/plans/sidekick-architecture.md 15.7): every extract line of a tracked work was read
 *  with the prompt that did not name the work, so all of them go; the read positions go too, so the next tick reads each chat
 *  again from when it joined the work (tick.ts). Drafts keep their lines. */
export function migrateWorkJobs(d: Database) {
  if (d.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'work_jobs'").get()) return;
  d.transaction(() => {
    const per = d.query("SELECT w.id, count(i.id) AS n FROM works w JOIN work_items i ON i.work_id = w.id AND i.by = 'extract' WHERE w.kind = 'tracked' GROUP BY w.id").all() as { id: number; n: number }[];
    for (const r of per) logEvent("info", "works: purged extract lines of a tracked work", { work: r.id, count: r.n });
    d.run("DELETE FROM work_items WHERE by = 'extract' AND work_id IN (SELECT id FROM works WHERE kind = 'tracked')");
    d.run("DELETE FROM work_cursors WHERE what IN (SELECT 'extract:' || id FROM works WHERE kind = 'tracked')");
    d.run(WORK_JOBS_DDL);
  })();
}
addWorksMigration((d) => { migrateWorkJobs(d); schema(WORK_JOBS_DDL); }); // schema(): a database swapped in later gets the table too

export type JoinHow = "cited" | "inherited" | "tracker";
export interface WorkJob { workId: number; agentId: string; agent: string; jobId: number; how: JoinHow; at: number }

/** A tracked work that is not done or closed, else null. */
const trackedOpen = (id: number): boolean => {
  ensureSchema();
  const r = db().query("SELECT kind, status FROM works WHERE id = ? AND merged_into IS NULL").get(id) as { kind: string; status: string } | null;
  return !!r && r.kind === "tracked" && r.status !== "done" && r.status !== "closed";
};
/** The work a new job names: `work` given on the call, a brief line `Work: W42`, or a brief line `Work: G42` (the open tracked work
 *  bound to goal G42, newest first). Only a tracked work that is not done. */
export function citedWork(brief: string, explicit: unknown): number | null {
  const n = Number(explicit) || Number(/^\s*work:\s*W?(\d+)\b/im.exec(brief)?.[1] ?? NaN);
  if (Number.isInteger(n) && n > 0) return trackedOpen(n) ? n : null;
  const g = Number(/^\s*work:\s*G(\d+)\b/im.exec(brief)?.[1] ?? NaN);
  if (!Number.isInteger(g) || g <= 0) return null;
  ensureSchema();
  const r = db().query("SELECT id FROM works WHERE goal_id = ? AND kind = 'tracked' AND merged_into IS NULL AND status NOT IN ('done', 'closed') ORDER BY id DESC LIMIT 1").get(g) as { id: number } | null;
  return r?.id ?? null;
}
/** Records that this job works on the work, and links it to the work's goal (one id, work-id spec 2.2: every work_jobs row is in
 *  owner_links). False when the job already works on the work. */
export function joinJob(workId: number, agentId: string, agent: string, jobId: number, how: JoinHow, now = Date.now()): boolean {
  ensureSchema();
  const joined = db().run("INSERT OR IGNORE INTO work_jobs (work_id, agent_id, agent, job_id, how, at) VALUES (?, ?, ?, ?, ?, ?)", [workId, agentId, agent, jobId, how, now]).changes > 0;
  const g = goalOfWork(workId); if (g && goalById(g)) link(g, agentId, agent, jobId, how, now);
  return joined;
}
interface Row { work_id: number; agent_id: string; agent: string; job_id: number; how: JoinHow; at: number }
const rowOf = (r: Row): WorkJob => ({ workId: r.work_id, agentId: r.agent_id, agent: r.agent, jobId: r.job_id, how: r.how, at: r.at });
export const jobsOfWork = (workId: number): WorkJob[] => { ensureSchema(); return (db().query("SELECT * FROM work_jobs WHERE work_id = ? ORDER BY at, rowid").all(workId) as Row[]).map(rowOf); };
export const worksOfJob = (agentId: string, jobId: number): number[] => { ensureSchema(); return (db().query("SELECT work_id FROM work_jobs WHERE agent_id = ? AND job_id = ?").all(agentId, jobId) as { work_id: number }[]).map((r) => r.work_id); };

/** startJob hook: joins the job just opened, cited first, else inherited from the boss's open job. Returns a warning line or null. */
export function joinOpenedJob(agentId: string, brief: string, explicit: unknown, by: string, now = Date.now(), jobId?: number): string | null {
  const s = get(agentId), job = s ? jobsOf(s).find((j) => j.id === jobId) ?? jobsOf(s).at(-1) : undefined;
  if (!s || !job) return null;
  const cited = citedWork(brief, explicit);
  if (cited) { joinJob(cited, agentId, s.name, job.id, "cited", now); return `joined work W${cited}`; }
  if (explicit != null && explicit !== "") return `work ${String(explicit)} is not an open tracked work: the job joins none`;
  // the director's job never passes its works on: it spawns for everything (roles.ts `director` row property)
  const boss = live().find((x) => x.name === by && !x.director), bj = boss ? openJob(boss) : null;
  const ws = boss && bj ? worksOfJob(boss.id, bj.id) : [];
  for (const w of ws) joinJob(w, agentId, s.name, job.id, "inherited", now);
  return ws.length ? `joined work ${ws.map((w) => "W" + w).join(", ")} (inherited from ${by})` : null;
}
/** The tracked work, not done or closed, that the agent's open job already works on (the first joined), else null: a job tracks one open work at a time. */
export function trackedOfJob(agentId: string): number | null {
  ensureSchema();
  const s = get(agentId), j = s ? openJob(s) : null;
  if (!j) return null;
  return (db().query("SELECT w.id FROM work_jobs j JOIN works w ON w.id = j.work_id WHERE j.agent_id = ? AND j.job_id = ? AND w.kind = 'tracked' AND w.merged_into IS NULL AND w.status NOT IN ('done', 'closed') ORDER BY j.at, j.rowid LIMIT 1").get(agentId, j.id) as { id: number } | null)?.id ?? null;
}
/** `work_draft track`: the tracker's own open job joins the work, when it has one. */
export function joinTracker(workId: number, agentId: string, now = Date.now()): boolean {
  const s = get(agentId), j = s ? openJob(s) : null;
  return !!(s && j) && joinJob(workId, agentId, s.name, j.id, "tracker", now);
}

// ---------- the Status of a work ----------
export interface WorkStatus extends WorkStatusView {
  /** each decision line of a joined job's notes, newest first; ref label `agent · job.step` */
  decisions: ItemView[];
}
export const QUIET_MS = 30 * 60_000;
const lastEvent = (j: Job) => Math.max(j.openedAt, ...j.steps.flatMap((s) => [s.activatedAt ?? 0, s.closedAt ?? 0]));

export function workStatus(workId: number, now = Date.now()): WorkStatus {
  ensureSchema();
  const w = db().query("SELECT created_at FROM works WHERE id = ?").get(workId) as { created_at: number } | null;
  const tracker = db().query("SELECT agent, at FROM work_chats WHERE work_id = ? ORDER BY at LIMIT 1").get(workId) as { agent: string; at: number } | null;
  const out: WorkStatus = { header: { tracker: tracker?.agent ?? null, trackedAt: tracker?.at ?? w?.created_at ?? 0, stepsDone: 0, stepsTotal: 0, health: null }, now: [], next: [], team: [], done: [], decisions: [] };
  const seen = new Set<string>();
  let quiet = false, stuck = false, anyOpen = false;
  for (const l of jobsOfWork(workId)) {
    const s: Snapshot | null = get(l.agentId), j = s ? jobsOf(s).find((x) => x.id === l.jobId) ?? null : null;
    if (!s || !j) continue;
    const open = j.closedAt == null, line = (st: Step): StepLine => ({ text: st.text, agent: s.name, job: j.id, n: st.n });
    const steps = j.steps.filter((x) => x.status !== "dropped");
    out.header.stepsTotal += steps.length; out.header.stepsDone += steps.filter((x) => x.status === "done").length;
    if (open) {
      anyOpen = true;
      const a = activeStep(j); if (a) out.now.push({ ...line(a), since: a.activatedAt ?? null });
      const nx = j.steps.find((x) => x.status === "pending"); if (nx) out.next.push(line(nx));
      if (now - lastEvent(j) > QUIET_MS) quiet = true;
      if (s.state === "blocked" || s.state === "waiting" || s.reported?.blockedOn) stuck = true;
    }
    for (const st of j.steps) if (st.status === "done") out.done.push({ ...line(st), at: st.closedAt ?? 0, proof: (() => { const p = proofOf(st.evidence); return p ? { kind: p.kind, value: p.value } : null; })() });
    if (!seen.has(s.name)) { seen.add(s.name); out.team.push({ agent: s.name, state: s.state, model: s.model ?? null, boss: s.boss ?? null, open }); }
    else if (open) out.team.find((t) => t.agent === s.name)!.open = true;
    for (const n of notesOfJob(l.agentId, j.id)) {
      const st = j.steps.find((x) => x.text === n.task), label = `${s.name} · ${j.id}${st ? "." + st.n : ""}`;
      for (const d of n.decisions) out.decisions.push({ id: -(out.decisions.length + 1), kind: "decision", text: d, state: null, by: "agent", at: n.at, replaces: null, data: {}, ref: { kind: "note", source: "trail", label, target: { agent: s.name, note: n.id } } });
    }
  }
  out.header.health = !anyOpen ? null : stuck ? "stuck" : quiet ? "quiet" : "on-track";
  out.done.sort((a, b) => b.at - a.at);
  out.decisions.sort((a, b) => b.at - a.at).forEach((d, k) => { d.id = -(k + 1); });
  return out;
}
