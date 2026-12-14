// Projects in the goal tree (works-projects spec 1-2, build plan "Decisions"). A project is an owner_goals row with kind 'project'; its folders
// are rows of project_folders (a folder belongs to one project). The sort moves a top goal under project P when the folders of its linked agents
// and tracked works map to P only; it runs when a project gets a folder and when a top goal gets its first job link. Every move is a
// project_moves row: by 'sort', or by the person who moved it (the sort never moves that goal again). Nothing is deleted.
import { existsSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, resolve } from "node:path";
import { db } from "../core/db";
import { logEvent } from "../core/logger";
import { workEvent } from "./artifacts/bind";
import { repoOf } from "./copies";
import type { Git } from "./owned";
import { ensureSchema, goalById, goalParent, placeRule, rootDone, rootDrop, type GoalRow } from "./ownerAsks";
import { leadHolds, refusal } from "./leads";

type Err = { error: string; status: 404 | 409 | 422 };
export const SORT = "sort";
/** Tests: made-up folders count as there. */
export const projectDeps = { exists: (p: string) => existsSync(p), /** the main checkout of a path (copies.ts repoOf), else null */ top: (p: string): string | null => { try { return repoOf(p); } catch { return null; } } };
/** A folder as stored and compared: absolute, no trailing slash. */
export const normPath = (p: string) => resolve(p.trim()).replace(/(.)\/+$/, "$1");
/** A folder as it is on disk: links resolved (~/bots/x -> /Users/Shared/.../x). A gone folder keeps its plain path. Compare with this, store normPath. */
export const realPath = (p: string): string => { const n = normPath(p); try { return realpathSync(n); } catch { return n; } };
export const isProject = (id: number) => goalById(id)?.kind === "project";
export const foldersOf = (project: number): string[] => (ensureSchema(), (db().query("SELECT path FROM project_folders WHERE project_id = ? ORDER BY path").all(project) as { path: string }[]).map((r) => r.path));
/** The folder a lead of project `project` starts in: its repo. A folder that is a git root and has the project's name wins, then a folder
 *  with the project's name, then the first git root, else the first folder (by path). Gone folders come last. Nothing is unmapped. */
export function repoFolderOf(project: number): string | null {
  const folders = foldersOf(project), g = goalById(project), name = (g?.title || g?.text.split("\n")[0] || "").trim().toLowerCase();
  const isRoot = (f: string) => { const top = projectDeps.top(f); return !!top && realPath(top) === realPath(f); };
  const named = (f: string) => !!name && basename(f).toLowerCase() === name;
  const here = folders.filter((f) => projectDeps.exists(f)), rest = folders.filter((f) => !here.includes(f));
  return here.filter(named).find(isRoot) ?? here.find(named) ?? here.find(isRoot) ?? here[0] ?? rest[0] ?? null;
}

// ---------- the tree index: one read of every goal, for a list that asks per row ----------
interface Node { id: number; parent: number | null; status: string; kind: string | null; kids: number[]; updated: number }
export interface TreeIndex { /** the newest updated_at of the goal and every goal under it (a project: only the goals under it) */ last(id: number): number; leaves(id: number): { done: number; total: number }; projectOf(id: number): number | null; node(id: number): Node | undefined }
/** Leaves: the done leaves of the subtree over all leaves (an epic with no tickets is 1 leaf; dropped and merged goals count none;
 *  a project with no epics has 0). projectOf: the top project above a goal, null for a project itself and for a goal with no project. */
