// G1000: a fresh restart of one agent. The agent writes its own handoff into its current folder; a watcher for that agent only waits for it;
// then the server stops the session, renames current to its dated name, opens a new current and starts a new session that reads the handoff.
// An auto handoff (handoff.auto.md) is written only when the agent wrote none, and never replaces one the agent wrote.
//   asking -> stopping -> rotating -> starting -> done      (failed from any step; nothing is renamed before stopping ends)
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { autoPrompt } from "../core/autoPrompts";
import { dir, ROOT } from "../core/config";
import { db } from "../core/db";
import { logEvent } from "../core/logger";
import { sessionSync } from "./sessions";
import { agentHome, rotate, rotatable, unsaved, workOf, type Place } from "./agentHome";
import { no, realDeps, resumable, type Refusal, type Restarted } from "./agentRestart";
import { getLaunch } from "./launchRecord";
import { currentJob, openAsks } from "./jobs";
import { byName, enqueueMessage, NAME_RE, PANEL, resolveTo } from "./routes";
import { emit, flush, get, live } from "./store";
import { listChecks } from "./checks";
import { goalsView } from "./ownerAsks";

export type FreshState = "idle" | "asking" | "stopping" | "rotating" | "starting" | "done" | "failed";
export interface FreshInfo { state: FreshState; at: number; /** when this run began */ since: number; handoff: string | null; wrote: "agent" | "agentnet" | null; detail?: string }
const states = new Map<string, FreshInfo>(); // agent name -> its run
const BUSY: FreshState[] = ["asking", "stopping", "rotating", "starting"];
export const freshState = (name: string): FreshInfo => states.get(name) ?? { state: "idle", at: 0, since: 0, handoff: null, wrote: null };
export const _reset = (): void => { states.clear(); };
/** Put the run on the agent's row (FreshChanged folds to `fresh`), so a card and the banner stack read it from the stream. A done or failed run clears it. */
function tell(name: string, x: FreshInfo): void {
  try { const a = byName(name); if (a) { emit({ agent: a.id, type: "FreshChanged", data: BUSY.includes(x.state) ? { state: x.state, since: x.since } : {}, source: "service", ts: x.at }); } } catch { /* a test with no store */ }
}

/** config/restart.json: `fresh_rotate` (default false) turns the rotation on; `fresh_wait_s` (default 600) is the silent limit: the watcher acts when the handoff is complete, and the limit only ends a wait for a handoff that never comes. */
export function freshConfig(): { rotate: boolean; waitMs: number } {
  let c: { fresh_rotate?: unknown; fresh_wait_s?: unknown } = {};
  try { c = JSON.parse(readFileSync(join(dir("config"), "restart.json"), "utf8")); } catch { /* defaults */ }
  return { rotate: c.fresh_rotate === true, waitMs: typeof c.fresh_wait_s === "number" && c.fresh_wait_s > 0 ? c.fresh_wait_s * 1000 : 600_000 };
}

export const HANDOFF = "handoff.md", AUTO = "handoff.auto.md", HANDOFF_IN = "handoff-in.md";
/** The request to the agent. */
export const askText = (dir: string) => autoPrompt("handoff-ask", `agentnet restarts you fresh as soon as your handoff file is complete: this conversation will not come back. Write your handoff now to ${join(dir, HANDOFF)} (one write, Markdown): open work, what is left, decisions, where files are. Then stop.`);
/** The first prompt of the new session. */
export const freshPrompt = (dir: string) => autoPrompt("handoff-agent", `agentnet started you fresh. Read ${join(dir, HANDOFF_IN)} first, then carry on the work it lists. It is the note you wrote.`);

/** Write the auto handoff. False, and no file, when the agent wrote its own. */
export function writeAuto(dir: string, text: string): boolean {
  if (existsSync(join(dir, HANDOFF))) return false;
  writeFileSync(join(dir, AUTO), text, { mode: 0o600 }); return true;
}

