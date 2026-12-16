// Agent controls on the panel: what an agent has scheduled (session crons, monitors, external cron jobs linked to it),
// Run now, Stop (interrupt the turn; the agent then waits for the owner), Resume and Close (despawn). Every control tells the agent's boss with an admin message.
// Panel auth (root-only writes, see mount.ts isPanelWrite); not the agent token.
import { readFileSync, statSync } from "node:fs";
import type { Context, Hono } from "hono";
import { audit, logEvent } from "../core/logger";
import { problem, type Env } from "../core/http";
import { nextRun } from "./cron";
import { denyPermits } from "./permits";
import { desiredOf, emit, flush, get, type Snapshot } from "./store";
import { startFailedOf } from "./presence";
import { db } from "../core/db";
import { effortError } from "../runtime/modelInfo";
import { livePut } from "./liveSettings";
import { byName, enqueueMessage, holdForOwner, releaseOwnerHold, PANEL, resolveTo, retireAgent, subjectOf, NAME_RE, type AgentRow } from "./routes";
import { agentSession, hasSession, realTmux, type Tmux } from "./windows";
import { modelFits, runtimeFor } from "../runtime";
import { homeSession } from "./paneOf";
import { ownsRow, ownsSession } from "./owns";
import { sent } from "./feed";
import { guardProtected } from "./roles";
import { cutTurn } from "./ownerPlugin";
import { loadedOf } from "./loaded";
import { loadedReport, mcpSwitch, mcpView } from "./mcpControl";
import { terminalDo, WORDS } from "../agentd/host";
import { pluginStaleRoutes } from "./pluginStale";
import { pluginInstallRoutes } from "../runtime/pluginInstall";
import { HOSTS, moveTo, reloadPlugins, restartAgent, type AgentDeps, type Host, type Refusal } from "./agentRestart";
import { isHeld } from "./restartHold";
import { startAgent, stopAgent, wakeAgent } from "./sleep";

export interface Schedule {
  id: string; kind: "session-cron" | "monitor" | "cron-job"; label: string; cron?: string; nextRunAt?: number; startedAt?: number;
  source: string; /** a Run now exists for this row (cron jobs only) */ canRun: boolean;
  /** cron jobs started with Run now: running since startedAt; the last finished run (time, ok, duration) */
  running?: boolean; lastRun?: { at: number; ok: boolean; ms: number };
}
/** Run now processes of cron jobs, by job name: in flight and the last finished one (in memory; a restart forgets them). */
const inFlight = new Map<string, number>(), lastRuns = new Map<string, { at: number; ok: boolean; ms: number }>();
export const SESSION_CRON_TTL_MS = 7 * 86_400_000; // CronCreate jobs auto-expire after 7 days

// ---------- external cron jobs: ~/scripts/crontabs/jobs.json (card "agent") + all.cron (schedule and command) ----------
// Both are opt-in (set them in $AGENTNET_HOME/config/env): without them only session schedules and monitors show.
const jobsFile = () => process.env.AGENTNET_JOBS_JSON ?? "";
const cronFile = () => process.env.AGENTNET_ALL_CRON ?? "";
const cache = new Map<string, { m: number; v: unknown }>();
function cached<T>(file: string, parse: (text: string) => T, empty: T): T {
  if (!file) return empty;
  try {
    const m = statSync(file).mtimeMs, hit = cache.get(file);
    if (hit && hit.m === m) return hit.v as T;
    const v = parse(readFileSync(file, "utf8")); cache.set(file, { m, v }); return v;
  } catch { return empty; }
}
/** Job name → agent name, for the cards that carry "agent". */
const cardAgents = (): Record<string, string> => cached(jobsFile(), (t) => {
  const j = JSON.parse(t) as Record<string, { agent?: unknown }>, out: Record<string, string> = {};
  for (const [k, v] of Object.entries(j)) if (v && typeof v.agent === "string") out[k] = v.agent;
  return out;
}, {});
export interface CronLine { job: string; cron: string; command: string }
/** The active (non-comment) lines of all.cron that run through cron_wrap.sh: job name, 5-field schedule, command. */
export function cronLines(): CronLine[] {
  return cached(cronFile(), (t) => {
    const out: CronLine[] = [];
    for (const raw of t.split("\n")) {
      const l = raw.trim(); if (!l || l.startsWith("#")) continue;
      const m = /^((?:\S+\s+){4}\S+)\s+(.+)$/.exec(l); if (!m) continue;
      const w = /cron_wrap\.sh\s+(?:--\S+\s+)*(?:"([^"]+)"|(\S+))/.exec(m[2]!); if (!w) continue;
      out.push({ job: (w[1] ?? w[2])!, cron: m[1]!, command: m[2]! });
    }
    return out;
  }, [] as CronLine[]);
}
export const cronLineOf = (job: string) => cronLines().find((l) => l.job === job);

