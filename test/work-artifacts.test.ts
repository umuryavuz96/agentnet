// Work id job 1 (docs/plans/work-id-spec-2026-12-06.md 3, 5.1, 6): every artifact is bound to its work G<n> at birth in one index,
// work_artifacts, from the agent's open job (owner_links). Channel A: step_done proof, work_draft open (works.goal_id), context add.
import { beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-wart-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const dr = await import("../src/net/works/drafts");
const kinds = await import("../src/net/artifacts/kinds");
const bind = await import("../src/net/artifacts/bind");
const tests = await import("../plugin/shared/artifacts");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); dr.draftRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const post = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: JSON.stringify(body) });

oa.ownerDeps.notify = () => {};
const T0 = Date.parse("2026-12-06T10:00:00Z");
const home = process.env.AGENTNET_HOME!, fx = realpathSync(mkdtempSync(join(tmpdir(), "an-wart-fx-"))); // own fixture folder: other files delete AGENTNET_HOME
const shot = join(fx, "shot.png"), file = join(fx, "made.ts"), repo = join(fx, "repo");
writeFileSync(shot, "png"); writeFileSync(file, "export {}\n");
mkdirSync(repo);
const git = (...a: string[]) => Bun.spawnSync(["git", "-C", repo, ...a], { env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).stdout.toString().trim();
git("init", "-q"); writeFileSync(join(repo, "a.ts"), "1\n"); git("add", "a.ts"); git("commit", "-qm", "feat: add a");
const sha = git("rev-parse", "HEAD");

let n = 0;
const newGoal = (text = "bind every artifact to its work id") => oa.rootGoal(`${text} ${++n}`, T0) as import("../src/net/ownerAsks").GoalRow;
async function agent(goal: number, steps = ["x"]) {
  const name = `wa-${++n}`, made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test" }, T0 - 60_000);
  tok[name] = made.token;
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  const bp = join(home, `brief-${name}.md`); writeFileSync(bp, `Goal: G${goal}\n`);
  rt.startJob(made.id, { by: "root", goal: "fixture job", brief: bp, steps }, T0);
  return { name, id: made.id };
}
const rows = (goal: number | null) => db().query(`SELECT * FROM work_artifacts WHERE ${goal == null ? "goal_id IS NULL" : "goal_id = ?"} ORDER BY kind`).all(...(goal == null ? [] : [goal])) as
  { goal_id: number | null; kind: string; key: string; agent: string; job_id: number; step_n: number; how: string; data_json: string }[];
const events = (goal: number, type: string) => db().query("SELECT * FROM work_events WHERE goal_id = ? AND type = ?").all(goal, type) as { data_json: string }[];
const PROOF = () => [`shot: ${shot}`, `commit: ${sha} ${repo}`, `file: ${file}`, "check: bun test 12 pass 0 fail"];

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true, director: true }).token;
});
beforeEach(() => { oa.ensureSchema(); bind.ensureArtifactSchema(); for (const t of ["work_artifacts", "work_events"]) db().run(`DELETE FROM ${t}`); });

test("step_done with shot, commit, file and check binds four rows on the job's goal; the test row has pass and fail as numbers", async () => {
  const g = newGoal(), a = await agent(g.id);
  const r = await post(a.name, "agentnet/steps/done", { evidence: PROOF() });
  expect(r.status).toBe(200);
  const got = rows(g.id);
  expect(got.map((x) => x.kind)).toEqual(["commit", "file", "shot", "test"]);
  for (const x of got) { expect(x.how).toBe("job"); expect(x.agent).toBe(a.name); expect(x.job_id).toBe(1); expect(x.step_n).toBe(1); }
  const t = JSON.parse(got.find((x) => x.kind === "test")!.data_json);
  expect(t.pass).toBe(12); expect(t.fail).toBe(0); expect(t.runner).toBe("bun");
  const c = got.find((x) => x.kind === "commit")!;
  expect(c.key).toBe(`${repo}@${sha}`);
  expect(JSON.parse(c.data_json)).toMatchObject({ subject: "feat: add a", files: [{ path: "a.ts", status: "A" }] });
  expect(got.find((x) => x.kind === "shot")!.key).toBe(shot);
  expect(events(g.id, "artifact").map((e) => JSON.parse(e.data_json).kind).sort()).toEqual(["commit", "file", "shot", "test"]);
  expect(events(g.id, "job_linked")).toHaveLength(1);
});

