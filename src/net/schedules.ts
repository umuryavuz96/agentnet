// Scheduled jobs (docs/schedules.md): the service keeps them, times them and hands each run to the agent through the owner queue
// (ownerPlugin.ts). That queue is on disk, wakes a sleeping agent, waits for the end of a running turn and hands an item over at
// most once. So a run is one queue item (its nonce names the run), and this module only decides when to put it in and how it ended.
// Once: one transaction moves the job's next time, writes the run and queues the prompt. Before it the job is still due, after it
// the run is on disk; a service restart never repeats it.
import { autoPrompt, markOf } from "../core/autoPrompts";
import { db, schema } from "../core/db";
import { logEvent } from "../core/logger";
import { held } from "../core/slowLog";
import { PROMPT_MAX } from "./ownerChat";
import { ownerPush, ownerQueued, ownerTook, ownerWithdraw } from "./ownerPlugin";
import { isDirector } from "./roles";
import { byName, releaseOwnerHold } from "./routes";
import { NAME_MAX, nextTime, parseWhen, plainOf, serviceZone, zoneOk } from "./scheduleTime";
import { desiredOf, flush, get, lastSeq } from "./store";

schema(
  `CREATE TABLE IF NOT EXISTS schedules (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, agent_id TEXT NOT NULL, name TEXT NOT NULL, prompt TEXT NOT NULL,
     cron TEXT NOT NULL, tz TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0, paused_why TEXT, next_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS schedule_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER NOT NULL, agent_id TEXT NOT NULL, by TEXT NOT NULL, due_at INTEGER NOT NULL, state TEXT NOT NULL,
     times INTEGER NOT NULL DEFAULT 1, detail TEXT, seq INTEGER NOT NULL DEFAULT 0, started_at INTEGER, ended_at INTEGER)`,
  "CREATE INDEX IF NOT EXISTS schedule_runs_job ON schedule_runs (job_id, id)");

/** A run starts at most this long after its time: a late service start, a busy agent, an agent that is not there. Then it is missed. */
export const LATE_MS = 3600_000;
const START_MS = 5 * 60_000;  // handed over, but no turn began
const UNSEEN_MS = 60_000;     // a turn that is over without its end event: wait this long for the event
const TICK_MS = 5_000, KEEP_RUNS = 50, COUNT_MAX = 1000;

export type RunState = "waiting" | "running" | "ran" | "missed" | "failed";
export interface Run { id: number; state: RunState; by: "schedule" | "owner"; dueAt: number; startedAt: number | null; endedAt: number | null; ms: number | null; times: number; detail: string | null }
export interface Job { id: number; agent: string; name: string; cron: string; text: string | null; tz: string; prompt: string; state: "on" | "paused"; pausedWhy: string | null; nextAt: number | null; createdAt: number; updatedAt: number; lastRun: Run | null }
export interface Refused { error: string; status: 404 | 409 | 422; field?: string }
interface JobRow { id: number; agent: string; agent_id: string; name: string; prompt: string; cron: string; tz: string; paused: number; paused_why: string | null; next_at: number | null; created_at: number; updated_at: number }
interface RunRow { id: number; job_id: number; agent_id: string; by: "schedule" | "owner"; due_at: number; state: RunState; times: number; detail: string | null; seq: number; started_at: number | null; ended_at: number | null }

