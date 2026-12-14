// Child of test/foreign-home.test.ts: one service of one home (AGENTNET_HOME is its own). No real tmux and no machine-wide ps:
// the fake tmux reports the test's own `sleep` child as the pane, and only that pid is ever signalled for real.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import type { Env } from "../../src/core/http";

const { db } = await import("../../src/core/db");
const { ROOT } = await import("../../src/core/config");
const st = await import("../../src/net/store");
const rt = await import("../../src/net/routes");
const fin = await import("../../src/net/finish");
const own = await import("../../src/net/owned");

const [mode, pidArg, ...rest] = process.argv.slice(2);
const SLEEP = Number(pidArg), NAME = "fh-agent", SESSION = `agentnet-${NAME}`;
const tmux: string[][] = [], signals: [number, string][] = [];
const send = (pid: number, sig: string) => { signals.push([pid, sig]); if (pid === SLEEP) try { process.kill(SLEEP, sig as NodeJS.Signals); } catch { /* gone */ } };
const fake = { run: (args: string[]) => {
  tmux.push(args);
  if (args[0] === "list-sessions") return { code: 0, out: `${SESSION}\n` };
  if (args[0] === "list-panes") return { code: 0, out: args.includes("-a") ? `${SESSION} %1 ${SLEEP}\n` : `${SLEEP}\n` };
  if (args[0] === "capture-pane") return { code: 0, out: "───\n❯ \n───\n" };
  if (args[0] === "show-options") return { code: 0, out: "" };
  return { code: 0, out: "1\n" };
} };
const kills = () => tmux.filter((a) => a[0]!.startsWith("kill-")).length;
const keys = () => tmux.filter((a) => a[0] === "send-keys").length;
const owned = () => (db().query("SELECT COUNT(*) AS n FROM owned").get() as { n: number }).n;
const marked = { run: (a: string[]) => (a[0] === "show-options" ? { code: 0, out: "/other/home/token\n" } : fake.run(a)) };
const done = (out: Record<string, unknown>) => { console.log(JSON.stringify(out)); process.exit(0); };

/** A copied `owned` row of this agent, old enough that its scratchpad is due for removal. */
function gc(id: string, scratch: string): string[] {
  const removed: string[] = [];
  db().run("DELETE FROM owned");
  db().run("INSERT INTO owned (agent_id, agent, kind, path, recorded_at, gone_at) VALUES (?, ?, 'scratch', ?, 0, 0)", [id, NAME, scratch]);
  own.gcOwned({ git: () => null, openPaths: () => [], rm: (p) => { removed.push(p); }, liveSessions: () => new Set() });
  return removed;
}

if (mode === "setup") { // rest: project, then the DB copies to write
  const [project, ...copies] = rest;
  const app = new Hono<Env>(); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
  const hello = (token: string, pid: number) => app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ session: `s-${pid}`, pid }) });
  const root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true });
  const a = rt.createAgent({ name: NAME, boss: "root", job: "t", goal: "g", by: "test", project }, Date.now() - 60_000);
  await hello(root.token, 999_999_999); /* the director is never stopped: it must not be the sleeper */ await hello(a.token, SLEEP);
  st.flush();
  for (const c of copies) db().run("VACUUM INTO ?", [join(c, "data", "agentnet.db")]);
  done({ id: a.id, tokenFile: a.tokenFile });
}

/** A fake tmux whose session marks live in a file, so two homes see the same sessions. Panes: [session, pane pid]. */
function shared(file: string, panes: [string, number][]) {
  const read = (): Record<string, string> => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});
  return { run: (a: string[]) => {
    const s = a[a.indexOf("-t") + 1]?.replace(/^=|:$/g, "") ?? "";
    if (a[0] === "show-options") return { code: 0, out: `${read()[s] ?? ""}\n` };
    if (a[0] === "set-option") { writeFileSync(file, JSON.stringify({ ...read(), [s]: a.at(-1) })); return { code: 0, out: "" }; }
    if (a[0] === "list-panes" && a.includes("-a")) return { code: 0, out: panes.map(([n, p], i) => `${n} %${i + 1} ${p}\n`).join("") };
    return fake.run(a);
  } };
}

if (mode === "boot") { // rest: marks file, pane pid of the agent's session. The boot of the row's own home.
  const { markOwnSessions } = await import("../../src/net/sweep");
  markOwnSessions(shared(rest[0]!, [[SESSION, Number(rest[1])], ["agentnet-root", 999_999_999]]));
  done({ marks: existsSync(rest[0]!) ? JSON.parse(readFileSync(rest[0]!, "utf8")) : {}, own: rt.byName(NAME)!.token_file, director: rt.byName("root")!.token_file });
}

if (mode === "samename") { // rest: marks file. Another home with its own agent of the same name finishes it.
  const own = rt.createAgent({ name: NAME, job: "t", by: "test" }), mine = rt.byName(NAME)!, t = shared(rest[0]!, [[SESSION, SLEEP]]);
  const procs: import("../../src/net/finish").Procs = { table: () => [{ pid: SLEEP, ppid: 1, command: "sleep 60", agent: NAME, tokenFile: "/other/home/token" }], tmux: t, panePids: (s) => (s === SESSION ? [SLEEP] : []), portPids: () => [], signal: send, alive: () => false, later: (fn) => fn(), killSession: (s) => { tmux.push(["kill-session", s]); } };
  fin.cleanup(mine, await fin.look(mine, procs), procs, process.pid);
  rt.retireAgent(mine, "despawn", Date.now(), (pid, placement, name) => rt.killAgent(pid ?? SLEEP, placement, name, { tmux: t, ppid: () => null, signal: send, later: (fn) => fn() }));
  done({ id: own.id, signals: signals.length, kills: kills() });
}