// ---------- the schedules of one agent ----------
export function schedulesOf(s: Snapshot, now = Date.now()): Schedule[] {
  const out: Schedule[] = [];
  for (const x of s.schedules ?? []) {
    const at = x.recurring ? nextRun(x.cron, now) : nextRun(x.cron, x.createdAt);
    if (at === null || at <= now && !x.recurring) continue;           // a one-shot that already fired
    if (x.recurring && now - x.createdAt > SESSION_CRON_TTL_MS) continue; // auto-expired
    out.push({ id: x.id, kind: "session-cron", label: x.prompt.slice(0, 80) || x.id, cron: x.cron, nextRunAt: at, startedAt: x.createdAt, source: "CronCreate", canRun: false }); // only the session has the whole prompt
  }
  for (const b of s.bg ?? []) if (b.kind === "monitor" && b.state === "running") out.push({ id: b.id, kind: "monitor", label: b.label, startedAt: b.startedAt, source: "Monitor", canRun: false });
  const mine = cardAgents();
  for (const [job, agent] of Object.entries(mine)) {
    if (agent !== s.name) continue;
    const line = cronLineOf(job);
    const since = inFlight.get(job), last = lastRuns.get(job);
    out.push({ id: `cron:${job}`, kind: "cron-job", label: job, cron: line?.cron, nextRunAt: line ? nextRun(line.cron, now) ?? undefined : undefined, source: "jobs.json", canRun: !!line,
      ...(since ? { running: true, startedAt: since } : {}), ...(last ? { lastRun: last } : {}) });
  }
  return out;
}

// ---------- admin actions: the boss always hears about them ----------
export const stamp = (now: number) => new Date(now).toLocaleString("sv-SE"); // 2026-11-09 14:03:22, local time
/** Tell the boss (and root, when the boss is someone else), put the action in the agent's event log. Returns who was told. */
export function adminAction(target: AgentRow, action: "stop" | "close" | "run-now" | "reload" | "restart", detail: string, now = Date.now()): string[] {
  const verb = action === "stop" ? "interrupted the turn of" : action === "close" ? "closed" : action === "reload" ? "reloaded the plugins of" : action === "restart" ? "restarted" : `triggered job ${detail} on`;
  const who = process.env.AGENTNET_OWNER_NAME?.trim() || "The owner";
  const text = `${who} ${verb} ${target.name} from the agentnet panel at ${stamp(now)}.${action === "stop" ? ` ${target.name} waits for the owner.` : ""}`;
  emit({ agent: target.id, type: "AdminAction", data: { action, by: who, detail: detail || null }, source: "service", ts: now });
  const told: string[] = [];
  for (const n of new Set([target.boss ?? "root", "root"])) {
    if (n === target.name) continue;
    const to = resolveTo(n); if (!to) continue;
    if (enqueueMessage(PANEL, to, text, "info", null, subjectOf(`admin: ${action === "stop" ? "interrupt" : action} ${target.name}`, text), now).state !== "gone") told.push(to.name);
  }
  flush();
  return told;
}

// ---------- run now ----------
export interface RunDeps { spawn: (command: string, onExit?: (code: number) => void) => void; tmux: Tmux; kill?: Parameters<typeof retireAgent>[3]; /** the restart the live-settings route calls (tests inject it) */ restart?: typeof restartAgent }
const realRun: RunDeps = { tmux: realTmux, spawn: (command, onExit) => { const p = Bun.spawn(["/bin/bash", "-c", command], { stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true }); p.unref(); if (onExit) void p.exited.then(onExit, () => onExit(-1)); } };
/** all.cron escapes a literal % as \% (cron itself treats a bare % as a newline); the shell wants the plain character. */
const unescapePct = (c: string) => c.replace(/\\%/g, "%");

