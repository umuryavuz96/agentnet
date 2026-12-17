// agentnet CLI. No dependencies; arguments are parsed by hand. Run `agentnet help` for the commands.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DEFAULT_HOST, DEFAULT_PORT } from "./core/defaults";
import { panelTokenFile, rootTokenFile } from "./core/layout";
import { serviceLabel, serviceUnit } from "./update/service";

const HOME = homedir();
const ROOT = process.env.AGENTNET_HOME ?? join(HOME, ".local", "share", "agentnet");
const PORT = Number(process.env.AGENTNET_PORT ?? DEFAULT_PORT), HOST = process.env.AGENTNET_HOST ?? DEFAULT_HOST;
const REPO = resolve(import.meta.dir, "..");

const HELP = `agentnet: a local network for Claude Code agents
  help | version | home | url | plugin-dir
  plugin install | uninstall | status [--json]   use agentnet in your own terminal claude sessions: install or remove the plugin in Claude Code (a local marketplace entry, user scope)
  serve                     run the server in the foreground
  spawn | join | pick-model | pick-soul | bg   run the matching script (see scripts/)
  council <project> <team> "<job>" "<name=angle,...>" "<roles>" [--go] [--ask T]   plan a council team (spawn it with --go)
  install-hooks [--write] [--target <file>]   print the triage hook snippet; --write merges it into the settings file the Hooks page uses (the director folder's, $AGENTNET_HOME/director/.claude/settings.json; backup first)
  plan-spawn --job TEXT [--project DIR] [--role R] ...   where a new agent would land (name, boss, team, model, soul); changes nothing
  launch-plan [--provider KIND] [--bin|--script|--info]   the launch record of a start from a plan on stdin (spawn-agent.sh calls this)
  spawn-settings [--no-thinking]   the --settings JSON for a spawned agent: channel plugins disabled (spawn does this itself)
  trust <dir> [--enable a,b]   answer Claude Code's trust + .mcp.json questions for a folder (spawn does this itself)
  despawn <name> [--reason R]
  check close <id> --reason R   root: close a pending owner check with a reason
  tail <name> [lines]       print the last lines of an agent's terminal (50)
  attach <name>             show an agent's terminal here; Ctrl-b d leaves it, the agent keeps running
  stop <name> [--force]     stop an agent and keep it: its conversation stays, and nothing wakes it; --force cuts a running turn
  restart <name> [--fresh] [--force]   same conversation; --fresh = the agent writes a handoff, then a new session opens in a new current folder
  start <name> [--fresh] [--force]   start a stopped or ended agent again, same conversation; --fresh = a new one, also for an agent that runs
  terminal [tmux|agentd [<name>] | stop]   where agents' terminals live: no argument = the state; tmux or agentd = for new agents (default tmux);
                            with a name = restart that agent there, same conversation; stop = stop agentd (refused while an agent is in it)
  context [G<n>] [owner|decisions|features|designs|jobs]   an owner goal's context; no G<n> = your own job's goal; no part = an index with counts
  context add feature "<line>" | design <picture path> [G<n>]   file a feature line or a design on your job's goal (or G<n>)
  goal new "<text>"         root: make a goal for internal work that has no owner message; prints G<n>. Refuses work a goal covers
                            ("matches G<n>: <title>"); --force files it anyway
  goal relate G<a> G<b>     root: keep two goals together as related work (Works panel, context, owner_goals)
  goal assign G<n> [<lead>] [--brief F]   root: hand an epic to a lead (a job on it; paused when busy). No lead: start a new lead. A lead that holds it already: move it
  goal focus G<n> <lead>    root or the lead's boss: make a goal the lead holds its active goal
  goal parent G<child> G<parent>   root: put a goal under another (repairs a flat goal; refuses a cycle)
  goal done G<n> "<why>"    root: close a goal by hand (goals also close by themselves when their jobs are done)
  goal drop G<n> "<why>"    root: drop a goal that is not work or no longer wanted
  goal reopen G<n> ["<why>"]   root: set a goal back to doing; it closes by itself again after a job closes done
  project new "<name>" [--text "<goal>"] [--folder DIR]...   root: make a project (a goal of kind project); each folder sorts the top goals
                            whose agents and tracked works ran only there into it; prints G<n>
  project folder G<p> add|remove DIR   root: add or remove a folder of a project (a folder belongs to one project)
  project epic G<p> "<text>"   root: a new epic in a project
  project move G<n> G<p>|none   root: move a goal to a project, or out of every project (the sort never moves it again)
  project archive G<p> done|drop ["<why>"]   root: close a project (done waits for its open epics)
  team check|add|list|remove|run|runs|stop|find   team packs: a team of agents with its flows, in one folder or git repository
  adopt scan --dir D [--static] | plan --scan ID [--accept all|recommended] | apply --plan ID [--confirm-global] | rollback [RUN] [--force] | runs
                            adopt an existing workspace: scan, preview, apply with a backup, roll back. rollback and runs work with the server down
  agents adopt <name> [--identity <id>] [--text <file>] [--dry-run]   give a standing agent with a setup of its own a file made from an
                            identity. On types/<name>: that folder is its identity, --text adds its text. Else an existing one, or a new one
                            from a text. --dry-run writes nothing and prints the files and a table
                            "today / after". It never stops or starts the agent; the change counts at its next start. The old files stay
  status                    health and agent list of the running server
  claim-home                after you copied or moved the data folder: its agents may start from this folder (stop the service of the old folder first)
  login                     print a one-time sign-in link for the web panel (one use, 60 s)
  init [dir] [--start]      first run: check the setup, print the command that starts the director; --start runs it in tmux
  discipline [--day [YYYY-MM-DD]] [--json]   task discipline score per agent and per day; --day also writes the daily snapshot
  metrics [--weeks N] [--tasks] [--json]   closed jobs per kind of work and week: wall time, cost, rework, owner rounds, owner caught it
  metrics leads [--since 7d] [--json]      the lead layer line: share of spawns under a lead, median time to done, rework
  metrics works [--since 30d] [--json]     per work G<n> from the work_events log: jobs, rework, rounds, repeats, time to first job and to done, tests, cost; by week
  gc [--dry-run] [--json]           remove what finished jobs left on disk when safe (merged clean worktrees, old scratchpads); list the rest
  pick --role <role>        pick a line of the role by Thompson sampling (or the rubric fallback under 5 graded jobs); logged with its probability
  lines import [--apply]                    make a line (lines/<name>, self v1 = its soul) for every agent name; a dry run unless --apply
  doctor                    check bun, tmux, claude, python3, data folder, service
  install-service [--dry-run]   write a launchd (macOS) or systemd user unit; never starts it
  migrate one-folder [--apply | --undo <id> [--force]]   move tokens, souls and records into the one-folder layout (dry run by default)
  migrate-from-server-os --source <var> [--to <home>] [--dry-run] [--members a,b]   copy a Server OS var folder into an agentnet home
  export-legacy --to <server-os var> [--from <home>] [--yes]   copy post-cutover data back (rollback); dry run without --yes
  update [--check] [--yes]  move to the newest release tag (install, build, restart, doctor; rolls back on failure)`;

