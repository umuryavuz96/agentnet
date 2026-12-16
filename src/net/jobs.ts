// agentnet jobs: the unit above the task list. A job has a goal, a small plan of steps that comes from the brief, and an end.
// This file is pure: the fold of the job events (store.ts calls foldJob for every event) and the plan rules the routes enforce.
// The old task events (TaskAdded, TaskStarted, TaskDone) fold onto a job too, so the old tools keep working: a job planned with
// them is `legacy` and has no caps. Doc: docs/task-discipline.md.
import type { Event, Snapshot, Task } from "./store";

export type EvidenceKind = "commit" | "file" | "check" | "shot" | "msg" | "none" | "expected" | "missing";
/** `expected: <text>` marks a failure the step meant to show (a forged proof on a scratch server). Never verified on its own; it only
 *  keeps a failed `check:` line of the same step that it names out of the auto grade (finish.ts signalsOf). */
export const EVIDENCE_KINDS: EvidenceKind[] = ["commit", "file", "check", "shot", "msg", "none", "expected", "missing"];
/** `missing: <kind> <why>`: a proof kind the agent cannot make (proofSetting.ts). Never verified; it is said, not hidden. */
/** `ok`: what the server could verify (true / false), null when it cannot be checked (`none`, an unknown project). */
export interface Evidence { kind: EvidenceKind; value: string; ok: boolean | null }
export type Origin = "brief" | "boss" | "self";
export type StepStatus = "pending" | "active" | "done" | "dropped";
export interface Step {
  n: number; text: string; title: string; origin: Origin; originMsg: number | null; status: StepStatus;
  /** Added after the plan was set: it does not count in the plan total. `after`: the step that was active when it was added (it runs next). */
  added?: true; after?: number;
  evidence: Evidence[]; note?: string; /** Why it was dropped. */ reason?: string;
  /** Still open when the job closed (a failed report, a despawn): closed by the server, not by the agent. */
  unfinished?: true;
  addedAt: number; activatedAt?: number; closedAt?: number;
  /** Work tool calls the server saw while the step was active. Absent on steps taken over from an old task list. */
  workCalls?: number;
}
export type Outcome = "done" | "blocked" | "failed" | "dropped" | /** the epic went to another lead (epicAssign.ts) */ "moved";
export interface Job {
  id: number; goal: string | null; brief: string | null; openedBy: string; openedAt: number; closedAt: number | null; outcome: Outcome | null;
  /** Steps in the plan when it was set: the fixed total. Steps added later are counted apart. */
  plan: number; /** A plan larger than PLAN_MAX that root allowed for this job. */ planMax?: number;
  /** Steps up to this number are from before the job got a new brief: the plan now starts after them. */ kept?: number;
  /** Times the plan was set: once from the brief (or by the agent), and one adjust. */
  planSets?: number;
  /** Planned with the old task tools: no caps, no evidence expected. */
  legacy?: true;
  steps: Step[]; grade?: number | null; gradeNote?: string | null;
}
/** A follow-up ask: a task message from the boss or root. Open until the agent answers with reply_to, turns it into a step, or the job is reported. */
export interface Ask { id: number; from: string; subject: string; at: number; closedAt: number | null; closedBy?: "reply" | "report" | "step" | "root"; step?: number }

export const PLAN_MAX = 7, STEPS_MAX = 12, SELF_MAX = 2, TEXT_MAX = 2000, ASKS_KEEP = 40;
/** A step text over the cap ends with `…`, so a cut is never silent. A second call changes nothing. */
const clip = (t: string) => (t.length > TEXT_MAX ? t.slice(0, TEXT_MAX - 1) + "…" : t);
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const str = (x: unknown) => (typeof x === "string" && x ? x : null);
const isWork = (tool: unknown) => typeof tool === "string" && !tool.startsWith("mcp__agentnet__") && tool !== "ToolSearch";

