// The commit page's two reads: one commit of an indexed repository, and the commits of a work. A temp git repository carries the
// cases: a merged work branch, a direct commit on main, an unmerged branch, and an index row that names the wrong goal.
import { beforeAll, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-commit-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const bind = await import("../src/net/artifacts/bind");
const { commitRoutes } = await import("../src/net/commits");
const { refResolver } = await import("../src/net/chatRefs");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); commitRoutes(api); app.route("/api/v1", api);

const fx = realpathSync(mkdtempSync(join(tmpdir(), "an-commit-fx-"))), repo = join(fx, "repo"), other = join(fx, "other");
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const gitIn = (dir: string, ...a: string[]) => Bun.spawnSync(["git", "-C", dir, ...a], { env }).stdout.toString().trim();
const git = (...a: string[]) => gitIn(repo, ...a);
function commit(file: string, text: string, subject: string, dir = repo) {
  writeFileSync(join(dir, file), text); gitIn(dir, "add", file); gitIn(dir, "commit", "-qm", subject);
  return gitIn(dir, "rev-parse", "HEAD");
}
for (const d of [repo, other]) { mkdirSync(d); gitIn(d, "init", "-q", "-b", "main"); }
mkdirSync(join(repo, "sub"));
const root = commit("a.txt", "one\n", "chore: start");
git("checkout", "-qb", "work/G7");
const feat = commit("b.txt", "bee\n", "feat: add b");
git("checkout", "-q", "main");
git("merge", "-q", "--no-ff", "work/G7", "-m", "Merge work/G7: add b");
const merge7 = git("rev-parse", "HEAD");
git("checkout", "-qb", "work/G9-r2");
const fix9 = commit("c.txt", "sea\n", "fix: add c");
git("checkout", "-q", "main");
git("merge", "-q", "--no-ff", "work/G9-r2", "-m", "Merge work/G9-r2: add c");
const merge9 = git("rev-parse", "HEAD");
const direct = commit("a.txt", "two\n", "docs: direct on main");
git("checkout", "-qb", "work/G8");
const open8 = commit("d.txt", "dee\n", "feat: not merged yet");
git("checkout", "-q", "main");
const stranger = commit("x.txt", "x\n", "chore: not indexed", other);

const index = (goal: number, sha: string, dir = repo) => db().run(
  "INSERT INTO work_artifacts (goal_id, kind, key, how, data_json, at, tab) VALUES (?, 'commit', ?, 'job', '{}', 1, 'code')", [goal, `${dir}@${sha}`]);
beforeAll(() => {
  useDatabase(new Database(":memory:")); bind.ensureArtifactSchema();
  for (const t of bind.ARTIFACT_DDL) db().run(t); // the schema may already be marked as made by an earlier test file
  index(7, merge9); // the wrong goal: a merge of work/G9-r2 filed on G7
  index(7, direct); // a commit made on main while the job of G7 was open
  index(8, open8);
});

const get = async (path: string) => { const r = await app.request(`/api/v1/agentnet/${path}`); return { status: r.status, body: await r.json() as any }; };
const one = (sha: string, dir = repo) => get(`commits/${sha}?repo=${encodeURIComponent(dir)}`);
const list = async (n: number) => (await get(`work-commits/G${n}`)).body.commits as { repo: string; sha: string; subject: string; branch: string; mergedAs: string | null; path: string }[];
const of = (rows: Awaited<ReturnType<typeof list>>) => Object.fromEntries(rows.map((r) => [r.sha, [r.branch, r.mergedAs]]));

