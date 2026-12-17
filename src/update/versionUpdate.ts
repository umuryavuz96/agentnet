// One update, for a service that runs from `<home>/versions/current` (versions.ts): back the databases up, switch `current`,
// restart the service, let it move every session the way its provider needs, and say who did not move. A failure before
// the sessions puts everything back: the link, the databases as the older version wrote them, and the service.
// The new service moves the sessions itself (net/pluginStale.ts startVersionMove); this process only waits and reports.
import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { rootTokenFile } from "../core/layout";
import { acquire, readLock, release } from "./lock";
import { makeService, type Mode, type ServiceApi } from "./service";
import { currentVersion, listVersions, useVersion, versionDir } from "./versions";

export type UStepId = "backup" | "switch" | "restart" | "health" | "agents";
export interface UStep { id: UStepId; state: "pending" | "ok" | "failed" | "skipped"; detail?: string }
export interface AgentsSeen { stale: { name: string; how: string }[]; moving: { name: string; why: "turn" | "sent" }[]; settling: boolean; update: { id: string; passed: boolean; refused: { name: string; detail: string }[]; terminal: string[] } | null }
export interface AgentsResult { waiting: string[]; notMoved: { name: string; why: string }[] }
export interface UpdateResult {
  id: string; from: string; to: string;
  outcome: "updated" | "rolled-back" | "rollback-failed" | "refused" | "current";
  reason?: string; steps: UStep[]; backup?: string; agents?: AgentsResult; manual?: string[];
}
export interface UDeps {
  service: ServiceApi;
  /** What the new service says about its sessions (GET /agentnet/plugin-stale). */
  agents: () => Promise<AgentsSeen | null>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  healthMs: number; agentsMs: number;
}
export interface UOpts { home: string; to: string; host: string; port: number; deps?: Partial<UDeps>; say?: (line: string) => void; /** the job this run is a part of (run.ts) */ id?: string; onStep?: (step: UStep) => void }

const dbFiles = (home: string): string[] => { try { return readdirSync(join(home, "data")).filter((n) => n.endsWith(".db")).sort(); } catch { return []; } };
/** A copy of every database of the home, each one whole as of one moment, taken while the service runs. */
export function backupDatabases(home: string, dir: string): string[] {
  mkdirSync(dir, { recursive: true });
  for (const name of dbFiles(home)) {
    const d = new Database(join(home, "data", name), { readonly: true });
    try { d.run(`VACUUM INTO '${join(dir, name).replace(/'/g, "''")}'`); } finally { d.close(); }
  }
  return dbFiles(home);
}
/** Put the copies back. The service must be stopped: its write-ahead files go, or the older data would be replayed over. */
export function restoreDatabases(home: string, dir: string): string[] {
  const names = readdirSync(dir).filter((n) => n.endsWith(".db")).sort();
  for (const name of names) {
    const at = join(home, "data", name);
    for (const ext of ["-wal", "-shm"]) rmSync(at + ext, { force: true });
    copyFileSync(join(dir, name), at);
  }
  return names;
}

const realAgents = (home: string, host: string, port: number) => async (): Promise<AgentsSeen | null> => {
  let token = ""; try { token = readFileSync(rootTokenFile(home), "utf8").trim(); } catch { /* loopback is let in without one */ }
  try {
    const res = await fetch(`http://${host}:${port}/api/v1/agentnet/plugin-stale`, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(5000) });
    return res.ok ? ((await res.json()) as AgentsSeen) : null;
  } catch { return null; }
};