export function treeIndex(): TreeIndex {
  ensureSchema();
  const rows = db().query("SELECT id, parent_id, status, kind, updated_at FROM owner_goals WHERE dup_of IS NULL AND status != 'dropped'").all() as { id: number; parent_id: number | null; status: string; kind: string | null; updated_at: number }[];
  const nodes = new Map<number, Node>(rows.map((r) => [r.id, { id: r.id, parent: r.parent_id, status: r.status, kind: r.kind, kids: [], updated: r.updated_at }]));
  for (const n of nodes.values()) if (n.parent != null) nodes.get(n.parent)?.kids.push(n.id);
  const memo = new Map<number, { done: number; total: number }>();
  const leaves = (id: number, seen = new Set<number>()): { done: number; total: number } => {
    const hit = memo.get(id); if (hit) return hit;
    const n = nodes.get(id); if (!n || seen.has(id)) return { done: 0, total: 0 }; seen.add(id);
    const out = n.kids.length ? n.kids.map((k) => leaves(k, seen)).reduce((a, b) => ({ done: a.done + b.done, total: a.total + b.total }), { done: 0, total: 0 })
      : n.kind === "project" ? { done: 0, total: 0 } : { done: n.status === "done" ? 1 : 0, total: 1 };
    memo.set(id, out); return out;
  };
  const projectOf = (id: number): number | null => {
    const seen = new Set<number>([id]);
    for (let p = nodes.get(id)?.parent ?? goalById(id)?.parent_id ?? null; p != null && !seen.has(p); p = nodes.get(p)?.parent ?? null) { seen.add(p); if (nodes.get(p)?.kind === "project") return p; }
    return null;
  };
  const lastMemo = new Map<number, number>();
  const last = (id: number, seen = new Set<number>()): number => {
    const hit = lastMemo.get(id); if (hit != null) return hit;
    const n = nodes.get(id); if (!n || seen.has(id)) return 0; seen.add(id);
    const below = n.kids.map((k) => last(k, seen)); // a project's own time counts only with no goal under it; an epic keeps its own
    const out = n.kind === "project" && below.length ? Math.max(...below) : Math.max(n.updated, ...below);
    lastMemo.set(id, out); return out;
  };
  return { last, leaves, projectOf, node: (id) => nodes.get(id) };
}
/** The live lead that holds each goal (leads.ts holderOf, read once for a whole list): goal id to lead name. */
export function leadsByGoal(): Map<number, string> {
  const out = new Map<number, string>();
  for (const l of leadHolds()) for (const g of l.goals) if (!out.has(g)) out.set(g, l.name);
  return out;
}

// ---------- folders to a project ----------
/** The project folder a path belongs to: the longest stored folder that is the path or holds it, tried for the path and for its top folder
 *  (repoOf: a worktree or a subfolder maps to the main checkout). Null when no project has it. */
export function projectOfPath(p: string | null | undefined, git?: Git, cache?: Map<string, string | null>): number | null {
  if (!p?.trim()) return null;
  const at = normPath(p), top = cache?.has(at) ? cache.get(at)! : (() => { let r: string | null = null; try { r = repoOf(at, git); } catch { r = null; } cache?.set(at, r); return r; })();
  // the real path on both sides: a link folder maps to the project of its target, and a project folder stored as a link takes its target's paths
  const rows = (db().query("SELECT path, project_id FROM project_folders").all() as { path: string; project_id: number }[])
    .flatMap((r) => [...new Set([r.path, realPath(r.path)])].map((path) => ({ path, project_id: r.project_id })));
  let best: { len: number; id: number } | null = null;
  for (const cand of new Set([at, realPath(at), top ? normPath(top) : null, top ? realPath(top) : null])) {
    if (!cand) continue;
    for (const r of rows) if ((cand === r.path || cand.startsWith(r.path === "/" ? "/" : `${r.path}/`)) && (!best || r.path.length > best.len)) best = { len: r.path.length, id: r.project_id };
  }
  return best?.id ?? null;
}
/** Why a folder is never a project (a temp, scratch or archive folder, or the home folder), or null. The sort leaves such a folder out. */
export function neverProject(p: string): string | null {
  const at = normPath(p), segs = at.split("/").filter(Boolean), real = (x: string) => { try { return realpathSync(x); } catch { return x; } };
  const temps = [...new Set([tmpdir(), real(tmpdir()), "/tmp", "/private/tmp", "/var/folders", "/private/var/folders"].map((x) => normPath(x)))];
  if (temps.some((t) => at === t || at.startsWith(`${t}/`))) return "temp folder";
  if (segs.some((x) => /scratch/i.test(x))) return "scratch folder";
  if (segs.includes("_archive")) return "archive folder (_archive)";
  if (at === normPath(homedir())) return "home folder";
  return null;
}
/** --propose (scripts/project-sort.ts): the top folders where agents ran or tracked works live, one project each. A worktree or subfolder maps
 *  to its top folder (repoOf, else the folder itself). A folder that holds 2+ repo top folders is a folder of projects (~/projects) and is
 *  skipped; a folder inside one other candidate joins it. Skipped folders are named with why. */
