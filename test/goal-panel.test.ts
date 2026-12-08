// Work id job 4 (docs/plans/work-id-spec-2026-12-06.md 4) and lead layer job 4 (lead-layer spec 4): one Sidekick panel per work G<n>.
// GET /agentnet-panel/works/G<n> answers the head and each tab of the registry that has rows, with its count from work_artifacts; a tab
// pages by cursor; W<n> of a tracked work lands on its goal; a bind tells the panel which tab changed; tickets are child rows.
import { afterAll, beforeAll, beforeEach, expect, setSystemTime, spyOn, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-gpanel-"));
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
const oc = await import("../src/net/ownerContext");
const wr = await import("../src/net/works/routes");
const ev = await import("../src/net/works/events");
const bind = await import("../src/net/artifacts/bind");
const kinds = await import("../src/net/artifacts/kinds");
const gp = await import("../src/net/works/goalPanel");
type Panel = import("../src/net/works/goalPanel").GoalPanel;

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); wr.worksRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const req = (path: string, init: { method?: string; body?: unknown; who?: string } = {}) => app.request(`/api/v1/${path}`, { method: init.method ?? "GET", redirect: "manual",
  headers: { authorization: `Bearer ${tok[init.who ?? "root"]}`, "content-type": "application/json" }, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) });

oa.ownerDeps.notify = () => {};
const T0 = Date.parse("2026-12-06T10:00:00Z");
const home = process.env.AGENTNET_HOME!, fx = realpathSync(mkdtempSync(join(home, "fx-")));
let n = 0;
const newGoal = (text = "one panel per work") => oa.rootGoal(`${text} ${++n}`, T0) as import("../src/net/ownerAsks").GoalRow;
async function agent(goal: number) {
  const name = `gp-${++n}`, made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test" }, T0 - 60_000);
  tok[name] = made.token;
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  const bp = join(home, `brief-${name}.md`); writeFileSync(bp, `Goal: G${goal}\n`);
  rt.startJob(made.id, { by: "root", goal: "fixture job", brief: bp, steps: ["one", "two", "three"] }, T0);
  return { name, id: made.id };
}
const sqlCount = (goal: number, tab: string) => (db().query("SELECT count(*) AS n FROM work_artifacts WHERE goal_id = ? AND tab = ?").get(goal, tab) as { n: number }).n;
const shot = (name: string) => { const p = join(fx, name); writeFileSync(p, "png"); return p; };

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true, director: true }).token;
  kinds.artifactDeps.tempRoots = () => []; // the fixtures sit under tmpdir
});
const tempRoots = kinds.artifactDeps.tempRoots;
afterAll(() => { kinds.artifactDeps.tempRoots = tempRoots; });
beforeEach(() => { oa.ensureSchema(); bind.ensureArtifactSchema(); for (const t of ["work_artifacts", "work_events"]) db().run(`DELETE FROM ${t}`); });

test("G<n> answers Work and Status always, each index tab with rows and its count equal to SQL on work_artifacts.tab, no empty tab", async () => {
  const g = newGoal(), a = await agent(g.id);
  bind.bindEvidence(a.id, 1, 1, null, [{ kind: "shot", value: shot("a.png"), ok: true }, { kind: "check", value: "bun test 12 pass 0 fail", ok: true }, { kind: "check", value: "bun test 3 pass 1 fail", ok: false }], T0);
  const r = await req(`agentnet-panel/works/G${g.id}`); expect(r.status).toBe(200);
  const p = await r.json() as Panel;
  expect(p.tabs.map((t) => t.id)).toEqual(["work", "status", "screens", "tests"]);
  for (const t of p.tabs.filter((x) => !x.head)) expect(t.count).toBe(sqlCount(g.id, t.id));
  expect(p.tabs.find((t) => t.id === "tests")!.rows.map((x) => x.data.pass).sort()).toEqual([12, 3]);
  expect(p.tabs.find((t) => t.id === "screens")!.rows[0]!.view).toEqual({ url: expect.stringMatching(new RegExp(`/works/G${g.id}/artifact/\\d+$`)), page: "a", version: 1 });
  expect(p.head).toMatchObject({ id: g.id, status: expect.any(String), agents: [{ name: a.name, copyOf: null }], parent: null, tickets: [] });
  expect(p.jobs[0]).toMatchObject({ agent: a.name, steps: { done: 0, total: 3 }, now: "one" });
  // the picture is served only through its own goal
  const pic = p.tabs.find((t) => t.id === "screens")!.rows[0]!;
  expect((await req(`agentnet-panel/works/G${g.id}/artifact/${pic.id}`)).status).toBe(200);
  expect((await req(`agentnet-panel/works/G${g.id + 999}/artifact/${pic.id}`)).status).toBe(404);
});

