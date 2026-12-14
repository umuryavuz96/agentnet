// What `agentnet context` answers (docs/plans/intent-chain-spec-2026-12-06.md, mechanism 1): a small query tool per owner goal.
// Parts: owner (the owner's messages word for word with file paths), decisions (the decision notes of the linked jobs), features
// (owner items and feature lines agents filed), designs (pictures of the linked tracked works and design files agents filed),
// jobs (every job linked to the goal, explicit links only, newest first). No part: an index with counts. Agents file features
// and designs back with `agentnet context add`; their decision notes join by the job's link.
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { db, schema } from "../core/db";
import { jobsOf, openJob, type Job } from "./jobs";
import { ensureSchema as ownerSchema, goalById, itemsOf, keepFiles, levelOf, linksOf, relatedOf, type ChainRole, type GoalRow, type OwnerFile, type Related } from "./ownerAsks";
import { leadsByGoal, treeIndex } from "./projects";
import { spawnLimit, type SpawnReading } from "./leads";
import { isLead } from "./roles";
import type { AgentRow } from "./routes";
import { get } from "./store";
import { notesOfJob } from "./trails";
import { imageFile, latestVersion } from "./works/pictures";
import { goalCosts } from "./goalCost";

export const PARTS = ["owner", "decisions", "features", "designs", "jobs"] as const;
export type Part = (typeof PARTS)[number];
const FILED_DDL = `CREATE TABLE IF NOT EXISTS goal_filed (id INTEGER PRIMARY KEY AUTOINCREMENT, goal_id INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL,
  path TEXT, agent TEXT, job_id INTEGER, at INTEGER NOT NULL)`;
let ddl = false;
const ensureSchema = () => { ownerSchema(); if (!ddl) { ddl = true; schema(FILED_DDL, "CREATE INDEX IF NOT EXISTS goal_filed_goal ON goal_filed (goal_id, kind, id)"); } };

export interface ChainMsg { at: number; role: ChainRole; text: string; files: OwnerFile[] }
export interface PastJob { agent: string; job: number; how: string; state: string; brief: string | null; openedAt: number; closedAt: number | null; grade: number | null; report: string | null; commits: string[]; branch: string | null;
  /** the job's plan: steps done of its steps (dropped ones left out); the active step's text */ steps: { done: number; total: number }; now: string | null }
export interface DesignPic { work: number | null; name: string; role: string; path: string | null }
export interface Feature { text: string; from: string; status: string | null }
export interface Decision { agent: string; job: number; task: string; decisions: string[]; gotchas: string[]; at: number }
/** A proof line of a linked job's step: `shot:` and `file:` paths, `commit:` hashes with their subject and changed files. */
export interface ProofRef { path: string; agent: string; job: number; step: number }
export interface CodeChange { sha: string; subject: string | null; files: string[]; agent: string; job: number }
export interface GoalContext { goal: Pick<GoalRow, "id" | "text" | "source" | "status" | "created_at"> & { title: string; description: string | null }; owner: ChainMsg[]; decisions: Decision[]; features: Feature[]; designs: DesignPic[]; jobs: PastJob[];
  /** goals kept together with this one: related work, or a duplicate merged into it */ related: Related[]; shots: ProofRef[]; code: CodeChange[]; files: ProofRef[] }