export interface Watch { sleep: (ms: number) => Promise<unknown>; close: () => void }
export interface FreshDeps {
  now: () => number; sleep: (ms: number) => Promise<unknown>; waitMs: number; stableMs: number; pollMs: number;
  /** What the run needs to know of the agent; null: no such agent. `awake`: a process runs. `unsaved`: what a rotation would lose. */
  agent: (name: string) => { project: string; turn: boolean; awake: boolean; unsaved: string[] } | null;
  /** Deliver the request to the agent. False: it cannot get it. */
  ask: (name: string, text: string) => boolean;
  stop: (name: string) => Promise<boolean>;
  start: (name: string, o: { prompt: string; cwd: string }) => Promise<Restarted | { ok: false; detail: string }>;
  auto: (name: string) => string;
  rotate: typeof rotate;
  /** A folder watcher of one agent: its sleep ends early when the folder changes. */
  watch?: (dir: string) => Watch;
  /** A setup with no rotation of its own (the director): the folder of this run, made by the dep. Without it the agent's current folder is used. */
  folder?: () => string;
  /** The new place is made: keep it (env_def of the row). */
  placed: (name: string, place: Place, current: string) => void;
}

/** Wait until `file` is not empty and has stopped growing (same size and date for `stableMs`). False: `waitMs` passed first. */
export async function awaitHandoff(file: string, d: Pick<FreshDeps, "now" | "waitMs" | "stableMs" | "pollMs"> & { sleep: (ms: number) => Promise<unknown> }): Promise<boolean> {
  let seen = "", since = 0;
  for (const until = d.now() + d.waitMs; d.now() < until; ) {
    let key = ""; try { const s = statSync(file); if (s.size > 0) key = `${s.size}:${s.mtimeMs}`; } catch { /* not there yet */ }
    if (key && key === seen) { if (d.now() - since >= d.stableMs) return true; } else { seen = key; since = d.now(); }
    await d.sleep(d.pollMs);
  }
  return false;
}

/** What only the director holds: every live agent with its steps and asks, the checks and the goals that wait on the owner. */
function directorSections(now: number): string[] {
  const out = ["", "## Live agents"];
  for (const s of live()) {
    const job = currentJob(s);
    out.push(`- ${s.name} (${s.job ?? "no role"}, boss ${s.boss ?? "root"}, ${s.life}/${s.state}): ${(job?.goal ?? s.goal ?? "no goal").slice(0, 200)}`);
    if (job && job.closedAt == null) for (const st of job.steps) out.push(`  - [${st.status}] ${st.n}. ${st.text}`);
    for (const k of openAsks(s)) out.push(`  - open ask #${k.id} from ${k.from}: ${k.subject}`);
  }
  out.push("", "## Waiting on the owner (checks)", ...listChecks("pending").map((c) => `- #${c.id} from ${c.agent}: ${c.question}`));
  out.push("", "## Owner goals still open", ...goalsView(now).filter((g) => g.status === "open" || g.status === "doing" || g.status === "stuck").map((g) => `- #${g.id} [${g.status}] ${g.text.replace(/\s+/g, " ").slice(0, 200)}`));
  return out;
}
const git = (cwd: string, ...a: string[]) => { const r = Bun.spawnSync(["git", "-C", cwd, ...a], { stderr: "pipe" }); return r.success ? r.stdout.toString().trim() : ""; };
/** What agentnet knows of the agent: the job and its steps, the last 10 events, unread mail, the branch and the changed files. */
export function autoHandoff(name: string, now = Date.now()): string {
  const a = byName(name), s = a ? get(a.id) : null, out = [`# Handoff of ${name} (written by agentnet, ${new Date(now).toISOString()})`, "The old session wrote no handoff in time. This is what agentnet knows.", ""];
  const job = s ? currentJob(s) : undefined;
  out.push("## Job", `${(job?.goal ?? s?.goal ?? "no goal").slice(0, 400)}`);
  if (job) for (const st of job.steps) out.push(`- [${st.status}] ${st.n}. ${st.text}`);
  if (s) for (const k of openAsks(s)) out.push(`- open ask #${k.id} from ${k.from}: ${k.subject}`);
  if (a) {
    const ev = db().query("SELECT type, ts FROM agent_events WHERE agent_id = ? ORDER BY ts DESC, rowid DESC LIMIT 10").all(a.id) as { type: string; ts: number }[];
    out.push("", "## Last events", ...ev.map((e) => `- ${new Date(e.ts).toISOString()} ${e.type}`));
    const mail = db().query("SELECT subject FROM messages WHERE to_agent = ? AND state IN ('queued', 'delivered') ORDER BY id DESC LIMIT 10").all(a.id) as { subject: string | null }[];
    out.push("", "## Unread mail", ...(mail.length ? mail.map((m) => `- ${m.subject ?? "(no subject)"}`) : ["- none"]));
    const work = workOf(a as { env_def?: string | null });
    if (a.director) out.push(...directorSections(now));
    if (work && existsSync(work)) out.push("", "## Work folder", `- ${work}`, `- branch: ${git(work, "rev-parse", "--abbrev-ref", "HEAD") || "none"}`, "- git status --short:", ...(git(work, "status", "--short").split("\n").filter(Boolean).map((l) => `  ${l}`)));
  }
  return `${out.join("\n")}\n`;
}