test("a tab pages by cursor: 50 rows, then the rest; the tab route answers the same count", async () => {
  const g = newGoal(), a = await agent(g.id);
  for (let i = 0; i < 55; i++) bind.bindArtifact("test", { id: `run-${i}`, text: `${i} pass 0 fail` }, { agentId: a.id }, "job", T0 + i);
  const first = await (await req(`agentnet-panel/works/G${g.id}/tab/tests`)).json() as { count: number; rows: { key: string }[]; next_cursor: string | null };
  expect(first.count).toBe(55); expect(first.rows).toHaveLength(50); expect(first.rows[0]!.key).toBe("run-54"); expect(first.next_cursor).not.toBeNull();
  const second = await (await req(`agentnet-panel/works/G${g.id}/tab/tests?cursor=${encodeURIComponent(first.next_cursor!)}`)).json() as typeof first;
  expect(second.rows.map((x) => x.key)).toEqual(["run-4", "run-3", "run-2", "run-1", "run-0"]); expect(second.next_cursor).toBeNull();
  expect((await req(`agentnet-panel/works/G${g.id}/tab/status`)).status).toBe(404);
});

test("W<n> of a tracked work bound to a goal lands on G<n>", async () => {
  const g = newGoal();
  const w = Number(db().run("INSERT INTO works (kind, title, status, created_at, updated_at, goal_id) VALUES ('tracked', 'VRFY', 'open', ?, ?, ?)", [T0, T0, g.id]).lastInsertRowid);
  const r = await req(`agentnet-panel/works/W${w}`);
  expect(r.status).toBe(308); expect(r.headers.get("location")).toBe(`/api/v1/agentnet-panel/works/G${g.id}`);
  const p = await (await app.request(r.headers.get("location")!, { headers: { authorization: `Bearer ${tok.root}` } })).json() as Panel;
  expect(p.head).toMatchObject({ id: g.id, tracked: w });
  // the page address from a report opens the Works page with that work's panel (the app resolves W<n> through the route above)
  const page = new Hono<Env>(); gp.workPageRoute(page);
  for (const [path, key] of [[`/agentnet-panel/works/W${w}`, `w${w}`], [`/agentnet-panel/works/G${g.id}`, `g${g.id}`]] as const) {
    const pr = await page.request(path, { redirect: "manual" });
    expect(pr.status).toBe(302); expect(new URL(pr.headers.get("location")!, `http://x${path}`).href).toBe(`http://x/#/works?work=${key}`);
  }
});

test("a job that joins or closes on a work tells the open panel, so a new agent shows without a reload", () => {
  const g = newGoal(), seen: unknown[] = [];
  const off = ev.onWorksEvent((e) => { if (e.type === "work-artifact" && e.goal === g.id) seen.push(e); });
  oa.link(g.id, "joiner#1", "joiner", 1, "cited", T0);
  expect(seen).toContainEqual({ type: "work-artifact", goal: g.id, kind: "job_linked", tab: "work" });
  oa.jobClosed("joiner#1", 1, "done", T0 + 1);
  expect(seen).toContainEqual({ type: "work-artifact", goal: g.id, kind: "job_closed", tab: "work" });
  off();
});

test("a new bind tells the open panel which tab changed (work-artifact event with goal and tab)", async () => {
  const g = newGoal(), a = await agent(g.id), seen: unknown[] = [];
  const off = ev.onWorksEvent((e) => { if (e.type === "work-artifact") seen.push(e); });
  await bind.artifactPosted(a.id, { kind: "file", path: shot("b.ts"), created: true });
  off();
  expect(seen).toEqual([{ type: "work-artifact", goal: g.id, kind: "file", tab: "files" }]);
  expect(sqlCount(g.id, "files")).toBe(1);
});

test("a work split into 3 tickets: 3 child lines with agent, state, step bar; the parent counts done/total; an unstarted one names its limit", async () => {
  const g = newGoal(), split = oa.ticketSplit(g.id, [1, 2, 3].map((i) => ({ title: `ticket ${i}`, check: `check ${i} passes` })), "root", T0);
  if ("error" in split) throw new Error(split.error);
  const [t1, t2, t3] = split.tickets;
  const a = await agent(t1!.id); await agent(t2!.id);
  const lines = oc.ticketsOf(g.id, () => "max_parallel");
  expect(lines.map((t) => [t.id, t.agent !== null, t.steps?.total ?? null, t.queued])).toEqual([[t1!.id, true, 3, null], [t2!.id, true, 3, null], [t3!.id, false, null, "max_parallel"]]);
  const sum = oc.goalSummaries(100).goals;
  expect(sum.find((x) => x.id === g.id)!.tickets).toEqual({ done: 0, total: 3 });
  expect(sum.find((x) => x.id === t1!.id)!).toMatchObject({ parent_id: g.id, ticket: { id: t1!.id, agent: a.name } });
  const p = await (await req(`agentnet-panel/works/G${g.id}`)).json() as Panel;
  expect(p.head.tickets.map((t) => t.id)).toEqual([t1!.id, t2!.id, t3!.id]);
  const c = await (await req(`agentnet-panel/works/G${t1!.id}`)).json() as Panel;
  expect(c.head.parent).toMatchObject({ id: g.id });
});