const files = (j: string | null): OwnerFile[] => { try { return j ? JSON.parse(j) as OwnerFile[] : []; } catch { return []; } };
export function chainOf(goal: number): ChainMsg[] {
  ensureSchema();
  return (db().query(`SELECT c.role, c.at, m.text, m.files_json FROM owner_goal_msgs c JOIN owner_msgs m ON m.source = c.source AND m.msg_id = c.msg_id
    WHERE c.goal_id = ? ORDER BY c.at, c.msg_id`).all(goal) as { role: ChainRole; at: number; text: string; files_json: string | null }[])
    .map((r) => ({ at: r.at, role: r.role, text: r.text, files: files(r.files_json) }));
}
/** The report that closed the job: the agent's newest report message up to a minute after the close, its first paragraph. */
export const reportOf = (agentId: string, j: Job): string | null => {
  if (j.closedAt == null) return null;
  const r = db().query("SELECT body FROM messages WHERE from_agent = ? AND kind = 'report' AND created_at <= ? ORDER BY id DESC LIMIT 1").get(agentId, j.closedAt + 60_000) as { body: string } | null;
  const t = r?.body.split("\n\n")[0]!.trim(); return t ? t.slice(0, 600) : null;
};
const branchOf = (agentId: string): string | null => {
  try { return (db().query("SELECT branch FROM owned WHERE agent_id = ? AND kind = 'worktree' AND branch IS NOT NULL ORDER BY id DESC LIMIT 1").get(agentId) as { branch: string } | null)?.branch ?? null; } catch { return null; }
};
const stepsOf = (j: Job) => { const ss = j.steps.filter((x) => x.status !== "dropped"); return { done: ss.filter((x) => x.status === "done").length, total: ss.length }; };
export function jobsOfGoal(goal: number): PastJob[] {
  return linksOf(goal).flatMap((l) => {
    const s = get(l.agent_id), j = s ? jobsOf(s).find((x) => x.id === l.job_id) : undefined; if (!j) return [];
    const commits = [...new Set(j.steps.flatMap((st) => st.evidence.filter((e) => e.kind === "commit").map((e) => e.value.split(/\s/)[0]!)))];
    return [{ agent: l.agent, job: l.job_id, how: l.how, state: j.closedAt == null ? "open" : j.outcome ?? "closed", brief: j.brief, openedAt: j.openedAt, closedAt: j.closedAt,
      grade: j.grade ?? null, report: reportOf(l.agent_id, j), commits, branch: branchOf(l.agent_id), steps: stepsOf(j), now: j.steps.find((x) => x.status === "active")?.text ?? null }];
  }).sort((a, b) => (b.closedAt ?? Infinity) - (a.closedAt ?? Infinity) || b.openedAt - a.openedAt);
}
const commitInfo = new Map<string, { subject: string; files: string[] } | null>();
/** A commit's subject and changed files, read once with git in the repo the proof names, else the agent's project. Commits never change. */
function commitOf(repo: string | null, sha: string): { subject: string; files: string[] } | null {
  const key = `${repo}\0${sha}`; if (commitInfo.has(key)) return commitInfo.get(key)!;
  let out: { subject: string; files: string[] } | null = null;
  try {
    const r = repo ? Bun.spawnSync(["git", "-C", repo, "show", "--no-color", "--name-only", "--format=%s", sha], { stdout: "pipe", stderr: "ignore" }) : null;
    if (r?.exitCode === 0) { const [subject = "", ...files] = new TextDecoder().decode(r.stdout).split("\n").map((l) => l.trim()).filter(Boolean); out = { subject, files }; }
  } catch { /* no git: the hash alone */ }
  commitInfo.set(key, out); return out;
}
/** The proof of every linked job's steps, oldest job first: shots, file paths and commits, each once. No agent action needed. */
function proofOfGoal(goal: number): Pick<GoalContext, "shots" | "code" | "files"> {
  const shots: ProofRef[] = [], files: ProofRef[] = [], code: CodeChange[] = [], seen = new Set<string>();
  for (const l of linksOf(goal)) {
    const s = get(l.agent_id), j = s ? jobsOf(s).find((x) => x.id === l.job_id) : undefined; if (!j) continue;
    const project = (db().query("SELECT project FROM agents WHERE id = ?").get(l.agent_id) as { project: string | null } | null)?.project ?? null;
    for (const st of j.steps) for (const e of st.evidence) {
      const v = e.value.trim(), k = `${e.kind}:${v}`; if (seen.has(k)) continue; seen.add(k);
      if (e.kind === "shot" || e.kind === "file") (e.kind === "shot" ? shots : files).push({ path: v, agent: l.agent, job: l.job_id, step: st.n });
      else if (e.kind === "commit") {
        const [sha = "", repo] = v.split(/\s+/), info = commitOf(repo?.startsWith("/") ? repo : project, sha);
        code.push({ sha, subject: info?.subject ?? null, files: info?.files ?? [], agent: l.agent, job: l.job_id });
      }
    }
  }
  return { shots, code, files };
}
function decisionsOfGoal(goal: number): Decision[] {
  return linksOf(goal).flatMap((l) => { try { return notesOfJob(l.agent_id, l.job_id).filter((n) => n.decisions.length || n.gotchas.length).map((n) => ({ agent: l.agent, job: l.job_id, task: n.task, decisions: n.decisions, gotchas: n.gotchas, at: n.at })); } catch { return []; } })
    .sort((a, b) => b.at - a.at);
}
interface FiledRow { kind: string; text: string; path: string | null; agent: string | null; job_id: number | null; at: number }
const filedOf = (goal: number, kind: "feature" | "design") => db().query("SELECT * FROM goal_filed WHERE goal_id = ? AND kind = ? ORDER BY id").all(goal, kind) as FiledRow[];
/** The owner's items, the feature lines agents filed, and when none was filed the done reports of the linked jobs (what was built). */
function featuresOfGoal(goal: number, jobs?: readonly PastJob[]): Feature[] {
  const filed = filedOf(goal, "feature");
  const reports = filed.length ? [] : (jobs ?? jobsOfGoal(goal)).filter((j) => j.state === "done" && j.report).map((j) => ({ text: j.report!, from: `${j.agent} job ${j.job} report`, status: "done" }));
  return [...itemsOf(goal).filter((i) => i.origin === "owner").map((i) => ({ text: i.text, from: "owner", status: i.status })),
    ...filed.map((f) => ({ text: f.text, from: f.agent ? `${f.agent} job ${f.job_id}` : "filed", status: null })), ...reports];
}
function picturesOfGoal(goal: number): DesignPic[] {
  let rows: { id: number; work_id: number; name: string; role: string }[] = [];
  try {
    rows = db().query(`SELECT DISTINCT p.id, p.work_id, p.name, p.role FROM work_pictures p JOIN work_jobs w ON w.work_id = p.work_id
      JOIN owner_links l ON l.agent_id = w.agent_id AND l.job_id = w.job_id WHERE l.goal_id = ? ORDER BY p.work_id, p.ord, p.id`).all(goal) as typeof rows;
  } catch { return []; } // no works tables yet
  return [...rows.map((p) => { const v = latestVersion(p.id); return { work: p.work_id as number | null, name: p.name, role: p.role, path: v ? imageFile(p.id, v.id) : null }; }),
    ...filedOf(goal, "design").map((f) => ({ work: null, name: f.text, role: `filed by ${f.agent ?? "?"}`, path: f.path }))];
}
export function goalContext(goal: number): GoalContext | null {
  const g = goalById(goal); if (!g) return null;
  ensureSchema();
  const jobs = jobsOfGoal(goal);
  return { goal: { id: g.id, text: g.text, source: g.source, status: g.status, created_at: g.created_at, title: titleOf(g, linksOf(goal)), description: g.description ?? null }, owner: chainOf(goal), decisions: decisionsOfGoal(goal), features: featuresOfGoal(goal, jobs), designs: picturesOfGoal(goal), jobs, related: relatedOf(goal), ...proofOfGoal(goal) };
}
export interface GoalSummary { id: number; text: string; /** the model's or root's title, else the newest job's line, else the owner's first words */ title: string;
  /** the light model's 2-4 sentences on the work, null until it wrote them */ description: string | null; status: string; source: string; created_at: number; updated_at: number;
  counts: { owner: number; files: number; features: number; designs: number; jobs: number }; jobs: { agent: string; job: number; state: string }[];
  /** lead layer (spec 4): the work a ticket belongs to; a work's tickets done of all; a ticket's child row */ parent_id: number | null; tickets: { done: number; total: number } | null; ticket: TicketLine | null; agents: PanelAgent[];
  /** works-projects spec 2: 'project' or null; the top project above the row (null on a project and on a goal with no project); the live lead
   *  that holds an epic (null on a project or a ticket); the done leaves of the subtree (an epic with no tickets is 1 leaf) */
  kind: string | null; project_id: number | null; lead: string | null; leaves: { done: number; total: number };
  /** summed cost_usd of the jobs linked to this goal (a job on N goals counts 1/N); null with no linked job. cost_total_usd adds the goals below it. goalCost.ts */
  cost_usd: number | null; cost_total_usd: number | null }