// ---------- reads ----------
const rowOf = (id: number) => db().query("SELECT * FROM schedules WHERE id = ?").get(id) as JobRow | null;
const runRows = (job: number, limit: number) => db().query("SELECT * FROM schedule_runs WHERE job_id = ? ORDER BY id DESC LIMIT ?").all(job, limit) as RunRow[];
const openRun = (job: number) => db().query("SELECT * FROM schedule_runs WHERE job_id = ? AND state IN ('waiting', 'running')").get(job) as RunRow | null;
const pubRun = (r: RunRow): Run => ({ id: r.id, state: r.state, by: r.by, dueAt: r.due_at, startedAt: r.started_at, endedAt: r.ended_at, ms: r.started_at && r.ended_at ? r.ended_at - r.started_at : null, times: r.times, detail: r.detail });
const pubJob = (j: JobRow): Job => {
  const last = runRows(j.id, 1)[0];
  return { id: j.id, agent: j.agent, name: j.name, cron: j.cron, text: plainOf(j.cron), tz: j.tz, prompt: j.prompt, state: j.paused ? "paused" : "on", pausedWhy: j.paused_why, nextAt: j.next_at, createdAt: j.created_at, updatedAt: j.updated_at, lastRun: last ? pubRun(last) : null };
};
export const listJobs = (agent?: string): Job[] => (db().query("SELECT * FROM schedules WHERE ?1 IS NULL OR agent = ?1 ORDER BY id").all(agent ?? null) as JobRow[]).map(pubJob);
export const jobById = (id: number): Job | null => { const j = rowOf(id); return j && pubJob(j); };
export const runsOf = (id: number): Run[] => runRows(id, KEEP_RUNS).map(pubRun);

// ---------- may the agent get a run now ----------
const GONE = "The agent is gone.", STOPPED = "The agent is stopped.", HELD = "The agent waits for you after a Stop.", OFF = "agentnet was off.";
/** The live row a job belongs to. A new agent of the same name is another agent, unless the name is a role that stays. */
function agentOf(j: JobRow) {
  const a = byName(j.agent);
  return a && desiredOf(a.id) !== "retired" && (a.id === j.agent_id || isDirector(a) || a.standing) ? a : null;
}
/** Why the agent may not be woken or given a run, or null. */
function barred(j: JobRow): string | null {
  const a = agentOf(j);
  return !a ? GONE : desiredOf(a.id) === "stopped" ? STOPPED : get(a.id)?.ownerHoldAt ? HELD : null;
}

// ---------- one run ----------
const nonceOf = (run: number) => `schedule-${run}`;
/** The first words of a run's prompt: the turn it starts is found by them. */
const headOf = (run: number) => `Run ${run} of the scheduled job `;
const clock = (tz: string, t: number) => new Intl.DateTimeFormat("sv-SE", { timeZone: tz, dateStyle: "short", timeStyle: "short" }).format(t);
const textOf = (j: JobRow, r: Pick<RunRow, "id" | "by" | "due_at">) => autoPrompt("schedule",
  `${headOf(r.id)}"${j.name}" (${r.by === "owner" ? "the owner pressed Run now" : `due ${clock(j.tz, r.due_at)}`}). The owner wrote the job earlier; nobody typed this now.\n\n${j.prompt}`);

/** Write the run and queue its prompt. Runs inside the caller's transaction. */
function queueRun(j: JobRow, by: RunRow["by"], due: number, now: number): number {
  const a = agentOf(j)!;
  const id = Number(db().run("INSERT INTO schedule_runs (job_id, agent_id, by, due_at, state, seq) VALUES (?, ?, ?, ?, 'waiting', ?)", [j.id, a.id, by, due, lastSeq()]).lastInsertRowid);
  db().run("UPDATE schedules SET agent_id = ? WHERE id = ?", [a.id, j.id]);
  db().run("DELETE FROM schedule_runs WHERE job_id = ?1 AND id NOT IN (SELECT id FROM schedule_runs WHERE job_id = ?1 ORDER BY id DESC LIMIT ?2)", [j.id, KEEP_RUNS]);
  try { ownerPush(a.name, { nonce: nonceOf(id), text: textOf(j, { id, by, due_at: due }), at: now }); }
  catch (e) { try { ownerWithdraw(a.name, nonceOf(id)); } catch { /* the disk fails for both; the memory is clean */ } throw e; } // the transaction goes back, so the queue must too
  return id;
}
/** Times the agent never got. The same miss in a row is one line with a count. */
function miss(j: JobRow, due: number, detail: string, now: number, times = 1) {
  const last = runRows(j.id, 1)[0];
  if (last?.state === "missed" && last.detail === detail) db().run("UPDATE schedule_runs SET times = times + ?, due_at = ?, ended_at = ? WHERE id = ?", [times, due, now, last.id]);
  else db().run("INSERT INTO schedule_runs (job_id, agent_id, by, due_at, state, times, detail, ended_at) VALUES (?, ?, 'schedule', ?, 'missed', ?, ?, ?)", [j.id, j.agent_id, due, times, detail, now]);
}
const end = (r: RunRow, state: RunState, detail: string | null, at: number) => db().run("UPDATE schedule_runs SET state = ?, detail = ?, ended_at = ? WHERE id = ?", [state, detail, at, r.id]);
const pauseRow = (id: number, why: string | null, now: number) => db().run("UPDATE schedules SET paused = 1, paused_why = ?, next_at = NULL, updated_at = ? WHERE id = ?", [why, now, id]);

