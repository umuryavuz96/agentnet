// Step 7b: the server finishes an agent on its accepted done report (after a reachable wait for its boss, AGENT-1171), and an agent that checks results also on its failed report (docs/internal/one-folder/SPEC-step7b-despawn.md).
// In the same request: a provisional auto grade with notes and the cost record, the handover file, cleanup of the agent's processes and
// bg jobs (a keep-list is honoured, worktrees are only listed here; owned.ts removes them later), unfinished-work warnings, one message per dependent, despawn through
// retireAgent, the onDespawn handlers and one AgentFinished event. Root reviews afterwards: the review bucket (auto grades not yet
// confirmed) pings root's session every review_ping_min minutes while it is not empty, and never when it is empty.
// Every process listing and signal goes through `Procs`, so tests never touch real processes.
import { held } from "../core/slowLog";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir, ROOT } from "../core/config";
import { agentRecordsDir, legacyRecordsDir } from "../core/layout";
import { db } from "../core/db";
import { logEvent } from "../core/logger";
import { runLater } from "../core/run";
import { ownedRunning, stopJob } from "./bgjobs";
import { jobsOf, openAsks, openJob, openSteps, type Ask, type Job } from "./jobs";
import { checksResult } from "./leads";
import { rubric } from "./rubric";
import { ADMIN, byName, enqueueMessage, goodPid, inTree, resolveTo, retireAgent, type AgentRow } from "./routes";
import { clearAutoGrade, jobScoreRow, recomputeGoalsOf, recomputeRow, reviewBucket, setAutoGrade, storeActuals, storeRubric, verifyOf, windowCost } from "./scores";
export { recomputeGoalsOf, recomputeRow, verifyOf };
/** Step 8a: root's grade or confirm replaced an auto grade (fired from scores.ts); lines.ts re-runs keep/revert on it. */
export { onRegrade, type Regrade } from "./scores";
import { all, emit, flush, get } from "./store";
import { clearPendingKill, markPendingKill } from "./sweep";
import { workOf } from "./agentHome";
import { gitLater, worktreesAfter } from "./owned";
import { trailsDir } from "./trails";
import { realTmux, underTest, type Tmux } from "./windows";
import { ownsRow, ownsSession } from "./owns";
import { readSession } from "../runtime/tmuxBin";
import { directorPid, homeSession } from "./paneOf";

// ---------- the grade ----------
export type { Signals } from "./rubric";
import type { Signals } from "./rubric";
export { gradeOfPoints, outcomePart, rubric, type RubricParts, type RubricSignals } from "./rubric";
export const signalNote = (s: Signals) => `auto: ${s.verified}/${s.steps} steps verified, ${s.refusals} refusal${s.refusals === 1 ? "" : "s"}, ${s.failedChecks} failed check${s.failedChecks === 1 ? "" : "s"}${s.expected ? `, ${s.expected} expected` : ""}`;
const failed = (v: string) => /\bFAIL(ED|URE)?\b/.test(v) || /\b[1-9]\d* fail/i.test(v); // same test as evidence.ts
/** A failed check line is named by an `expected:` line of its step: one contains the other (case-insensitive). A short `expected:`
 *  ("fail") names nothing, so it cannot blank every failed check. */
const namedBy = (check: string, exp: string[]) => { const c = check.toLowerCase().trim(); return exp.some((x) => (x.length >= 6 && c.includes(x)) || (c.length >= 6 && x.includes(c))); };
/** The signals of a closed job: its done steps, their proof, and the Refused events (not the work gate) since the job opened.
 *  `checker` (leads.ts checksResult): its FAIL check lines are its findings, so they are not failed checks. */
export function signalsOf(agentId: string, job: Job, checker = false): Signals {
  const done = job.steps.filter((x) => x.status === "done");
  const refusals = (db().query("SELECT data FROM agent_events WHERE agent_id = ? AND type = 'Refused' AND ts >= ?").all(agentId, job.openedAt) as { data: string }[])
    .filter((r) => { try { const rule = (JSON.parse(r.data) as { rule?: string }).rule; return rule !== "gate"; } catch { return true; } }).length;
  let failedChecks = 0, expected = 0;
  for (const x of checker ? [] : done) {
    const exp = x.evidence.filter((e) => e.kind === "expected").map((e) => e.value.toLowerCase().trim());
    for (const e of x.evidence) if (e.kind === "check" && failed(e.value)) { if (namedBy(e.value, exp)) expected++; else failedChecks++; }
  }
  // Refused events are the agent's real mistakes on our server: `expected:` never excludes them (root msg 7332).
  return { steps: done.length, verified: done.filter((x) => x.evidence.some((e) => e.ok === true)).length, refusals, failedChecks, ...(expected ? { expected } : {}) };
}