/** The first line of `text`, cut between words to at most `max` characters, with an ellipsis when cut. */
export function cutTitle(text: string, max = 60): string {
  const t = text.split("\n")[0]!.replace(/\s+/g, " ").trim(); if (t.length <= max) return t;
  const head = t.slice(0, max), sp = head.lastIndexOf(" ");
  return (sp > max / 2 ? head.slice(0, sp) : head).replace(/[\s,.;:!?-]+$/, "") + "…";
}
/** A goal's short title: the light model's or root's (`agentnet goal title`), else the job line of its newest linked job, else its first words. No model call. */
function titleOf(g: GoalRow, links: readonly { agent_id: string; at: number }[]): string {
  if (g.title?.trim()) return g.title.trim();
  for (const l of [...links].sort((a, b) => b.at - a.at)) {
    const job = (db().query("SELECT job FROM agents WHERE id = ?").get(l.agent_id) as { job: string | null } | null)?.job?.trim();
    if (job) return cutTitle(job, 90);
  }
  return cutTitle(g.text);
}
/** The goal list for the Works tab, newest first, `cursor` = the last id seen. Counts without reading note files (decisions are on the detail). */
/** `mode`: the usage mode the caller already read, so the page asks the picker never (without it, once per work with a held ticket). */
export function goalSummaries(limit = 50, cursor = 0, now?: SpawnReading): { goals: GoalSummary[]; next_cursor: number | null } {
  ensureSchema();
  const gs = db().query(`SELECT * FROM owner_goals WHERE dup_of IS NULL ${cursor ? "AND id < ?" : ""} ORDER BY id DESC LIMIT ?`).all(...(cursor ? [cursor, limit + 1] : [limit + 1])) as GoalRow[];
  const costs = goalCosts().byGoal, below = new Map<number, number[]>();
  for (const r of db().query("SELECT id, parent_id FROM owner_goals WHERE parent_id IS NOT NULL AND dup_of IS NULL").all() as { id: number; parent_id: number }[]) (below.get(r.parent_id) ?? below.set(r.parent_id, []).get(r.parent_id)!).push(r.id);
  const settled = (id: number) => { const c = costs.get(id); return c && c.unsettled < c.jobs ? c.usd : null; }; // every linked job still unsettled: no number yet
  const treeCost = (id: number, seen = new Set<number>()): number | null => { if (seen.has(id)) return null; seen.add(id); const parts = [settled(id), ...(below.get(id) ?? []).map((k) => treeCost(k, seen))].filter((x): x is number => x != null); return parts.length ? parts.reduce((a, b) => a + b, 0) : null; };
  const page = gs.slice(0, limit), kids = new Map<number, TicketLine[]>(), tree = treeIndex(), leads = leadsByGoal();
  const ticketOf = (g: GoalRow) => { const p = g.parent_id; if (p == null) return null; if (!kids.has(p)) kids.set(p, ticketsOf(p, (x) => queueLimit(x, now))); return kids.get(p)!.find((t) => t.id === g.id) ?? null; };
  const countOf = (id: number) => { const r = db().query("SELECT count(*) AS total, sum(status = 'done') AS done FROM owner_goals WHERE parent_id = ? AND dup_of IS NULL AND status != 'dropped'").get(id) as { total: number; done: number | null };
    return r.total ? { done: r.done ?? 0, total: r.total } : null; };
  return { next_cursor: gs.length > limit ? page.at(-1)!.id : null, goals: page.map((g) => {
    const owner = chainOf(g.id), links = linksOf(g.id), jobs = links.map((l) => { const s = get(l.agent_id), j = s ? jobsOf(s).find((x) => x.id === l.job_id) : undefined; return { agent: l.agent, job: l.job_id, state: !j ? "unknown" : j.closedAt == null ? "open" : j.outcome ?? "closed" }; });
    return { id: g.id, text: g.text.split("\n")[0]!.slice(0, 200), title: titleOf(g, links), description: g.description ?? null, status: g.status, source: g.source, created_at: g.created_at, updated_at: g.kind === "project" || levelOf(g) === "epic" ? tree.last(g.id) : g.updated_at,
      counts: { owner: owner.length, files: owner.reduce((n, m) => n + m.files.length, 0), features: featuresOfGoal(g.id).length, designs: picturesOfGoal(g.id).length, jobs: jobs.length }, jobs,
      parent_id: g.parent_id ?? null, tickets: countOf(g.id), ticket: ticketOf(g), agents: agentsOf(g.id),
      kind: g.kind ?? null, project_id: tree.projectOf(g.id), lead: levelOf(g) === "epic" ? leads.get(g.id) ?? null : null, leaves: tree.leaves(g.id), cost_usd: settled(g.id), cost_total_usd: treeCost(g.id) };
  }) };
}
/** One ticket (a goal with parent_id, lead-layer spec 4) as its child row shows it: the agent of its newest job that is not dropped, that job's step bar and
 *  branch, and the name of the limit that holds it when no job works on it yet (`queued`). */