/** Reload plugins and Restart (agentRestart.ts). A sleeper has no process for either: both wake it (sleep.ts), and the
 *  wake loads the current plugin in the same conversation. */
export function agentRestartRoutes(api: Hono<Env>, deps: Partial<AgentDeps> = {}) {
  const refused = (c: Context<Env>, r: Refusal) =>
    problem(c, r.code === "not-found" ? 404 : r.code === "director" ? 403 : r.code === "failed" ? 422 : 409, "Can't do that", r.detail, { code: r.code });
  const woken = (name: string) => { const session = NAME_RE.test(name) ? wakeAgent(name) : null; return session !== null ? { ok: true as const, session } : null; }; // "" = a loop with no terminal started
  /** A live agent with no process (the owner stopped it, or a wake did not go): Restart starts it as Start does, with Start's refusals. */
  const started = async (name: string) => { const row = NAME_RE.test(name) ? byName(name) : null, s = row ? get(row.id) : null; if (!row || !s) return null; if (startFailedOf(desiredOf(row.id) ?? "stopped", s)) return startAgent(name, { fresh: !s.session, force: true, by: "panel" }); /* AGENT-1273: Retry on a failed start */ return s.life === "live" && s.asleepAt ? startAgent(name) : null; };
  api.post("/agentnet/agents/:name/reload", async (c) => {
    const name = String(c.req.param("name")), r = woken(name) ?? await reloadPlugins(name, deps);
    if (!r.ok) return refused(c, r);
    audit(c.get("actor"), "agentnet.reload", name, "ok", c.get("trace"));
    return c.json({ agent: name, session: r.session, told: adminAction(byName(name)!, "reload", "") });
  });
  api.post("/agentnet/agents/:name/restart", async (c) => {
    const name = String(c.req.param("name")), { host, force, fresh } = ((await c.req.json().catch(() => null)) ?? {}) as { host?: Host; force?: unknown; fresh?: unknown }; // host: move it to tmux or to agentd; force: cut the turn that runs; fresh: a new session (agentFresh.ts)
    if (fresh === true && !host) {
      const f = await import("./agentFresh"), r = await f.freshRestart(name, c.get("actor") ?? "panel", { force: force === true });
      if (!r.ok) return refused(c, r);
      audit(c.get("actor"), "agentnet.restart", name, "ok", c.get("trace"));
      return c.json({ agent: name, fresh: r.fresh, ...f.freshState(name) }, 202);
    }
    if (host !== undefined && !HOSTS.includes(host)) return problem(c, 422, "Can't do that", `host is one of ${HOSTS.join(", ")}`);
    const row = host && NAME_RE.test(name) ? byName(name) : null;
    if (host && row && get(row.id)?.asleepAt && !isHeld(row.id)) { moveTo(agentSession(name), host); audit(c.get("actor"), "agentnet.terminal", name, "ok", c.get("trace")); return c.json({ agent: name, session: agentSession(name), asleep: true }); }
    const r = (host ? null : woken(name) ?? await started(name)) ?? restartAgent(name, c.get("actor") ?? "panel", deps, host, force === true); // a host move never starts a stopped agent
    if (!r.ok) return refused(c, r);
    audit(c.get("actor"), "agentnet.restart", name, "ok", c.get("trace"));
    return c.json({ agent: name, session: r.session, told: adminAction(byName(name)!, "restart", "") }, 202);
  });
  api.get("/agentnet/agents/:name/fresh", async (c) => { // where a fresh restart stands (agentFresh.ts)
    const name = String(c.req.param("name")); if (!NAME_RE.test(name) || !byName(name)) return problem(c, 404, "Can't do that", "No agent by that name.");
    const f = await import("./agentFresh"); return c.json({ agent: name, ...f.freshState(name) });
  });
  api.post("/agentnet/agents/:name/desired", async (c) => { // stop an agent and keep it, or start it again (sleep.ts)
    const name = String(c.req.param("name")), b = ((await c.req.json().catch(() => null)) ?? {}) as { state?: unknown; fresh?: unknown; force?: unknown }, force = b.force === true;
    if (b.state !== "stopped" && b.state !== "running") return problem(c, 422, "Can't do that", "state is stopped or running");
    const r = b.state === "stopped" ? await stopAgent(name, { force }) : await startAgent(name, { fresh: b.fresh === true, force, by: c.get("actor") ?? "panel" });
    if (!r.ok) return refused(c, r);
    audit(c.get("actor"), `agentnet.${b.state === "stopped" ? "stop" : "start"}`, name, "ok", c.get("trace"));
    return c.json({ agent: name, state: b.state }, b.state === "stopped" ? 200 : 202);
  });
  api.post("/agentnet/terminal", async (c) => { // the host for new agents, or the stop of agentd
    const b = ((await c.req.json().catch(() => null)) ?? {}) as { do?: unknown }, word = WORDS.find((w) => w === b.do);
    if (!word) return problem(c, 422, "Can't do that", `do is one of ${WORDS.join(", ")}`);
    const r = await terminalDo(word); if (!r.ok) return problem(c, 409, "Can't do that", r.detail);
    audit(c.get("actor"), "agentnet.terminal", word, "ok", c.get("trace"));
    return c.json({ detail: r.detail });
  });
}
export function agentControlRoutes(api: Hono<Env>, deps: RunDeps = realRun) {
  agentRestartRoutes(api); pluginStaleRoutes(api); pluginInstallRoutes(api);
  const find = (name: string) => (NAME_RE.test(name) ? byName(name) : null);
  api.get("/agentnet/agents/:name/schedules", (c) => {
    const t = find(String(c.req.param("name"))), s = t && get(t.id);
    if (!t || !s) return problem(c, 404, "Not Found", "no live agent by that name");
    return c.json({ agent: t.name, now: Date.now(), schedules: schedulesOf(s) });
  });
  api.post("/agentnet/agents/:name/run-schedule", async (c) => {
    const t = find(String(c.req.param("name"))), s = t && get(t.id);
    if (!t || !s) return problem(c, 404, "Not Found", "no live agent by that name");
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>, id = typeof b.id === "string" ? b.id : "";
    const sched = schedulesOf(s).find((x) => x.id === id);
    if (!sched) return problem(c, 404, "Not Found", "no such scheduled job on this agent");
    if (sched.kind !== "cron-job") return problem(c, 422, "Can't do that", sched.kind === "monitor" ? "a monitor has no run now" : "the agent made this job in its session, and only the agent can run it");
    const line = cronLineOf(id.slice(5));
    if (!line) return problem(c, 404, "Not Found", "that job is not in all.cron");
    if (inFlight.has(line.job)) return problem(c, 409, "Already running", `${line.job} is already running`);
    const t0 = Date.now(); inFlight.set(line.job, t0);
    const done = (code: number) => { inFlight.delete(line.job); lastRuns.set(line.job, { at: Date.now(), ok: code === 0, ms: Date.now() - t0 }); };
    try { deps.spawn(unescapePct(line.command), done); } catch (e) { inFlight.delete(line.job); return problem(c, 500, "Run failed", (e as Error).message); }
    logEvent("info", "agentnet: run now", { agent: t.name, job: line.job });
    const told = adminAction(t, "run-now", line.job);
    audit(c.get("actor"), "agentnet.run-now", `${t.name}:${id}`, "ok", c.get("trace"));
    return c.json({ agent: t.name, id, kind: sched.kind, started: true, told });
  });
  // Change mode, model and effort of a running agent: the runtime says what it takes live (Runtime.liveSettings). 422: a value it does not offer.
  // 409: it cannot apply that setting live; restart and resume does it. The values go on the agent row; the host takes them with its next poll.
  api.post("/agentnet/agents/:name/live-settings", async (c) => {
    const t = find(String(c.req.param("name")));
    if (!t) return problem(c, 404, "Not Found", "no live agent by that name");
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>, bad = (m: string) => problem(c, 422, "Can't do that", m);
    const patch: { mode?: string; model?: string; effort?: string } = {};
    for (const k of ["mode", "model", "effort"] as const) { if (b[k] === undefined) continue; if (typeof b[k] !== "string" || !b[k]) return bad(`${k} must be a non-empty string`); patch[k] = b[k] as string; }
    if (!Object.keys(patch).length) return bad("send mode, model or effort");
    const rt = runtimeFor(t.id), live = rt.liveSettings, no = (what: string) => problem(c, 409, "Can't do that", `${rt.label ?? rt.kind} cannot change ${what} on a running agent. Use restart and resume.`, { hint: "restart and resume" });
    const restart = b.restart === true, cannot = (Object.keys(patch) as (keyof typeof patch)[]).find((k) => !live || !live[k]);
    if (cannot && !restart) return no(cannot);
    if (cannot && patch.model && !modelFits(rt, patch.model)) return bad(`model ${patch.model} is not a model of ${rt.label ?? rt.kind}`);
    if (patch.mode) {
      const own = (rt.startModes?.() ?? []).map((m) => m.value); // one source: the modes the runtime lists (the same as the spawn route)
      if (!own.includes(patch.mode)) return bad(`permissionMode ${patch.mode} is not a mode of ${rt.label ?? rt.kind}. It takes: ${own.join(", ") || "none"}`);
    }
    const row = db().query("SELECT model FROM agents WHERE id = ?").get(t.id) as { model: string | null } | null, why = effortError(rt, patch.model ?? row?.model, patch.effort);
    if (why) return bad(why);
    if (cannot) { // restart and resume: the row takes the values, the restart builds its start command from the row; the session stays
      const was = db().query("SELECT model, effort, permission_mode FROM agents WHERE id = ?").get(t.id) as Record<string, string | null>;
      for (const [col, v] of [["model", patch.model], ["effort", patch.effort], ["permission_mode", patch.mode]] as const) if (v) db().run(`UPDATE agents SET ${col} = ? WHERE id = ?`, [v, t.id]);
      const r = (deps.restart ?? restartAgent)(t.name, c.get("actor") ?? "panel", {});
      if (!r.ok) { for (const col of ["model", "effort", "permission_mode"]) db().run(`UPDATE agents SET ${col} = ? WHERE id = ?`, [was[col] ?? null, t.id]); return problem(c, r.code === "not-found" ? 404 : r.code === "director" ? 403 : 409, "Can't do that", r.detail, { code: r.code }); }
      audit(c.get("actor"), "agentnet.live-settings", `${t.name}:${Object.keys(patch).join(",")}:restart`, "ok", c.get("trace"));
      return c.json({ agent: t.name, applied: patch, from: "restart" }, 202);
    }
    const w = rt.liveWire?.(patch);
    if (!w) return no("settings");
    if (!w.ok) return bad(w.reason);
    for (const [col, v] of [["model", patch.model], ["effort", patch.effort], ["permission_mode", patch.mode]] as const) if (v) db().run(`UPDATE agents SET ${col} = ? WHERE id = ?`, [v, t.id]);
    livePut(t.id, w.wire);
    audit(c.get("actor"), "agentnet.live-settings", `${t.name}:${Object.keys(patch).join(",")}`, "ok", c.get("trace"));
    return c.json({ agent: t.name, applied: patch, from: "next turn" });
  });
  api.get("/agentnet/agents/:name/mcp", (c) => {
    const t = find(String(c.req.param("name")));
    if (!t) return problem(c, 404, "Not Found", "no live agent by that name");
    return c.json({ agent: t.name, ...mcpView(t.name, t.id) });
  });
  // What it has loaded and where each thing comes from (loaded.ts). `at`: when the agent last said what it has; null = it has not yet.
  api.get("/agentnet/agents/:name/loaded", (c) => {
    const t = find(String(c.req.param("name")));
    if (!t) return problem(c, 404, "Not Found", "no live agent by that name");
    const { at, report } = loadedReport(t.name, t.id);
    return c.json({ agent: t.name, at, ...loadedOf(t.name, t.project ?? "", report) });
  });
  api.post("/agentnet/agents/:name/mcp", async (c) => {
    const t = find(String(c.req.param("name")));
    if (!t) return problem(c, 404, "Not Found", "no live agent by that name");
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (typeof b.server !== "string" || typeof b.on !== "boolean") return problem(c, 422, "Can't do that", "server and on are required");
    if (!mcpSwitch(t.name, t.id, b.server, b.on)) return problem(c, 409, "Can't switch", "this agent's plugin cannot switch that server now");
    audit(c.get("actor"), "agentnet.mcp", `${t.name}:${b.server}:${b.on ? "on" : "off"}`, "ok", c.get("trace"));
    return c.json({ agent: t.name, ...mcpView(t.name, t.id) });
  });
  api.post("/agentnet/agents/:name/stop", async (c) => {
    const name = String(c.req.param("name")), t = find(name), no = guardProtected(t, "stopped from the panel");
    if (no) return problem(c, 403, "Forbidden", no);
    if (!t) return problem(c, 404, "Not Found", "no live agent by that name");
    const now = get(t.id), denied = denyPermits(t.name), wasWorking = (now?.state === "working" && !now.waitingOn) || denied > 0; // waiting on background work: no turn to stop; a permit that waits holds the turn
    // Through the plugin when it can: the turn ends and queued owner messages still run. Only an older plugin gets the Escape
    // key, and that drops what Claude Code holds for it, so those sends are marked as not sent.
    if (!cutTurn(t.name, t.id, now?.turn?.id ?? "")) {
      const session = homeSession(t);
      if (!session || !hasSession(session, deps.tmux)) return problem(c, 404, "Not Found", `no tmux session ${session}`);
      if (!ownsRow(t.id) || !ownsSession(t.id, session, deps.tmux ?? realTmux)) return problem(c, 409, "Can't do that", `${t.name} was started by another agentnet home. Nothing was typed.`);
      if (!(await runtimeFor(t.id).interrupt?.({ agent: t.name, session, pid: null, conversation: null, project: null }))) {
        if (now?.state === "idle" && !denied) return c.json({ agent: t.name, stopped: false, wasWorking: false, denied, told: [] }); // no turn to stop: an adapter presses nothing for an idle agent
        return problem(c, 500, "Stop failed", "the terminal refused the keys");
      }
      if (now && now.state !== "idle" && !now.waitingOn) for (const e of sent.pending(t.name)) if (e.nonce) sent.fail(t.name, e.nonce);
      // A CLI with no hook for Escape never closes the turn itself: the server does, or the row stays "working".
      if (now?.turn && runtimeFor(t.id).caps.interruptHook === false) { emit({ agent: t.id, type: "TurnEnded", data: { turn: now.turn.id, reason: "interrupted-by-owner" }, source: "service", ts: Date.now() }); flush(); }
    }
    holdForOwner(t); // no new turn from agent or system messages until the owner speaks
    const told = adminAction(t, "stop", "");
    audit(c.get("actor"), "agentnet.stop", t.id, "ok", c.get("trace"));
    return c.json({ agent: t.name, stopped: true, wasWorking, denied, told });
  });
  api.post("/agentnet/agents/:name/resume", (c) => {
    const t = find(String(c.req.param("name")));
    if (!t) return problem(c, 404, "Not Found", "no live agent by that name");
    const resumed = releaseOwnerHold(t.name);
    audit(c.get("actor"), "agentnet.resume", t.id, "ok", c.get("trace"));
    return c.json({ agent: t.name, resumed });
  });
  api.post("/agentnet/agents/:name/despawn", (c) => {
    const name = String(c.req.param("name")), t = find(name), no = guardProtected(t, "despawned");
    if (no) return problem(c, 403, "Forbidden", no);
    if (!t) return problem(c, 404, "Not Found", "no live agent by that name");
    const told = adminAction(t, "close", ""); // before the retire: the boss hears about it even when the agent is gone a moment later
    const closed = retireAgent(t, "despawn", Date.now(), deps.kill);
    audit(c.get("actor"), "agentnet.despawn", t.id, "ok", c.get("trace"), { via: "panel", ...(closed.length ? { teams_archived: closed.join(",") } : {}) });
    return c.json({ agent: t.id, state: "gone", told, ...(closed.length ? { teams_archived: closed } : {}) });
  });
}