// ---------- processes ----------
export interface ProcRow { pid: number; ppid: number; command: string; /** AGENTNET_AGENT from its env; undefined when the env could not be read. */ agent?: string | null; /** AGENTNET_TOKEN_FILE from its env: which home started it. */ tokenFile?: string | null; keep?: boolean }
export interface Procs {
  /** Same-user processes. The three reads may answer later: nothing holds the loop while the machine is listed. */
  table(): ProcRow[] | Promise<ProcRow[]>;
  panePids(session: string): number[] | Promise<number[]>;
  portPids(port: number): number[] | Promise<number[]>;
  signal(pid: number, sig: "SIGTERM" | "SIGKILL"): void;
  alive(pid: number): boolean;
  later(fn: () => void, ms: number): void;
  killSession(session: string): void;
  /** Reads the session's home mark (owns.ts); a machine without it reads none. */
  tmux?: Tmux;
}
const text = async (cmd: string[]) => { const r = await runLater(cmd); return r.code === 0 ? r.out : ""; };
/** `ps -E` separates variables by a space and a path may hold one: a value ends where the next `NAME=` starts. */
export const tagOf = (env: string) => ({ tokenFile: /(?:^|\s|\0)AGENTNET_TOKEN_FILE=([^\0\n]*?)(?=\0|\n|\s+[A-Za-z_][A-Za-z0-9_]*=|\s*$)/.exec(env)?.[1] || null, agent: /(?:^|\s|\0)AGENTNET_AGENT=([a-z0-9][a-z0-9-]*)(?=\s|\0|$)/.exec(env)?.[1] ?? null, keep: /(?:^|\s|\0)AGENTNET_KEEP=1(?=\s|\0|$)/.test(env) });
/** The real machine. Under `bun test` it sees nothing and signals nothing: a fixture named like a live agent must never reach it. */
export function realProcs(inert: () => boolean = underTest): Procs {
  return {
    async table() {
      if (inert()) return [];
      const uid = process.getuid?.() ?? -1, rows: ProcRow[] = [];
      const [plain, tagged] = await Promise.all([text(["/bin/ps", "-A", "-ww", "-o", "pid=,ppid=,uid=,command="]), process.platform === "darwin" ? text(["/bin/ps", "-A", "-E", "-ww", "-o", "pid=,command="]) : ""]);
      for (const l of plain.split("\n")) {
        const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s(.*)$/.exec(l); if (!m || Number(m[3]) !== uid) continue;
        rows.push({ pid: Number(m[1]), ppid: Number(m[2]), command: m[4]!, agent: undefined });
      }
      if (process.platform === "darwin") { // ps -E appends the environment after the arguments: read only what comes after the command
        const withEnv = new Map<number, string>();
        for (const l of tagged.split("\n")) { const m = /^\s*(\d+)\s(.*)$/.exec(l); if (m) withEnv.set(Number(m[1]), m[2]!); }
        if (withEnv.size) for (const r of rows) { const e = withEnv.get(r.pid); if (e != null) Object.assign(r, tagOf(e.startsWith(r.command) ? e.slice(r.command.length) : "")); }
      } else for (const r of rows) { try { Object.assign(r, tagOf(readFileSync(`/proc/${r.pid}/environ`, "utf8"))); } catch { /* gone or not ours */ } }
      return rows;
    },
    panePids: async (session) => inert() ? [] : (await readSession(session, ["list-panes", "-t", `=${session}:`, "-F", "#{pane_pid}"])).out.split("\n").map((x) => Number(x.trim())).filter((n) => n > 1),
    portPids: async (port) => inert() ? [] : (await text(["lsof", "-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"])).split("\n").map(Number).filter((n) => n > 1),
    signal: (pid, sig) => { if (!inert() && goodPid(pid)) try { process.kill(pid, sig); } catch { /* gone */ } },
    alive: (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as { code?: string }).code === "EPERM"; } },
    later: (fn, ms) => { setTimeout(() => { try { fn(); } catch { /* gone */ } }, ms).unref?.(); },
    killSession: (session) => { if (!inert()) realTmux.run(["kill-session", "-t", `=${session}`]); },
    tmux: realTmux,
  };
}
export const realGit = gitLater;