const sameDir = (name: string) => { try { return agentHome(name); } catch { return ""; } };
/** Check that the agent may be restarted fresh, then do it in the background. */
export function runFresh(name: string, by: string, d: FreshDeps, o: { force?: boolean } = {}): { ok: true; done: Promise<FreshInfo> } | Refusal {
  const a = d.agent(name); if (!a) return no("not-found", "No live agent by that name.");
  if (BUSY.includes(freshState(name).state)) return no("fresh-busy", `${name} is restarting fresh already.`);
  if (!d.folder && !rotatable(name)) return no("failed", `${name} has no current folder: it lives in the old layout.`);
  if (a.turn && !o.force) return no("working", `${name} is in a turn. Wait for its end, or use force: that cuts the turn.`);
  if (a.unsaved.length && !o.force) return no("unsaved", `${name} has work that is nowhere else: ${a.unsaved.join(", ")}. Commit it first, or use force.`);
  const current = d.folder?.() ?? sameDir(name), file = join(current, HANDOFF);
  const set = (s: Partial<FreshInfo> & { state: FreshState }): FreshInfo => { const x = { ...freshState(name), ...s, at: d.now() }; if (s.state === "asking") x.since = d.now(); states.set(name, x); tell(name, x); logEvent(x.state === "failed" ? "error" : "info", `agentnet: fresh restart ${x.state}`, { by, agent: name, ...(x.detail ? { detail: x.detail } : {}) }); return x; };
  set({ state: "asking", handoff: file, wrote: null, detail: undefined });
  const w: Watch = d.watch?.(current) ?? { sleep: d.sleep, close: () => {} };

  const run = async (): Promise<FreshInfo> => {
    try {
      // 1. the agent's own handoff: an older file is moved aside first, so it never fires the watcher
      if (existsSync(file)) renameSync(file, join(current, "handoff.old.md"));
      let wrote: "agent" | "agentnet" = "agentnet";
      if (a.awake && d.ask(name, askText(current)) && await awaitHandoff(file, { ...d, sleep: w.sleep })) wrote = "agent";
      w.close();
      if (wrote === "agentnet") writeAuto(current, d.auto(name));
      set({ state: "stopping", wrote });
      // 2. stop; a failure renames nothing
      if (a.awake && !(await d.stop(name))) return set({ state: "failed", detail: "The old process did not stop, so nothing was moved." });
      // 3. rotate
      set({ state: "rotating" });
      const r = await d.rotate(name, a.project, { now: d.now(), handoff: wrote === "agent" ? HANDOFF : AUTO });
      d.placed(name, r.place, r.current);
      sessionSync(name); // the session that just ended is in the history index at once
      // 4. the new session
      set({ state: "starting" });
      const s = await d.start(name, { prompt: freshPrompt(r.current), cwd: r.place.work });
      if ("ok" in s) return set({ state: "failed", detail: s.detail });
      return s.state === "done" ? set({ state: "done" }) : set({ state: "failed", detail: s.detail });
    } catch (e) { w.close(); return set({ state: "failed", detail: (e as Error).message }); }
  };
  return { ok: true, done: run() };
}

/** A folder watcher of one agent: its sleep ends at once when the folder changes. */
export function watchFolder(dir: string): Watch {
  let wake: (() => void) | null = null, w: ReturnType<typeof watch> | null = null;
  try { w = watch(dir, () => wake?.()); } catch { /* the poll covers it */ }
  return { sleep: (ms) => new Promise<void>((res) => { const t = setTimeout(res, ms); wake = () => { clearTimeout(t); res(); }; }), close: () => { w?.close(); } };
}