test("root triage: an unbound row is listed, and binding it moves it to the goal's tab", async () => {
  const g = newGoal();
  bind.bindArtifact("shot", { path: shot("c.png") }, { goal: null }, "cite", T0);
  const list = await (await req("agentnet-panel/works/unbound")).json() as { rows: { id: number; kind: string }[] };
  expect(list.rows.map((x) => x.kind)).toEqual(["shot"]);
  const r = await req(`agentnet-panel/works/unbound/${list.rows[0]!.id}/bind`, { method: "POST", body: { goal: `G${g.id}` } });
  expect(r.status).toBe(200); expect(await r.json()).toEqual({ goal: g.id, kind: "shot", tab: "screens" });
  expect(sqlCount(g.id, "screens")).toBe(1);
  expect((await req(`agentnet-panel/works/unbound/${list.rows[0]!.id}/bind`, { method: "POST", body: { goal: `G${g.id}` } })).status).toBe(409);
});

test("Reviews tab: a review bound to the work shows its findings, comment count and verdict", async () => {
  const g = newGoal(), a = await agent(g.id);
  const r = await req("agentnet/works/draft", { method: "POST", who: a.name, body: { op: "open", kind: "review", title: "Review PR 7", meta: { pr: "https://github.com/o/r/pull/7", suggested: "changes" },
    items: [{ id: "f1", kind: "bug", text: "null deref", file: "a.ts", line: 3 }, { id: "f2", kind: "nit", text: "name" }] } });
  expect(r.status).toBeLessThan(300);
  const p = await (await req(`agentnet-panel/works/G${g.id}`)).json() as Panel;
  const tab = p.tabs.find((t) => t.id === "review")!;
  expect(tab.count).toBe(1);
  expect(tab.rows[0]!.view).toMatchObject({ title: "Review PR 7", verdict: "changes", findings: 2, comments: 0, items: [{ id: "f1", kind: "bug", file: "a.ts", line: 3 }, { id: "f2" }] });
});

test("the tab column follows the registry: every kind's rows carry its tab", () => {
  for (const k of kinds.ARTIFACT_KINDS) expect(kinds.PANEL_TABS.some((t) => t.id === k.tab)).toBe(true);
});

test("backfill: closed step proof of a linked job fills the index on its goal; a second run adds 0; a job with no goal adds nothing", async () => {
  const bf = await import("../src/net/artifacts/backfill");
  const g = newGoal(), a = await agent(g.id), p = shot("d.png");
  const done = await req("agentnet/steps/done", { method: "POST", who: a.name, body: { evidence: [`shot: ${p}`, "check: bun test 4 pass 0 fail"] } });
  expect(done.status).toBe(200);
  db().run("DELETE FROM work_artifacts"); // as before the index existed
  const first = bf.backfillProof();
  expect(first.added).toEqual({ shot: 1, test: 1 });
  expect(sqlCount(g.id, "screens")).toBe(1); expect(sqlCount(g.id, "tests")).toBe(1);
  expect(bf.backfillProof().added).toEqual({});
  expect((db().query("SELECT count(*) AS n FROM work_artifacts WHERE goal_id IS NULL").get() as { n: number }).n).toBe(0);
});

test("dedupe: one commit under its short key, its full key and another repo path is one row per goal; the older time stays; a second run merges 0; updated_at does not move", async () => {
  const bf = await import("../src/net/artifacts/backfill");
  const g = newGoal(), h = newGoal(), i = newGoal(), repo = "/r/x", full = "ea126f8d" + "0".repeat(32), short = "ea126f8";
  const put = (goal: number, key: string, at: number) => db().run("INSERT INTO work_artifacts (goal_id, kind, key, agent, how, data_json, at, tab) VALUES (?, 'commit', ?, 'a', 'job', ?, ?, 'code')", [goal, key, JSON.stringify({ sha: full }), at]);
  put(g.id, `${repo}@${short}`, 100); put(g.id, `${repo}@${full}`, 200); put(g.id, `/r/other@${full}`, 400); // short, full, a removed worktree's path
  put(h.id, `${repo}@${short}`, 300); put(h.id, `/r/gone-worktree@${full}`, 500);
  put(i.id, `${repo}@${short}`, 600); // alone: takes its full key
  const stamp = () => (db().query("SELECT updated_at FROM owner_goals WHERE id = ?").get(g.id) as { updated_at: number }).updated_at, s0 = stamp();
  expect(bf.dedupeCommits()).toEqual({ merged: 3, rekeyed: 1 });
  const keys = (goal: number) => (db().query("SELECT key, at FROM work_artifacts WHERE goal_id = ? ORDER BY key").all(goal) as { key: string; at: number }[]);
  expect(keys(g.id)).toEqual([{ key: `${repo}@${full}`, at: 100 }]);
  expect(keys(h.id)).toEqual([{ key: `/r/gone-worktree@${full}`, at: 300 }]); // goals stay apart
  expect(keys(i.id)).toEqual([{ key: `${repo}@${full}`, at: 600 }]);
  expect(bf.dedupeCommits()).toEqual({ merged: 0, rekeyed: 0 });
  expect(stamp()).toBe(s0);
});