export interface Keep { pid?: number; port?: number; reason: string }
export const keepsOf = (a: Pick<AgentRow, "keep_list">): Keep[] => { try { const l = JSON.parse(a.keep_list ?? "[]"); return Array.isArray(l) ? l : []; } catch { return []; } };
export interface Stopped { pid: number; command: string; port?: number; signal: "SIGTERM"; bgjob?: string }
export interface Kept { pid: number; command: string; reason: string; port?: number }
export const STOP_GRACE_MS = 5000;
const liveOthers = (a: AgentRow) => all().filter((s) => s.id !== a.id && s.life !== "gone" && s.life !== "failed");
const homeOf = (s: Parameters<typeof homeSession>[0]) => { const h = homeSession(s); return h ? [h] : []; };
/** What the machine holds for one finish. It is read first; the decision and the signals then run with no wait between them. */
export interface Seen { rows: ProcRow[]; panes: Map<string, number[]>; ports: Map<number, number[]> }
export async function look(a: AgentRow, d: Procs): Promise<Seen> {
  const rows = await d.table(); // the table first: a session started after it has no process in it
  const sessions = [a, ...liveOthers(a)].flatMap(homeOf), ports = keepsOf(a).flatMap((k) => (k.port ? [k.port] : []));
  const read = async <K>(keys: K[], f: (k: K) => number[] | Promise<number[]>) => new Map(await Promise.all(keys.map(async (k) => [k, await f(k)] as const)));
  const [panes, held] = await Promise.all([read(sessions, (s) => d.panePids(s)), read(ports, (p) => d.portPids(p))]);
  return { rows, panes, ports: held };
}
/** Which processes belong to the agent (its pane tree + same-user processes tagged AGENTNET_AGENT=<name> with the row's own
 *  AGENTNET_TOKEN_FILE: a name alone also matches another home's agent), minus the ones never touched
 *  (the server, root, pid 1, other agents' pane trees), split into kept and to-stop. Pure over `seen`: nothing is signalled here. */