// ---------- the clock ----------
/** What is due of a job: the newest time that may still run, the older ones, and the next time. */
function dueOf(j: JobRow, now: number) {
  const step = (t: number) => nextTime(j.cron, j.tz, t), oldest = now - LATE_MS;
  let t = j.next_at, missed = 0, missedAt = 0, run: number | null = null;
  while (t !== null && t < oldest && missed < COUNT_MAX) { missed++; missedAt = t; t = step(t); }
  if (t !== null && t < oldest) t = step(oldest - 1); // a very long time off: the count stops, the clock goes on
  while (t !== null && t <= now) { if (run !== null) { missed++; missedAt = run; } run = t; t = step(t); }
  return { run, missed, missedAt, next: t };
}
function fire(j: JobRow, now: number) {
  const d = dueOf(j, now);
  db().transaction(() => {
    if (!db().run("UPDATE schedules SET next_at = ? WHERE id = ? AND next_at = ? AND paused = 0", [d.next, j.id, j.next_at]).changes) return;
    if (d.missed) miss(j, d.missedAt, OFF, now, d.missed);
    const no = barred(j);
    if (d.run !== null) {
      const why = no ?? (openRun(j.id) ? "The last run was not finished." : null);
      if (why) miss(j, d.run, why, now); else queueRun(j, "schedule", d.run, now);
    }
    if (no === GONE) pauseRow(j.id, GONE, now);
  })();
}

// ---------- how a run ended ----------
interface Ev { seq: number; type: string; ts: number; turn: string | null; reason: string | null; snippet: string | null; state: string | null }
const eventsSince = (r: RunRow) => db().query(`SELECT seq, type, ts, json_extract(data, '$.turn') AS turn, json_extract(data, '$.reason') AS reason, json_extract(data, '$.snippet') AS snippet, json_extract(data, '$.state') AS state
  FROM agent_events WHERE agent_id = ? AND seq > ? AND type IN ('TurnStarted', 'TurnEnded', 'AgentRestarted', 'AgentGone', 'AgentSlept', 'AgentFailed', 'ActivityReconciled') ORDER BY seq`).all(r.agent_id, r.seq) as Ev[];