// G535 follow-up: the Design tab of a tracked work showed broken pictures. The image route needs ?version; the address had none.
test("Design tab: a picture of a tracked work has an address the image route answers with its latest version", async () => {
  const pics = await import("../src/net/works/pictures"), { encodePng } = await import("../src/net/works/png");
  pics.setPicturesRoot(fx);
  const g = newGoal(), png = (v: number) => encodePng({ w: 2, h: 2, data: new Uint8Array(16).fill(v) });
  const frame = { workId: 41, source: "file", sourceId: "frame-1", name: "Screenshot 3" };
  pics.putVersion(frame, { tree: null, image: png(1) }, { now: T0 });
  const { picture } = pics.putVersion(frame, { tree: null, image: png(2) }, { now: T0 + 1000 });
  bind.bindArtifact("design", { key: `picture:${picture.id}`, name: picture.name }, { goal: g.id }, "test", T0);
  const p = await (await req(`agentnet-panel/works/G${g.id}`)).json() as Panel;
  const url = p.tabs.find((t) => t.id === "design")!.rows[0]!.view!.url as string;
  const r = await app.request(url, { headers: { authorization: `Bearer ${tok.root}` } });
  expect(r.status).toBe(200);
  expect(r.headers.get("content-type")).toBe("image/png");
  expect([...new Uint8Array(await r.arrayBuffer())]).toEqual([...png(2)]);
  pics.setPicturesRoot(null);
});

// G613: each parent with an unstarted ticket asked the usage mode again, and each ask ran pick-model.sh with spawnSync.
test("GET goal-works with 5 held tickets under 2 leads runs the picker once and never with spawnSync", async () => {
  const ap = await import("../src/net/asksPanel");
  const read = new Hono<Env>(); ap.asksPanelRoutes(read);
  const parents: number[] = [];
  for (const n of [3, 2]) {
    const g = newGoal(), lead = await agent(g.id);
    db().run("UPDATE agents SET lead = 1 WHERE id = ?", [lead.id]);
    const split = oa.ticketSplit(g.id, Array.from({ length: n }, (_, i) => ({ title: `held ${g.id}.${i}`, check: "check passes" })), "root", T0);
    if ("error" in split) throw new Error(split.error);
    parents.push(g.id);
  }
  setSystemTime(new Date(Date.now() + 60_000)); // past the short usage-mode cache an earlier test filled
  const sync = spyOn(Bun, "spawnSync"), later = spyOn(Bun, "spawn");
  const picks = (s: { mock: { calls: unknown[][] } }) => s.mock.calls.filter((c) => JSON.stringify(c).includes("--mode-json")).length;
  try {
    const body = await (await read.request("/agentnet-panel/goal-works?limit=200")).json() as { goals: { parent_id: number | null; ticket: unknown }[] };
    expect(body.goals.filter((x) => parents.includes(x.parent_id!) && x.ticket).length).toBe(5);
    expect([picks(sync), picks(later as never)]).toEqual([0, 1]);
  } finally { sync.mockRestore(); later.mockRestore(); setSystemTime(); }
});

// AGENT-992: the owner closes and reopens a work from its panel
test("the owner's state route: done, reopen, drop use the goal paths", async () => {
  const g = newGoal("state by hand");
  const set = async (op: string) => req(`agentnet-panel/works/G${g.id}/state`, { method: "POST", body: { op } });
  const status = () => oa.goalById(g.id)!.status;
  expect((await set("done")).status).toBe(200); expect(status()).toBe("done");
  expect(oa.goalById(g.id)!.drop_reason).toStartWith("by owner:");
  expect((await set("reopen")).status).toBe(200); expect(status()).toBe("doing");
  expect((await set("drop")).status).toBe(200); expect(status()).toBe("dropped");
  expect((await set("pause")).status).toBe(400);
  expect((await app.request(`/api/v1/agentnet-panel/works/G999999/state`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"op":"done"}' })).status).toBe(404);
});