/** The real dependencies: the store, the mail, the sleep and start of sleep.ts. */
export async function realFreshDeps(): Promise<FreshDeps> {
  const sl = await import("./sleep"), cfg = freshConfig();
  return {
    now: Date.now, sleep: (ms) => Bun.sleep(ms), waitMs: cfg.waitMs, stableMs: 1_500, pollMs: 1_000, // the poll covers the gaps of fs.watch
    agent: (name) => {
      const a = NAME_RE.test(name) ? byName(name) : null, s = a ? get(a.id) : null; if (!a || !s || s.life === "gone" || s.life === "failed") return null;
      const repo = join(agentHome(name), "repo"), e = (() => { try { return JSON.parse(a.env_def ?? "{}") as { from?: string }; } catch { return {}; } })();
      return { project: e.from ?? a.project ?? repo, turn: !!s.turn, awake: !s.asleepAt, unsaved: existsSync(join(repo, ".git")) ? unsaved(repo) : [] };
    },
    ask: (name, text) => { const to = resolveTo(name); if (!to) return false; const r = enqueueMessage(PANEL, to, text, "info", null, "Write your handoff now"); flush(); return r.state === "queued"; },
    stop: async (name) => (await sl.sleepAgent(name, {}, { fresh: true })).ok,
    start: async (name, o) => { const r = await sl.startAgent(name, { fresh: true, noRotate: true, prompt: o.prompt, cwd: o.cwd }); return "done" in r ? r.done : { ok: false as const, detail: r.detail }; },
    auto: (name) => autoHandoff(name),
    rotate,
    watch: watchFolder,
    placed: (name, place, current) => {
      const a = byName(name); if (!a) return;
      let e: Record<string, unknown> = {}; try { e = JSON.parse(a.env_def ?? "{}"); } catch { /* none */ }
      db().run("UPDATE agents SET env_def = ? WHERE id = ?", [JSON.stringify({ ...e, work: place.work, dir: join(current, "config") }), a.id]);
    },
  };
}
/** A row whose folder is never rotated (the director: one, never retired) keeps each run's note in its own version folder. The watcher watches that folder only;
 *  the new session reads the note from it. The place of the work stays the one of its last start, or `cwd`. */
export function versionDeps(name: string, base: FreshDeps, o: { now?: number; cwd?: string } = {}): FreshDeps {
  const now = o.now ?? Date.now();
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-"), top = join(ROOT, "director", "handoff"), folder = join(top, stamp);
  mkdirSync(folder, { recursive: true, mode: 0o700 }); chmodSync(top, 0o700); chmodSync(folder, 0o700);
  const work = () => o.cwd ?? getLaunch(byName(name)?.id ?? "")?.cwd ?? folder;
  return {
    ...base, folder: () => folder, placed: () => {},
    rotate: async (_n, _p, o) => { copyFileSync(join(folder, o?.handoff ?? HANDOFF), join(folder, HANDOFF_IN)); return { old: folder, current: folder, place: { work: work() } as Place }; },
  };
}
/** The fresh restart of the live agent `name`. With config `fresh_rotate` off, or for an agent in the old layout, it is the old fresh start (no rotation). */
export async function freshRestart(name: string, by: string, o: { force?: boolean; /** the folder of the new session (the director only) */ cwd?: string } = {}): Promise<{ ok: true; done: Promise<FreshInfo> | Promise<unknown>; fresh: boolean; session?: string } | Refusal> {
  const sl = await import("./sleep"), row = byName(name);
  if (row?.director) { // the director: the same routine, a version folder for the note (a row property, not a name)
    const t = resumable(name, realDeps, false); if (!t.ok) return t; // refused before anything is asked or stopped
    const r = runFresh(name, by, versionDeps(name, await realFreshDeps(), { cwd: o.cwd }), { force: true });
    return r.ok ? { ...r, fresh: true, session: t.session } : r;
  }
  if (!freshConfig().rotate || !rotatable(name)) { const r = await sl.startAgent(name, { fresh: true, noRotate: true, force: o.force }); return r.ok ? { ok: true, done: r.done, fresh: false } : r; }
  const r = runFresh(name, by, await realFreshDeps(), o); return r.ok ? { ...r, fresh: true } : r;
}