/** An agent on a work: the lead first, its copies next to it (lead-layer spec 3.4), then the members in the order they joined. A link to a dropped job is left out. */
export interface PanelAgent { name: string; /** the lead row this agent is a copy of */ copyOf: string | null; lead: boolean; live: boolean }
export function agentsOf(goal: number): PanelAgent[] {
  const seen = new Map<string, PanelAgent>();
  for (const l of linksOf(goal)) {
    if (seen.has(l.agent)) continue;
    const s = get(l.agent_id); if (s && jobsOf(s).find((x) => x.id === l.job_id)?.outcome === "dropped") continue; // a dropped job does not work on the goal (AGENT-1171)
    const a = db().query("SELECT a.lead, a.archived_at, c.name AS copy_of FROM agents a LEFT JOIN agents c ON c.id = a.copy_of OR c.name = a.copy_of WHERE a.id = ?").get(l.agent_id) as { lead: number | null; archived_at: number | null; copy_of: string | null } | null;
    seen.set(l.agent, { name: l.agent, copyOf: a?.copy_of ?? null, lead: !!a?.lead && !a.copy_of, live: !!a && a.archived_at == null });
  }
  // the lead first, its copies next to it, then the members in the order they joined
  return [...seen.values()].sort((x, y) => Number(y.lead) - Number(x.lead) || Number(!!x.copyOf) - Number(!!y.copyOf));
}
export interface TicketLine { id: number; title: string; status: string; agent: string | null; job: number | null; jobState: string | null; steps: { done: number; total: number } | null;
  branch: string | null; queued: string | null; updated_at: number }