function settleWaiting(j: JobRow, r: RunRow, now: number) {
  const nonce = nonceOf(r.id);
  if (ownerTook(j.agent, nonce, now)) { db().run("UPDATE schedule_runs SET state = 'running', started_at = ? WHERE id = ?", [now, r.id]); settleRunning({ ...r, started_at: now }, now); return; }
  const late = now - r.due_at > LATE_MS, s = get(r.agent_id);
  const why = barred(j) ?? (!ownerQueued(j.agent, nonce) ? "It was taken out of the queue." : !late ? null : s?.life === "live" && s.state === "working" ? "The agent was busy for 1 hour." : "The agent was not connected for 1 hour.");
  if (!why) return;
  ownerWithdraw(j.agent, nonce); end(r, "missed", why, now);
}
function settleRunning(r: RunRow, now: number) {
  const evs = eventsSince(r), handed = r.started_at!, starts = evs.filter((e) => e.type === "TurnStarted"), head = `${markOf("schedule")} ${headOf(r.id)}`;
  // The turn is known by its first words. When it took other prompts along, the first one after the hand-over is it.
  const start = starts.find((e) => e.snippet?.startsWith(head)) ?? (now - handed > UNSEEN_MS ? starts.find((e) => e.ts >= handed - TICK_MS) : undefined);
  if (!start) { if (now - handed > START_MS && !get(r.agent_id)?.turn) end(r, "failed", "The agent did not start it.", now); return; }
  const over = evs.find((e) => e.type === "TurnEnded" && e.turn === start.turn && e.reason !== "closed-by-server"), began = () => db().run("UPDATE schedule_runs SET started_at = ? WHERE id = ?", [start.ts, r.id]);
  if (over) { began(); end(r, over.reason === "aborted" || over.reason === "error" ? "failed" : "ran", over.reason === "aborted" ? "The run was stopped." : over.reason === "error" ? "The turn ended with an error." : null, over.ts); return; }
  const cut = evs.find((e) => e.seq > start.seq && (e.type === "ActivityReconciled" ? e.state === "idle" : e.type !== "TurnEnded"));
  if (!cut || now - cut.ts <= UNSEEN_MS) return;
  began(); end(r, "failed", cut.type === "TurnStarted" || cut.type === "ActivityReconciled" ? "agentnet did not see the end of the run." : "The session ended during the run.", cut.ts);
}

/** One look at the clock: first how open runs go on, then what is due. One bad job never stops the others. */
export function scheduleTick(now = Date.now()) {
  const safe = (job: number, fn: () => void) => { try { fn(); } catch (e) { logEvent("error", "scheduled job failed in the service", { job, error: String(e) }); } };
  flush();
  for (const r of db().query("SELECT * FROM schedule_runs WHERE state IN ('waiting', 'running') ORDER BY id").all() as RunRow[]) safe(r.job_id, () => { if (r.state === "waiting") settleWaiting(rowOf(r.job_id)!, r, now); else settleRunning(r, now); });
  for (const j of db().query("SELECT * FROM schedules WHERE paused = 0 AND next_at <= ? ORDER BY next_at, id").all(now) as JobRow[]) safe(j.id, () => fire(j, now));
}
export function startSchedules() {
  if (process.env.AGENTNET_SWEEP === "0") { logEvent("info", "agentnet: scheduled jobs off (AGENTNET_SWEEP=0)"); return; }
  setInterval(() => held("tick schedules", () => scheduleTick()), TICK_MS);
}

// ---------- the owner's actions ----------
type Fields = Partial<Record<"name" | "when" | "prompt" | "tz", unknown>>;
const no = (error: string, status: Refused["status"], field?: string): Refused => ({ error, status, ...(field ? { field } : {}) });
/** The given fields, checked. A field that is not given is not in the answer. */
function check(b: Fields): { name?: string; prompt?: string; cron?: string; tz?: string } | Refused {
  const out: { name?: string; prompt?: string; cron?: string; tz?: string } = {};
  if (b.name !== undefined) {
    const name = typeof b.name === "string" ? b.name.replace(/\s+/g, " ").trim() : "";
    if (!name) return no("Give the job a name.", 422, "name");
    if (name.length > NAME_MAX) return no(`The name is too long (${NAME_MAX} characters at most).`, 422, "name");
    out.name = name;
  }
  if (b.prompt !== undefined) {
    const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
    if (!prompt) return no("Write what the agent must do.", 422, "prompt");
    if (Buffer.byteLength(prompt) > PROMPT_MAX) return no("The prompt is too long (8 kB at most).", 422, "prompt");
    out.prompt = prompt;
  }
  if (b.tz !== undefined) { if (!zoneOk(b.tz)) return no("This time zone is not known. Use a name such as Europe/Amsterdam.", 422, "tz"); out.tz = b.tz; }
  if (b.when !== undefined) { const w = parseWhen(typeof b.when === "string" ? b.when : ""); if ("error" in w) return no(w.error, 422, "when"); out.cron = w.cron; }
  return out;
}
const noAgent = (name: string, status: 404 | 409) => no(`There is no agent "${name}".`, status, "agent");

