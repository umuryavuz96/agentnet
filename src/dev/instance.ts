// The dev instance (AGENT-1317, docs/plans/stable-dev-split-2026-12-17.md section 8): the checkout as a second service beside the
// stable one, with its own home, port, service name and terminal sockets. It never opens the stable database: `seed` copies it once, and
// in the copy no agent is wanted, no agent has a token file, a channel or a known process, and no scheduled job is left. The copy still says that it
// belongs to the stable home (homeMark.ts), so the dev service starts none of its agents by itself. The connections folder (bot and
// service tokens) and the account logins are not copied.
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SOCKET_PREFIX_ENV } from "../core/config";

export interface DevPlan { home: string; port: number; label: string; prefix: string; plist: string; db: string }
/** How far the dev port is from the stable one when nobody names a port. */
export const DEV_PORT_STEP = 100;
/** Everything of the dev instance follows from the stable one: its home beside it, the same label with `.dev`, and a port: the one given
 *  (`--port`), else the one its job file names (a restart keeps it), else the stable port + 100. */
export function devPlan(stable: { home: string; port: number; label: string; userHome: string }, port?: number): DevPlan {
  const home = `${stable.home.replace(/\/+$/, "")}-dev`, label = `${stable.label}.dev`, plist = join(stable.userHome, "Library", "LaunchAgents", `${label}.plist`);
  let kept = 0; try { kept = Number(/<key>AGENTNET_PORT<\/key>\s*<string>(\d+)<\/string>/.exec(readFileSync(plist, "utf8"))?.[1] ?? 0); } catch { /* no job yet */ }
  return { home, port: port ?? (kept || stable.port + DEV_PORT_STEP), label, prefix: "agentnet-dev-", plist, db: join(home, "data", "agentnet.db") };
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** The launchd job of the dev instance, from the same template as the stable job (install/launchd), plus what only dev sets. */
export function devJob(tmpl: string, p: DevPlan, v: { bun: string; repo: string; host: string; path: string }): string {
  const vals: Record<string, string> = { Label: p.label, Bun: v.bun, SourceDir: v.repo, Home: p.home, Port: String(p.port), Host: v.host, Path: v.path, LogDir: join(p.home, "logs") };
  const text = tmpl.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => { if (!(k in vals)) throw new Error(`unknown placeholder {{${k}}}`); return xml(vals[k]!); });
  const extra = [[SOCKET_PREFIX_ENV, p.prefix], ["AGENTNET_RESTART_STANDING", "0"]].map(([k, val]) => `    <key>${k}</key>\n    <string>${xml(val!)}</string>\n`).join("");
  const at = text.indexOf("    <key>AGENTNET_HOME</key>");
  if (at < 0) throw new Error("the service template has no AGENTNET_HOME entry");
  return text.slice(0, at) + extra + text.slice(at);
}