export function collect(a: AgentRow, seen: Seen, serverPid = process.pid): { stop: Stopped[]; kept: Kept[] } {
  const rows = seen.rows, byPid = new Map(rows.map((r) => [r.pid, r])), ppid = (p: number) => byPid.get(p)?.ppid ?? null;
  const home = (s: Parameters<typeof homeSession>[0]) => homeOf(s).flatMap((h) => seen.panes.get(h) ?? []);
  const own = home(a);
  const others = liveOthers(a).flatMap(home);
  const rootPid = directorPid();
  const never = new Set<number>([1, serverPid, ...(rootPid ? [rootPid] : [])]);
  const keepPid = new Map<number, Keep>();
  for (const k of keepsOf(a)) { if (k.pid) keepPid.set(k.pid, k); if (k.port) for (const p of seen.ports.get(k.port) ?? []) keepPid.set(p, k); }
  const cands = new Map<number, ProcRow>();
  for (const p of own) cands.set(p, byPid.get(p) ?? { pid: p, ppid: 0, command: "" });
  for (const r of rows) if ((r.agent === a.name && !!r.tokenFile && r.tokenFile === a.token_file) || inTree(r.pid, own, ppid)) cands.set(r.pid, r);
  const stop: Stopped[] = [], kept: Kept[] = [];
  for (const r of cands.values()) {
    if (never.has(r.pid) || !goodPid(r.pid) || (others.length && inTree(r.pid, others, ppid))) continue;
    const k = keepPid.get(r.pid);
    if (k || r.keep) kept.push({ pid: r.pid, command: r.command.slice(0, 120), reason: k?.reason ?? "AGENTNET_KEEP=1", ...(k?.port ? { port: k.port } : {}) });
    else stop.push({ pid: r.pid, command: r.command.slice(0, 120), signal: "SIGTERM" });
  }
  return { stop, kept };
}
/** Stop what `collect` found and the agent's running bg jobs (bgjobs.ts stop path); SIGKILL after 5 s; the tmux session last. */
export function cleanup(a: AgentRow, seen: Seen, d: Procs, serverPid: number): { stopped: Stopped[]; kept: Kept[] } {
  if (!ownsRow(a.id)) return { stopped: [], kept: [] };
  const home = homeSession(a), ours = () => !home || !d.tmux || ownsSession(a.id, home, d.tmux);
  if (home && !ours()) seen.panes.set(home, []); // its panes are another home's processes
  const { stop, kept } = collect(a, seen, serverPid), keptPids = new Set(kept.map((k) => k.pid)), stopPids = new Set(stop.map((s) => s.pid));
  for (const s of stop) { d.signal(s.pid, "SIGTERM"); d.later(() => { if (d.alive(s.pid)) d.signal(s.pid, "SIGKILL"); }, STOP_GRACE_MS); }
  const never = new Set([1, serverPid]);
  for (const j of ownedRunning(a.name, d.alive)) {
    if (keptPids.has(j.pid) || never.has(j.pid)) continue;
    if (stopPids.has(j.pid)) { const s = stop.find((x) => x.pid === j.pid)!; s.bgjob = j.id; continue; } // already signalled above
    if (stopJob(j.id, d, STOP_GRACE_MS)) stop.push({ pid: j.pid, command: j.desc, signal: "SIGTERM", bgjob: j.id });
  }
  markPendingKill(a.id, Date.now() + STOP_GRACE_MS + 500); // a restart before the timer fires: the boot sweep does the kill (sweep.ts)
  d.later(() => { if (home && ours()) d.killSession(home); clearPendingKill(a.id); }, STOP_GRACE_MS + 500);
  return { stopped: stop, kept };
}
/** Unfinished work, never blocking: one line per dirty repo in the project (the project itself, or the repos one level down), and open steps. */
async function warningsOf(a: AgentRow, job: Job | null, git: typeof realGit): Promise<string[]> {
  const out: string[] = [];
  const at = workOf(a) ?? a.project;
  if (at && existsSync(at)) {
    const repos = await git(["rev-parse", "--show-toplevel"], at) != null ? [at]
      : (() => { try { return readdirSync(at).map((n) => join(at, n)).filter((p) => existsSync(join(p, ".git"))); } catch { return []; } })();
    for (const r of repos) { const n = (await git(["status", "--porcelain"], r) ?? "").split("\n").filter(Boolean).length; if (n) out.push(`${r}: ${n} uncommitted file${n > 1 ? "s" : ""}`); }
  }
  const open = job ? openSteps(job) : [];
  if (open.length) out.push(`${open.length} open step${open.length > 1 ? "s" : ""}: ${open.map((x) => `${job!.id}.${x.n} ${x.text.slice(0, 60)}`).join("; ")}`);
  return out;
}