export async function updateToVersion(o: UOpts): Promise<UpdateResult> {
  const { home, to } = o, say = o.say ?? (() => {});
  const from = currentVersion(home) ?? "", id = o.id ?? `upd-${Date.now()}`;
  const steps: UStep[] = (["backup", "switch", "restart", "health", "agents"] as const).map((s) => ({ id: s, state: "pending" }));
  const done = (r: Omit<UpdateResult, "id" | "from" | "to" | "steps">): UpdateResult => { for (const s of steps) if (s.state === "pending") s.state = "skipped"; return { id, from, to, steps, ...r }; };
  if (!from) return done({ outcome: "refused", reason: "This service does not run from versions/current: there is no version to switch." });
  if (from === to) return done({ outcome: "current" });
  if (!listVersions(home).includes(to)) return done({ outcome: "refused", reason: `Version ${to} is not installed (agentnet versions install ${to}).` });
  if (!acquire(home, id)) return done({ outcome: "refused", reason: `An update is already running (job ${readLock(home)?.id ?? "unknown"}).` });

  const d: UDeps = { service: makeService({ repo: versionDir(home, from), host: o.host, port: o.port, data: home }), agents: realAgents(home, o.host, o.port), sleep: (ms) => Bun.sleep(ms), now: Date.now, healthMs: 45_000, agentsMs: 120_000, ...o.deps };
  const mark = join(home, "run", "update-move.json");
  const set = (sid: UStepId, state: UStep["state"], detail?: string) => { const st = Object.assign(steps.find((s) => s.id === sid)!, { state, ...(detail ? { detail } : {}) }); say(`${sid}: ${state}${detail ? ` (${detail})` : ""}`); o.onStep?.({ ...st }); };
  const backup = join(home, "backups", `update-${from}-to-${to}-${new Date(d.now()).toISOString().replace(/[:.]/g, "-")}`);
  let switched = false, restarted = false, mode: Mode = "unknown", failed: { step: UStepId; msg: string } | null = null;
  const run = async (sid: UStepId, fn: () => Promise<string | void> | string | void): Promise<boolean> => {
    try { const detail = await fn(); set(sid, "ok", detail || undefined); return true; }
    catch (e) { failed = { step: sid, msg: (e as Error).message }; set(sid, "failed", failed.msg); return false; }
  };

  try {
    (await run("backup", async () => {
      mode = await d.service.detectMode(); // before the switch: afterwards `current` is no longer this version's folder
      if (mode !== "launchd" && mode !== "systemd") throw new Error("the service is not run by launchd or systemd, so it cannot be restarted from here");
      return `${backupDatabases(home, backup).length} database(s) in ${backup}`;
    }))
      && (await run("switch", () => { mkdirSync(join(home, "run"), { recursive: true }); writeFileSync(mark, JSON.stringify({ id, from, to, at: d.now() }) + "\n"); useVersion(home, to); switched = true; }))
      && (await run("restart", async () => { restarted = true; await d.service.restart(mode); }))
      && (await run("health", async () => { if (!(await d.service.waitHealth(to, d.healthMs))) throw new Error(`agentnet did not report ${to} within ${Math.round(d.healthMs / 1000)} s`); }));

    if (!failed) {
      // the sessions: the service moves them; a working one moves when its turn ends, so it is named, not waited for
      const end = d.now() + d.agentsMs; let seen: AgentsSeen | null = null;
      for (;;) {
        seen = await d.agents();
        const settled = !!seen && !seen.settling && (seen.update ? seen.update.passed : true) && !seen.moving.some((m) => m.why === "sent");
        if (settled || d.now() >= end) break;
        await d.sleep(2000);
      }
      const agents: AgentsResult = !seen ? { waiting: [], notMoved: [{ name: "*", why: "the service did not answer the question about its sessions" }] } : {
        waiting: seen.moving.filter((m) => m.why === "turn").map((m) => m.name),
        notMoved: [
          ...seen.stale.map((s) => ({ name: s.name, why: seen!.update?.refused.find((r) => r.name === s.name)?.detail ?? (s.how === "terminal" ? "a terminal session: type /reload-plugins there" : "it still runs the older version") })),
          ...seen.moving.filter((m) => m.why === "sent").map((m) => ({ name: m.name, why: "the move went out, and it has not reported the new version yet" })),
        ],
      };
      set("agents", agents.notMoved.length ? "failed" : "ok", `${agents.waiting.length} wait for their turn to end, ${agents.notMoved.length} did not move`);
      return done({ outcome: "updated", backup, agents });
    }

    // back to the version before: the link, then the databases as that version wrote them (the newer one may have changed their tables)
    const f = failed as { step: UStepId; msg: string }, errs: string[] = [];
    const attempt = async (what: string, fn: () => unknown) => { try { await fn(); } catch (e) { errs.push(`${what}: ${(e as Error).message}`); } };
    say(`${f.step} failed, going back to ${from}`);
    rmSync(mark, { force: true });
    if (switched) await attempt("switch back", () => { useVersion(home, from); });
    if (restarted) {
      await attempt("databases", async () => {
        if (!d.service.stopped) throw new Error("this service cannot be stopped from here");
        const start = await d.service.stopped(mode);
        try { restoreDatabases(home, backup); } finally { start(); }
      });
      await attempt("health", async () => { if (!(await d.service.waitHealth(from, d.healthMs))) throw new Error(`agentnet did not report ${from} again`); });
    }
    const reason = `${f.step} failed: ${f.msg}`;
    if (!errs.length) return done({ outcome: "rolled-back", reason, backup });
    return done({ outcome: "rollback-failed", reason: `${reason}. Going back had problems: ${errs.join("; ")}`, backup, manual: [`agentnet versions use ${from}`, `stop the service, copy ${backup}/*.db over ${join(home, "data")}/, start it`] });
  } finally { release(home, id); }
}

/** `agentnet versions update <version>`: the lines of the run, then who waits and who did not move. */
export async function updateCommand(o: UOpts & { say: (line: string) => void }): Promise<number> {
  const r = await updateToVersion(o);
  if (r.outcome === "current") { o.say(`already on ${r.to}`); return 0; }
  if (r.outcome === "refused") { o.say(`agentnet versions update: ${r.reason}`); return 1; }
  if (r.outcome !== "updated") { o.say(`${r.outcome}: ${r.reason}`); for (const m of r.manual ?? []) o.say(`  by hand: ${m}`); return 1; }
  o.say(`updated ${r.from} -> ${r.to}. The databases of ${r.from} are kept in ${r.backup}.`);
  for (const n of r.agents?.waiting ?? []) o.say(`  ${n}: moves when its turn ends`);
  for (const n of r.agents?.notMoved ?? []) o.say(`  ${n.name}: did not move, ${n.why}`);
  return r.agents?.notMoved.length ? 2 : 0;
}