export function proposeFolders(): { folders: string[]; skipped: { path: string; why: string }[] } {
  ensureSchema();
  let rows = (db().query("SELECT DISTINCT project FROM agents WHERE project IS NOT NULL").all() as { project: string }[]).map((r) => r.project);
  try { rows = rows.concat((db().query("SELECT DISTINCT project FROM works WHERE kind = 'tracked' AND project IS NOT NULL").all() as { project: string }[]).map((r) => r.project)); } catch { /* no works tables */ }
  const skipped = new Map<string, string>(), tops = new Map<string, boolean>(); // top folder -> is a repo top
  for (const raw of new Set(rows.filter((x) => x.trim()).map(normPath))) {
    const why = neverProject(raw) ?? (projectDeps.exists(raw) ? null : "folder is gone (a removed worktree or a moved folder)"); if (why) { skipped.set(raw, why); continue; }
    const top = projectDeps.top(raw), t = top ? normPath(top) : raw, why2 = neverProject(t);
    if (why2) skipped.set(raw, `${why2} (top folder ${t})`); else tops.set(t, (tops.get(t) ?? false) || !!top);
  }
  const all = [...tops.keys()].sort(), inside = (f: string, o: string) => o !== f && f.startsWith(`${o}/`);
  const holders = all.filter((o) => all.filter((f) => inside(f, o) && tops.get(f)).length >= 2);
  for (const h of holders) skipped.set(h, `holds ${all.filter((f) => inside(f, h) && tops.get(f)).length} repo folders: a folder of projects`);
  const folders = all.filter((f) => !holders.includes(f) && !all.some((o) => !holders.includes(o) && inside(f, o)));
  return { folders, skipped: [...skipped].map(([path, why]) => ({ path, why })).sort((a, b) => a.path.localeCompare(b.path)) };
}
/** The folders a goal's work ran in: the project folder of each linked agent and of each tracked work bound to it. */
export function goalFolders(goal: number): string[] {
  const agents = db().query("SELECT DISTINCT a.project FROM owner_links l JOIN agents a ON a.id = l.agent_id WHERE l.goal_id = ? AND a.project IS NOT NULL").all(goal) as { project: string }[];
  let works: { project: string }[] = [];
  try { works = db().query("SELECT DISTINCT project FROM works WHERE goal_id = ? AND kind = 'tracked' AND project IS NOT NULL").all(goal) as { project: string }[]; } catch { /* no works tables yet */ }
  return [...new Set([...agents, ...works].map((r) => r.project).filter((x) => x.trim()).map(normPath))].sort();
}