/** What the owner typed for `when`, as both forms and the next times. */
export function previewWhen(b: Fields, now = Date.now()) {
  const f = check({ when: b.when ?? "", tz: b.tz ?? serviceZone() }); if ("error" in f) return f;
  const next: number[] = [];
  for (let t = nextTime(f.cron!, f.tz!, now); t !== null && next.length < 3; t = nextTime(f.cron!, f.tz!, t)) next.push(t);
  return { cron: f.cron!, text: plainOf(f.cron!), tz: f.tz!, next };
}
export function addJob(b: Fields & { agent?: unknown }, now = Date.now()): Job | Refused {
  const a = typeof b.agent === "string" ? byName(b.agent) : null;
  if (!a) return noAgent(String(b.agent ?? ""), 404);
  const f = check({ name: b.name ?? "", when: b.when ?? "", prompt: b.prompt ?? "", tz: b.tz ?? serviceZone() }); if ("error" in f) return f;
  const id = db().run("INSERT INTO schedules (agent, agent_id, name, prompt, cron, tz, next_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [a.name, a.id, f.name!, f.prompt!, f.cron!, f.tz!, nextTime(f.cron!, f.tz!, now), now, now]).lastInsertRowid;
  return jobById(Number(id))!;
}
const missing = no("There is no such job.", 404);
export function editJob(id: number, b: Fields, now = Date.now()): Job | Refused {
  const j = rowOf(id); if (!j) return missing;
  const f = check(b); if ("error" in f) return f;
  const n = { ...j, ...f }, moved = n.cron !== j.cron || n.tz !== j.tz;
  db().run("UPDATE schedules SET name = ?, prompt = ?, cron = ?, tz = ?, next_at = ?, updated_at = ? WHERE id = ?", [n.name, n.prompt, n.cron, n.tz, moved && !j.paused ? nextTime(n.cron, n.tz, now) : j.next_at, now, id]);
  return jobById(id)!;
}
/** A run that still waits is taken back; one the agent has goes on. */
function takeBack(j: JobRow, why: string, now: number) { const r = openRun(j.id); if (r?.state === "waiting" && ownerWithdraw(j.agent, nonceOf(r.id))) end(r, "missed", why, now); }
export function pauseJob(id: number, now = Date.now()): Job | Refused {
  const j = rowOf(id); if (!j) return missing;
  if (!j.paused) { takeBack(j, "You paused the job.", now); pauseRow(id, null, now); }
  return jobById(id)!;
}
export function resumeJob(id: number, now = Date.now()): Job | Refused {
  const j = rowOf(id); if (!j) return missing;
  const a = byName(j.agent); if (!a) return noAgent(j.agent, 409);
  if (j.paused) db().run("UPDATE schedules SET paused = 0, paused_why = NULL, agent_id = ?, next_at = ?, updated_at = ? WHERE id = ?", [a.id, nextTime(j.cron, j.tz, now), now, id]);
  return jobById(id)!;
}
export function removeJob(id: number, now = Date.now()): boolean {
  const j = rowOf(id); if (!j) return false;
  takeBack(j, "", now);
  db().transaction(() => { db().run("DELETE FROM schedule_runs WHERE job_id = ?", [id]); db().run("DELETE FROM schedules WHERE id = ?", [id]); })();
  return true;
}
/** Run now: the owner speaks, so an agent that waits for the owner goes on. A stopped one must be started first. */
export function runNow(id: number, now = Date.now()): { job: Job; run: Run } | Refused {
  const j = rowOf(id); if (!j) return missing;
  const why = barred(j); if (why && why !== HELD) return no(why, 409);
  if (openRun(id)) return no("The last run is not finished.", 409);
  db().transaction(() => queueRun(j, "owner", now, now))();
  releaseOwnerHold(j.agent, now);
  const job = jobById(id)!;
  return { job, run: job.lastRun! };
}