// ---------- handover ----------
export const recordsDir = (name: string) => agentRecordsDir(name, ROOT);
const list = (x: unknown): string[] => (Array.isArray(x) ? x.map(String) : typeof x === "string" && x.trim() ? [x] : []).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
/** Gotchas from the agent's decision notes written since its spawn. */
function noteGotchas(a: AgentRow): string[] {
  const out: string[] = [];
  try {
    for (const f of readdirSync(trailsDir()).filter((n) => n.includes(`-${a.name}-`) && n.endsWith(".md"))) {
      const p = join(trailsDir(), f); if (statSync(p).mtimeMs < a.spawned_at) continue;
      const md = readFileSync(p, "utf8"); if (!new RegExp(`^agent: ${a.name}$`, "m").test(md)) continue;
      const sec = /\n## Gotchas\n([\s\S]*?)(?:\n## |\s*$)/.exec(md)?.[1] ?? "";
      out.push(...sec.split("\n").map((l) => l.replace(/^\s*-\s*/, "").trim()).filter(Boolean));
    }
  } catch { /* no notes */ }
  return out;
}
function writeHandover(a: AgentRow, report: string, gotchas: unknown, warnings: string[]): string {
  const d = recordsDir(a.name); mkdirSync(d, { recursive: true, mode: 0o700 });
  const file = join(d, `handover-${a.gen}.md`), g = [...new Set([...list(gotchas), ...noteGotchas(a)])];
  const sec = (h: string, l: string[]) => (l.length ? `\n## ${h}\n${l.map((x) => `- ${x}`).join("\n")}\n` : "");
  writeFileSync(file, `# Handover: ${a.name} gen ${a.gen}\n\n## Last report\n${report.trim()}\n${sec("Warnings", warnings)}${sec("Gotchas", g)}`, { mode: 0o600 });
  return file;
}
/** The newest handover of a name, cut to `max` bytes: the next spawn of that name gets it in its boot prompt, after the trails. */
export function handoverFor(name: string, max = 2000): string {
  try {
    // newest gen wins; on a tie the new dir wins (listed first, stable sort)
    const ls = (d: string) => { try { return readdirSync(d).map((n) => ({ d, m: /^handover-(\d+)\.md$/.exec(n) })).filter((x): x is { d: string; m: RegExpExecArray } => !!x.m); } catch { return []; } };
    const f = [...ls(recordsDir(name)), ...ls(legacyRecordsDir(name, ROOT))].sort((x, y) => Number(y.m[1]) - Number(x.m[1]))[0]; // one-folder fallback: remove after 0.7
    if (!f) return "";
    const t = readFileSync(join(f.d, f.m[0]), "utf8"), b = Buffer.from(t);
    return b.length <= max ? t : b.subarray(0, max - 20).toString("utf8").replace(/�+$/, "") + "\n[handover cut]";
  } catch { return ""; }
}

// ---------- dependents ----------
const SERVICE = (): AgentRow => ({ ...ADMIN, id: "@agentnet", name: "agentnet" }); // lazy: routes.ts imports this module
export const toRoot = (body: string, subject: string) => { const r = resolveTo("root"); const s = r ? enqueueMessage(SERVICE(), r, body, "info", null, subject) : null; if (!s || s.state === "gone") enqueueMessage(SERVICE(), ADMIN, body, "info", null, subject); };
const lastCommit = (job: Job | null) => job?.steps.flatMap((x) => x.evidence).filter((e) => e.kind === "commit").at(-1)?.value.split(/\s/)[0] ?? "none";
/** (a) Senders of asks that were open when the closing report came in (the report closed them): one message each, the boss excluded (it has the report).
 *  (b) Live agents holding an open ask FROM this agent: the ask closes with reason "finished" and the holder is told no answer is needed.
 *  One message per agent, both reasons merged. Returns the names told. */
function tellDependents(a: AgentRow, job: Job | null, report: string, asksAtReport: Ask[]): string[] {
  const head = `${a.name} finished. Last commit ${lastCommit(job)}. Report: ${report.replace(/\s+/g, " ").trim().slice(0, 200)}`;
  const msgs = new Map<string, string[]>();
  for (const k of asksAtReport) if (k.from !== a.boss && k.from !== a.name) msgs.set(k.from, msgs.get(k.from) ?? []);
  for (const s of all()) {
    if (s.id === a.id || s.life === "gone" || s.life === "failed") continue;
    const mine = openAsks(s).filter((k) => k.from === a.name);
    for (const k of mine) emit({ agent: s.id, type: "AskClosed", data: { id: k.id, reason: "finished", by: a.name }, source: "service" });
    if (mine.length) msgs.set(s.name, [...(msgs.get(s.name) ?? []), ...mine.map((k) => `Your open ask #${k.id} from ${a.name} is closed: no answer is needed.`)]);
  }
  const told: string[] = [];
  for (const [name, extra] of msgs) {
    const to = resolveTo(name); if (!to) continue;
    if (enqueueMessage(a, to, [head, ...extra].join("\n"), "info", null, `${a.name} finished`).state !== "gone") told.push(name);
  }
  // its own asks still open (the report closes them; a legacy job may not): closed with reason finished
  const own = get(a.id); for (const k of own ? openAsks(own) : []) emit({ agent: a.id, type: "AskClosed", data: { id: k.id, reason: "finished" }, source: "service" });
  flush();
  return told;
}