/** The limit that would refuse a new agent for the work's lead now (leads.ts spawnLimit), by its name; null = none holds it. */
export function queueLimit(parent: number, now?: SpawnReading): string | null {
  if (!now) return null; // a reader that did not read the machine names no limit
  const lead = linksOf(parent).map((l) => db().query("SELECT * FROM agents WHERE id = ? AND archived_at IS NULL").get(l.agent_id) as AgentRow | null).find((a) => isLead(a)) ?? null;
  const r = spawnLimit(lead ?? ({} as AgentRow), now);
  return r ? /^limit (\w+)/.exec(r.error)?.[1] ?? null : null;
}
/** The tickets of work `parent`, oldest first. `limit` reads the queue limit once for all its unstarted tickets. */
export function ticketsOf(parent: number, limit: (p: number) => string | null = (p) => queueLimit(p)): TicketLine[] {
  ensureSchema();
  const rows = db().query("SELECT * FROM owner_goals WHERE parent_id = ? AND dup_of IS NULL ORDER BY id").all(parent) as GoalRow[];
  let held: string | null | undefined;
  return rows.map((g) => {
    const links = linksOf(g.id), j = jobsOfGoal(g.id).filter((x) => x.state !== "dropped").sort((a, b) => b.openedAt - a.openedAt)[0] ?? null, ended = g.status === "done" || g.status === "dropped";
    const queued = !ended && !j ? (held === undefined ? (held = limit(parent)) : held) : null;
    return { id: g.id, title: titleOf(g, links), status: g.status, agent: j?.agent ?? null, job: j?.job ?? null, jobState: j?.state ?? null, steps: j?.steps ?? null, branch: j?.branch ?? null, queued, updated_at: g.updated_at };
  });
}