test("a job linked to two goals makes two rows per artifact", async () => {
  const g1 = newGoal(), g2 = newGoal(), a = await agent(g1.id);
  oa.link(g2.id, a.id, a.name, 1, "cited", T0);
  await post(a.name, "agentnet/steps/done", { evidence: PROOF() });
  expect(rows(g1.id)).toHaveLength(4);
  expect(rows(g2.id)).toHaveLength(4);
});

test("proof that does not check out (a missing file) binds nothing; msg and none are no artifacts", async () => {
  const g = newGoal(), a = await agent(g.id);
  await post(a.name, "agentnet/steps/done", { evidence: [`file: ${join(fx, "nope.ts")}`, "none: no proof here"] });
  expect(rows(g.id)).toHaveLength(0);
});

test("the same artifact bound twice is one row (insert or ignore)", async () => {
  const g = newGoal(), a = await agent(g.id, ["x", "y"]);
  await post(a.name, "agentnet/steps/done", { evidence: [`shot: ${shot}`] });
  await post(a.name, "agentnet/steps/done", { evidence: [`shot: ${shot}`] });
  expect(rows(g.id)).toHaveLength(1);
  expect(events(g.id, "artifact")).toHaveLength(1);
});

test("work_draft open sets works.goal_id from the agent's open job and binds the draft", async () => {
  const g = newGoal(), a = await agent(g.id);
  const r = await post(a.name, "agentnet/works/draft", { op: "open", kind: "checklist", title: "Release steps", items: [{ id: "c1", text: "Tests pass" }] });
  expect(r.status).toBe(200);
  const id = (await r.json() as { id: number }).id;
  expect((db().query("SELECT goal_id FROM works WHERE id = ?").get(id) as { goal_id: number }).goal_id).toBe(g.id);
  expect(rows(g.id).map((x) => [x.kind, x.key])).toEqual([["draft", `draft:W${id}`]]);
});

test("a review draft binds as kind review", async () => {
  const g = newGoal(), a = await agent(g.id);
  const r = await post(a.name, "agentnet/works/draft", { op: "open", kind: "review", title: "Review", meta: { pr: "https://github.com/o/r/pull/1" }, items: [] });
  const id = (await r.json() as { id: number }).id;
  expect(rows(g.id).map((x) => [x.kind, x.key])).toEqual([["review", `review:W${id}`]]);
});

test("context add feature and design bind on the named goal", async () => {
  const g = newGoal(), a = await agent(g.id);
  expect((await post(a.name, "agentnet/context/add", { kind: "feature", text: "the panel lists every shot" })).status).toBe(201);
  expect((await post(a.name, "agentnet/context/add", { kind: "design", text: shot })).status).toBe(201);
  expect(rows(g.id).map((x) => x.kind)).toEqual(["design", "feature"]);
});

test("an agent with no goal binds an unbound row (goal_id null), listed for root", () => {
  const out = bind.bindArtifact("shot", { path: shot }, { goal: null }, "root", T0);
  expect(out.goals).toEqual([null]);
  expect(rows(null).map((x) => x.kind)).toEqual(["shot"]);
});

test("the kinds registry: unknown kind and a raw value with no key are refused", () => {
  expect(kinds.kindById("shot")!.tab).toBe("screens");
  expect(kinds.kindByEvidence("check")!.id).toBe("test");
  expect(() => bind.bindArtifact("nope", {}, { goal: null }, "root")).toThrow(/unknown artifact kind/);
  expect(() => bind.bindArtifact("shot", {}, { goal: null }, "root")).toThrow(/no key/);
});