/** Read $ROOT/config/env (KEY=VALUE lines); a key already in the environment wins. */
function loadEnvFile(): void {
  const f = join(ROOT, "config", "env");
  if (!existsSync(f)) return;
  for (const raw of readFileSync(f, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i < 1) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if (v.startsWith("~/")) v = HOME + v.slice(1);
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

const url = () => process.env.AGENTNET_URL ?? `http://127.0.0.1:${PORT}/api/v1/agentnet`;
const ROOT_TOKEN = () => rootTokenFile(ROOT);
const readToken = (f: string): string => { try { return readFileSync(f, "utf8").trim(); } catch { return ""; } };
/** The token file the CLI sends. Inside an agent (AGENTNET_TOKEN_FILE set) it is that agent's own token, never root.token:
 *  an agent that runs `agentnet spawn` must not act as root. Outside an agent: AGENTNET_ROOT_TOKEN_FILE, else run/root.token. */
// The agent's own file also when AGENTNET_TOKEN_FILE is missing (Claude Code's env scrub strips it from the agent's shell): <home>/agents/<agent>/token.
// Inside an agent (AGENTNET_AGENT set) it never falls back to root's file.
const ownTokenFile = (): string => process.env.AGENTNET_AGENT ? join(process.env.AGENTNET_HOME || ROOT, "agents", process.env.AGENTNET_AGENT, "token") : "";
const tokenFile = (): string => process.env.AGENTNET_TOKEN_FILE || ownTokenFile() || process.env.AGENTNET_ROOT_TOKEN_FILE || ROOT_TOKEN();
/** JSON headers plus the bearer above: the server needs a token on every API route. */
const authed = (): Record<string, string> => { const t = readToken(tokenFile()); return { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) }; };
// loaded on demand: core/config reads the env file, which the CLI loads itself first
const pluginDir = async (): Promise<string> => (await import("./runtime/pluginDir")).pluginDir(REPO, ROOT);
const version = (): string => JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")).version;

async function runScript(script: string, args: string[]): Promise<never> {
  const env: Record<string, string | undefined> = { ...process.env };
  const defaults: Record<string, string> = { AGENTNET_HOME: ROOT, AGENTNET_URL: url(), AGENTNET_MOD_DIR: await pluginDir(), AGENTNET_BIN: join(REPO, "bin", "agentnet") };
  if (existsSync(ROOT_TOKEN())) defaults.AGENTNET_ROOT_TOKEN_FILE = ROOT_TOKEN(); // the scripts send it as the bearer
  for (const [k, v] of Object.entries(defaults)) if (env[k] === undefined) env[k] = v;
  if (env.AGENTNET_TOKEN_FILE) env.AGENTNET_ROOT_TOKEN_FILE = env.AGENTNET_TOKEN_FILE; // inside an agent the scripts carry its own token, not root.token
  const proc = Bun.spawn([join(REPO, "scripts", script), ...args], { stdio: ["inherit", "inherit", "inherit"], env });
  process.exit(await proc.exited);
}

async function getJson(u: string, ms: number, headers: Record<string, string> = {}): Promise<any | null> {
  try {
    const r = await fetch(u, { headers, signal: AbortSignal.timeout(ms) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

async function despawn(args: string[]): Promise<number> {
  const name = args[0];
  if (!name) { console.error("usage: agentnet despawn <name> [--reason R]"); return 2; }
  const ri = args.indexOf("--reason");
  const reason = ri >= 0 ? args[ri + 1] : undefined;
  try {
    const r = await fetch(`${url()}/despawn`, {
      method: "POST", headers: authed(),
      body: JSON.stringify({ agent: name, reason: reason ?? "cli" }), signal: AbortSignal.timeout(5000),
    });
    console.log(await r.text());
    return r.ok ? 0 : 1;
  } catch (e) { console.error(`agentnet: despawn failed: ${(e as Error).message}`); return 1; }
}

/** `agentnet check close <id> --reason "..."`: root closes a pending owner check (AGENT-1267). */
async function checkCmd(args: string[]): Promise<number> {
  const id = Number(args[1]), ri = args.indexOf("--reason"), reason = ri >= 0 ? args[ri + 1] : undefined;
  if (args[0] !== "close" || !Number.isInteger(id) || id < 1 || !reason) { console.error('usage: agentnet check close <id> --reason "why"'); return 2; }
  try {
    const r = await fetch(`${new URL(url()).origin}/api/v1/agentnet-panel/checks/${id}/close`, { method: "POST", headers: authed(), body: JSON.stringify({ reason }), signal: AbortSignal.timeout(5000) });
    console.log(await r.text());
    return r.ok ? 0 : 1;
  } catch (e) { console.error(`agentnet: check close failed: ${(e as Error).message}`); return 1; }
}

async function planSpawn(args: string[]): Promise<number> {
  const body: Record<string, unknown> = {};
  for (let i = 0; i < args.length; i += 2) {
    const k = args[i]?.replace(/^--/, ""), v = args[i + 1];
    if (!k || v === undefined || !["permission-mode", "job", "project", "role", "name", "boss", "team", "model", "unlike", "effort", "soul", "risk", "need", "ask", "goal"].includes(k)) { console.error("usage: agentnet plan-spawn --job TEXT [--goal TEXT] [--project DIR] [--role R] [--name N] [--boss B] [--team ID] [--model M] [--unlike AGENT] [--effort E] [--soul S] [--risk 0-3] [--need WORDS] [--ask TEXT] [--permission-mode MODE]"); return 2; }
    body[k === "permission-mode" ? "permissionMode" : k] = k === "risk" ? Number(v) : k === "project" ? resolve(tilde(v)) : v;
  }
  try {
    const r = await fetch(`${url()}/plan-spawn`, { method: "POST", headers: authed(), body: JSON.stringify(body), signal: AbortSignal.timeout(30000) }); // the plan reads the size of the job first: up to complexity.timeout_s (25 s at most)
    console.log(JSON.stringify(await r.json(), null, 2));
    return r.ok ? 0 : 1;
  } catch (e) { console.error(`agentnet: plan-spawn failed: ${(e as Error).message}`); return 1; }
}

/** agentnet pick --role <role>: the server's Thompson line pick (step 8b). Prints {line, prob, candidates} or {fallback}. */
async function pick(args: string[]): Promise<number> {
  const i = args.indexOf("--role"), role = i >= 0 ? args[i + 1] : undefined;
  if (!role) { console.error("usage: agentnet pick --role <role>"); return 2; }
  try {
    const r = await fetch(`${url()}/pick`, { method: "POST", headers: authed(), body: JSON.stringify({ role }), signal: AbortSignal.timeout(10000) });
    console.log(JSON.stringify(await r.json(), null, 2));
    return r.ok ? 0 : 1;
  } catch (e) { console.error(`agentnet: pick failed: ${(e as Error).message}`); return 1; }
}

/** `agentnet login`: a one-time sign-in link for the web panel (one use, 60 s), made with run/panel.token. */
async function login(): Promise<number> {
  const t = readToken(panelTokenFile(ROOT));
  if (!t) { console.error(`agentnet: no panel token in ${join(ROOT, "run")}: start the server once first`); return 1; }
  try {
    const r = await fetch(`${new URL(url()).origin}/api/v1/login/code`, { method: "POST", headers: { authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(5000) });
    const b = await r.json().catch(() => ({})) as { url?: string; expiresIn?: number; detail?: string };
    if (!r.ok || !b.url) { console.error(`agentnet: login failed (${r.status}): ${b.detail ?? "unknown"}`); return 1; }
    console.log(b.url);
    console.error(`one use, valid ${b.expiresIn ?? 60} s`);
    return 0;
  } catch (e) { console.error(`agentnet: login failed: ${(e as Error).message}`); return 1; }
}

/** agentnet claim-home: the user says that the agents of this copied or moved database run from this folder (src/net/homeMark.ts). */
async function claimHomeCmd(): Promise<number> {
  const { ensureSchema } = await import("./net/store"); ensureSchema();
  const was = (await import("./net/homeMark")).claimHome();
  console.log(was ? `The database of ${was} now belongs to ${ROOT}. A running service starts its standing agents in a few seconds.` : `This database belongs to ${ROOT} already.`);
  return 0;
}

async function status(): Promise<number> {
  const origin = new URL(url()).origin;
  const h = await getJson(`${origin}/v1/health`, 3000);
  if (!h) { console.log(`agentnet is not running at ${origin}`); return 1; }
  console.log(`agentnet ${h.version} api ${h.api} at ${origin}`);
  if (h.held) console.log(h.held);
  const a = await getJson(`${url()}/agents`, 3000, authed());
  for (const x of a?.agents ?? []) console.log(`${x.name}  ${x.life}  ${x.asleepAt ? (x.desired === "stopped" ? "stopped" : "asleep") : x.state}${x.channel ? `  channel ${x.channel.state}` : ""}  ${x.doing ?? ""}`);
  return 0;
}

/** Task discipline numbers from the data folder's own DB (docs/task-discipline.md). --day writes the daily snapshot line (today, or the given day). */
async function discipline(args: string[]): Promise<number> {
  const { ensureSchema } = await import("./net/store"), sc = await import("./net/scores");
  ensureSchema();
  const di = args.indexOf("--day"), day = di >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(args[di + 1] ?? "") ? args[di + 1] : undefined;
  const written = di >= 0 ? sc.snapshotDiscipline(day) : [], d = sc.disciplineSummary();
  if (args.includes("--json")) { console.log(JSON.stringify({ ...d, written: written.map((r) => r.day) }, null, 1)); return 0; }
  console.log(`discipline ${d.all ?? "n/a"} over ${d.jobs} closed jobs (${d.steps} steps)`);
  for (const r of d.days) console.log(`${r.day}  ${String(r.score ?? "n/a").padStart(3)}  ${String(r.jobs).padStart(3)} jobs ${String(r.steps).padStart(4)} steps  work seen ${r.checks.workSeen ?? "-"}%  proof ${r.checks.evidence ?? "-"}%  plan kept ${r.checks.planKept ?? "-"}%  not dropped ${r.checks.notDropped ?? "-"}%  closed ${r.checks.closed ?? "-"}%`);
  if (written.length) console.log(`snapshot written: ${written.map((r) => r.day).join(", ")}`);
  return 0;
}

/** agentnet gc [--dry-run] [--json]: remove what finished jobs left on disk when it is safe (src/net/owned.ts); unmerged worktrees are only listed. */
async function gc(args: string[]): Promise<number> {
  if (args.includes("--help") || args.includes("-h")) { console.log("usage: agentnet gc [--dry-run] [--json]"); return 0; }
  const { ensureSchema } = await import("./net/store"), o = await import("./net/owned");
  ensureSchema();
  const dry = args.includes("--dry-run");
  const r = await o.runOwnedGc(Date.now(), dry);
  if (args.includes("--json")) { console.log(JSON.stringify(r, null, 1)); return r.failed.length ? 1 : 0; }
  for (const x of r.removed) console.log(`${dry ? "would remove" : "removed"} ${x.kind} ${x.path} (${x.agent})`);
  for (const x of r.listed) console.log(`left    ${x.kind} ${x.path} (${x.agent}): ${x.why}`);
  for (const x of r.failed) console.log(`failed  ${x.path}: ${x.error}`);
  console.log(`gc${dry ? " (dry run, nothing removed)" : ""}: ${r.removed.length} ${dry ? "would be removed" : "removed"}, ${r.listed.length} listed, ${r.kept} kept, ${r.failed.length} failed`);
  return r.failed.length ? 1 : 0;
}

/** Is the system improving? Per kind of work and week (src/net/metrics.ts). --tasks reads the old per-task rows instead of jobs. */
async function metrics(args: string[]): Promise<number> {
  const { ensureSchema } = await import("./net/store"), m = await import("./net/metrics");
  ensureSchema();
  if (args[0] === "leads") { // lead-layer spec 6 job 5: the weekly line
    const wm = await import("./net/artifacts/metrics"), si = args.indexOf("--since"), since = wm.parseSince(si >= 0 ? args[si + 1] ?? "" : "7d");
    if (since == null) { console.error("usage: agentnet metrics leads [--since 7d|12h|2w|YYYY-MM-DD] [--json]"); return 2; }
    const r = m.leadsReport(since);
    console.log(args.includes("--json") ? JSON.stringify(r, null, 1) : m.formatLeads(r));
    return 0;
  }
  if (args[0] === "works") {
    const wm = await import("./net/artifacts/metrics"), si = args.indexOf("--since"), since = wm.parseSince(si >= 0 ? args[si + 1] ?? "" : "30d");
    if (since == null) { console.error("usage: agentnet metrics works [--since 30d|12h|2w|YYYY-MM-DD] [--json]"); return 2; }
    const r = wm.worksReport(since);
    console.log(args.includes("--json") ? JSON.stringify(r, null, 1) : wm.formatWorks(r));
    return 0;
  }
  const wi = args.indexOf("--weeks"), w = wi >= 0 ? Number(args[wi + 1]) : 8;
  if (!Number.isInteger(w) || w < 1 || w > 26) { console.error("usage: agentnet metrics [--weeks 1-26] [--tasks] [--json]"); return 2; }
  const t = m.metricsReport(args.includes("--tasks") ? "task" : "job", w);
  console.log(args.includes("--json") ? JSON.stringify(t, null, 1) : m.formatTrend(t));
  return 0;
}

/** agentnet plugin install | uninstall | status [--json]: the agentnet plugin in the owner's own Claude Code (src/runtime/pluginInstall.ts). Changes nothing but on install or uninstall. */
async function pluginCmd(args: string[]): Promise<number> {
  const sub = args[0] ?? "status";
  if (!["install", "uninstall", "status"].includes(sub) || args.slice(1).some((a) => a !== "--json")) { console.error("usage: agentnet plugin install | uninstall | status [--json]"); return 2; }
  const m = await import("./runtime/pluginInstall");
  try {
    const st = sub === "install" ? await m.installPlugin() : sub === "uninstall" ? await m.uninstallPlugin() : await m.pluginStatus();
    console.log(args.includes("--json") ? JSON.stringify(st) : m.statusText(st));
    return 0;
  } catch (e) { console.error(`agentnet: ${(e as Error).message}`); return 1; }
}

/** agentnet lines import [--apply]: one line per agent name (step 8a). A dry run lists what it would create. */
async function lines(args: string[]): Promise<number> {
  if (args[0] === "prune") { // weekly rule prune (SPEC-asks-ledger (f)); dry run unless --apply
    const { ensureSchema } = await import("./net/store"), { pruneRules } = await import("./net/ownerLearn");
    ensureSchema();
    const r = await pruneRules(args.includes("--apply"));
    for (const p of r.pruned) console.log(`${r.apply ? "pruned   " : "would prune"} ${p.line}: ${p.text} (${p.reason})`);
    console.log(`${r.pruned.length} of ${r.checked} kept rules across ${r.lines} lines; boot text ${r.before ?? "?"} -> ${r.after ?? "?"} tokens${r.apply ? "" : " (dry run: add --apply)"}`);
    return 0;
  }
  if (args[0] !== "import") { console.error("usage: agentnet lines import|prune [--apply]"); return 2; }
  const { ensureSchema } = await import("./net/store"), { importLines } = await import("./net/lines");
  ensureSchema();
  const apply = args.includes("--apply"), out = importLines(apply), fresh = out.filter((r) => !r.exists);
  for (const r of out) console.log(`${r.exists ? "has a line " : apply ? "created    " : "would make "} ${r.name}${r.soul ? ` (soul ${r.soul})` : ""}`);
  console.log(`${fresh.length} of ${out.length} names ${apply ? "got a line" : "would get a line (dry run: add --apply)"}`);
  return 0;
}

async function doctor(): Promise<number> {
  const { channelLines, doctorLines, formatDoctorLine } = await import("./update/doctor");
  const lines = [...await doctorLines({ root: ROOT, host: HOST, port: PORT }), ...channelLines((await getJson(`${url()}/agents`, 3000, authed()))?.agents ?? [])];
  for (const l of lines) console.log(formatDoctorLine(l));
  return lines.some((l) => l.level === "FAIL") ? 1 : 0;
}

/** First run in one command: checks, then the command that starts Claude Code as the director (or starts it with --start). */
async function init(args: string[]): Promise<number> {
  const start = args.includes("--start");
  const { doctorLines, formatDoctorLine } = await import("./update/doctor");
  const { checkDir, directorCommand, refreshDirectorAuth, startDirector } = await import("./net/director");
  const lines = await doctorLines({ root: ROOT, host: HOST, port: PORT });
  console.log("1. Check your setup");
  for (const l of lines) console.log("   " + formatDoctorLine(l));
  const svc = lines.find((l) => l.check === "service");
  const fails = lines.filter((l) => l.level === "FAIL");
  if (fails.length) { console.log(`\nFix ${fails.map((l) => l.check).join(", ")} first, then run agentnet init again.`); return 1; }
  const d = checkDir(args.find((a) => !a.startsWith("-")) ?? process.cwd());
  if ("error" in d) { console.error("agentnet: " + d.error); return 2; }
  const origin = new URL(url()).origin;
  console.log("\n2. Start the server");
  if (svc?.level !== "ok") { console.log(`   Not running. In another terminal run: ${join(REPO, "bin", "agentnet")} serve   (or install-service to keep it on)`); }
  else console.log(`   Running at ${origin}`);
  const agents = svc?.level === "ok" ? await getJson(`${url()}/agents`, 3000) : null;
  const hasRoot = (agents?.agents ?? []).some((x: { director?: boolean; life?: string }) => x.director && x.life !== "gone");
  console.log("\n3. Start the director in " + d.dir);
  if (hasRoot) { console.log(`   A director is already connected. Open ${origin}`); return 0; }
  if (start) {
    await refreshDirectorAuth();
    const r = startDirector(d.dir);
    if (!r.ok) { console.log(`   ${r.detail}\n   Or run it yourself:\n   ${directorCommand(d.dir)}`); return 1; }
    console.log(`   Started in tmux session ${r.session}. agentnet answers Claude Code's first-run questions for this folder; if one needs you, the board shows it.`);
  } else console.log(`   Run this in a terminal (or add --start to run it in tmux):\n\n   ${directorCommand(d.dir)}\n`);
  console.log(`\n4. Open the board: ${origin}   (the setup card turns green when the director says hello)`);
  return 0;
}

const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
/** systemd: inside double quotes escape \\, " and %; elsewhere (path directives, no quoting) escape only %. */
const sdQuoted = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%");
const sdPlain = (s: string) => s.replace(/%/g, "%%");

type Esc = (s: string, quoted: boolean) => string;
function render(tmpl: string, vals: Record<string, string>, esc: Esc): string {
  return tmpl.replace(/\{\{(\w+)\}\}/g, (_m, k: string, off: number) => {
    if (!(k in vals)) throw new Error(`unknown placeholder {{${k}}}`);
    const lineStart = tmpl.lastIndexOf("\n", off) + 1;
    const quoted = (tmpl.slice(lineStart, off).match(/"/g) ?? []).length % 2 === 1;
    return esc(vals[k]!, quoted);
  });
}

function installService(args: string[]): number {
  const dry = args.includes("--dry-run");
  const logDir = join(ROOT, "logs");
  let label: string, unitName: string;
  try { label = serviceLabel(); unitName = serviceUnit(); } catch (e) { console.error(`agentnet: install-service: ${(e as Error).message}`); return 1; }
  const vals = { Label: label, Unit: unitName, Bun: process.execPath, SourceDir: REPO, Home: ROOT, Port: String(PORT), Host: HOST, Path: process.env.PATH ?? "", LogDir: logDir };
  let target: string, tmplPath: string, esc: Esc, next: string;
  if (process.platform === "darwin") {
    target = join(HOME, "Library", "LaunchAgents", `${label}.plist`);
    tmplPath = join(REPO, "install", "launchd", "dev.agentnet.server.plist.tmpl"); esc = (v) => xmlEsc(v);
    next = `launchctl bootstrap gui/$(id -u) ${target}`;
  } else if (process.platform === "linux") {
    target = join(HOME, ".config", "systemd", "user", `${unitName}.service`);
    tmplPath = join(REPO, "install", "systemd", "agentnet.service.tmpl"); esc = (v, q) => (q ? sdQuoted(v) : sdPlain(v));
    next = `systemctl --user daemon-reload && systemctl --user enable --now ${unitName}`;
  } else { console.error("agentnet: install-service supports macOS and Linux"); return 1; }
  let text: string;
  try { text = render(readFileSync(tmplPath, "utf8"), vals, esc); }
  catch (e) { console.error(`agentnet: install-service: ${(e as Error).message}`); return 1; }
  if (dry) { process.stdout.write(text); console.error(`would write ${target}`); return 0; }
  if (existsSync(target)) { console.log(`exists, not overwritten: ${target}`); return 0; }
  mkdirSync(dirname(target), { recursive: true });
  mkdirSync(logDir, { recursive: true });
  writeFileSync(target, text);
  console.log(`wrote ${target}\nnext: ${next}`);
  return 0;
}

/** The settings.json "hooks" entry that runs hooks/triage.py on every prompt. */
export function triageSnippet(): { hooks: { UserPromptSubmit: { hooks: { type: string; command: string; timeout: number }[] }[] } } {
  const command = `AGENTNET_BIN=${JSON.stringify(join(REPO, "bin", "agentnet"))} python3 ${JSON.stringify(join(REPO, "hooks", "triage.py"))}`;
  return { hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command, timeout: 6 }] }] } };
}

/** Print the snippet; with --write, back up settings.json (CLAUDE_SETTINGS_FILE or ~/.claude/settings.json), then add the hook once. */
async function installHooks(args: string[]): Promise<number> {
  const snip = triageSnippet();
  if (!args.includes("--write")) {
    console.log(JSON.stringify(snip, null, 2));
    console.error(`add the hooks key to ${join(ROOT, "claude", "base", "settings.json")}, or run: agentnet install-hooks --write`);
    return 0;
  }
  // agentnet's own base settings in its home; --target must be inside the home; CLAUDE_SETTINGS_FILE is the owner's choice
  const target = flag(args, "--target");
  const { assertInHome } = await import("./core/paths"), { SETTINGS } = await import("./net/hooks"); // lazy: the other commands do not load the server config
  const file = target ? resolve(tilde(target)) : SETTINGS();
  try { assertInHome(file, "install-hooks", ROOT); } catch (e) { console.error((e as Error).message); return 1; }
  let cur: Record<string, any> = {};
  if (existsSync(file)) {
    try { cur = JSON.parse(readFileSync(file, "utf8")); } catch { console.error(`agentnet: ${file} is not valid JSON; not touched`); return 1; }
    if (((cur.hooks ?? {}).UserPromptSubmit ?? []).some((g: any) => (g?.hooks ?? []).some((h: any) => String(h?.command ?? "").includes("triage.py")))) { console.log("triage hook already installed"); return 0; }
    const bak = `${file}.bak-agentnet-${Date.now()}`;
    copyFileSync(file, bak);
    console.log(`backup ${bak}`);
  }
  const group = snip.hooks.UserPromptSubmit[0]!;
  const list: any[] = ((cur.hooks ??= {}).UserPromptSubmit ??= []);
  list.push(group);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-agentnet`;
  writeFileSync(tmp, JSON.stringify(cur, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, file);
  console.log(`added the triage hook to ${file}`);
  return 0;
}

const flag = (a: string[], n: string): string | undefined => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const tilde = (p: string) => (p.startsWith("~/") ? HOME + p.slice(1) : p);

/** True when an agentnet service answers on HOST:PORT (a real migration or rollback must not run under it). */
async function serviceUp(): Promise<boolean> {
  try { return (await fetch(`http://${HOST}:${PORT}/v1/health`, { signal: AbortSignal.timeout(1000) })).ok; } catch { return false; }
}

async function migrateCmd(args: string[]): Promise<number> {
  const source = flag(args, "--source");
  if (!source) { console.error("usage: agentnet migrate-from-server-os --source <var> [--to <home>] [--dry-run] [--members a,b,c]"); return 2; }
  const dryRun = args.includes("--dry-run");
  const members = (flag(args, "--members") ?? "root").split(",").map((s) => s.trim()).filter(Boolean);
  if (!members.length || members.some((m) => !/^[a-z0-9-]+$/.test(m))) { console.error("agentnet: --members: names must match ^[a-z0-9-]+$"); return 2; }
  const toArg = flag(args, "--to");
  const to = toArg ? tilde(toArg) : dryRun ? mkdtempSync(join(tmpdir(), "an-rehearsal-")) : ROOT;
  if (!dryRun && (await serviceUp())) { console.log(`agentnet is running on ${HOST}:${PORT}: stop it before a real migration`); return 1; }
  try {
    const { migrate } = await import("./migrate/fromServerOs");
    const r = migrate({ source: resolve(tilde(source)), to: resolve(to), dryRun, members });
    for (const [t, c] of Object.entries(r.counts)) console.log(`table ${t}  source ${c.source}  target ${c.target}  ${c.source === c.target ? "ok" : "DIFF"}`);
    console.log(`fold ${r.fold.agents} agents, ${r.fold.differ.length} differ`);
    for (const id of r.fold.differ) console.log(`  differ ${id}`);
    console.log(`marks ${join(resolve(to), "data", "migrated-from.json")}`);
    for (const s of r.skipped) console.log(`skip ${s}`);
    if (dryRun && r.ok) console.log(`next: AGENTNET_HOME=${resolve(to)} AGENTNET_PORT=3196 AGENTNET_SWEEP=0 AGENTNET_RESTART_STANDING=0 agentnet serve   (a copy: it starts no agent)`);
    if (!dryRun && r.ok) console.log("next: stop the old server, run agentnet serve, then agentnet claim-home: before that no agent starts by itself");
    console.log(r.ok ? (dryRun ? `migrate ok (dry run in ${resolve(to)})` : "migrate ok") : "migrate FAILED");
    return r.ok ? 0 : 1;
  } catch (e) { console.error((e as Error).message); return 1; }
}

async function migrateOneFolder(args: string[]): Promise<number> {
  if (args[0] !== "one-folder") { console.error("usage: agentnet migrate one-folder [--apply | --undo <id> [--force]]"); return 2; }
  const m = await import("./net/migrate"); // lazy: the other commands do not load it
  const procs = m.realMigrateProcs();
  try {
    const undo = flag(args, "--undo");
    if (undo) {
      const r = m.undoMigration(ROOT, undo, args.includes("--force"));
      for (const f of r.restored) console.log(`restored ${f}`);
      for (const f of r.refused) console.log(`refused ${f}`);
      for (const k of r.kept) console.log(`kept: ${k}`);
      console.log(r.ok ? `undo ok: ${r.checked} files match the manifest (sha256 + mode)` : r.checked ? `undo done with differences: ${r.checked} match` : "undo refused: files changed since the migration (use --force)");
      return r.ok ? 0 : 1;
    }
    if (!args.includes("--apply")) {
      const d = m.openDb(ROOT);
      try { for (const l of m.formatPlan(m.planMigration(ROOT, d, procs))) console.log(l); } finally { d.close(); }
      console.log("dry run: nothing changed. Run with --apply to do it.");
      return 0;
    }
    const r = m.applyMigration(ROOT, procs);
    for (const l of m.formatPlan(r.plan)) console.log(l);
    if (!r.manifest) { console.log("nothing to move"); return 0; }
    console.log(`applied: migrate id ${r.manifest.id}, manifest ${join(ROOT, "backups", `migrate-${r.manifest.id}`, "manifest.json")}`);
    console.log(`undo: agentnet migrate one-folder --undo ${r.manifest.id}`);
    return 0;
  } catch (e) { console.error((e as Error).message); return 1; }
}

async function exportCmd(args: string[]): Promise<number> {
  const toArg = flag(args, "--to");
  if (!toArg) { console.error("usage: agentnet export-legacy --to <server-os var> [--from <home>] [--yes]"); return 2; }
  const yes = args.includes("--yes");
  if (yes && (await serviceUp())) { console.log(`agentnet is running on ${HOST}:${PORT}: stop it before a rollback`); return 1; }
  try {
    const { exportLegacy } = await import("./migrate/exportLegacy");
    const r = exportLegacy({ from: resolve(tilde(flag(args, "--from") ?? ROOT)), to: resolve(tilde(toArg)), yes });
    for (const [t, n] of Object.entries(r.written)) console.log(`table ${t}  rows ${n}`);
    for (const f of r.trails) console.log(`trail ${f}`);
    if (r.dryRun) console.log("dry run: add --yes to write (stop Server OS and agentnet first)");
    return 0;
  } catch (e) { console.error((e as Error).message); return 1; }
}

const PARTS = ["owner", "decisions", "features", "designs", "jobs"];
/** `agentnet context [G<n>] [part]` and `agentnet context add feature|design <text|path> [G<n>]`: read-only, with the caller's own token. */
async function context(args: string[]): Promise<number> {
  const isGoal = (a: string) => /^G?\d+$/i.test(a);
  try {
    if (args[0] === "add") {
      const [, kind, ...rest] = args, goal = rest.find((a) => /^G\d+$/i.test(a)), text = rest.filter((a) => a !== goal).join(" ");
      if ((kind !== "feature" && kind !== "design") || !text) { console.error('usage: agentnet context add feature "<line>" | design <picture path> [G<n>]'); return 2; }
      const r = await fetch(`${url()}/context/add`, { method: "POST", headers: authed(), body: JSON.stringify({ kind, text: kind === "design" ? resolve(text) : text, ...(goal ? { goal } : {}) }), signal: AbortSignal.timeout(10000) });
      const j = await r.json().catch(() => ({})) as any;
      if (!r.ok) { console.error(`agentnet: ${j.detail ?? j.error ?? r.status}`); return 1; }
      console.log(`filed ${kind} on G${j.goal}${j.path ? `: ${j.path}` : ""}`); return 0;
    }
    const goal = args.find(isGoal), part = args.find((a) => !isGoal(a));
    if (part && !PARTS.includes(part)) { console.error(`agentnet: part is one of ${PARTS.join(", ")}`); return 2; }
    const q = new URLSearchParams({ format: "text", ...(goal ? { goal } : {}), ...(part ? { part } : {}) });
    const r = await fetch(`${url()}/context?${q}`, { headers: authed(), signal: AbortSignal.timeout(10000) });
    const t = await r.text();
    if (!r.ok) { let d = t; try { d = (JSON.parse(t) as any).detail ?? t; } catch { /* text */ } console.error(`agentnet: ${d}`); return 1; }
    console.log(t); return 0;
  } catch (e) { console.error(`agentnet: the server did not answer (${(e as Error).message})`); return 1; }
}
/** `agentnet project new|folder|epic|move|archive` (root, works-projects spec 2). */
async function projectCmd(args: string[]): Promise<number> {
  const G = (x: string | undefined) => /^G?(\d+)$/i.exec(x ?? "")?.[1], usage = () => { console.error('usage: agentnet project new "<name>" [--text "<goal>"] [--folder DIR]... | agentnet project folder G<p> add|remove DIR | agentnet project epic G<p> "<text>" | agentnet project move G<n> G<p>|none | agentnet project archive G<p> done|drop ["<why>"]'); return 2; };
  const call = async (path: string, b: Record<string, unknown>, say: (j: any) => string): Promise<number> => {
    try {
      const r = await fetch(`${url()}${path}`, { method: "POST", headers: authed(), body: JSON.stringify(b), signal: AbortSignal.timeout(60000) }); // a folder runs the sort
      const j = await r.json().catch(() => ({})) as any;
      if (!r.ok) { console.error(`agentnet: ${j.detail ?? j.error ?? r.status}`); return 1; }
      console.log(say(j)); return 0;
    } catch (e) { console.error(`agentnet: the server did not answer (${(e as Error).message})`); return 1; }
  };
  const moved = (j: any) => (j.moved?.length ? ` (moved into it: ${j.moved.join(", ")})` : "");
  const [op, a, b, ...more] = args;
  if (op === "new") {
    const rest = args.slice(1), folders: string[] = [], words: string[] = []; let text: string | undefined;
    for (let i = 0; i < rest.length; i++) { const x = rest[i]!; if (x === "--folder" && rest[i + 1]) folders.push(resolve(rest[++i]!)); else if (x === "--text" && rest[i + 1]) text = rest[++i]; else words.push(x); }
    if (!words.join(" ").trim()) return usage();
    return call("/goals", { kind: "project", title: words.join(" ").trim(), ...(text ? { text } : {}), ...(folders.length ? { folders } : {}) }, (j) => `G${j.goal}${moved(j)}`);
  }
  if (op === "folder" && G(a) && (b === "add" || b === "remove") && more[0]) return call(`/projects/${G(a)}/folders`, { path: resolve(more[0]), remove: b === "remove" }, (j) => `${j.goal} folders: ${j.folders.join(", ") || "none"}${moved(j)}`);
  if (op === "epic" && G(a) && [b, ...more].join(" ").trim()) return call(`/projects/${G(a)}/epics`, { text: [b, ...more].join(" ").trim() }, (j) => `${j.goal} (epic of ${j.parent})`);
  if (op === "move" && G(a) && (G(b) || b === "none")) return call(`/goals/${G(a)}/project`, { project: b === "none" ? null : `G${G(b)}` }, (j) => `${j.goal} is ${j.project ? `in ${j.project}` : "in no project"}`);
  if (op === "archive" && G(a) && (b === "done" || b === "drop")) return call(`/projects/${G(a)}/archive`, { as: b, reason: more.join(" ") }, (j) => `${j.goal}: ${j.status}`);
  return usage();
}
/** `agentnet goal new "<text>"` (root). */
async function goalCmd(args: string[]): Promise<number> {
  if (args[0] === "title") return goalTitle(args.slice(1));
  if (args[0] === "done" || args[0] === "drop" || args[0] === "reopen") return goalClose(args[0], args.slice(1));
  if (args[0] === "msg") return goalMsg(args.slice(1));
  if (args[0] === "relate") return goalRelate(args.slice(1));
  if (args[0] === "assign") return goalAssign(args.slice(1));
  if (args[0] === "focus" || args[0] === "parent") return goalMove(args[0], args.slice(1));
  const force = args.includes("--force"), rest = args.slice(1).filter((x) => x !== "--force"), at = rest.indexOf("--msg"), msgs = at >= 0 ? msgIds(rest.slice(at + 1, at + 2)) : [];
  const text = (at >= 0 ? [...rest.slice(0, at), ...rest.slice(at + 2)] : rest).join(" ").trim();
  if (args[0] !== "new" || !text || (at >= 0 && !msgs.length)) { console.error('usage: agentnet goal new "<text>" [--msg <id>[,<id>]] [--force] | agentnet goal title G<n> "<title>" | agentnet goal msg G<n> <id>[,<id>] | agentnet goal relate G<a> G<b> | agentnet goal assign G<n> <lead> [--brief FILE.md] | agentnet goal focus G<n> <lead> | agentnet goal parent G<child> G<parent> | agentnet goal done|drop G<n> "<why>" | agentnet goal reopen G<n> ["<why>"]'); return 2; }
  try {
    const r = await fetch(`${url()}/goals`, { method: "POST", headers: authed(), body: JSON.stringify({ text, ...(msgs.length ? { msgs } : {}), ...(force ? { force } : {}) }), signal: AbortSignal.timeout(60000) }); // a match is one model call
    const j = await r.json().catch(() => ({})) as any;
    if (r.status === 409 && j.match) { console.error(`agentnet: matches G${j.match}: ${j.title}. Attach to it (agentnet goal msg G${j.match} <id>), or file a new goal anyway: agentnet goal new --force "<text>"`); return 1; }
    if (!r.ok) { console.error(`agentnet: ${j.detail ?? j.error ?? r.status}`); return 1; }
    if (j.msgs_error) console.error(`agentnet: G${j.goal} made, messages not attached: ${j.msgs_error}`);
    console.log(`G${j.goal}`); return 0;
  } catch (e) { console.error(`agentnet: the server did not answer (${(e as Error).message})`); return 1; }
}
/** `agentnet goal assign G<n> [<lead>] [--brief FILE.md]` (root only): open a job for the work on the lead (paused when it is busy); with no lead, the server starts one. */
async function goalAssign(args: string[]): Promise<number> {
  const m = /^G?(\d+)$/i.exec(args[0] ?? ""), lead = args[1]?.startsWith("--") ? undefined : args[1], bi = args.indexOf("--brief"), brief = bi >= 0 ? args[bi + 1] : undefined;
  if (!m || (bi >= 0 && !brief)) { console.error("usage: agentnet goal assign G<n> [<lead>] [--brief FILE.md]   (no lead: start a new lead)"); return 2; }
  try {
    const r = await fetch(`${url()}/goals/${m[1]}/assign`, { method: "POST", headers: authed(), body: JSON.stringify({ ...(lead ? { lead } : {}), ...(brief ? { brief: resolve(brief) } : {}) }), signal: AbortSignal.timeout(120000) }); // a copy runs the launcher
    const j = await r.json().catch(() => ({})) as any;
    if (!r.ok) { console.error(`agentnet: ${j.detail ?? j.error ?? r.status}`); return 1; }
    console.log(j.job ? `G${m[1]}: job ${j.job} opened on ${j.agent}${j.paused ? " (paused)" : ""}` : `G${m[1]}: ${j.note ?? (j.started_lead ? `lead ${j.lead} started` : "done")}`); return 0;
  } catch (e) { console.error(`agentnet: the server did not answer (${(e as Error).message})`); return 1; }
}
/** `agentnet goal focus G<n> <lead>` and `agentnet goal parent G<child> G<parent>` (goal-handover spec 2 and 5). */
async function goalMove(op: "focus" | "parent", args: string[]): Promise<number> {
  const g = /^G?(\d+)$/i.exec(args[0] ?? ""), to = args[1];
  if (!g || !to) { console.error(op === "focus" ? "usage: agentnet goal focus G<n> <lead>" : "usage: agentnet goal parent G<child> G<parent>"); return 2; }
  try {
    const r = await fetch(`${url()}/goals/${g[1]}/${op}`, { method: "POST", headers: authed(), body: JSON.stringify(op === "focus" ? { agent: to } : { parent: to }), signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({})) as any;
    if (!r.ok) { console.error(`agentnet: ${j.detail ?? j.error ?? r.status}`); return 1; }
    console.log(op === "focus" ? `${j.agent}: active goal G${g[1]} (job ${j.job})` : `${j.goal} is under ${j.parent}`); return 0;
  } catch (e) { console.error(`agentnet: the server did not answer (${(e as Error).message})`); return 1; }
}
/** `agentnet goal relate G<a> G<b>` (root only): keep two goals together as related work. */
async function goalRelate(args: string[]): Promise<number> {
  const a = /^G?(\d+)$/i.exec(args[0] ?? ""), b = /^G?(\d+)$/i.exec(args[1] ?? "");
  if (!a || !b) { console.error("usage: agentnet goal relate G<a> G<b>"); return 2; }
  try {
    const r = await fetch(`${url()}/goals/${a[1]}/relate`, { method: "POST", headers: authed(), body: JSON.stringify({ to: b[1] }), signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({})) as any;
    if (!r.ok) { console.error(`agentnet: ${j.detail ?? j.error ?? r.status}`); return 1; }
    console.log(`G${j.goal} related: ${j.related.map((x: { id: number; title: string }) => `G${x.id} ${x.title}`).join("; ")}`); return 0;
  } catch (e) { console.error(`agentnet: the server did not answer (${(e as Error).message})`); return 1; }
}
const msgIds = (xs: string[]) => xs.flatMap((x) => x.split(",")).map((x) => x.trim()).filter(Boolean);
/** `agentnet goal msg G<n> <id>[,<id>] ...` (root only): file owner messages on a goal, so its Owner section shows them. */
async function goalMsg(args: string[]): Promise<number> {
  const m = /^G?(\d+)$/i.exec(args[0] ?? ""), ids = msgIds(args.slice(1));
  if (!m || !ids.length) { console.error("usage: agentnet goal msg G<n> <id>[,<id>]"); return 2; }
  try {
    const r = await fetch(`${url()}/goals/${m[1]}/msgs`, { method: "POST", headers: authed(), body: JSON.stringify({ ids }), signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({})) as any;
    if (!r.ok) { console.error(`agentnet: ${j.detail ?? j.error ?? r.status}`); return 1; }
    console.log(`G${j.goal}: attached ${j.attached.join(", ")}`); return 0;
  } catch (e) { console.error(`agentnet: the server did not answer (${(e as Error).message})`); return 1; }
}
/** `agentnet goal done|drop|reopen G<n> "<why>"` (root only): close a goal by hand, drop it, or reopen it. done and drop need a reason. */
async function goalClose(op: "done" | "drop" | "reopen", args: string[]): Promise<number> {
  const m = /^G?(\d+)$/i.exec(args[0] ?? ""), reason = args.slice(1).join(" ").trim();
  if (!m || (!reason && op !== "reopen")) { console.error(`usage: agentnet goal ${op} G<n> ${op === "reopen" ? '["<why>"]' : '"<why>"'}`); return 2; }
  try {
    const r = await fetch(`${url()}/goals/${m[1]}/${op}`, { method: "POST", headers: authed(), body: JSON.stringify({ reason }), signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({})) as any;
    if (!r.ok) { console.error(`agentnet: ${j.detail ?? j.error ?? r.status}`); return 1; }
    console.log(`G${j.goal}: ${j.status}`); return 0;
  } catch (e) { console.error(`agentnet: the server did not answer (${(e as Error).message})`); return 1; }
}
/** `agentnet goal title G<n> "<title>"` (root only): the goal's short title on the Works tab. */
async function goalTitle(args: string[]): Promise<number> {
  const m = /^G?(\d+)$/i.exec(args[0] ?? ""), title = args.slice(1).join(" ").trim();
  if (!m || !title) { console.error('usage: agentnet goal title G<n> "<title>"'); return 2; }
  try {
    const r = await fetch(`${url()}/goals/${m[1]}/title`, { method: "POST", headers: authed(), body: JSON.stringify({ title }), signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({})) as any;
    if (!r.ok) { console.error(`agentnet: ${j.detail ?? j.error ?? r.status}`); return 1; }
    console.log(`G${j.goal}: ${j.title}`); return 0;
  } catch (e) { console.error(`agentnet: the server did not answer (${(e as Error).message})`); return 1; }
}
/** `agentnet adopt ...`: scan/plan/apply talk to the running server; rollback and runs read the backup folder directly. */
async function adopt(args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  const opt = (n: string) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
  const base = url().replace(/\/agentnet$/, "") + "/agent-adopt";
  const call = async (path: string, body?: unknown, ms = 30000): Promise<{ status: number; json: any }> => {
    const r = await fetch(base + path, { method: body === undefined ? "GET" : "POST", headers: authed(), body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(ms) });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
  const fail = (r: { status: number; json: any }) => { console.error(`agentnet: adopt failed (${r.status}): ${r.json?.detail ?? r.json?.error ?? "unknown"}`); for (const e of r.json?.errors ?? []) console.error("  - " + e); return 1; };
  const show = (rep: any) => { console.log(rep.summary ?? ""); for (const f of rep.findings ?? []) console.log(`  ${f.id}  [${f.risk}] ${f.title}  (${f.actions?.length ?? 0} action${f.actions?.length === 1 ? "" : "s"})`); };
  try {
    switch (sub) {
      case "scan": {
        const dir = opt("--dir");
        if (!dir) { console.error("usage: agentnet adopt scan --dir D [--static]"); return 2; }
        const r = await call("/scan", { dir: resolve(dir), mode: rest.includes("--static") ? "static" : "director" });
        if (r.status !== 200) return fail(r);
        console.log(`scan ${r.json.scanId} started`);
        for (let i = 0; i < 100; i++) {
          const v = await call("");
          if (v.json.phase !== "scanning") { if (v.json.report) { show(v.json.report); console.log(`next: agentnet adopt plan --scan ${v.json.scanId} --accept recommended`); return 0; } console.error("agentnet: scan ended without a report"); return 1; }
          if (v.json.failed) { console.error("agentnet: " + v.json.failed); return 1; }
          await Bun.sleep(2000);
        }
        console.error("agentnet: scan still running after 200 s. Check the panel."); return 1;
      }
      case "plan": {
        const scan = opt("--scan"), accept = opt("--accept") ?? "recommended";
        if (!scan || !["all", "recommended"].includes(accept)) { console.error("usage: agentnet adopt plan --scan ID [--accept all|recommended]"); return 2; }
        const v = await call("");
        const findings: { id: string; risk: string; actions?: { id: string; op: string }[] }[] = v.json.report?.findings ?? [];
        const { acceptPicks, opLabel } = await import("./net/adopt-plan");
        const r = await call("/plan", { scanId: scan, picks: acceptPicks(findings as any, accept as "all" | "recommended") });
        if (r.status !== 200) return fail(r);
        for (const o of r.json.ops) console.log(`--- ${o.op} ${opLabel(o)}\n${o.diff ?? ""}`);
        for (const w of r.json.warnings ?? []) console.log("warning: " + w);
        for (const m of r.json.manual ?? []) console.log("by hand: " + m.text);
        console.log(`plan ${r.json.planId}: ${r.json.ops.length} change${r.json.ops.length === 1 ? "" : "s"}; backup ${r.json.backupDir}\nnext: agentnet adopt apply --plan ${r.json.planId}${r.json.needsConfirmGlobal ? " --confirm-global" : ""}`);
        return 0;
      }
      case "apply": {
        const plan = opt("--plan");
        if (!plan) { console.error("usage: agentnet adopt apply --plan ID [--confirm-global]"); return 2; }
        const r = await call("/apply", { planId: plan, confirmGlobal: rest.includes("--confirm-global") }, 120000);
        if (r.status !== 200) return fail(r);
        console.log(`applied ${r.json.runId}. Undo: agentnet adopt rollback ${r.json.runId}`);
        return 0;
      }
      case "rollback": case "runs": {
        const a = await import("./net/adopt-apply");
        if (sub === "runs") { const runs = a.listRuns(ROOT); if (!runs.length) console.log("no adopt runs"); for (const r of runs) console.log(`${r.runId}  ${r.state}  ${r.files} file${r.files === 1 ? "" : "s"}`); return 0; }
        const id = rest.find((x) => !x.startsWith("--"));
        const r = (await import("./net/adopt")).doRollback(id, rest.includes("--force")); // also moves the panel state to rolledback
        if (!r.ok) { console.error("agentnet: rollback failed: " + (r.error ?? "unknown")); return 1; }
        if (r.nothingToDo) { console.log("nothing to roll back"); return 0; }
        console.log(`rolled back ${r.runId}: ${r.restored.length} restored, ${r.kept.length} kept (edited after apply; use --force to overwrite)`);
        return 0;
      }
      default: console.error("usage: agentnet adopt scan|plan|apply|rollback|runs (see help)"); return 2;
    }
  } catch (e) { console.error(`agentnet: adopt failed: ${(e as Error).message}`); return 1; }
}

async function main(): Promise<number> {
  loadEnvFile();
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case undefined: case "help": case "--help": case "-h": console.log(HELP); return 0;
    case "version": console.log(version()); return 0;
    case "home": console.log(ROOT); return 0;
    case "url": console.log(url()); return 0;
    case "plugin-dir": console.log(await pluginDir()); return 0;
    case "plugin": return pluginCmd(rest);
    case "serve": {
      if (rest.includes("--help") || rest.includes("-h")) { console.log("usage: agentnet serve   run the server in the foreground (port from AGENTNET_PORT)"); return 0; }
      const p = Bun.spawn([process.execPath, "run", join(REPO, "src/server.ts")], { stdio: ["inherit", "inherit", "inherit"] });
      for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => p.kill(sig)); // the server must not outlive the CLI
      return await p.exited;
    }
    case "spawn": return runScript("spawn-agent.sh", rest);
    case "join": return runScript("agentnet-join.sh", rest);
    case "pick-model": return runScript("pick-model.sh", rest);
    case "pick-soul": return runScript("pick-soul.sh", rest);
    case "bg": return runScript("bgjob.sh", rest);
    case "council": return runScript("council.sh", rest);
    case "install-hooks": return installHooks(rest);
    case "plan-spawn": return planSpawn(rest);
    case "despawn": return despawn(rest);
    case "check": return checkCmd(rest);
    case "stop": case "start": case "restart": return (await import("./net/keepCommand")).keep(cmd, rest, { url: url(), headers: authed() });
    case "terminal": return (await import("./agentd/command")).terminal(rest, { url: url(), headers: authed(), local: tokenFile() === ROOT_TOKEN() });
    case "attach": {
      const s = `agentnet-${rest[0] ?? ""}`, { inAgentd } = await import("./agentd/host");
      if (!rest[0] || rest[0].startsWith("-")) { console.error("usage: agentnet attach <name>"); return 2; }
      if (inAgentd(s)) return (await import("./agentd/attach")).attach(s);
      return await Bun.spawn(["sh", "-c", (await import("./runtime/tmuxBin")).attachCommand(s)], { stdio: ["inherit", "inherit", "inherit"] }).exited;
    }
    case "tail": { // the text of an agent's terminal, read only
      const [name, n = "50"] = rest;
      if (!name || name.startsWith("-") || !/^[1-9]\d{0,4}$/.test(n)) { console.error("usage: agentnet tail <name> [lines]"); return 2; }
      const r = (await import("./runtime/tmuxBin")).realTmux.run(["capture-pane", "-p", "-S", `-${n}`, "-t", `=agentnet-${name}:`]);
      if (r.code !== 0) { console.error(`agentnet: ${name} has no terminal`); return 1; }
      console.log(r.out.trimEnd().split("\n").slice(-Number(n)).join("\n")); return 0;
    }
    case "adopt": return adopt(rest);
    case "agents": {
      if (rest[0] !== "adopt") { console.error("usage: agentnet agents adopt <name> [--identity <id>] [--text <file>] [--dry-run]"); return 2; }
      const { Database } = await import("bun:sqlite"), file = join(ROOT, "data", "agentnet.db");
      if (!existsSync(file)) { console.error(`agentnet: no database at ${file}`); return 1; }
      return (await import("./net/standingAdopt")).adoptCommand(rest.slice(1), (readonly) => { const d = new Database(file, readonly ? { readonly: true } : {}); d.run("PRAGMA busy_timeout = 5000"); return d; });
    }
    case "trust": { // agentnet trust <dir> [--enable a,b | --enable-folder (each server the folder declares)]: answer Claude Code's trust + .mcp.json questions for a folder (spawn-agent.sh calls this)
      const i = rest.indexOf("--enable"), folder = rest.includes("--enable-folder"), dir = rest.filter((x, k) => x !== "--enable" && x !== "--enable-folder" && (i < 0 || k !== i + 1))[0];
      if (!dir) { console.error("usage: agentnet trust <dir> [--enable a,b | --enable-folder]"); return 2; }
      const { mcpJsonServers, preAnswerProject } = await import("./runtime/claude-trust");
      const r = preAnswerProject(dir, folder ? { enable: mcpJsonServers(dir) } : i >= 0 && rest[i + 1] ? { enable: rest[i + 1]!.split(",").filter(Boolean) } : {});
      if (r.error) { console.error(`agentnet: trust: ${r.error}`); return 1; }
      console.log(r.changed.length ? `trusted ${dir}; mcp enabled: ${r.enabled.join(",") || "-"}; disabled: ${r.disabled.join(",") || "-"}` : `${dir}: nothing to change`);
      return 0;
    }
    case "spawn-settings": { // agentnet spawn-settings [--no-thinking]: the JSON spawn-agent.sh gives `claude --settings` (thinking summaries on, channel plugins off)
      const { spawnSettings } = await import("./runtime/channelPlugins");
      const val = (f: string) => { const i = rest.indexOf(f); return i >= 0 ? rest[i + 1] ?? "" : ""; }, list = (f: string) => val(f).split(",").map((x) => x.trim()).filter(Boolean);
      const j = spawnSettings(undefined, !rest.includes("--no-thinking"), val("--channel") ? { spec: val("--channel"), state: val("--channel-state") } : undefined, rest.includes("--own-setup")); // an agent with its own channel (net/channels.ts)
      const project = val("--project") || process.cwd(), { leanMcp, leanSettings } = await import("./net/lean");
      try { // --lean --project DIR [--skills a,b] [--plugins a,b]: everything not named is off; --mcp a,b --mcp-file F: only these servers (net/lean.ts)
        console.log(rest.includes("--lean") ? JSON.stringify({ ...JSON.parse(j), ...leanSettings({ project, skills: list("--skills"), plugins: list("--plugins") }) }) : j);
        if (val("--mcp-file")) writeFileSync(val("--mcp-file"), JSON.stringify(leanMcp(project, list("--mcp"))), { mode: 0o600 }); // 0600: a definition can hold a key
      } catch (e) { console.error(`agentnet: lean: ${(e as Error).message}`); return 1; }
      return 0;
    }
    case "launch-plan": { // agentnet launch-plan [--provider KIND] [--bin] < plan.json: the launch record of a start (spawn-agent.sh posts it to /agents/<name>/launch); --bin: the program the kind runs
      const i = rest.indexOf("--provider");
      try {
        const { DEFAULT_PROVIDER, resolveRuntime } = await import("./runtime"), provider = i >= 0 ? rest[i + 1] ?? "" : DEFAULT_PROVIDER;
        const { launchRecord, parsePlan, programOf, startScriptOf } = await import("./runtime/launchPlan");
        if (rest.includes("--info")) { console.log(JSON.stringify({ ownBoot: resolveRuntime({ provider }).ownBoot === true })); return 0; }
        if (rest.includes("--bin")) { console.log(programOf(provider)); return 0; }
        if (rest.includes("--script")) { process.stdout.write(startScriptOf(provider, parsePlan(await Bun.stdin.text()))); return 0; } // the boot script's last lines of a kind that is not Claude Code
        console.log(JSON.stringify(launchRecord(provider, parsePlan(await Bun.stdin.text()))));
      } catch (e) { console.error(`agentnet: launch-plan: ${(e as Error).message}`); return 1; }
      return 0;
    }
    case "context": return context(rest);
    case "goal": return goalCmd(rest);
    case "project": return projectCmd(rest);
    case "team": return (await import("./packs/cli")).teamCmd(rest, { panel: `${url()}-panel`, headers: authed() });
    case "status": return status();
    case "claim-home": return claimHomeCmd();
    case "login": return login();
    case "init": return init(rest);
    case "doctor": return doctor();
    case "discipline": return discipline(rest);
    case "metrics": return metrics(rest);
    case "gc": return gc(rest);
    case "lines": return lines(rest);
    case "pick": return pick(rest);
    case "install-service": return installService(rest);
    case "migrate": return migrateOneFolder(rest);
    case "migrate-from-server-os": return migrateCmd(rest);
    case "export-legacy": return exportCmd(rest);
    case "update": return (await import("./update/cli")).runUpdateCli(rest, { repo: REPO, home: ROOT });
    case "versions": { // released versions beside each other, and which one is in use (src/update/versions.ts)
      const slug = /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(String((JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { repository?: { url?: string } }).repository?.url ?? ""))?.[1] ?? "";
      return (await import("./update/versions")).versionsCommand(rest, { home: ROOT, repo: REPO, github: slug, host: HOST, port: PORT, versionText: (await import("./core/config")).VERSION_TEXT });
    }
    case "dev": { // the checkout as a second service beside the stable one (src/dev/instance.ts)
      let label: string; try { label = serviceLabel(); } catch (e) { console.error(`agentnet: dev: ${(e as Error).message}`); return 1; }
      return (await import("./dev/instance")).devCommand(rest, { home: ROOT, port: PORT, host: HOST, label, userHome: HOME, repo: REPO, bun: process.execPath, path: process.env.PATH ?? "", uid: process.getuid?.() ?? 501,
        sh: (cmd) => { const r = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" }); return { code: r.exitCode, out: (r.stdout.toString() + r.stderr.toString()).trim() }; } });
    }
    default: console.error(`agentnet: unknown command '${cmd}'\n${HELP}`); return 2;
  }
}

process.exit(await main());