// ---------- handlers ----------
export interface FinishPayload { agent: string; gen: number; job: number; grade: number; provisional: boolean; finished: Finished }
type Handler = { name: string; fn: (p: FinishPayload) => unknown; timeoutMs: number };
const handlers: Handler[] = [];
/** Runs after the despawn, in order. A throw or a timeout is logged and never blocks. Returns an unsubscribe. */
export function onDespawn(name: string, fn: (p: FinishPayload) => unknown, o: { timeoutMs?: number } = {}): () => void {
  const h = { name, fn, timeoutMs: o.timeoutMs ?? 10_000 }; handlers.push(h);
  return () => { const i = handlers.indexOf(h); if (i >= 0) handlers.splice(i, 1); };
}
/** Project handlers: config/despawn-handlers.json [{name, command}]; the payload on stdin, cwd the home. */
function projectHandlers(): Handler[] {
  let l: unknown; try { l = JSON.parse(readFileSync(join(dir("config"), "despawn-handlers.json"), "utf8")); } catch { return []; }
  return (Array.isArray(l) ? l : []).filter((h): h is { name: string; command: string } => !!h && typeof h.name === "string" && typeof h.command === "string").map((h) => ({ name: h.name, timeoutMs: 10_000, fn: async (p: FinishPayload) => {
    const proc = Bun.spawn(["/bin/sh", "-c", h.command], { cwd: ROOT, stdin: new TextEncoder().encode(JSON.stringify(p)), stdout: "ignore", stderr: "ignore" });
    const t = setTimeout(() => proc.kill("SIGKILL"), 10_000); try { const c = await proc.exited; if (c !== 0) throw new Error(`exit ${c}`); } finally { clearTimeout(t); }
  } }));
}
async function runHandlers(p: FinishPayload) {
  for (const h of [...handlers, ...projectHandlers()]) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([Promise.resolve().then(() => h.fn(p)), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`timed out after ${h.timeoutMs} ms`)), h.timeoutMs); })]);
    } catch (e) { logEvent("warn", "onDespawn handler failed", { handler: h.name, agent: p.agent, error: (e as Error).message }); }
    finally { clearTimeout(timer); }
  }
}

// ---------- finish ----------
export interface Finished { grade: number; provisional: boolean; stopped: Stopped[]; kept: Kept[]; left: string[]; warnings: string[]; handover: string; told: string[] }
export const finishDeps: { procs: Procs; git: typeof realGit; serverPid: number } = { procs: realProcs(), git: realGit, serverPid: process.pid };
/** A standing agent is never auto-finished. */
export const isStanding = (a: Pick<AgentRow, "standing">) => Number(a.standing ?? 0) === 1;
/** Finish an agent whose closing report was just accepted (done, or the failed report of a checker). The machine is read first, off the loop; everything that changes then runs
 *  with no wait in it. null: the agent was retired or got a new job during the read, so nothing is done. On a throw the report stands, the agent stays live, the auto grade is undone and
 *  root gets one message; the error is rethrown to the caller. */
