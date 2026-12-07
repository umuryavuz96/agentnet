// The commit page's two reads. Both read only repositories that the commit index names (work_artifacts rows of kind `commit`).
// GET /agentnet/commits/:sha?repo=<abs path>  one commit: chatRefs' reader, plus its branch, "merged as" and the diff.
// GET /agentnet/work-commits/G<n>             the commits of a work, in every indexed repository.
// The branch name decides the owner: work/G<n> or work/G<n>-<suffix> belongs to G<n>. The index alone can name the wrong work
// (a job that merges another work's branch), so a row whose branch names another work is left out.
import type { Hono } from "hono";
import { realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { db } from "../core/db";
import { problem, type Env } from "../core/http";
import { ensureArtifactSchema } from "./artifacts/bind";
import { COMMON_DIR, mainTree } from "./artifacts/kinds";
import { GIT, REF_ID, realRun, refResolver } from "./chatRefs";
import { redactText } from "./feed";

const DIFF_MAX = 300_000, LINE_MAX = 5_000, LOG_MAX = 32 * 1024 * 1024, REPOS_MS = 30_000;
const git = async (repo: string, args: string[], max?: number) => await realRun([...GIT, ...args], repo, max);

/** The feed's secret filter, one line at a time: a match never takes the next line's +/- mark with it. A private key is
 * many lines, so its whole block is hidden here (to its END line, or to the next file or hunk). The filter's time grows with
 * the square of a line's length (minutes for one 200 000 character line), so a longer line is hidden unread. */
function redactDiff(diff: string): string {
  let key = false;
  return diff.split("\n").map((l) => {
    if (/^(diff --git |@@)/.test(l)) key = false;
    if (key) { key = !/-----END [A-Z ]*PRIVATE KEY-----/.test(l); return key ? `${l.slice(0, 1)}•••` : l; }
    key = /-----BEGIN [A-Z ]*PRIVATE KEY-----(?!.*-----END )/.test(l);
    return l.length > LINE_MAX ? `${l.slice(0, 1)}••• long line hidden` : redactText(l);
  }).join("\n");
}

/** The address of a commit's page in the web app. */
export const commitPath = (repo: string, sha: string) => `/#/commit?repo=${encodeURIComponent(repo)}&sha=${sha}`;

interface IndexRow { goal: number | null; repo: string; sha: string }
const canonical = new Map<string, { repo: Promise<string>; until: number }>();
/** The main working tree around a folder of the index, or "" for one that is gone or is not a repository. No call here is
 *  synchronous: a sync git or stat per repository held the whole service for seconds on a slow disk (G669). */
async function repositoryOf(raw: string): Promise<string> {
  const top = await realpath(raw).catch(() => "");
  if (!top) return "";
  const common = await git(top, COMMON_DIR);
  const main = mainTree(common.status === 0 ? common.out.trim() : null);
  const repo = main ? await realpath(main).catch(() => main) : top;
  return await stat(join(repo, ".git")).then(() => repo, () => "");
}
/** Every commit row of the index, by canonical repository; a folder that is gone or is not a repository is left out. */
async function indexRows(now = Date.now()): Promise<IndexRow[]> {
  ensureArtifactSchema();
  const rows = (db().query("SELECT goal_id, key FROM work_artifacts WHERE kind = 'commit'").all() as { goal_id: number | null; key: string }[]).flatMap((r) => {
    const at = r.key.lastIndexOf("@"), raw = r.key.slice(0, at), sha = r.key.slice(at + 1);
    return at < 1 || !REF_ID.sha.test(sha) ? [] : [{ goal: r.goal_id, raw, sha }];
  });
  const repos = new Map<string, string>();
  // one folder at a time: starting every git at once would be one long turn of the loop
  for (const raw of new Set(rows.map((r) => r.raw))) {
    let c = canonical.get(raw);
    if (!c || now >= c.until) canonical.set(raw, c = { repo: repositoryOf(raw), until: now + REPOS_MS });
    repos.set(raw, await c.repo);
  }
  return rows.flatMap((r) => { const repo = repos.get(r.raw); return repo ? [{ goal: r.goal, repo, sha: r.sha }] : []; });
}

interface Commit { parents: string[]; subject: string; time: number }
interface MainLine { tip: string; name: string; commits: Map<string, Commit>; /** main's first-parent line */ line: Set<string>; /** first-parent merge -> what it brought */ brought: Map<string, string[]>; /** the reverse */ by: Map<string, string> }
const lines = new Map<string, MainLine>();
/** The history of main (or master), read once per tip. */
async function mainLine(repo: string): Promise<MainLine | null> {
  let name = "", tip = "";
  for (const b of ["main", "master"]) {
    const r = await git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${b}^{commit}`]);
    if (r.status === 0) { name = b; tip = r.out.trim(); break; }
  }
  if (!tip) return null;
  const kept = lines.get(repo);
  if (kept?.tip === tip && kept.name === name) return kept;
  const log = await git(repo, ["log", "-z", "--format=%H%x00%P%x00%ct%x00%s", tip], LOG_MAX);
  if (log.status !== 0) return null;
  const f = log.out.split("\0"), commits = new Map<string, Commit>();
  for (let i = 0; i + 3 < f.length; i += 4) commits.set(f[i]!, { parents: f[i + 1] ? f[i + 1]!.split(" ") : [], time: Number(f[i + 2]), subject: f[i + 3]! });
  const chain: string[] = [];
  for (let s: string | undefined = tip; s && commits.has(s); s = commits.get(s)!.parents[0]) chain.push(s);
  // oldest first: what a merge reaches and no earlier step reached is what it brought (merge^1..merge^2)
  const seen = new Set<string>(), brought = new Map<string, string[]>(), by = new Map<string, string>();
  for (const m of chain.toReversed()) {
    seen.add(m);
    const todo = commits.get(m)!.parents.slice(1);
    while (todo.length) {
      const s = todo.pop()!, c = commits.get(s);
      if (!c || seen.has(s)) continue;
      seen.add(s); by.set(s, m); brought.set(m, [...(brought.get(m) ?? []), s]); todo.push(...c.parents);
    }
  }
  const made = { tip, name, commits, line: new Set(chain), brought, by };
  lines.set(repo, made);
  return made;
}

/** "Merge work/X: ..." or "Merge branch 'X'": X. */
const mergedBranch = (c: Commit) => { const m = c.parents.length > 1 ? /^Merge (?:branch '([^']+)'|(work\/[^\s:,']+))/.exec(c.subject) : null; return m?.[1] ?? m?.[2] ?? null; };
const goalOfBranch = (branch: string) => Number(/^work\/g(\d+)(?:-.*)?$/i.exec(branch)?.[1] ?? 0);

/** Where a commit came from. `goal`: which work branch to name when more than one holds an unmerged commit. */
async function origin(repo: string, main: MainLine | null, sha: string, goal = 0): Promise<{ branch: string; mergedAs: string | null }> {
  if (main?.line.has(sha)) return { branch: mergedBranch(main.commits.get(sha)!) ?? main.name, mergedAs: null };
  const m = main?.by.get(sha);
  if (m) return { branch: mergedBranch(main!.commits.get(m)!) ?? main!.name, mergedAs: m.slice(0, 7) };
  for (const under of ["refs/heads/work", "refs/heads"]) {
    const names = (await git(repo, ["for-each-ref", "--contains", sha, "--format=%(refname:short)", under])).out.split("\n").filter(Boolean);
    const branch = names.find((n) => goal && goalOfBranch(n) === goal) ?? names[0];
    if (branch) return { branch, mergedAs: null };
  }
  return { branch: "", mergedAs: null };
}

export interface WorkCommit { repo: string; sha: string; subject: string; branch: string; mergedAs: string | null; path: string }
export async function workCommits(goal: number): Promise<WorkCommit[]> {
  const rows = await indexRows(), found = new Map<string, WorkCommit & { time: number }>();
  for (const repo of new Set(rows.map((r) => r.repo))) {
    const main = await mainLine(repo);
    const add = (sha: string, c: { subject: string; time: number }, o: { branch: string; mergedAs: string | null }) => {
      if (!found.has(sha)) found.set(sha, { repo, sha, subject: redactText(c.subject), ...o, path: commitPath(repo, sha), time: c.time });
    };
    for (const sha of main?.line ?? []) {
      const merge = main!.commits.get(sha)!, branch = mergedBranch(merge);
      if (!branch || goalOfBranch(branch) !== goal) continue;
      add(sha, merge, { branch, mergedAs: null });
      for (const s of main!.brought.get(sha) ?? []) { const c = main!.commits.get(s)!; if (c.parents.length < 2) add(s, c, { branch, mergedAs: sha.slice(0, 7) }); }
    }
    for (const row of rows) {
      if (row.goal !== goal || row.repo !== repo) continue;
      // %H gives the full id of a row that kept a short one
      const [sha, time, ...subject] = (await git(repo, ["show", "-s", "--format=%H%x00%ct%x00%s", `${row.sha}^{commit}`])).out.replace(/\n$/, "").split("\0");
      if (!sha || found.has(sha)) continue;
      const o = await origin(repo, main, sha, goal), owner = goalOfBranch(o.branch);
      if (!owner || owner === goal) add(sha, { subject: subject.join("\0"), time: Number(time) }, o);
    }
  }
  return [...found.values()].sort((a, b) => b.time - a.time).map(({ time: _, ...c }) => c);
}

export function commitRoutes(api: Hono<Env>, resolve = refResolver()) {
  api.get("/agentnet/commits/:sha", async (c) => {
    const sha = c.req.param("sha"), repo = c.req.query("repo") ?? "";
    const no = () => problem(c, 404, "Not Found", "no such commit in an indexed repository");
    // the repository must be one of the index's own strings: no sub-path, no "..", nothing to normalise
    if (!REF_ID.sha.test(sha) || !(await indexRows()).some((r) => r.repo === repo)) return no();
    const ref = await resolve(repo, "sha", sha);
    if (!ref.available || ref.kind !== "sha") return no();
    const full = ref.commit.sha;
    const [from, shown] = await Promise.all([
      mainLine(repo).then((m) => origin(repo, m, full)),
      git(repo, ["show", "--format=", "-p", "--no-color", "--no-renames", "--diff-merges=first-parent", "--no-ext-diff", "--no-textconv", full]),
    ]);
    // Cut twice, both at a line end, so no token is cut in half: first what the filter reads, then what it made longer.
    const upTo = (t: string) => (t.length > DIFF_MAX ? t.slice(0, t.lastIndexOf("\n", DIFF_MAX) + 1) : t);
    const text = shown.out.replace(/^\n+/, ""), diff = upTo(redactDiff(upTo(text))), truncated = text.length > DIFF_MAX;
    return c.json({ ...ref.commit, subject: redactText(ref.commit.subject), body: redactText(ref.commit.body), repo, ...from, diff, truncated }, 200, { "Cache-Control": "private, no-cache" });
  });
  api.get("/agentnet/work-commits/:ref{[Gg][0-9]+}", async (c) =>
    c.json({ commits: await workCommits(Number(c.req.param("ref").slice(1))) }, 200, { "Cache-Control": "private, no-cache" }));
}