/** File a feature line or a design (a picture path, copied under owner-files/G<n>) on a goal. */
export function fileOnGoal(goal: number, kind: "feature" | "design", text: string, agent: { name: string; job: number | null }, now = Date.now()): { id: number; path: string | null } | { error: string } {
  ensureSchema(); if (!goalById(goal)) return { error: `no goal G${goal}` };
  const t = text.trim(); if (!t) return { error: `say the ${kind}` };
  let path: string | null = null;
  if (kind === "design") { const f = keepFiles([{ kind: "design", path: t }], goal)[0]!; if (f.path === t && !existsSync(t)) return { error: `no file at ${t}` }; path = f.path!; }
  const id = Number(db().run("INSERT INTO goal_filed (goal_id, kind, text, path, agent, job_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)", [goal, kind, kind === "design" ? basename(t) : t.slice(0, 500), path, agent.name, agent.job, now]).lastInsertRowid);
  return { id, path };
}
/** The goals of an agent's open job (else its last job), by its links. */
export function goalsOfAgent(agentId: string): number[] {
  ensureSchema(); const s = get(agentId), j = s ? openJob(s) ?? jobsOf(s).at(-1) : undefined; if (!j) return [];
  return [...new Set((db().query("SELECT goal_id FROM owner_links WHERE agent_id = ? AND job_id = ? ORDER BY at").all(agentId, j.id) as { goal_id: number }[]).map((r) => r.goal_id))];
}