export async function finishAgent(a: AgentRow, ctx: { report: string; gotchas?: unknown; asksAtReport: Ask[] }, d = finishDeps, now = Date.now()): Promise<Finished | null> {
  const s = get(a.id), job = s ? jobsOf(s).filter((j) => j.closedAt != null).sort((x, y) => x.closedAt! - y.closedAt!).at(-1) ?? null : null; // the job closed last, not the newest id
  if (!s || !job) throw new Error(`${a.name} has no closed job to finish`);
  const checker = checksResult(a), sig = signalsOf(a.id, job, checker);
  let grade = 1;
  let graded = false;
  try {
    const [seen, warnings, left] = await Promise.all([look(a, d.procs), warningsOf(a, job, d.git), worktreesAfter(a.project, a.spawned_at, d.git)]);
    const after = get(a.id);
    if (byName(a.name)?.id !== a.id || (after && openJob(after))) { logEvent("info", "auto-finish skipped: the agent changed during the read", { agent: a.name }); return null; }
    const from = job.id === 1 ? a.spawned_at : job.openedAt, c = windowCost(a.id, from, now), had = jobScoreRow(a.id, job.id), real = had?.grade != null && had.provisional === 0 ? had.grade : null; // the boss graded it in the reachable wait: that grade stays
    const est = had?.est_cost_usd ?? null, r = rubric({ ...sig, outcome: job.outcome ?? "done", verifier: checker, ...verifyOf(a.id, job.id), costRatio: est && est > 0 && c.costUsd != null ? c.costUsd / est : null, rework: !!had?.rework });
    grade = r.grade;
    storeActuals(a.id, job.id, { tokensIn: c.tokensIn, tokensOut: c.tokensOut, cacheRead: c.cacheRead, tokens: c.tokens, costUsd: c.costUsd, wallMs: now - from, model: s.model ?? a.model, effort: s.effort ?? a.effort }); // measured, whoever grades
    if (real == null) graded = setAutoGrade(a.id, job.id, { grade, points: r.points, parts: r.parts, note: signalNote(sig), report: ctx.report.split("\n")[0] ?? "" }, now);
    else storeRubric(a.id, job.id, r); // the boss's grade stays; the machine value sits beside it
    if (left.length) warnings.push(`worktrees left in place: ${left.join(", ")}`);
    const handover = writeHandover(a, ctx.report, ctx.gotchas, warnings);
    const { stopped, kept } = cleanup(a, seen, d.procs, d.serverPid);
    const told = tellDependents(a, job, ctx.report, ctx.asksAtReport);
    retireAgent(a, "despawn", now, () => { /* cleanup() above stopped the processes and ends the session */ });
    const g = real ?? grade, finished: Finished = { grade: g, provisional: real == null, stopped, kept, left, warnings, handover, told };
    await runHandlers({ agent: a.name, gen: a.gen, job: job.id, grade: g, provisional: real == null, finished });
    emit({ agent: a.id, type: "AgentFinished", data: { agent: a.name, gen: a.gen, job: job.id, grade: g, ts: now }, source: "service", ts: now, dedup: `finished:${a.id}:${job.id}` }); flush();
    return finished;
  } catch (e) {
    if (graded) clearAutoGrade(a.id, job.id);
    const msg = (e as Error).message;
    logEvent("warn", "auto-finish failed", { agent: a.name, error: msg });
    toRoot(`Auto-finish of ${a.name} (gen ${a.gen}, job ${job.id}) failed: ${msg}. Its report is stored and it is still live: despawn and grade it by hand.`, `auto-finish of ${a.name} failed`);
    flush();
    throw e;
  }
}

// ---------- reachable after done (AGENT-1171) ----------
/** Minutes a finished agent stays reachable for its boss after its done report: `reachable_min` in config/despawn.json, 0-1440, default 10. 0 = finish at once. */
export function reachableMin(): number {
  try { const v = (JSON.parse(readFileSync(join(dir("config"), "despawn.json"), "utf8")) as { reachable_min?: unknown }).reachable_min; if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1440) return v; } catch { /* default */ }
  return 10;
}
/** One agent that reported done and waits for its grade. The report context is kept for the finish. */
export interface Waiting { id: string; name: string; job: number; at: number; until: number; report: string; gotchas?: unknown; asksAtReport: Ask[] }
const waitFile = () => join(dir("data"), "reachable.json");
let waiting: Waiting[] | null = null; // cache of the file; the file makes the list survive a restart
const readWaiting = (): Waiting[] => { if (waiting) return waiting; try { const v = JSON.parse(readFileSync(waitFile(), "utf8")); waiting = Array.isArray(v) ? v : []; } catch { waiting = []; } return waiting; };
const writeWaiting = (l: Waiting[]) => { waiting = l; mkdirSync(dir("data"), { recursive: true }); writeFileSync(waitFile(), JSON.stringify(l)); };
export const _resetReachable = () => { writeWaiting([]); };
export const _forgetReachableCache = () => { waiting = null; };
/** The agents in the wait, oldest first. */
export const reachableList = (): Waiting[] => [...readWaiting()];
/** Put the wait on the agent's row (FinishAtChanged folds to `finishAt`), so a card shows a countdown from the stream. No `until`: the wait ended. */
function tellFinish(id: string, until?: number): void {
  try { emit({ agent: id, type: "FinishAtChanged", data: until ? { until } : {}, source: "service" }); } catch { /* a test with no store */ }
}
/** Put an agent whose done report was accepted on the wait list. Returns the time it finishes unless its boss grades it first. */
export function holdFinish(a: AgentRow, job: number, ctx: { report: string; gotchas?: unknown; asksAtReport: Ask[] }, now = Date.now()): number {
  const until = now + reachableMin() * 60_000;
  writeWaiting([...readWaiting().filter((w) => w.id !== a.id), { id: a.id, name: a.name, job, at: now, until, report: ctx.report, gotchas: ctx.gotchas, asksAtReport: ctx.asksAtReport }]);
  tellFinish(a.id, until);
  return until;
}
const take = (pick: (w: Waiting) => boolean): Waiting[] => { const l = readWaiting(), out = l.filter(pick); if (out.length) { writeWaiting(l.filter((w) => !pick(w))); for (const w of out) tellFinish(w.id); } return out; };
async function finishWaiting(w: Waiting): Promise<Finished | null> {
  const a = byName(w.name);
  if (!a || a.id !== w.id) return null; // retired meanwhile (despawn)
  try { return await finishAgent(a, { report: w.report, gotchas: w.gotchas, asksAtReport: w.asksAtReport }); } catch { return null; /* finishAgent told root */ }
}
/** A grade of the waiting job (by the boss or root) finishes the agent at once. */
export async function finishOnGrade(agentId: string, job: number): Promise<Finished | null> {
  const [w] = take((x) => x.id === agentId && x.job === job);
  return w ? finishWaiting(w) : null;
}
/** One sweep: drop entries whose agent is gone or has a new open job (a new job keeps it), finish those whose time passed. Returns the finished names. */
export async function reachableTick(now = Date.now()): Promise<string[]> {
  take((w) => { const a = byName(w.name), s = a && a.id === w.id ? get(a.id) : undefined; return !s || !!openJob(s); });
  const done: string[] = [];
  for (const w of take((x) => x.until <= now)) if (await finishWaiting(w)) done.push(w.name);
  return done;
}