test("test summary parsers read counts as numbers", () => {
  expect(tests.parseTestSummary("bun test 12 pass 0 fail")).toMatchObject({ runner: "bun", pass: 12, fail: 0 });
  expect(tests.parseTestSummary(" 867 pass\n 3 skip\n 2 fail\nRan 872 tests across 90 files.")).toMatchObject({ pass: 867, fail: 2, skip: 3 });
  expect(tests.parseTestSummary("Tests  40 passed | 1 failed (41)")).toMatchObject({ pass: 40, fail: 1 });
  expect(tests.parseTestSummary("===== 5 passed, 1 skipped in 0.12s =====")).toMatchObject({ runner: "pytest", pass: 5, fail: 0, skip: 1 });
  expect(tests.parseTestSummary("# pass 7\n# fail 0")).toMatchObject({ pass: 7, fail: 0 });
  expect(tests.parseTestSummary("Validation passed")).toMatchObject({ runner: "claude plugin validate", pass: 1, fail: 0 });
  expect(tests.parseTestSummary("tsc clean")).toMatchObject({ pass: null, fail: null });
});

test("a failed test run still binds, with its fail count", async () => {
  const g = newGoal(), a = await agent(g.id);
  bind.bindEvidence(a.id, 1, 1, null, [{ kind: "check", value: "bun test 10 pass 2 fail", ok: false }]); // step_done refuses this proof on a goal step; the bind still keeps it
  expect(JSON.parse(rows(g.id)[0]!.data_json)).toMatchObject({ pass: 10, fail: 2 });
});

// ---------- Work id job 3: channel B (POST /agentnet/artifacts) and the commit trailer (spec 3.3, 3.4, 3.5) ----------
const ev = await import("../src/net/works/events");
const tr = await import("../src/net/trails");
const { ROOT } = await import("../src/core/config");
const { rmSync, utimesSync } = await import("node:fs");
const noTemp = <T>(run: () => Promise<T>) => { const was = kinds.artifactDeps.tempRoots; kinds.artifactDeps.tempRoots = () => []; return run().finally(() => { kinds.artifactDeps.tempRoots = was; }); };

test("channel B: a commit, a new file, a test run and a new picture land as four rows on the job's goal, with a work-artifact event per tab", () => noTemp(async () => {
  const g = newGoal(), a = await agent(g.id), seen: string[] = [];
  const off = ev.onWorksEvent((e) => { if (e.type === "work-artifact" && e.goal === g.id) seen.push(e.tab); });
  const since = Date.now() - 1000; writeFileSync(shot, "png2");
  for (const b of [{ kind: "commit", dir: join(repo, "."), sha: null }, { kind: "file", path: file, created: true },
    { kind: "test", id: "toolu_1", command: "bun test", text: " 12 pass\n 1 fail\nRan 13 tests across 1 file." }, { kind: "shot", path: shot, since, tool: "Bash" }])
    expect((await post(a.name, "agentnet/artifacts", b)).status).toBe(200);
  off();
  const got = rows(g.id);
  expect(got.map((x) => [x.kind, x.key, x.how])).toEqual([["commit", `${repo}@${sha}`, "job"], ["file", file, "job"], ["shot", shot, "job"], ["test", "toolu_1", "job"]]);
  expect(JSON.parse(got[0]!.data_json)).toMatchObject({ subject: "feat: add a", files: [{ path: "a.ts", status: "A" }] });
  expect(JSON.parse(got[3]!.data_json)).toMatchObject({ runner: "bun", pass: 12, fail: 1, command: "bun test" });
  expect(seen.sort()).toEqual(["code", "files", "screens", "tests"]);
}));