test("a work: its merge, what the merge brought and its index rows; a row of another goal's branch is left out", async () => {
  const rows = await list(7);
  expect(of(rows)).toEqual({ [merge7]: ["work/G7", null], [feat]: ["work/G7", merge7.slice(0, 7)], [direct]: ["main", null] });
  expect(rows).toHaveLength(3);
  const m = rows.find((r) => r.sha === merge7)!;
  expect(m).toMatchObject({ repo, subject: "Merge work/G7: add b", path: `/#/commit?repo=${encodeURIComponent(repo)}&sha=${merge7}` });
});
test("a branch with a suffix belongs to its goal; an unmerged branch comes from the index", async () => {
  expect(of(await list(9))).toEqual({ [merge9]: ["work/G9-r2", null], [fix9]: ["work/G9-r2", merge9.slice(0, 7)] });
  expect(of(await list(8))).toEqual({ [open8]: ["work/G8", null] });
});
test("one commit: the fields, the branch, merged as, and the diff against the first parent", async () => {
  const r = await one(feat.slice(0, 7));
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({ sha: feat, subject: "feat: add b", author: "t", repo, branch: "work/G7", mergedAs: merge7.slice(0, 7), filesChanged: 1, files: [{ path: "b.txt", add: 1, del: 0 }], truncated: false });
  expect(r.body.diff).toContain("+bee");
  const m = await one(merge7);
  expect(m.body).toMatchObject({ branch: "work/G7", mergedAs: null });
  expect(m.body.diff).toContain("+bee");
  expect((await one(direct)).body).toMatchObject({ branch: "main", mergedAs: null });
  expect((await one(open8)).body).toMatchObject({ branch: "work/G8", mergedAs: null });
  expect((await one(root)).body).toMatchObject({ branch: "main", mergedAs: null });
});
test("a long diff is cut and says so", async () => {
  git("checkout", "-q", "main");
  const big = commit("big.txt", "line of text\n".repeat(40_000), "chore: big file");
  const r = await one(big);
  expect(r.body.truncated).toBe(true);
  expect(r.body.diff.length).toBeLessThanOrEqual(300_000);
});
test("a repository outside the index, a sub-path and a '..' path are refused", async () => {
  for (const dir of [other, join(repo, "sub"), `${repo}/`, `${repo}/sub/..`, `${repo}/../repo`, "", "/", "repo"]) {
    const r = await one(dir === other ? stranger : feat, dir);
    expect([dir, r.status]).toEqual([dir, 404]);
    expect(JSON.stringify(r.body)).not.toContain("not indexed");
  }
  expect((await get(`commits/${feat}`)).status).toBe(404);
});
test("a sha is 7 to 40 hex; nothing else reaches git", async () => {
  for (const sha of ["abc", "HEAD", "main", "--all", "-p", "zzzzzzz", "a".repeat(41), `${feat}~1`]) expect([sha, (await one(sha)).status]).toEqual([sha, 404]);
  expect((await one("0".repeat(40))).status).toBe(404);
});
test("a bad work ref is 404; a work with nothing is an empty list", async () => {
  expect((await app.request("/api/v1/agentnet/work-commits/7")).status).toBe(404);
  expect((await get("work-commits/G999")).body).toEqual({ commits: [] });
});
test("secrets are hidden in the diff, the message and the work's list; the diff keeps its lines", async () => {
  git("checkout", "-q", "main"); git("checkout", "-qb", "work/G11");
  const fake = `sk-ant-api03-${"FAKEfake0123".repeat(4)}`, keyBody = "onlylowercaselettersinthiskeyline";
  const sha = commit("s.txt", `const k = "${fake}";\n-----BEGIN PRIVATE KEY-----\n${keyBody}\n-----END PRIVATE KEY-----\npassword:\nafter\n`, `feat: use ${fake}`);
  index(11, sha);
  const r = await one(sha), rows = await list(11);
  git("checkout", "-q", "main");
  expect(r.status).toBe(200);
  expect(rows.map((x) => x.sha)).toContain(sha);
  for (const answer of [r.body, rows]) { expect(JSON.stringify(answer)).not.toContain("FAKEfake"); expect(JSON.stringify(answer)).not.toContain(keyBody); }
  expect(r.body.subject).toContain("•••");
  expect(r.body.diff).toContain("•••");
  expect(r.body.diff).toContain("\n+password:\n+after\n");
});
test("a very long line is hidden unread, so the filter cannot stall the service", async () => {
  git("checkout", "-q", "main");
  const sha = commit("long.txt", `${"a-".repeat(100_000)}\nshort\n`, "chore: one long line");
  const r = await one(sha);
  expect(r.body.diff).toContain("+••• long line hidden\n+short\n");
}, 5_000);

test("the chat's commit card: a token in the subject or the body is hidden", async () => {
  const token = "sk-ant-api03-FAKEfake0000";
  git("commit", "-q", "--allow-empty", "-m", `chore: drop ${token}`, "-m", `it was ${token} in the env file`);
  const ref = await refResolver()(repo, "sha", git("rev-parse", "HEAD"));
  if (!ref.available || ref.kind !== "sha") throw new Error("no commit");
  expect([ref.commit.subject, ref.commit.body]).toEqual(["chore: drop •••", "it was ••• in the env file"]);
});
// G669: the index is read without a sync subprocess: a slow disk or a swapping machine holds only this request.
test("a work's commits and one commit read a repository for the first time with no sync subprocess", async () => {
  const tree = join(fx, "tree-g669");
  git("worktree", "add", "-q", tree, "-b", "work/G12", "main");
  const made = commit("t.txt", "tee\n", "feat: from a worktree", tree);
  index(12, made, tree);
  const spy = spyOn(Bun, "spawnSync");
  let rows: Awaited<ReturnType<typeof list>> = [], page: Awaited<ReturnType<typeof one>>, sync = -1;
  try { rows = await list(12); page = await one(made); sync = spy.mock.calls.length; } finally { spy.mockRestore(); }
  expect(sync).toBe(0);
  expect(of(rows)).toEqual({ [made]: ["work/G12", null] });
  expect(rows[0]!.repo).toBe(repo);
  expect(page!.status).toBe(200);
});