/** Short display title; the original step text remains available as detail. */
export function stepTitle(text: string): string {
  const clean = text.replace(/\*\*|__|`/g, "").trim();
  // the first ": " or ". " that ends a real title: at least two words before it and no bracket left open ("Server: a route…" keeps going)
  for (const m of clean.matchAll(/: |\. /g)) {
    const head = clean.slice(0, m.index).trim();
    if (head.length > 80) break;
    if (head.split(/\s+/).length >= 2 && (head.match(/\(/g)?.length ?? 0) === (head.match(/\)/g)?.length ?? 0)) return head;
  }
  if (clean.length <= 80) return clean;
  const prefix = clean.slice(0, 79);
  const boundary = prefix.search(/\s+\S*$/);
  return (boundary > 0 ? prefix.slice(0, boundary) : prefix).trimEnd() + "…";
}

// ---------- reading ----------
/** The jobs of a fold. A fold from before jobs existed that has a task list gets one legacy job made from it. */
export function jobsOf(s: Pick<Snapshot, "jobs" | "tasks" | "goal" | "spawnedAt">): Job[] {
  if (s.jobs) return s.jobs.map((j) => ({ ...j, steps: j.steps.map((step) => step.title == null ? { ...step, title: stepTitle(step.text) } : step) }));
  if (!s.tasks.length) return [];
  const steps: Step[] = s.tasks.map((t) => ({ n: t.id, text: t.text, title: stepTitle(t.text), origin: "self", originMsg: null, status: t.status === "done" ? "done" : t.status === "in_progress" ? "active" : "pending",
    evidence: t.status === "done" ? [OLD_TOOL] : [], addedAt: s.spawnedAt, ...(t.startedAt != null ? { activatedAt: t.startedAt } : {}), ...(t.doneAt != null ? { closedAt: t.doneAt } : {}) }));
  return [{ id: 1, goal: s.goal ?? null, brief: null, openedBy: "old tool", openedAt: s.spawnedAt, closedAt: null, outcome: null, plan: steps.length, legacy: true, steps }];
}
const OLD_TOOL: Evidence = { kind: "none", value: "old tool", ok: null };
type Jobs = Pick<Snapshot, "jobs" | "tasks" | "goal" | "spawnedAt" | "activeJob">;
/** The open job the agent works in, or null: the active one (`activeJob`, set by a pause or a switch), else the newest open one. Only a
 *  lead has several open jobs (goal-handover spec 1). */
export const openJob = (s: Jobs): Job | null => { const open = jobsOf(s).filter((j) => j.closedAt == null); return open.find((j) => j.id === s.activeJob) ?? open.at(-1) ?? null; };
/** The job a call is about: the open one, else the newest. */
export const currentJob = (s: Jobs): Job | undefined => openJob(s) ?? jobsOf(s).at(-1);
export const activeStep = (j: Job | null): Step | null => j?.steps.find((x) => x.status === "active") ?? null;
export const openSteps = (j: Job) => j.steps.filter((x) => x.status === "pending" || x.status === "active");
export const openAsks = (s: Pick<Snapshot, "asks">): Ask[] => (s.asks ?? []).filter((a) => a.closedAt == null);
/** The old `tasks` view of a job: its steps without the dropped ones. */
export const tasksOf = (j: Job | undefined): Task[] => (j?.steps ?? []).filter((x) => x.status !== "dropped").map((x) => ({ id: x.n, text: x.text, status: x.status === "done" ? "done" : x.status === "active" ? "in_progress" : "pending",
  ...(x.activatedAt != null ? { startedAt: x.activatedAt } : {}), ...(x.status === "done" && x.closedAt != null ? { doneAt: x.closedAt } : {}) }));
/** Counts the card, the report and the score use. `plan` is the fixed total; `planDone` counts only steps of the plan. */
export function jobCounts(j: Job) {
  const by = (st: StepStatus) => j.steps.filter((x) => x.status === st), done = by("done");
  return { plan: j.plan, planDone: done.filter((x) => !x.added).length, added: j.steps.filter((x) => x.added).length, selfAdded: j.steps.filter((x) => x.added && x.origin === "self").length,
    done: done.length, dropped: by("dropped").filter((x) => !x.unfinished).length, unfinished: j.steps.filter((x) => x.unfinished).length, open: openSteps(j).length, total: j.steps.length,
    noWork: done.filter((x) => x.workCalls === 0).length, withEvidence: done.filter((x) => x.evidence.some((e) => e.kind !== "none")).length, verified: done.filter((x) => x.evidence.some((e) => e.ok === true)).length };
}

// ---------- the plan rules (the routes refuse with these messages) ----------
/** A step that is ceremony, not an outcome: report, status, read the brief, commit. plan_set warns about these. */
export const isCeremony = (text: string) => /^\s*(final\s+|send\s+(the\s+)?|write\s+(the\s+)?)?(report|status(\s+line)?|read\s+(the\s+)?(brief|rules?)|commit(\s+and\s+report)?)\b/i.test(text);
export const cleanSteps = (x: unknown): string[] => (Array.isArray(x) ? x : []).map((t) => String((t && typeof t === "object" ? (t as { text?: unknown }).text : t) ?? "").replace(/\s+/g, " ").trim()).map(clip).filter(Boolean);
/** The steps of the brief the job works on now: those of an earlier brief stay on the record, outside the plan rules. */
const sincePlan = (j: Job) => j.steps.filter((x) => x.n > (j.kept ?? 0));
/** Why this plan cannot be set, or null. */
export function planError(j: Job | null, steps: string[]): string | null {
  const max = j?.planMax ?? PLAN_MAX;
  if (!steps.length) return "agentnet: plan_set needs steps: 1 to " + max + " short outcomes, taken from the brief.";
  if (steps.length > max) return `agentnet: a plan has at most ${max} steps and this has ${steps.length}. Merge them into outcomes (a fix or a review comment is not a step; the report is not a step).`;
  if ((j?.planSets ?? 0) >= 2 && !j?.legacy) return "agentnet: the plan was set and adjusted once already. From here: step_add for new scope from your boss, step_drop for a step that no longer applies.";
  if (j && sincePlan(j).some((x) => x.status === "done")) return "agentnet: the plan is fixed once a step is closed. Use step_add for new scope from your boss, or step_drop for a step that no longer applies.";
  return null;
}
/** Why a step cannot be added, or null. `origin` is already checked against the message by the caller. */
export function addError(j: Job, origin: Origin, text: string): string | null {
  if (!text) return "agentnet: step_add needs a text.";
  if (j.legacy) return null;
  const held = sincePlan(j).filter((x) => x.status !== "dropped").length; // a dropped step frees its place
  if (held >= STEPS_MAX) return `agentnet: this job has ${held} steps and the cap is ${STEPS_MAX}. Report what is done and ask your boss for a new job (job_open) for the rest.`;
  if (origin === "self" && jobCounts(j).selfAdded >= SELF_MAX) return `agentnet: you added ${SELF_MAX} steps of your own to this job already. More scope needs a message from your boss: pass its id as because.`;
  return null;
}
/** The plan as text for the report that closes the job (and for the agent after each call). */
export function planSummary(j: Job, asks: Ask[] = []): string {
  const c = jobCounts(j), mark: Record<StepStatus, string> = { done: "done", active: "open", pending: "open", dropped: "dropped" };
  const left = c.unfinished ? `, ${c.unfinished} left open` : "";
  const ev = (x: Step) => x.evidence.length ? " [" + x.evidence.map((e) => `${e.kind}${e.kind === "none" ? ": " + e.value : " " + e.value.slice(0, 60)}${e.ok === true ? " ok" : e.ok === false ? " NOT FOUND" : ""}`).join("; ") + "]" : "";
  const lines = j.steps.map((x) => `${j.id}.${x.n} ${x.unfinished ? "left open" : mark[x.status]}: ${x.text}${x.added ? ` (added, ${x.origin}${x.originMsg ? " #" + x.originMsg : ""})` : ""}${x.status === "dropped" ? ` (${x.reason ?? "no reason"})` : ev(x)}${x.status === "done" && x.workCalls === 0 ? " (no work seen)" : ""}`);
  const open = asks.filter((a) => a.closedAt == null);
  return [`Plan of job ${j.id}: ${c.planDone}/${c.plan} done${c.added ? `, +${c.added} added` : ""}${c.dropped ? `, ${c.dropped} dropped` : ""}${left}`, ...lines, ...(open.length ? [`Open asks: ${open.map((a) => `#${a.id} ${a.subject}`).join("; ")}`] : [])].join("\n");
}

// ---------- the brief ----------
/** The numbered lines under a `## Steps` heading of a brief (any heading level; ends at the next heading). */
export function briefSteps(md: string): string[] {
  const lines = md.split("\n"), at = lines.findIndex((l) => /^#{1,6}\s+steps\b/i.test(l.trim()));
  if (at < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (/^#{1,6}\s/.test(l.trim())) break;
    const m = /^\s*\d+[.)]\s+(.+)$/.exec(l);
    if (m) out.push(clip(m[1]!.replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim()));
  }
  return out.filter(Boolean);
}

// ---------- the fold ----------
/** Make sure an open job with pending steps has one active step. `after`: the step that just closed (a step added after it runs first). */
function activate(j: Job, at: number, after?: number): Job {
  if (j.legacy || j.closedAt != null || j.steps.some((x) => x.status === "active")) return j; // the old tools say which task is in work themselves
  const pend = j.steps.filter((x) => x.status === "pending"), next = pend.find((x) => after != null && x.after === after) ?? pend[0];
  return next ? { ...j, steps: j.steps.map((x) => (x === next ? { ...x, status: "active", activatedAt: x.activatedAt ?? at } : x)) } : j;
}
const closeStep = (x: Step, at: number, evidence: Evidence[], note: string | null): Step => ({ ...x, status: "done", closedAt: at, evidence, ...(note ? { note } : {}) });
const evidenceOf = (x: unknown): Evidence[] => (Array.isArray(x) ? x : []).filter((e): e is Evidence => !!e && typeof e === "object" && EVIDENCE_KINDS.includes((e as Evidence).kind) && typeof (e as Evidence).value === "string")
  .map((e) => ({ kind: e.kind, value: e.value.slice(0, 300), ok: e.ok === true ? true : e.ok === false ? false : null })).slice(0, 6);
const closeAsks = (asks: Ask[] | undefined, at: number, by: Ask["closedBy"], pick: (a: Ask) => boolean, step?: number): Ask[] | undefined =>
  asks?.some((a) => a.closedAt == null && pick(a)) ? asks.map((a) => (a.closedAt == null && pick(a) ? { ...a, closedAt: at, closedBy: by, ...(step != null ? { step } : {}) } : a)) : asks;

/** A director owes no done report (routes.ts), so nothing else ends its job: a plan with no open step ends at its last
 *  step. It runs after every event, so a job stored open before this rule ends at the director's next event. */
export function settleJob(n: Snapshot): void {
  if (!n.director) return;
  const j = n.jobs && openJob(n);
  if (!j || j.legacy || !j.steps.length || openSteps(j).length) return;
  const closedAt = Math.max(j.openedAt, ...j.steps.map((x) => x.closedAt ?? 0));
  n.jobs = n.jobs!.map((x) => (x.id === j.id ? { ...j, closedAt, outcome: "done" } : x));
  n.tasks = tasksOf(currentJob(n));
}

/** Fold one event into the jobs, the asks and the old `tasks` view of `n` (a fresh copy of the snapshot: it is changed in place). */
export function foldJob(n: Snapshot, e: Event): void {
  const d = e.data, at = e.ts;
  switch (e.type) {
    case "ToolFinished": { // work seen in the active step (cheap path: no job yet = nothing to count)
      const j = n.jobs && openJob(n);
      if (j && isWork(d.tool) && j.steps.some((x) => x.status === "active")) n.jobs = n.jobs!.map((o) => (o.id === j.id ? { ...j, steps: j.steps.map((x) => (x.status === "active" ? { ...x, workCalls: (x.workCalls ?? 0) + 1 } : x)) } : o));
      return;
    }
    case "MessageReceived": { // an ask: a task message from the boss or the director (canAssign in roles.ts; `director` is set by the sender's row)
      const id = num(d.msg_id), peer = str(d.peer);
      if (id == null || d.kind !== "task" || !peer || n.director || (peer !== n.boss && !d.director) || n.asks?.some((a) => a.id === id)) return;
      const all = [...(n.asks ?? []), { id, from: peer, subject: String(d.subject ?? d.snippet ?? "").slice(0, 60), at, closedAt: null }];
      n.asks = all.length > ASKS_KEEP ? [...all.filter((a) => a.closedAt == null), ...all.filter((a) => a.closedAt != null).slice(-10)].sort((a, b) => a.id - b.id).slice(-ASKS_KEEP) : all;
      return;
    }
    case "MessageSent": { const to = num(d.reply_to); if (to != null) n.asks = closeAsks(n.asks, at, "reply", (a) => a.id === to); return; }
    case "AskClosed": { const id = num(d.id); n.asks = closeAsks(n.asks, at, "root", (a) => a.id === id); return; }
    case "JobOpened": case "JobFocused": case "PlanSet": case "StepClosed": case "StepAdded": case "StepDropped": case "StepActivated": case "JobClosed": case "JobGraded":
    case "TaskAdded": case "TaskStarted": case "TaskDone": case "AgentGone": break;
    default: return;
  }
  if (e.type === "AgentGone" && d.reason !== "despawn") return; // only a despawn ends the job: an agent that exits may come back
  let jobs = jobsOf(n), j = openJob(n);
  const named = e.type === "JobGraded" ? null : num(d.job); // an event may name a paused job (its plan, its end)
  if (named != null && e.type !== "JobFocused") j = jobs.find((x) => x.id === named && x.closedAt == null) ?? null;
  const put = (x: Job) => { jobs = j ? jobs.map((o) => (o.id === j!.id ? x : o)) : [...jobs, x]; j = x; };
  const open = (by: string, legacy: boolean, goal: string | null = n.goal ?? null, brief: string | null = null, planMax: number | null = null) =>
    put({ id: jobs.length + 1, goal, brief, openedBy: by, openedAt: at, closedAt: null, outcome: null, plan: 0, ...(planMax ? { planMax } : {}), ...(legacy ? { legacy: true as const } : {}), steps: [] });
  const nextN = () => Math.max(0, ...j!.steps.map((x) => x.n)) + 1;
  const close = (outcome: Outcome, why: string) => {
    put({ ...j!, closedAt: at, outcome, steps: j!.steps.map((x) => (x.status === "pending" || x.status === "active" ? { ...x, status: "dropped", closedAt: at, reason: x.status === "active" ? `${why}: unfinished` : why, unfinished: true as const } : x)) });
    n.asks = closeAsks(n.asks, at, "report", () => true);
  };
  switch (e.type) {
    case "JobOpened": {
      const paused = d.paused === true && !!j;
      if (paused) { n.activeJob = j!.id; j = null; } // a second work of a lead: the job in hand stays active
      if (j && d.replace === true) { // a new brief for the job in hand: closed steps stay, open ones go, the plan is free again
        const { planMax: _p, ...rest } = j, planMax = num(d.planMax);
        put({ ...rest, goal: str(d.goal) ?? j.goal, brief: str(d.brief) ?? j.brief, ...(planMax ? { planMax } : {}), planSets: 0, kept: nextN() - 1, plan: j.steps.filter((x) => x.status === "done" && !x.added).length,
          steps: j.steps.map((x) => (x.status === "pending" || x.status === "active" ? { ...x, status: "dropped", closedAt: at, reason: "replaced by a new brief" } : x)) });
      }
      if (!j) open(str(d.by) ?? "root", d.legacy === true, str(d.goal) ?? n.goal ?? null, str(d.brief), num(d.planMax));
      break;
    }
    case "JobFocused": if (jobs.some((x) => x.id === named && x.closedAt == null)) n.activeJob = named!; break;
    case "PlanSet": {
      if (!j) open(str(d.by) ?? n.name, false);
      const texts = cleanSteps(d.steps), origin: Origin = d.origin === "brief" || d.origin === "boss" ? d.origin : "self";
      const { legacy: _l, ...rest } = j!, kept = rest.kept ?? 0, old = rest.steps.filter((x) => x.n <= kept);
      put(activate({ ...rest, plan: old.filter((x) => x.status === "done" && !x.added).length + texts.length, planSets: (rest.planSets ?? 0) + 1, steps: [...old, ...texts.map((text, i): Step => ({ n: kept + i + 1, text, title: stepTitle(text), origin, originMsg: null, status: "pending", evidence: [], addedAt: at, workCalls: 0 }))] }, at));
      break;
    }
    case "StepAdded": case "TaskAdded": {
      if (!j) { if (e.type === "StepAdded") break; open("old tool", true); }
      const id = num(e.type === "TaskAdded" ? d.id : d.n) ?? nextN();
      if (j!.steps.some((x) => x.n === id)) break;
      const act = activeStep(j), grown = !j!.legacy || j!.steps.some((x) => x.status === "done");
      const step: Step = { n: id, text: clip(String(d.text ?? "")), title: stepTitle(clip(String(d.text ?? ""))), origin: d.origin === "boss" || d.origin === "brief" ? d.origin : "self", originMsg: num(d.originMsg), status: "pending", evidence: [], addedAt: at, workCalls: 0,
        ...(grown ? { added: true as const } : {}), ...(grown && act ? { after: act.n } : {}) };
      put(activate({ ...j!, plan: grown ? j!.plan : j!.plan + 1, steps: [...j!.steps, step] }, at));
      if (step.originMsg != null) n.asks = closeAsks(n.asks, at, "step", (a) => a.id === step.originMsg, id);
      break;
    }
    case "StepActivated": case "TaskStarted": { // the old task_start: this step is the one in work
      const id = num(e.type === "TaskStarted" ? d.id : d.n);
      if (!j || !j.steps.some((x) => x.n === id && x.status === "pending")) break;
      put({ ...j, steps: j.steps.map((x) => (x.n === id ? { ...x, status: "active", activatedAt: x.activatedAt ?? at } : x.status === "active" ? { ...x, status: "pending" } : x)) });
      break;
    }
    case "StepClosed": case "TaskDone": {
      const id = num(e.type === "TaskDone" ? d.id : d.n) ?? activeStep(j)?.n;
      if (!j || !j.steps.some((x) => x.n === id && (x.status === "pending" || x.status === "active"))) break;
      const ev = e.type === "TaskDone" ? [OLD_TOOL] : evidenceOf(d.evidence);
      put(activate({ ...j, steps: j.steps.map((x) => (x.n === id ? closeStep(x, at, ev, str(d.note)?.slice(0, 300) ?? null) : x)) }, at, id));
      break;
    }
    case "StepDropped": {
      const id = num(d.n);
      if (!j || !j.steps.some((x) => x.n === id && (x.status === "pending" || x.status === "active"))) break;
      put(activate({ ...j, steps: j.steps.map((x) => (x.n === id ? { ...x, status: "dropped", closedAt: at, reason: String(d.reason ?? "").slice(0, 200) } : x)) }, at, id ?? undefined));
      break;
    }
    case "JobClosed": if (j) { const o = str(d.outcome); close(o === "blocked" || o === "failed" || o === "dropped" || o === "moved" ? o : "done", str(d.reason) ?? o ?? "closed"); } break;
    case "AgentGone": for (const o of jobs.filter((x) => x.closedAt == null)) { j = o; const ph = n.reported?.phase; close(ph === "blocked" || ph === "failed" ? ph : openSteps(o).length ? "dropped" : "done", "despawn"); } break; // close-out: nothing stays open on a gone agent
    case "JobGraded": { const id = num(d.job); jobs = jobs.map((x) => (x.id === id ? { ...x, grade: num(d.grade), gradeNote: str(d.note) } : x)); break; }
  }
  if (!jobs.length) return;
  n.jobs = jobs; n.tasks = tasksOf(currentJob(n));
}