const row = rt.byName(NAME)!;

if (mode === "stop") { // rest: scratch folder for the gc case
  const procs: import("../../src/net/finish").Procs = {
    table: () => [{ pid: SLEEP, ppid: 1, command: "sleep 60", agent: NAME, tokenFile: row.token_file }],
    panePids: (s) => (s === SESSION ? [SLEEP] : []), portPids: () => [], signal: send, alive: () => false, later: (fn) => fn(), killSession: (s) => { tmux.push(["kill-session", s]); },
  };
  const { stopped } = fin.cleanup(row, await fin.look(row, procs), procs, process.pid);
  rt.retireAgent(row, "despawn", Date.now(), (pid, placement, name) => rt.killAgent(pid, placement, name, { tmux: fake, ppid: () => null, signal: send, later: (fn) => fn() }));
  const archived = !!(db().query("SELECT archived_at FROM agents WHERE id = ?").get(row.id) as { archived_at: number | null }).archived_at;
  const recorded = owned();
  done({ ROOT, archived, stopped: stopped.length, signals: signals.length, kills: kills(), recorded, removed: gc(row.id, rest[0]!).length });
}

if (mode === "marked") { // the row is ours, the session of its name carries another home's mark
  const procs: import("../../src/net/finish").Procs = { table: () => [{ pid: SLEEP, ppid: 1, command: "sleep 60", agent: NAME, tokenFile: "/other/home/token" }], tmux: marked, panePids: (s) => (s === SESSION ? [SLEEP] : []), portPids: () => [], signal: send, alive: () => false, later: (fn) => fn(), killSession: (s) => { tmux.push(["kill-session", s]); } };
  fin.cleanup(row, await fin.look(row, procs), procs, process.pid);
  rt.killAgent(SLEEP, null, NAME, { tmux: marked, ppid: () => null, signal: send, later: (fn) => fn() });
  db().run("UPDATE agents SET archived_at = 0 WHERE id = ?", [row.id]);
  const { bootSweep } = await import("../../src/net/sweep");
  const swept = bootSweep(marked, Date.now() + 60_000, (fn) => fn(), () => Date.now() + 60_000);
  db().run("UPDATE agents SET archived_at = NULL WHERE id = ?", [row.id]); // the control case still needs the row
  done({ signals: signals.length, kills: kills(), swept: swept.length });
}

if (mode === "guards") {
  let clock = Date.now(), forced = 0;
  const now = () => (clock += 5_000), sleep = async () => {};
  const { restartAgent, reloadPlugins } = await import("../../src/net/agentRestart");
  const { restartDirector } = await import("../../src/net/directorFresh");
  const agent = { tmux: fake, ppid: () => null, alive: () => true, proc: () => ({ argv: ["claude"], env: {} }), cwd: () => ROOT, transcript: () => true, force: () => { forced++; }, sleep, now };
  const reload = await reloadPlugins(NAME, agent);
  const restart = restartAgent(NAME, "test", agent);
  if (restart.ok) await restart.done;
  const director = restartDirector("test", { tmux: { run: (a) => (a[0] === "list-panes" ? { code: 0, out: `agentnet-root ${SLEEP}\n` } : fake.run(a)) }, pid: () => SLEEP, ppid: () => null, alive: () => true, proc: () => ({ argv: ["claude"], env: {} }), cwd: () => ROOT, ask: () => false, sleep, now, force: () => { forced++; }, launcher: () => null });
  if (director.ok) await director.done;

  const { moveDirector, resetDirector } = await import("../../src/net/director");
  let stops = 0;
  const move = await moveDirector({ pid: () => process.pid, cwd: () => ROOT, stop: () => { stops++; }, gone: async () => true, start: () => { stops++; return { ok: true } as never; } });
  await resetDirector({ pid: () => SLEEP, session: () => "agentnet-root", killSession: () => { stops++; return true; }, signal: () => { stops++; }, gone: async () => true, backup: () => {}, forget: () => [] });

  const { startSessionReaper } = await import("../../src/net/windows");
  startSessionReaper(fake, 0);
  rt.retireAgent(row, "despawn", Date.now(), () => {});
  await Bun.sleep(30);
  const reaperKills = kills();
  const { bootSweep } = await import("../../src/net/sweep");
  const swept = bootSweep(fake, Date.now() + 60_000, (fn) => fn(), () => Date.now() + 60_000);
  const delayed: (() => void)[] = [];
  bootSweep(fake, Date.now(), (fn) => { delayed.push(fn); }, () => Date.now() + 60_000);
  for (const fn of delayed) fn();
  done({ move: move.ok, stops, reload: reload.ok, restart: restart.ok, director: director.ok, forced, keys: keys(), reaperKills, swept: swept.length, delayed: delayed.length, kills: kills() });
}