// ---------- making and changing a project ----------
const one = (x: unknown) => (typeof x === "string" ? x.replace(/\s+/g, " ").trim() : "");
/** A new project: name = title, goal = text (the name when none). Its folders are added one by one (each runs the sort). `by`: who made it. */
export function newProject(b: { title?: unknown; text?: unknown; folders?: unknown }, by: string, now = Date.now(), git?: Git, sort = true): GoalRow & { moved?: number[] } | Err {
  ensureSchema();
  const title = one(b.title).slice(0, 120), text = (typeof b.text === "string" ? b.text.trim() : "") || `Project ${title}`;
  if (!title) return { error: "say the project's name (title)", status: 422 };
  const folders = Array.isArray(b.folders) ? b.folders.map(one).filter(Boolean) : [];
  for (const f of folders) { const owner = folderOwner(f); if (owner) return { error: `${normPath(f)} belongs to project G${owner}`, status: 409 }; }
  // a project names itself: no model title (desc_due 0), and no "goal without a job" ping (unlinked_pinged 1)
  const id = Number(db().run(`INSERT INTO owner_goals (source, msg_id, text, status, created_at, updated_at, level_at, unlinked_pinged, title, title_by, desc_due, kind)
    VALUES ('root', ?, ?, 'open', ?, ?, ?, 1, ?, 'root', 0, 'project')`, [`project-${now}-${crypto.randomUUID().slice(0, 8)}`, text.slice(0, 2000), now, now, now, title]).lastInsertRowid);
  workEvent(id, "created", {}, { source: "project", by }, now);
  const moved: number[] = [];
  for (const f of folders) { const r = addFolder(id, f, now, git, sort); if (!("error" in r)) moved.push(...r.moved); }
  return { ...goalById(id)!, moved };
}
/** The project that has this folder, by its plain or its real path (a link and its target are one folder). */
const folderOwner = (p: string): number | null => {
  const want = new Set([normPath(p), realPath(p)]);
  return (db().query("SELECT path, project_id FROM project_folders").all() as { path: string; project_id: number }[]).find((r) => want.has(r.path) || want.has(realPath(r.path)))?.project_id ?? null;
};
const projectRow = (project: number): GoalRow | Err => { const g = goalById(project); return !g ? { error: `no goal G${project}`, status: 404 } : g.kind !== "project" ? { error: `G${project} is not a project`, status: 422 } : g; };
/** Add a folder to a project, then sort the top goals into it. A folder of another project is refused. */
export function addFolder(project: number, path: string, now = Date.now(), git?: Git, sort = true): { project: number; folders: string[]; moved: number[] } | Err {
  ensureSchema(); const g = projectRow(project); if ("error" in g) return g;
  if (!path.trim()) return { error: "say the folder path", status: 422 };
  const p = normPath(path), owner = folderOwner(p);
  if (owner && owner !== project) return { error: `${p} belongs to project G${owner}`, status: 409 };
  if (!owner) db().run("INSERT INTO project_folders (path, project_id) VALUES (?, ?)", [p, project]);
  const moved = sort ? sortAll(now, git).moved.filter((m) => m.project === project).map((m) => m.goal) : []; // the script adds every folder first, then sorts once
  return { project, folders: foldersOf(project), moved };
}
/** Remove a folder from a project. Goals that the sort moved stay where they are. */
export function removeFolder(project: number, path: string): { project: number; folders: string[] } | Err {
  ensureSchema(); const g = projectRow(project); if ("error" in g) return g;
  const p = normPath(path);
  if (!db().run("DELETE FROM project_folders WHERE path = ? AND project_id = ?", [p, project]).changes) return { error: `${p} is not a folder of G${project}`, status: 404 };
  return { project, folders: foldersOf(project) };
}
/** Archive a project: mark it done (refused while an epic is open) or drop it. */
export function archiveProject(project: number, as: string, reason: string, by: string, now = Date.now()): GoalRow | Err {
  ensureSchema(); const g = projectRow(project); if ("error" in g) return g;
  const why = reason.trim() || `archived by ${by}`;
  return as === "done" ? rootDone(project, why, now, by) : as === "drop" ? rootDrop(project, why, now) : { error: "archive as done or drop", status: 422 };
}
/** A new epic in a project: a goal under it. */
export function newEpic(project: number, text: string, by: string, title?: string, now = Date.now()): GoalRow | Err {
  ensureSchema(); const g = projectRow(project); if ("error" in g) return g;
  if (g.status === "done" || g.status === "dropped") { const r = refusal("project_closed", `G${project} is ${g.status}`, "reopen the project first", 409, "new epic"); return { error: r.error, status: 409 }; }
  const t = text.replace(/\s+/g, " ").trim(); if (t.length < 8) return { error: "say what the epic is (8+ characters)", status: 422 };
  const id = Number(db().run(`INSERT INTO owner_goals (source, msg_id, text, status, created_at, updated_at, level_at, unlinked_pinged, title, title_by, desc_due, parent_id)
    VALUES ('root', ?, ?, 'open', ?, ?, ?, 1, ?, ?, ?, ?)`, [`epic-${now}-${crypto.randomUUID().slice(0, 8)}`, t.slice(0, 2000), now, now, now, title?.trim() ? title.trim().slice(0, 120) : null, title?.trim() ? "root" : null, title?.trim() ? 0 : 1, project]).lastInsertRowid);
  workEvent(id, "created", {}, { source: "epic", parent: project, by }, now);
  return goalById(id)!;
}
/** A person moves a goal to a project, or to none (`project` null). The move is a project_moves row with `by`: the sort leaves that goal alone. */
export function moveGoal(goal: number, project: number | null, by: string, now = Date.now()): GoalRow | Err {
  ensureSchema(); const g = goalById(goal); if (!g) return { error: `no goal G${goal}`, status: 404 };
  if (project != null) { const p = projectRow(project); if ("error" in p) return p; const r = goalParent(goal, project, by, now); if ("error" in r) return r; }
  else {
    if (g.parent_id != null && goalById(g.parent_id)?.kind !== "project") return { error: `G${goal} is a ticket of G${g.parent_id}, not in a project: move its epic`, status: 422 };
    db().run("UPDATE owner_goals SET parent_id = NULL WHERE id = ?", [goal]);
  }
  db().run("INSERT INTO project_moves (goal, project, at, by) VALUES (?, ?, ?, ?)", [goal, project, now, by]);
  return goalById(goal)!;
}