const when = (t: number | null) => { if (t == null) return "-"; const d = new Date(t), p = (x: number) => String(x).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const PART_TEXT: Record<Part, (c: GoalContext) => string[]> = {
  owner: (c) => {
    const out = ["The owner's words, verbatim, oldest first:"];
    if (!c.owner.length) out.push("(no messages on record)");
    for (const m of c.owner) {
      out.push(`[${when(m.at)}] ${m.role}:`, ...m.text.split("\n").map((l) => `  ${l}`));
      for (const f of m.files) out.push(`  file (${f.kind}): ${f.path ?? `not downloaded${f.name ? `, ${f.name}` : ""}${f.file_id ? `, file id ${f.file_id}` : ""}`}`);
    }
    if (c.owner.some((m) => m.files.some((f) => f.path))) out.push("Open each file path with Read.");
    return out;
  },
  decisions: (c) => c.decisions.length ? ["Decisions of earlier jobs, newest first:", ...c.decisions.flatMap((d) => [`- ${d.agent} job ${d.job}, ${when(d.at)}: ${d.task}`, ...d.decisions.map((x) => `    decision: ${x}`), ...d.gotchas.map((x) => `    gotcha: ${x}`)])] : ["(no decision notes yet)"],
  features: (c) => c.features.length ? ["What the work must do:", ...c.features.map((f) => `- ${f.status ? `[${f.status}] ` : ""}${f.text} (${f.from})`)] : ["(no feature lines yet)"],
  designs: (c) => {
    const out = c.designs.length ? ["Designs:", ...c.designs.map((p) => `- ${p.work != null ? `W${p.work} ` : ""}${p.role} "${p.name}": ${p.path ?? "(no picture file)"}`)] : ["(no designs yet)"];
    if (c.shots.length) out.push("Screens (shot proof of the jobs):", ...c.shots.map((x) => `- ${x.agent} job ${x.job} step ${x.step}: ${x.path}`));
    if (c.designs.length || c.shots.length) out.push("Open each picture path with Read.");
    return out;
  },
  jobs: (c) => {
    if (!c.jobs.length) return ["(no jobs linked)"];
    const out = ["Jobs, newest first:"];
    for (const j of c.jobs) {
      out.push(`- ${j.agent} job ${j.job}: ${j.state}${j.closedAt ? `, closed ${when(j.closedAt)}` : `, opened ${when(j.openedAt)}`}${j.grade != null ? `, grade ${j.grade}` : ""} (link: ${j.how})`);
      if (j.brief) out.push(`  brief: ${j.brief}`);
      if (j.branch || j.commits.length) out.push(`  ${[j.branch ? `branch: ${j.branch}` : "", j.commits.length ? `commits: ${j.commits.join(", ")}` : ""].filter(Boolean).join(", ")}`);
      if (j.report) out.push(`  report: ${j.report.replace(/\s+/g, " ")}`);
    }
    if (c.code.length) out.push("Code changes:", ...c.code.flatMap((x) => [`- ${x.sha} ${x.subject ?? "(not found in git)"} (${x.agent} job ${x.job})`, ...x.files.map((f) => `    ${f}`)]));
    if (c.files.length) out.push("Files named as proof:", ...c.files.map((x) => `- ${x.path} (${x.agent} job ${x.job})`));
    return out;
  },
};
/** One part as text; no part: the index with a count per part. */
export function contextText(c: GoalContext, part?: Part): string {
  const head = [c.goal.source === "root" ? `Goal G${c.goal.id} (${c.goal.status}), made by root ${when(c.goal.created_at)}: ${c.goal.text}` : `Owner goal G${c.goal.id} (${c.goal.status}), asked ${when(c.goal.created_at)}`, `Title: ${c.goal.title}`,
    ...(c.goal.description ? [c.goal.description] : []), ...(c.related.length ? [`Related: ${c.related.map((r) => `G${r.id} ${r.title} (${r.kind === "duplicate" ? "duplicate, merged" : r.status})`).join("; ")}`] : [])].join("\n");
  if (part) return [head, "", ...PART_TEXT[part](c)].join("\n");
  const files = c.owner.reduce((n, m) => n + m.files.length, 0);
  const counts: Record<Part, string> = { owner: `${c.owner.length} message${c.owner.length === 1 ? "" : "s"}, ${files} file${files === 1 ? "" : "s"}`, decisions: `${c.decisions.reduce((n, d) => n + d.decisions.length, 0)} decision lines from ${c.decisions.length} notes`,
    features: `${c.features.length} lines`, designs: `${c.designs.length} pictures`, jobs: `${c.jobs.length} jobs` };
  return [head, "", ...PARTS.map((p) => `  ${p.padEnd(9)} ${counts[p]}`), "", `Query a part: agentnet context G${c.goal.id} <${PARTS.join("|")}>`,
    `File back: agentnet context add feature "<line>" | agentnet context add design <picture path>`].join("\n");
}