// ---------- review bucket ----------
export function reviewPingMin(): number {
  try { const v = (JSON.parse(readFileSync(join(dir("config"), "despawn.json"), "utf8")) as { review_ping_min?: unknown }).review_ping_min; if (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 1440) return v; } catch { /* default */ }
  return 10;
}
const pingFile = () => join(dir("data"), "review-ping.json");
const lastPing = (): number => { try { const n = Number((JSON.parse(readFileSync(pingFile(), "utf8")) as { at?: unknown }).at); return Number.isFinite(n) ? n : 0; } catch { return 0; } };
export const _resetReviewPing = () => { try { writeFileSync(pingFile(), JSON.stringify({ at: 0 })); } catch { /* none */ } };
/** The bucket with each item's age in minutes (review_list). */
export const reviewList = (now = Date.now()) => reviewBucket().map((r) => ({ ...r, report: (r.report ?? "").split("\n")[0] ?? "", ageMin: Math.max(0, Math.round((now - (r.gradedAt ?? r.closedAt)) / 60_000)) }));
/** One tick: a non-empty bucket pings root's session once per review_ping_min (the last ping time is stored, so a restart cannot ping twice
 *  inside one interval); an empty bucket sends nothing. Returns true when it sent. */
export function reviewTick(now = Date.now()): boolean {
  const last = lastPing();
  if (last && now - last < reviewPingMin() * 60_000) return false;
  const items = reviewList(now); if (!items.length) return false;
  const lines = items.map((r) => `- ${r.agent} gen ${r.gen} job ${r.job}: auto ${r.grade}/5, "${r.report.slice(0, 120)}", ${r.ageMin} min`);
  toRoot(`${items.length} auto grade${items.length > 1 ? "s wait" : " waits"} for review. Confirm (confirm) or grade (grade) each; review_list has them.\n${lines.join("\n")}`, `review: ${items.length} auto grade${items.length > 1 ? "s" : ""}`);
  flush();
  mkdirSync(dir("data"), { recursive: true }); writeFileSync(pingFile(), JSON.stringify({ at: now }));
  return true;
}
let reviewTimer: ReturnType<typeof setInterval> | null = null;
export function startReviewTimer() { if (!reviewTimer) { reviewTimer = setInterval(() => {
  try { held("tick review", () => reviewTick()); } catch (e) { logEvent("warn", "review tick failed", { error: String(e) }); }
  reachableTick().catch((e) => logEvent("warn", "reachable sweep failed", { error: String(e) })); // the finished agents whose reachable_min passed
}, 60_000); reviewTimer.unref?.(); } }