// ---------- the sort ----------
export interface Sorted { goal: number; project: number }
export interface Stayed { goal: number; reason: string }
/** Why the sort leaves goal `g` where it is, or the one project it moves to. */
function sortOne(g: GoalRow, git: Git | undefined, cache: Map<string, string | null>): { project: number } | { reason: string } {
  if (g.parent_id != null) return { reason: "not a top goal" };
  if (g.kind === "project") return { reason: "a project" };
  const placed = db().query("SELECT by FROM project_moves WHERE goal = ? AND by != ? ORDER BY at DESC LIMIT 1").get(g.id, SORT) as { by: string } | null;
  if (placed) return { reason: `placed by ${placed.by}` };
  const all = goalFolders(g.id); if (!all.length) return { reason: "no folder: no linked agent or tracked work" };
  const folders = all.filter((f) => !neverProject(f)); if (!folders.length) return { reason: "its folders are temp, scratch, archive or home folders" };
  // every folder that is there must map to the one project: the order of new folders never changes the result. A gone folder (a removed
  // worktree) that maps to no project says nothing about where the work lives now: it does not count.
  const map = folders.map((f) => [f, projectOfPath(f, git, cache)] as const), loose = map.find(([f, p]) => p == null && projectDeps.exists(f));
  if (loose) return { reason: `folder ${loose[0]} is in no project` };
  const ps = [...new Set(map.flatMap(([, p]) => (p == null ? [] : [p])))];
  if (!ps.length) return { reason: "its folders are gone and map to no project" };
  if (ps.length > 1) return { reason: `its folders map to ${ps.length} projects: ${ps.map((x) => `G${x}`).join(", ")}` };
  const no = placeRule(g, goalById(ps[0]!)!); if (no) return { reason: no.error };
  return { project: ps[0]! };
}
/** Sort one goal (the first job link): move it when its folders map to one project only. */
export function sortGoal(goal: number, now = Date.now(), git?: Git): Sorted | Stayed | null {
  ensureSchema(); const g = goalById(goal); if (!g || g.dup_of != null || g.status === "dropped") return null;
  const r = sortOne(g, git, new Map());
  if ("reason" in r) return { goal, reason: r.reason };
  place(goal, r.project, now); return { goal, project: r.project };
}
const place = (goal: number, project: number, now: number) => {
  const r = goalParent(goal, project, SORT, now); if ("error" in r) return;
  db().run("INSERT INTO project_moves (goal, project, at, by) VALUES (?, ?, ?, ?)", [goal, project, now, SORT]);
};
/** Sort every top goal that is not dropped or merged. Returns the moves and, for each goal that stays, why. */
export function sortAll(now = Date.now(), git?: Git): { moved: Sorted[]; stayed: Stayed[] } {
  ensureSchema();
  if (!db().query("SELECT 1 FROM project_folders LIMIT 1").get()) return { moved: [], stayed: [] }; // no project has a folder: nothing maps
  const cache = new Map<string, string | null>(), moved: Sorted[] = [], stayed: Stayed[] = [];
  for (const g of db().query("SELECT * FROM owner_goals WHERE parent_id IS NULL AND dup_of IS NULL AND status != 'dropped' AND kind IS NOT 'project' ORDER BY id").all() as GoalRow[]) {
    const r = sortOne(g, git, cache);
    if ("reason" in r) stayed.push({ goal: g.id, reason: r.reason }); else { place(g.id, r.project, now); moved.push({ goal: g.id, project: r.project }); }
  }
  return { moved, stayed };
}
/** The way back: every goal whose newest move is by the sort and that still sits in that project goes back to top. Its sort rows go;
 *  nothing else is deleted (projects, folders, a person's moves stay). */
export function undoSort(now = Date.now()): number[] {
  ensureSchema(); const back: number[] = [];
  const rows = db().query(`SELECT m.goal, m.project FROM project_moves m WHERE m.by = ? AND m.at = (SELECT MAX(at) FROM project_moves x WHERE x.goal = m.goal)`).all(SORT) as { goal: number; project: number }[];
  for (const r of rows) {
    if (goalById(r.goal)?.parent_id !== r.project) continue;
    db().run("UPDATE owner_goals SET parent_id = NULL WHERE id = ?", [r.goal]);
    db().run("DELETE FROM project_moves WHERE goal = ? AND by = ?", [r.goal, SORT]);
    back.push(r.goal);
  }
  return back;
}
/** ownerAsks.ts link: the first job link of a top goal sorts it. A failure never blocks the link. (A function declaration: ownerAsks and this file import each other.) */
export function sortOnFirstLink(goal: number, now = Date.now()) {
  try { const g = goalById(goal); if (g && g.parent_id == null && g.kind !== "project") sortGoal(goal, now); }
  catch (x) { logEvent("warn", "project sort on first link failed", { goal, error: String(x) }); }
}