test("channel B refuses what is not real: an old picture, a missing file, a sha the repo lacks, a kind with no detector, no token", () => noTemp(async () => {
  const g = newGoal(), a = await agent(g.id);
  utimesSync(shot, new Date(T0), new Date(T0));
  for (const b of [{ kind: "shot", path: shot, since: Date.now() }, { kind: "file", path: join(fx, "nope.ts"), created: true },
    { kind: "commit", dir: repo, sha: "deadbeef" }, { kind: "draft", work: 3 }, { kind: "test", id: "t2", command: "bun test", text: "no counts" }])
    expect((await post(a.name, "agentnet/artifacts", b)).status).toBe(422);
  expect((await post("nope", "agentnet/artifacts", { kind: "file", path: file })).status).toBe(401);
  expect(rows(g.id)).toHaveLength(0);
}));

test("channel B: a file in a temp folder is not bound (only a cite binds it); edits add up on one row", async () => {
  const g = newGoal(), a = await agent(g.id);
  expect((await post(a.name, "agentnet/artifacts", { kind: "file", path: file, created: true })).status).toBe(422); // fx is under tmpdir
  await noTemp(async () => {
    await post(a.name, "agentnet/artifacts", { kind: "file", path: file, created: true });
    await post(a.name, "agentnet/artifacts", { kind: "file", path: file, edits: 1 });
    await post(a.name, "agentnet/artifacts", { kind: "file", path: file, edits: 1 });
  });
  const got = rows(g.id);
  expect(got).toHaveLength(1);
  expect(JSON.parse(got[0]!.data_json)).toMatchObject({ created: true, edits: 2 });
});

test("the trail indexer binds a commit with a `Work: G<n>` trailer to G<n> (how = trailer)", async () => {
  const g = newGoal();
  writeFileSync(join(repo, "b.ts"), "2\n"); git("add", "b.ts"); git("commit", "-qm", `feat: add b\n\nWork: G${g.id}\nCo-Authored-By: t <t@t>`);
  const head = git("rev-parse", "HEAD");
  mkdirSync(join(ROOT, "config"), { recursive: true }); writeFileSync(join(ROOT, "config", "trails.json"), JSON.stringify({ repos: [repo] }));
  try { tr.useTrailDb(new Database(":memory:")); await tr.reindex(undefined, true); } finally { rmSync(join(ROOT, "config", "trails.json"), { force: true }); tr.useTrailDb(null); }
  const got = rows(g.id);
  expect(got.map((x) => [x.kind, x.key, x.how])).toEqual([["commit", `${repo}@${head}`, "trailer"]]);
  expect(JSON.parse(got[0]!.data_json)).toMatchObject({ subject: "feat: add b", files: [{ path: "b.ts", status: "A" }] });
});

test("a trailer that names no goal binds nothing", async () => {
  writeFileSync(join(repo, "c.ts"), "3\n"); git("add", "c.ts"); git("commit", "-qm", "feat: add c\n\nWork: G999999");
  mkdirSync(join(ROOT, "config"), { recursive: true }); writeFileSync(join(ROOT, "config", "trails.json"), JSON.stringify({ repos: [repo] }));
  try { tr.useTrailDb(new Database(":memory:")); await tr.reindex(undefined, true); } finally { rmSync(join(ROOT, "config", "trails.json"), { force: true }); tr.useTrailDb(null); }
  expect(rows(999999)).toHaveLength(0);
});

// ---------- Panel fix round 1: one commit, one row ----------
test("a commit named by its short sha and by its full sha is one row, keyed by the full sha", () => {
  const g = newGoal(), short = sha.slice(0, 7);
  bind.bindArtifact("commit", { repo, sha: short }, { goal: g.id }, "job", T0);        // a `commit:` proof line
  bind.bindArtifact("commit", { repo, sha }, { goal: g.id }, "job", T0 + 1);            // the detector
  expect(rows(g.id).map((x) => x.key)).toEqual([`${repo}@${sha}`]);
});

test("a short sha the repo cannot resolve keeps its short key", () => {
  const g = newGoal();
  bind.bindArtifact("commit", { repo, sha: "deadbee" }, { goal: g.id }, "job", T0);
  expect(rows(g.id).map((x) => x.key)).toEqual([`${repo}@deadbee`]);
});