/** Copy the stable database into the dev home and make the copy safe. `force`: replace a dev database that is there. Returns counts. */
export function seedDev(stableDb: string, p: DevPlan, o: { force?: boolean } = {}): { agents: number; schedules: number } {
  if (!existsSync(stableDb)) throw new Error(`no database at ${stableDb}`);
  if (existsSync(p.db) && !o.force) throw new Error(`the dev instance has a database already (${p.db}). Give --force to replace it`);
  mkdirSync(dirname(p.db), { recursive: true });
  const next = `${p.db}.seed`; rmSync(next, { force: true });
  const src = new Database(stableDb, { readonly: true });
  try { src.run("VACUUM INTO ?", [next]); } finally { src.close(); } // one consistent copy, taken while the stable service runs
  const d = new Database(next);
  try {
    const has = (t: string, c: string) => (d.query(`PRAGMA table_info(${t})`).all() as { name: string }[]).some((x) => x.name === c);
    const tables = new Set((d.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((x) => x.name));
    const agents = (d.query("SELECT COUNT(*) AS n FROM agents WHERE archived_at IS NULL").get() as { n: number }).n;
    if (has("agents", "desired")) d.run("UPDATE agents SET desired = 'stopped' WHERE archived_at IS NULL"); // nothing is wanted to run
    d.run("UPDATE agents SET token_file = NULL"); // no agent of the copy can be started as the real one
    if (has("agents", "channel")) d.run("UPDATE agents SET channel = NULL"); // no bot is read
    let schedules = 0;
    for (const t of ["schedule_runs", "schedules"]) if (tables.has(t)) { schedules += t === "schedules" ? (d.query("SELECT COUNT(*) AS n FROM schedules").get() as { n: number }).n : 0; d.run(`DELETE FROM ${t}`); }
    if (tables.has("agent_launch")) d.run("DELETE FROM agent_launch"); // no saved start command of a real agent
    // The kept state of each agent names the real process (its pid, its session, its turn). In the copy nothing runs: no pid is known,
    // so nothing here can look at, stop or type into a real agent.
    if (tables.has("agent_status")) for (const r of d.query("SELECT agent_id, json FROM agent_status").all() as { agent_id: string; json: string }[]) {
      let s: Record<string, unknown>; try { s = JSON.parse(r.json) as Record<string, unknown>; } catch { continue; }
      const gone = s.life === "gone" || s.life === "failed";
      Object.assign(s, { pid: null, pane: null, turn: null, action: null, asleepAt: null, bg: [], schedules: [], waitingOn: null, ...(gone ? {} : { life: "gone", lifeSince: Date.now(), goneReason: "copy", state: "idle" }) });
      delete s.channel;
      d.run("UPDATE agent_status SET json = ? WHERE agent_id = ?", [JSON.stringify(s), r.agent_id]);
    }
    d.run("PRAGMA wal_checkpoint(TRUNCATE)");
    return (rmSync(p.db, { force: true }), rmSync(`${p.db}-wal`, { force: true }), rmSync(`${p.db}-shm`, { force: true }), d.close(), renameSync(next, p.db), { agents, schedules });
  } catch (e) { try { d.close(); } catch { /* closed */ } rmSync(next, { force: true }); throw e; }
}

type Sh = (cmd: string[]) => { code: number; out: string };
/** `agentnet dev <start|stop|status|seed>`. Prints what it did. Never touches the stable job, home or database (seed only reads it). */
export async function devCommand(args: string[], c: { home: string; port: number; host: string; label: string; userHome: string; repo: string; bun: string; path: string; uid: number; sh: Sh; fetchFn?: typeof fetch; log?: (l: string) => void }): Promise<number> {
  const at = args.indexOf("--port"), asked = at >= 0 ? Number(args[at + 1]) : undefined;
  if (asked !== undefined && !(Number.isInteger(asked) && asked > 1023 && asked < 65536 && asked !== c.port)) { (c.log ?? console.log)("agentnet dev: --port is a free port from 1024 to 65535, and not the stable one"); return 1; }
  const p = devPlan(c, asked), say = c.log ?? ((l: string) => console.log(l)), dom = `gui/${c.uid}`, f = c.fetchFn ?? fetch;
  const health = async () => { try { const r = await f(`http://${c.host}:${p.port}/v1/health`, { signal: AbortSignal.timeout(2000) }); return r.ok ? (await r.json() as { version?: string }).version ?? "?" : null; } catch { return null; } };
  const loaded = () => c.sh(["launchctl", "print", `${dom}/${p.label}`]).code === 0;
  switch (args[0]) {
    case "start": {
      if (!loaded() && !(await health())) { // a port that another program holds would make the job start and end forever
        let taken = false; try { await f(`http://${c.host}:${p.port}/`, { signal: AbortSignal.timeout(1500) }); taken = true; } catch (e) { taken = (e as Error).name === "TimeoutError"; }
        if (taken) { say(`agentnet dev: port ${p.port} is in use by another program. Give another one: agentnet dev start --port <n>`); return 1; }
      }
      mkdirSync(join(p.home, "logs"), { recursive: true }); mkdirSync(dirname(p.plist), { recursive: true });
      writeFileSync(p.plist, devJob(readFileSync(join(c.repo, "install", "launchd", "dev.agentnet.server.plist.tmpl"), "utf8"), p, c));
      const r = loaded() ? c.sh(["launchctl", "kickstart", "-k", `${dom}/${p.label}`]) : c.sh(["launchctl", "bootstrap", dom, p.plist]);
      if (r.code !== 0) { say(`agentnet dev: launchd refused: ${r.out.slice(0, 300)}`); return 1; }
      let v: string | null = null; for (let i = 0; i < 30 && !(v = await health()); i++) await new Promise((res) => setTimeout(res, 1000));
      say(v ? `agentnet dev ${v} on http://${c.host}:${p.port} (home ${p.home}, job ${p.label})` : `agentnet dev: the job is loaded, but the service did not answer on port ${p.port} in 30 s. See ${join(p.home, "logs", "service.err.log")}`);
      return v ? 0 : 1;
    }
    case "stop": { const r = loaded() ? c.sh(["launchctl", "bootout", `${dom}/${p.label}`]) : { code: 0, out: "" }; say(r.code === 0 ? `agentnet dev: stopped (its home ${p.home} stays)` : `agentnet dev: launchd refused: ${r.out.slice(0, 300)}`); return r.code === 0 ? 0 : 1; }
    case "status": { const v = await health(); say(v ? `agentnet dev ${v} on http://${c.host}:${p.port}, home ${p.home}` : `agentnet dev: not running (port ${p.port}, home ${p.home})`); return 0; }
    case "seed": {
      if (await health()) { say("agentnet dev: stop it first (agentnet dev stop): its database is open"); return 1; }
      try { const n = seedDev(join(c.home, "data", "agentnet.db"), p, { force: args.includes("--force") }); say(`agentnet dev: copied the database to ${p.db}: ${n.agents} agents set to stopped with no token file, ${n.schedules} scheduled jobs removed. Connections and logins are not copied.`); return 0; }
      catch (e) { say(`agentnet dev: ${(e as Error).message}`); return 1; }
    }
    default: say("agentnet dev <start [--port n]|stop|status|seed [--force]>: the checkout as a second service with its own home, port and job"); return args[0] ? 1 : 0;
  }
}
