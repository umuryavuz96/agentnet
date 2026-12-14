// Projects for the goals of a database copy (works-projects build plan, "Decisions"). It runs on the live database only with --live.
//   bun scripts/project-sort.ts --db <copy.db> --propose            one project per top folder with tracked works or agents, then the sort
//   bun scripts/project-sort.ts --db <copy.db> --projects <json>    the decided list in place of --propose: [{"name","folders":[..],"text"?}]
//                                                                   (a file path, or the JSON itself)
//   bun scripts/project-sort.ts --db <copy.db> --undo               every goal the sort moved goes back to top; nothing else is deleted
//   bun scripts/project-sort.ts --live --projects <json> | --undo   the live file on purpose: checked backup first, one transaction.
//                                                                   --live --propose only reads and prints the proposed folders.
// Output: JSON on stdout. Temp, scratch, archive and home folders never become a project (each is named in skipped_folders with why);
// a worktree or a subfolder maps to its top folder. AGENTNET_LIVE_DB names the live file when it is not the default.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

const args = process.argv.slice(2), val = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const fail = (msg: string): never => { console.error(`project-sort: ${msg}`); process.exit(2); };
const USAGE = "usage: bun scripts/project-sort.ts (--db <copy.db> | --live) --propose | --projects <json> | --undo";
const real = (p: string) => { try { return realpathSync(p); } catch { return resolve(p); } };
const LIVE_HOME = join(homedir(), ".local", "share", "agentnet"), LIVE = process.env.AGENTNET_LIVE_DB || join(LIVE_HOME, "data", "agentnet.db");
const live = args.includes("--live");
if (live && args.includes("--db")) fail(`--live and --db together: ${USAGE}`);
const file = live ? LIVE : val("--db"); if (!file) fail(USAGE);
if (!live && real(file!) === real(LIVE)) fail(`refused: ${file} is the live database. Pass --live to run on it on purpose (it backs up first), or copy it (sqlite3 <live> ".backup <copy>") and pass the copy`);
const modes = ["--propose", "--projects", "--undo"].filter((m) => args.includes(m)); if (modes.length !== 1) fail(USAGE);
if (!existsSync(file!)) fail(`no file ${file}`);
// the modules write their side files (logs) under the data home: never the live one
if (!process.env.AGENTNET_HOME || real(process.env.AGENTNET_HOME) === real(LIVE_HOME)) process.env.AGENTNET_HOME = mkdtempSync(join(tmpdir(), "an-project-sort-"));

const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../src/core/db");
await import("../src/net/routes"); // it and ownerAsks import each other: routes first
const oa = await import("../src/net/ownerAsks");
const pj = await import("../src/net/projects");
const now = Date.now();
const COUNTED = ["owner_goals", "project_folders", "project_moves"];
const counts = (d: InstanceType<typeof Database>) => COUNTED.map((t) => { try { return (d.query(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n; } catch { return 0; } }); // a table not made yet counts 0

let backup: string | undefined;
let d: InstanceType<typeof Database>;
if (live) {
  if (modes[0] === "--propose") { // reads only: the schema upkeep and the proposal run inside a transaction that is rolled back; no backup is needed
    d = new Database(file!); d.run("PRAGMA busy_timeout = 5000"); d.run("BEGIN IMMEDIATE");
    try { useDatabase(d); oa.ensureSchema(); console.log(JSON.stringify({ live: true, ...pj.proposeFolders(), wrote: false }, null, 2)); } finally { d.run("ROLLBACK"); }
    process.exit(0);
  }
  d = new Database(file!); d.run("PRAGMA busy_timeout = 5000");
  // the backup, the migrate.ts way (online VACUUM INTO into <home>/backups), checked before any write
  const home = dirname(dirname(real(file!))), bdir = join(home, "backups", `project-sort-${new Date(now).toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-")}-${Math.random().toString(36).slice(2, 6)}`);
  backup = join(bdir, "agentnet.db");
  mkdirSync(bdir, { recursive: true, mode: 0o700 });
  d.run("VACUUM INTO ?", [backup]); chmodSync(backup, 0o600);
  const b = new Database(backup, { readonly: true });
  try {
    const ok = (b.query("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check, a = counts(d), c = counts(b);
    if (ok !== "ok") fail(`backup ${backup} failed integrity_check (${ok}); nothing written`);
    if (a.join() !== c.join()) fail(`backup ${backup} row counts differ from live (${COUNTED.map((t, i) => `${t} ${a[i]} vs ${c[i]}`).join(", ")}); nothing written`);
  } finally { b.close(); }
  console.error(`project-sort: backup ${backup} checked (integrity ok, row counts equal)`);
} else d = new Database(file!);
// one transaction: BEGIN IMMEDIATE takes the write lock now, so a service that writes waits (busy timeout) or this fails cleanly
d.run("BEGIN IMMEDIATE");
let out: unknown;
try {
  useDatabase(d); oa.ensureSchema();
  out = run();
  d.run("COMMIT");
} catch (e) { try { d.run("ROLLBACK"); } catch { /* none open */ } fail(`rolled back, nothing changed: ${(e as Error).message}`); }
const restart = "the service reads goals and projects from the database on each request and keeps no copy (src/net/ownerAsks.ts goalById, src/net/projects.ts treeIndex): no restart; an open page shows it after its next refresh";
console.log(JSON.stringify({ ...(live ? { backup, restart } : {}), ...(out as object) }, null, 2));
process.exit(0);

function run(): object {
if (modes[0] === "--undo") return { undone: pj.undoSort(now) };

const skipped: { path: string; why: string }[] = [], made: { id: number; name: string; folders: string[] }[] = [];
let list: { name: string; folders: string[]; text?: string }[];
if (modes[0] === "--propose") { const p = pj.proposeFolders(); skipped.push(...p.skipped); list = p.folders.map((f) => ({ name: basename(f), folders: [f] })); }
else {
  const raw = val("--projects") ?? fail(USAGE);
  try { const j = JSON.parse(existsSync(raw!) ? readFileSync(raw!, "utf8") : raw!) as unknown; if (!Array.isArray(j)) throw new Error("not a list"); list = j as typeof list; }
  catch (e) { fail(`--projects: ${(e as Error).message}`); }
}
for (const p of list!) {
  const r = pj.newProject({ title: p.name, text: p.text, folders: p.folders }, pj.SORT, now, undefined, false); // every folder first, then one sort
  if ("error" in r) { for (const f of p.folders ?? []) skipped.push({ path: f, why: r.error }); continue; }
  made.push({ id: r.id, name: p.name, folders: pj.foldersOf(r.id) });
}
const s = pj.sortAll(now), names = new Map(made.map((m) => [m.id, m.name]));
const title = (id: number) => { const g = oa.goalById(id); return g?.title || (g?.text ?? "").split("\n")[0]!.slice(0, 90); };
const example = (id: number, reason: string) => ({ id, title: title(id), folders: pj.goalFolders(id), reason });
const stayed = [...s.stayed].sort((a, b) => Number(pj.goalFolders(b.goal).length > 0) - Number(pj.goalFolders(a.goal).length > 0)); // goals with folders first: they say most
return {
  projects: made.map((m) => ({ name: m.name, folders: m.folders, goals: s.moved.filter((x) => x.project === m.id).length })),
  skipped_folders: skipped, moved: s.moved.length, stayed: s.stayed.length,
  moved_examples: s.moved.slice(0, 10).map((m) => example(m.goal, `its folders map to G${m.project} ${names.get(m.project) ?? ""} only`.trim())),
  stayed_examples: stayed.slice(0, 10).map((x) => example(x.goal, x.reason)),
};
}