test("a commit made in a linked worktree and the same commit read in the main repo are one row", () => {
  const g = newGoal(), wt = join(fx, "repo-wt");
  git("worktree", "add", "-q", "-b", "side", wt);
  Bun.spawnSync(["git", "-C", wt, "commit", "-q", "--allow-empty", "-m", "feat: in the worktree"], { env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  const wsha = Bun.spawnSync(["git", "-C", wt, "rev-parse", "HEAD"]).stdout.toString().trim();
  bind.bindArtifact("commit", { repo: wt, sha: wsha.slice(0, 7) }, { goal: g.id }, "job", T0);
  bind.bindArtifact("commit", { repo, sha: wsha }, { goal: g.id }, "trailer", T0 + 1);
  expect(rows(g.id).map((x) => x.key)).toEqual([`${repo}@${wsha}`]);
});

// ---------- G730: git is off the request path ----------
/** The git commands Bun.spawnSync ran while `fn` ran. */
async function syncGit(fn: () => unknown): Promise<string[]> {
  const spy = spyOn(Bun, "spawnSync");
  try { await fn(); return spy.mock.calls.map((c) => (c[0] as unknown as string[]).join(" ")).filter((c) => c.startsWith("git ")); } finally { spy.mockRestore(); }
}
/** A commit no earlier test of this process asked about. */
const freshCommit = (name: string) => { writeFileSync(join(repo, name), `${name}\n`); git("add", name); git("commit", "-qm", `feat: add ${name}`); return git("rev-parse", "HEAD"); };

test("step_done with a `commit:` proof checks and binds it with no synchronous git", async () => {
  const g = newGoal(), a = await agent(g.id), made = freshCommit("d.ts");
  let out: any;
  expect(await syncGit(async () => { out = await (await post(a.name, "agentnet/steps/done", { evidence: [`commit: ${made.slice(0, 7)} ${repo}`] })).json(); })).toEqual([]);
  expect(out.evidence.map((e: { ok: boolean }) => e.ok)).toEqual([true]);
  expect(rows(g.id).map((x) => x.key)).toEqual([`${repo}@${made}`]);
  expect(JSON.parse(rows(g.id)[0]!.data_json)).toEqual({ sha: made, subject: "feat: add d.ts", files: [{ path: "d.ts", status: "A" }] });
});

test("a commit that is not there yet is not found, and is found once it exists", async () => {
  const g = newGoal(), a = await agent(g.id, ["x", "y"]), other = join(fx, "later");
  const proof = async (h: string) => (await (await post(a.name, "agentnet/steps/done", { evidence: [`commit: ${h} ${other}`, "none: more"] })).json() as any).evidence?.[0].ok;
  mkdirSync(other); Bun.spawnSync(["git", "init", "-q", other]);
  const made = freshCommit("e.ts");
  const first = await post(a.name, "agentnet/steps/done", { evidence: [`commit: ${made} ${other}`] });
  expect(first.status).toBe(422); // a goal step needs proof that checks out
  Bun.spawnSync(["git", "-C", other, "fetch", "-q", repo, "HEAD"]);
  expect(await proof(made)).toBe(true);
});

test("a detector's commit post binds with no synchronous git", async () => {
  const g = newGoal(), a = await agent(g.id), made = freshCommit("f.ts");
  let status = 0;
  expect(await syncGit(async () => { status = (await post(a.name, "agentnet/artifacts", { kind: "commit", dir: repo, sha: made.slice(0, 7) })).status; })).toEqual([]);
  expect(status).toBe(200);
  expect(rows(g.id).map((x) => x.key)).toEqual([`${repo}@${made}`]);
  expect(JSON.parse(rows(g.id)[0]!.data_json)).toEqual({ sha: made, subject: "feat: add f.ts", files: [{ path: "f.ts", status: "A" }] });
});

test("root's item proof by commit is checked with no synchronous git", async () => {
  const made = freshCommit("g.ts");
  expect(await syncGit(() => post("root", "agentnet/owner-items/999999/done", { proof: [`commit: ${made} ${repo}`] }))).toEqual([]);
});
