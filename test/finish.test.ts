// Step 7b: the server finishes an agent on its accepted done report. Scratch home, fixture agents, stubbed procs (no real process is
// listed or signalled), an injected clock for the review tick. Spec: docs/internal/one-folder/SPEC-step7b-despawn.md.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-finish-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { dir } = await import("../src/core/config");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const fin = await import("../src/net/finish");
const { openAsks } = await import("../src/net/jobs");
const { agentTokenFile } = await import("../src/core/layout");
type ProcRow = import("../src/net/finish").ProcRow;

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const j = async (p: Response | Promise<Response>) => { const r = await p; return { status: r.status, body: await r.json().catch(() => null) as any }; };

// ---------- the stubbed machine ----------
let table: ProcRow[] = [], panes: Record<string, number[]> = {}, ports: Record<number, number[]> = {};
const signals: [number, string][] = [], killed: string[] = [];
let tableThrows = false;
fin.finishDeps.procs = {
  table: () => { if (tableThrows) throw new Error("injected: process table failed"); return table.map((r) => (r.agent ? { tokenFile: agentTokenFile(r.agent), ...r } : r)); }, // a tagged process also carries its row's token file
  panePids: (s) => panes[s] ?? [], portPids: (p) => ports[p] ?? [],
  signal: (pid, sig) => { signals.push([pid, sig]); }, alive: () => true, later: (fn) => fn(), killSession: (s) => { killed.push(s); },
};
const signalled = () => new Set(signals.map((s) => s[0]));
beforeEach(() => { table = []; panes = {}; ports = {}; signals.length = 0; killed.length = 0; tableThrows = false; });

let n = 0;
/** A fixture agent with one job of `steps` steps, live (hello), every step closed with the given proof. Returns its name and id. */
async function agent(o: { standing?: boolean; boss?: string; project?: string; steps?: number; evidence?: (i: number) => string[]; pid?: number; soul?: string; brief?: string } = {}) {
  const name = `fx-${++n}`, made = rt.createAgent({ name, boss: o.boss ?? "root", job: "t", goal: "g", by: "test", project: o.project, standing: o.standing, soul: o.soul }, Date.now() - 60_000);
  tok[name] = made.token;
  await call(name, "POST", "/hello", { session: `s-${name}`, pid: o.pid ?? 40_000 + n });
  rt.startJob(made.id, { by: "root", goal: "fixture job", brief: o.brief, steps: Array.from({ length: o.steps ?? 3 }, (_, i) => `outcome ${i + 1}`) });
  return { name, id: made.id };
}
async function closeSteps(name: string, steps = 3, evidence: (i: number) => string[] = () => ["check: bun test 9 pass 0 fail"]) {
  for (let i = 0; i < steps; i++) expect((await call(name, "POST", "/steps/done", { evidence: evidence(i) })).status).toBe(200);
}
const report = (name: string, summary = `Done: ${name} built it.\nMore detail.`, extra: Record<string, unknown> = {}) => j(call(name, "POST", "/report", { summary, state: "done", ...extra }));
const toRoot = () => { const r = rt.byName("root")!; return db().query("SELECT * FROM messages WHERE to_agent IN (?, '@admin') AND from_agent = '@agentnet' ORDER BY id").all(r.id) as { body: string; subject: string }[]; };
const rowOf = (id: string) => sc.jobScoreRow(id, 1)!;

const despawnCfg = () => join(dir("config"), "despawn.json");
afterAll(() => { rmSync(despawnCfg(), { force: true }); });
beforeAll(() => {
  mkdirSync(dir("config"), { recursive: true }); writeFileSync(despawnCfg(), JSON.stringify({ reachable_min: 0 })); // these tests cover the finish in the report request; the reachable wait: finish-reachable.test.ts
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true }).token;
});

test("auto-finish: done report finishes a non-standing agent in the same request", async () => {
  const a = await agent(); await closeSteps(a.name);
  const r = await report(a.name);
  expect(r.status).toBe(200);
  expect(r.body.job_closed).toBe(1);
  expect(r.body.finished).toMatchObject({ provisional: true });
  expect(r.body.finished.grade).toBeGreaterThanOrEqual(1);
  expect((await call(a.name, "POST", "/hello", {})).status).toBe(401); // retired in the same request
  expect(killed).toContain(`agentnet-${a.name}`); // the session stub was called
  expect(rt.byName(a.name)).toBeNull();
});

test("auto-finish: auto grade row is provisional with notes and cost", async () => {
  const a = await agent();
  st.emit({ agent: a.id, type: "TurnEnded", data: { usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 900, cache_creation_input_tokens: 10, model: "claude-sonnet-5-5" } }, source: "hook" }); st.flush();
  await closeSteps(a.name);
  await report(a.name);
  const row = rowOf(a.id);
  expect(row).toMatchObject({ grade_source: "auto", provisional: 1, tokens_in: 120, tokens_out: 30, cache_read: 900, report: `Done: ${a.name} built it.` });
  expect(row.grade).toBeGreaterThanOrEqual(1); expect(row.grade).toBeLessThanOrEqual(5);
  expect(row.note).toBe("auto: 3/3 steps verified, 0 refusals, 0 failed checks");
  expect(row.wall_ms).toBeGreaterThan(0);
  expect(row.tokens).toBe(120 + 30 + 10); // in + out + cache creation, as windowCost counts it
});

test("auto-finish: handlers ran and handover written", async () => {
  const seen: unknown[] = [];
  const off = fin.onDespawn("test", (p) => { seen.push(p); });
  try {
    const a = await agent(); await closeSteps(a.name);
    const r = await report(a.name, "Handover test report body", { gotchas: ["the cache is per process"] });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ agent: a.name, gen: 1, job: 1, provisional: true, finished: { handover: r.body.finished.handover } });
    const file = join(fin.recordsDir(a.name), "handover-1.md");
    expect(r.body.finished.handover).toBe(file);
    const md = readFileSync(file, "utf8");
    expect(md).toContain("Handover test report body"); expect(md).toContain("the cache is per process");
    expect(fin.handoverFor(a.name)).toContain("Handover test report body"); // the next spawn of the name gets it
  } finally { off(); }
});

test("auto-finish: one AgentFinished event", async () => {
  const a = await agent(); await closeSteps(a.name);
  await report(a.name);
  const ev = st.events(a.id, 0, 500).filter((e) => e.type === "AgentFinished");
  expect(ev).toHaveLength(1);
  expect(ev[0]!.data).toMatchObject({ agent: a.name, gen: 1, job: 1 });
});

test("auto-finish: standing agent stays up after done report", async () => {
  const a = await agent({ standing: true }); await closeSteps(a.name);
  const r = await report(a.name);
  expect(r.status).toBe(200); expect(r.body.finished).toBeUndefined();
  expect((await call(a.name, "POST", "/hello", {})).status).toBe(200);
  expect(st.get(a.id)!.life).toBe("live");
  const row = rowOf(a.id);
  expect(row.grade).toBeNull(); expect(row.grade_source).toBe("root"); expect(row.provisional).toBe(0);
  expect(killed).toEqual([]); expect(signals).toEqual([]);
});

test("auto-finish: finish error keeps the report and the agent", async () => {
  const a = await agent(); await closeSteps(a.name);
  const before = toRoot().length;
  tableThrows = true;
  const r = await report(a.name, "Report that must stay");
  expect(r.status).toBe(200); expect(r.body.finished).toBeUndefined();
  const stored = db().query("SELECT body FROM messages WHERE from_agent = ? AND kind = 'report'").all(a.id) as { body: string }[];
  expect(stored).toHaveLength(1); expect(stored[0]!.body).toContain("Report that must stay");
  expect((await call(a.name, "POST", "/hello", {})).status).toBe(200); // still live: token works
  expect(rt.byName(a.name)).not.toBeNull();
  const msgs = toRoot().slice(before);
  expect(msgs).toHaveLength(1); expect(msgs[0]!.body).toContain(`Auto-finish of ${a.name}`); expect(msgs[0]!.body).toContain("injected");
  expect(rowOf(a.id).grade_source).toBe("root"); // the auto grade is undone: nothing waits for review
  expect(signals).toEqual([]);
});

test("cleanup: env-tagged process outside the pane is stopped", async () => {
  const a = await agent(); await closeSteps(a.name);
  panes[`agentnet-${a.name}`] = [5000];
  table = [
    { pid: 5000, ppid: 1, command: "-zsh", agent: a.name }, { pid: 5001, ppid: 5000, command: "claude", agent: a.name },
    { pid: 7000, ppid: 1, command: "bun run scratch-server.ts --port 3199", agent: a.name }, // nohup'd: not in the pane tree
    { pid: 7100, ppid: 1, command: "unrelated", agent: null },
  ];
  const r = await report(a.name);
  expect(r.body.finished.stopped.map((s: { pid: number }) => s.pid).sort()).toEqual([5000, 5001, 7000]);
  expect(r.body.finished.stopped.find((s: { pid: number }) => s.pid === 7000)).toMatchObject({ command: "bun run scratch-server.ts --port 3199", signal: "SIGTERM" });
  expect(signals).toContainEqual([7000, "SIGTERM"]); expect(signals).toContainEqual([7000, "SIGKILL"]); // alive() stays true in the stub: SIGKILL after the grace
  expect(signalled().has(7100)).toBe(false);
});

test("cleanup: kept process is listed, not signalled", async () => {
  const a = await agent(); await closeSteps(a.name);
  expect((await j(call(a.name, "POST", "/keep", { pid: 8002, reason: "preview server for the owner" }))).status).toBe(200);
  expect((await j(call(a.name, "POST", "/keep", { port: 4555, reason: "docs site" }))).status).toBe(200);
  expect((await call(a.name, "POST", "/keep", { reason: "nothing named" })).status).toBe(422);
  ports[4555] = [8003];
  table = [
    { pid: 8001, ppid: 1, command: "watcher", agent: a.name, keep: true }, // AGENTNET_KEEP=1
    { pid: 8002, ppid: 1, command: "preview", agent: a.name },
    { pid: 8003, ppid: 1, command: "docs", agent: a.name },
    { pid: 8004, ppid: 1, command: "build", agent: a.name },
  ];
  const r = await report(a.name);
  const kept = r.body.finished.kept as { pid: number; reason: string; port?: number }[];
  expect(kept.map((k) => k.pid).sort()).toEqual([8001, 8002, 8003]);
  expect(kept.find((k) => k.pid === 8001)!.reason).toBe("AGENTNET_KEEP=1");
  expect(kept.find((k) => k.pid === 8002)!.reason).toBe("preview server for the owner");
  expect(kept.find((k) => k.pid === 8003)).toMatchObject({ reason: "docs site", port: 4555 });
  for (const p of [8001, 8002, 8003]) expect(signalled().has(p)).toBe(false);
  expect(signalled().has(8004)).toBe(true);
});

test("cleanup: other agents and the server are never signalled", async () => {
  const other = await agent();
  const a = await agent({ pid: 9100 }); await closeSteps(a.name);
  const rootPid = 9900; await call("root", "POST", "/hello", { session: "s-root", pid: rootPid });
  panes[`agentnet-${a.name}`] = [9100];
  panes[`agentnet-${other.name}`] = [9200];
  table = [
    { pid: 9100, ppid: 1, command: "claude", agent: a.name },
    { pid: process.pid, ppid: 1, command: "agentnet serve", agent: a.name }, // the server started from the agent's shell
    { pid: rootPid, ppid: 1, command: "claude (root)", agent: a.name },
    { pid: 1, ppid: 0, command: "launchd", agent: a.name },
    { pid: 9200, ppid: 1, command: "claude (other)", agent: other.name }, { pid: 9201, ppid: 9200, command: "bun x", agent: a.name }, // in the other agent's pane tree
  ];
  const r = await report(a.name);
  expect(r.body.finished.stopped.map((s: { pid: number }) => s.pid)).toEqual([9100]);
  for (const p of [process.pid, rootPid, 1, 9200, 9201]) expect(signalled().has(p)).toBe(false);
  expect(killed).toEqual([`agentnet-${a.name}`]);
});

test("warnings: dirty repo warns and dependents get one message", async () => {
  const repo = mkdtempSync(join(tmpdir(), "an-finish-repo-"));
  for (const c of [["init", "-q"], ["config", "user.email", "t@example.invalid"], ["config", "user.name", "t"]]) Bun.spawnSync(["git", "-C", repo, ...c]);
  writeFileSync(join(repo, "a.txt"), "1"); Bun.spawnSync(["git", "-C", repo, "add", "."]); Bun.spawnSync(["git", "-C", repo, "commit", "-qm", "init"]);
  writeFileSync(join(repo, "a.txt"), "2"); writeFileSync(join(repo, "b.txt"), "new");
  const boss = await agent({ standing: true });
  const x = await agent({ boss: boss.name, project: repo, steps: 2 });
  const y = await agent({ boss: x.name, standing: true }); // works for x: holds an open ask FROM x
  await call(x.name, "POST", "/send", { to: y.name, body: "build the parser", kind: "task" });
  await call("root", "POST", "/send", { to: x.name, body: "also check the logs", kind: "task" }); // root waits on x: an open ask TO x
  await call(boss.name, "POST", "/send", { to: x.name, body: "ship it", kind: "task" }); // the boss gets the report, not a second message
  expect(openAsks(st.get(y.id)!).map((k) => k.from)).toEqual([x.name]);
  await closeSteps(x.name, 2, (i) => (i === 1 ? ["commit: abc1234", "check: bun test 3 pass 0 fail"] : ["check: bun test 3 pass 0 fail"]));
  const r = await report(x.name, "Parser shipped");
  expect(r.body.finished.warnings).toContain(`${repo}: 2 uncommitted files`);
  expect(readFileSync(r.body.finished.handover, "utf8")).toContain("2 uncommitted files");
  const sent = db().query("SELECT to_agent, body FROM messages WHERE from_agent = ? AND kind != 'report' AND body LIKE ?").all(x.id, `${x.name} finished.%`) as { to_agent: string; body: string }[];
  const to = sent.map((m) => m.to_agent).sort();
  expect(to).toEqual([rt.byName("root")!.id, y.id].sort()); // one each: root (its ask was open), y (holds x's ask); never the boss
  expect(new Set(to).size).toBe(to.length);
  const toY = sent.find((m) => m.to_agent === y.id)!.body;
  expect(toY).toContain(`${x.name} finished. Last commit `); expect(toY).toContain("Report: Parser shipped"); expect(toY).toContain("no answer is needed");
  expect(openAsks(st.get(y.id)!)).toEqual([]);
  expect(r.body.finished.told.sort()).toEqual(["root", y.name].sort());
});

test("handlers: throwing and slow handlers do not block", async () => {
  const ran: string[] = [];
  const offs = [
    fin.onDespawn("throws", () => { ran.push("throws"); throw new Error("boom"); }),
    fin.onDespawn("slow", () => { ran.push("slow"); return new Promise((res) => setTimeout(res, 10_000)); }, { timeoutMs: 50 }),
    fin.onDespawn("after", () => { ran.push("after"); }),
  ];
  try {
    const a = await agent(); await closeSteps(a.name);
    const t0 = performance.now();
    const r = await report(a.name);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.body.finished).toBeDefined();
    expect(ran).toEqual(["throws", "slow", "after"]);
    expect(rt.byName(a.name)).toBeNull();
  } finally { for (const o of offs) o(); }
});

// G1043 design 3: the measured rubric. Parts: proof 40, checks 20, outcome 25, estimate 15, rework -15.
const R = (o: Partial<import("../src/net/finish").RubricSignals> = {}): import("../src/net/finish").RubricSignals => ({ steps: 4, verified: 4, refusals: 0, failedChecks: 0, outcome: "done", ...o });
test("rubric: proof part is 30 x verified share + 10 when done; 0.5 share with no steps", () => {
  expect(fin.rubric(R()).parts.proof).toBe(40);
  expect(fin.rubric(R({ verified: 2 })).parts.proof).toBe(25);
  expect(fin.rubric(R({ outcome: "failed" })).parts.proof).toBe(30);
  expect(fin.rubric(R({ steps: 0, verified: 0 })).parts.proof).toBe(25);
});
test("rubric: checks part loses 5 per failed check and 5 at 2 and 5 more at 5 refusals, min 0", () => {
  expect(fin.rubric(R()).parts.checks).toBe(20);
  expect(fin.rubric(R({ failedChecks: 1 })).parts.checks).toBe(15);
  expect(fin.rubric(R({ refusals: 2 })).parts.checks).toBe(15);
  expect(fin.rubric(R({ refusals: 5 })).parts.checks).toBe(10);
  expect(fin.rubric(R({ failedChecks: 9, refusals: 9 })).parts.checks).toBe(0);
});
test("rubric: outcome part for verifier PASS, FAIL, none, PASS after 1 fail; a verifier's own job is 10", () => {
  expect(fin.rubric(R({ verifyPass: true })).parts.outcome).toBe(25);
  expect(fin.rubric(R({ verifyFails: 1 })).parts.outcome).toBe(0);
  expect(fin.rubric(R()).parts.outcome).toBe(10);
  expect(fin.rubric(R({ verifyPass: true, verifyFails: 1 })).parts.outcome).toBe(15);
  expect(fin.rubric(R({ verifyPass: true, verifyFails: 4 })).parts.outcome).toBe(0);
  expect(fin.rubric(R({ verifier: true, verifyPass: true, verifyFails: 2 })).parts.outcome).toBe(10);
});
test("rubric: estimate bands on the cost ratio; no estimate is 8", () => {
  const e = (costRatio: number | null) => fin.rubric(R({ costRatio })).parts.estimate;
  expect([e(1), e(1.25), e(1.5), e(2), e(2.5), e(3), e(3.1), e(null)]).toEqual([15, 15, 10, 10, 5, 5, 0, 8]);
});
test("rubric: rework takes 15 points; points add up the parts", () => {
  const a = fin.rubric(R({ verifyPass: true, costRatio: 1 })), b = fin.rubric(R({ verifyPass: true, costRatio: 1, rework: true }));
  expect(a.points).toBe(100); expect(b.parts.rework).toBe(-15); expect(b.points).toBe(85);
  expect(b.parts).toMatchObject({ verify_pass: 1, verify_fails: 0, cost_ratio: 1 });
});
test("rubric: threshold map 90/75/60/40", () => {
  expect([95, 90, 89, 75, 74, 60, 59, 40, 39, 0].map(fin.gradeOfPoints)).toEqual([5, 5, 4, 4, 3, 3, 2, 2, 1, 1]);
});
test("rubric: no verifier PASS gives at most 4", () => {
  const best = fin.rubric(R({ costRatio: 0.5 }));
  expect(best.points).toBe(85); expect(best.grade).toBe(4);
  expect(fin.rubric(R({ verifyPass: true, costRatio: 0.5 })).grade).toBe(5);
});
test("signalNote names the hard signals", () => {
  expect(fin.signalNote({ steps: 4, verified: 4, refusals: 0, failedChecks: 0 })).toBe("auto: 4/4 steps verified, 0 refusals, 0 failed checks");
});

// Step 8b.1 (root msgs 7330, 7332): an `expected:` line keeps a failed check of the SAME step out of the grade; Refused always counts.
const FORGED = "check: forged curl proof refused: 10 pass 1 fail";
async function signalsFor(evidence: (i: number) => string[], refused: string[] = []) {
  const a = await agent(); await closeSteps(a.name, 3, evidence);
  for (const rule of refused) st.emit({ agent: a.id, type: "Refused", data: { rule, detail: `x ${rule}` }, source: "service" });
  st.flush();
  const { openJob } = await import("../src/net/jobs");
  return fin.signalsOf(a.id, openJob(st.get(a.id)!)!);
}
test("auto grade: failed check named by expected: in the same step does not lower the grade", async () => {
  const s = await signalsFor((i) => i === 1 ? ["check: bun test 9 pass 0 fail", FORGED, "expected: forged curl proof refused"] : ["check: bun test 9 pass 0 fail"]);
  expect(s).toMatchObject({ steps: 3, verified: 3, refusals: 0, failedChecks: 0, expected: 1 });
  expect(fin.rubric({ ...s, outcome: "done" }).parts.checks).toBe(20);
  expect(fin.signalNote(s)).toBe("auto: 3/3 steps verified, 0 refusals, 0 failed checks, 1 expected");
  // a too-short expected: ("fail") names nothing
  const short = await signalsFor((i) => i === 1 ? ["check: bun test 9 pass 0 fail", FORGED, "expected: fail"] : ["check: bun test 9 pass 0 fail"]);
  expect(short.failedChecks).toBe(1); expect(fin.rubric({ ...short, outcome: "done" }).parts.checks).toBe(15);
});
test("auto grade: a Refused event named in expected: still counts", async () => {
  const s = await signalsFor((i) => ["check: bun test 9 pass 0 fail", "expected: refused step-proof and refused report-first"].slice(0, i === 0 ? 2 : 1), ["step-proof", "report-first"]);
  expect(s.refusals).toBe(2); expect(s.expected ?? 0).toBe(0);
  expect(fin.rubric({ ...s, outcome: "done" }).parts.checks).toBe(15);
});
test("auto grade: expected: on another step excludes nothing", async () => {
  const s = await signalsFor((i) => i === 0 ? ["check: bun test 9 pass 0 fail", "expected: forged curl proof refused"] : i === 1 ? ["check: bun test 9 pass 0 fail", FORGED] : ["check: bun test 9 pass 0 fail"]);
  expect(s.failedChecks).toBe(1); expect(s.expected ?? 0).toBe(0);
  expect(fin.rubric({ ...s, outcome: "done" }).parts.checks).toBe(15);
});

test("review: ping only when the bucket is not empty", async () => {
  sc.useScoreDb(new Database(":memory:")); fin._resetReviewPing();
  const pings = () => toRoot().filter((m) => m.subject.startsWith("review:"));
  const t0 = Date.now(), M = 60_000, before = pings().length;
  for (const t of [0, 3, 9, 10, 25]) expect(fin.reviewTick(t0 + t * M)).toBe(false);
  expect(pings().length).toBe(before);
  const a = await agent(); await closeSteps(a.name, 3, (i) => [i ? "check: bun test 1 pass 0 fail" : "none: nothing to show"]);
  await report(a.name, "Finished the review fixture\nsecond line");
  const g = rowOf(a.id).grade;
  const T = Date.now() + 2 * M;
  expect([0, 3, 9].map((t) => fin.reviewTick(T + t * M))).toEqual([true, false, false]);
  expect(pings().length).toBe(before + 1);
  expect(fin.reviewTick(T + 10 * M)).toBe(true);
  expect(pings().length).toBe(before + 2);
  const body = pings().at(-1)!.body;
  expect(body).toContain(`${a.name} gen 1 job 1: auto ${g}/5, "Finished the review fixture"`);
  expect(body).toMatch(/, 1[12] min/); // its age at the 10-minute tick
  expect(body).not.toContain("second line");
});

test("review: confirm and root grade both empty the bucket and fire onRegrade", async () => {
  sc.useScoreDb(new Database(":memory:")); fin._resetReviewPing();
  const seen: import("../src/net/scores").Regrade[] = [];
  const off = sc.onRegrade((r) => { seen.push(r); });
  try {
    const a = await agent(); await closeSteps(a.name); await report(a.name);
    const b = await agent(); await closeSteps(b.name); await report(b.name);
    const auto = rowOf(b.id).grade;
    expect((await j(call("root", "GET", "/review"))).body.items.map((i: { agent: string }) => i.agent)).toEqual([a.name, b.name]);
    expect((await call(a.name, "GET", "/review")).status).toBe(401); // retired token; a live non-root gets 403
    const c = await j(call("root", "POST", `/agents/${a.name}/confirm`, { gen: 1, note: "looked at the diff" }));
    expect(c.status).toBe(200);
    expect(rowOf(a.id)).toMatchObject({ grade_source: "root-confirmed", provisional: 0 });
    expect(rowOf(a.id).note).toContain("looked at the diff");
    expect((await j(call("root", "POST", `/agents/${b.name}/grade`, { grade: 2, note: "missed the spec" }))).status).toBe(200);
    expect(rowOf(b.id)).toMatchObject({ grade_source: "root", provisional: 0, grade: 2 });
    expect(rowOf(b.id).note).toContain(`auto was ${auto}`); expect(rowOf(b.id).note).toContain("missed the spec");
    expect(seen.map((r) => [r.agent, r.source])).toEqual([[a.name, "root-confirmed"], [b.name, "root"]]);
    expect((await j(call("root", "GET", "/review"))).body.items).toEqual([]);
    expect((await call("root", "POST", `/agents/${a.name}/confirm`, { gen: 1 })).status).toBe(404); // nothing left to confirm
    expect(fin.reviewTick(Date.now())).toBe(false);
    const live = await agent({ standing: true });
    expect((await call(live.name, "GET", "/review")).status).toBe(403);
  } finally { off(); }
});

test("handover: the boot prompt of the next spawn gets it after the trails", async () => {
  const a = await agent(); await closeSteps(a.name); await report(a.name, "Notes for my successor");
  expect(existsSync(join(fin.recordsDir(a.name), "handover-1.md"))).toBe(true);
  const r = await j(call("root", "GET", `/agents/${a.name}/handover`));
  expect(r.status).toBe(200); expect(r.body.text).toContain("Notes for my successor");
  const other = await agent({ standing: true });
  expect((await call(other.name, "GET", `/agents/${a.name}/handover`)).status).toBe(403); // root only
  expect((await call("root", "GET", "/agents/no-such-1/handover")).status).toBe(204);
  const ti = await j(call("root", "POST", "/trail/inject", { agent: a.name, text: "continue the parser" }));
  expect(ti.status).toBe(200); expect(ti.body.text ?? "").not.toContain("Notes for my successor"); // not added twice: spawn-agent.sh fetches it on its own
  expect(Buffer.byteLength(fin.handoverFor(a.name))).toBeLessThanOrEqual(2000);
});

// G782: a verifier asks for rework with state failed. That report finishes it too; a builder stays live for its rework job.
const verifier = (o: Parameters<typeof agent>[0] = {}) => agent({ soul: "verifier@v1", ...o });
const failedReport = (name: string) => report(name, "FAIL: 1 of 3 checks. See the table.", { state: "failed" });

test("auto-finish: a verifier's failed report finishes it in the same request", async () => {
  const a = await verifier(); await closeSteps(a.name); // all steps closed, then failed: the verify brief's flow
  const r = await failedReport(a.name);
  expect(r.status).toBe(200); expect(r.body.job_closed).toBe(1);
  expect(r.body.finished).toMatchObject({ provisional: true });
  expect(rt.byName(a.name)).toBeNull();
  expect(killed).toContain(`agentnet-${a.name}`);
});

test("auto-finish: a verifier stays live on a blocked or progress report", async () => {
  const a = await verifier(); await closeSteps(a.name);
  for (const state of ["blocked", "progress"]) {
    const r = await report(a.name, `still on it: ${state}`, { state });
    expect(r.status).toBe(200); expect(r.body.finished).toBeUndefined();
    expect(rt.byName(a.name)).not.toBeNull();
  }
});

test("auto-finish: a builder stays live on a failed report and takes a new job", async () => {
  const a = await agent({ soul: "backend@v1" }); await closeSteps(a.name);
  const r = await failedReport(a.name);
  expect(r.body.job_closed).toBe(1); expect(r.body.finished).toBeUndefined();
  expect(rt.byName(a.name)).not.toBeNull();
  expect((await j(call("root", "POST", "/jobs", { agent: a.name, goal: "rework the parser" }))).status).toBe(201);
});

test("auto-finish: wall time and cost of job 2 count from its open, not from the spawn (job 1 counts from the spawn)", async () => {
  const a = await agent({ soul: "backend@v1" });
  st.emit({ agent: a.id, type: "TurnEnded", data: { usage: { input_tokens: 1000, output_tokens: 0, model: "claude-sonnet-5-5" } }, source: "hook", ts: Date.now() - 20_000 }); st.flush(); // job 1's own turn
  await closeSteps(a.name); await failedReport(a.name);
  expect((await j(call("root", "POST", "/jobs", { agent: a.name, goal: "second job", steps: ["outcome 2"] }))).status).toBe(201);
  st.emit({ agent: a.id, type: "TurnEnded", data: { usage: { input_tokens: 50, output_tokens: 5, model: "claude-sonnet-5-5" } }, source: "hook" }); st.flush();
  await closeSteps(a.name, 1); await report(a.name);
  const one = sc.jobScoreRow(a.id, 1)!, two = sc.jobScoreRow(a.id, 2)!;
  expect(two.tokens).toBe(55); // the 1000 tokens of job 1 are not in job 2
  expect(two.wall_ms).toBeLessThan(30_000); // the agent was spawned 60 s before
  expect(one.wall_ms == null || one.wall_ms >= 0).toBe(true);
});

test("auto-finish: a standing verifier stays live on a failed report", async () => {
  const a = await verifier({ standing: true }); await closeSteps(a.name);
  const r = await failedReport(a.name);
  expect(r.body.job_closed).toBe(1); expect(r.body.finished).toBeUndefined();
  expect(rt.byName(a.name)).not.toBeNull();
});

test("auto-finish: after a failed verify the ticket stays open with its fix round", async () => {
  const oa = await import("../src/net/ownerAsks"), was = process.env.AGENTNET_OWNER_ASKS;
  process.env.AGENTNET_OWNER_ASKS = "1";
  try {
    oa.ensureSchema();
    const work = (oa.rootGoal("ship the export feature") as { id: number }).id, ticket = (oa.rootGoal("the export button of that feature") as { id: number }).id;
    db().run("UPDATE owner_goals SET parent_id = ? WHERE id = ?", [work, ticket]);
    const brief = join(mkdtempSync(join(tmpdir(), "an-finish-brief-")), "brief.md"); writeFileSync(brief, `Goal: G${ticket}\n`);
    const builder = await agent({ brief, steps: 1 }), v = await verifier({ brief, steps: 1 });
    await closeSteps(builder.name, 1); await report(builder.name); // one job of the ticket is done
    await closeSteps(v.name, 1);
    const r = await failedReport(v.name);
    expect(r.body.finished).toBeDefined(); expect(rt.byName(v.name)).toBeNull();
    oa.syncGoal(ticket); // the next tick, with the verifier gone
    const g = oa.goalById(ticket)!;
    expect(["open", "doing"]).toContain(g.status);
    expect((g as unknown as { verify_fails: number }).verify_fails).toBe(1);
  } finally { if (was === undefined) delete process.env.AGENTNET_OWNER_ASKS; else process.env.AGENTNET_OWNER_ASKS = was; }
});

// G1043 design 3: the builder finishes before its verifier, so a verifier close recomputes every job row of the goal.
async function ticketWithBuilder() {
  const oa = await import("../src/net/ownerAsks"); oa.ensureSchema();
  const work = (oa.rootGoal("ship the import feature") as { id: number }).id, ticket = (oa.rootGoal("the import button of that feature") as { id: number }).id;
  db().run("UPDATE owner_goals SET parent_id = ? WHERE id = ?", [work, ticket]);
  const brief = join(mkdtempSync(join(tmpdir(), "an-finish-brief-")), "brief.md"); writeFileSync(brief, `Goal: G${ticket}\n`);
  const builder = await agent({ brief, steps: 1, soul: "backend@v1" });
  await closeSteps(builder.name, 1); await report(builder.name);
  return { brief, builder };
}
const parts = (id: string) => JSON.parse(rowOf(id).parts ?? "{}");
test("recompute: verifier FAIL then PASS gives the builder row verify_fails 1 and outcome 15", async () => {
  const was = process.env.AGENTNET_OWNER_ASKS; process.env.AGENTNET_OWNER_ASKS = "1";
  try {
    const { brief, builder } = await ticketWithBuilder();
    expect(parts(builder.id)).toMatchObject({ outcome: 10, verify_pass: 0, verify_fails: 0 });
    const v1 = await verifier({ brief, steps: 1 }); await closeSteps(v1.name, 1); await failedReport(v1.name);
    expect(parts(builder.id)).toMatchObject({ outcome: 0, verify_fails: 1, verify_pass: 0 });
    const v2 = await verifier({ brief, steps: 1 }); await closeSteps(v2.name, 1); await report(v2.name);
    const row = rowOf(builder.id);
    expect(parts(builder.id)).toMatchObject({ outcome: 15, verify_fails: 1, verify_pass: 1 });
    expect(row.points).toBe(40 + 20 + 15 + 8); expect(row.auto_grade).toBe(4); expect(row.grade).toBe(4); // still provisional: grade follows auto_grade
    expect(parts(v2.id).outcome).toBe(10); // nobody verifies the verifier
  } finally { if (was === undefined) delete process.env.AGENTNET_OWNER_ASKS; else process.env.AGENTNET_OWNER_ASKS = was; }
});
test("recompute: root's grade stays when a verifier closes later", async () => {
  const was = process.env.AGENTNET_OWNER_ASKS; process.env.AGENTNET_OWNER_ASKS = "1";
  try {
    const { brief, builder } = await ticketWithBuilder();
    expect("error" in sc.grade(builder.name, { grade: 2, note: "meh" })).toBe(false);
    const v = await verifier({ brief, steps: 1 }); await closeSteps(v.name, 1); await report(v.name);
    expect(rowOf(builder.id)).toMatchObject({ grade: 2, grade_source: "root", auto_grade: 5, points: 93 }); // 40 + 20 + 25 + 8
    expect(parts(builder.id)).toMatchObject({ outcome: 25, verify_pass: 1 });
  } finally { if (was === undefined) delete process.env.AGENTNET_OWNER_ASKS; else process.env.AGENTNET_OWNER_ASKS = was; }
});
test("recompute: root's rework grade takes 15 points off the rubric; confirm copies auto_grade into grade", async () => {
  const a = await agent({ soul: "backend@v1" }); await closeSteps(a.name); await report(a.name);
  expect(rowOf(a.id)).toMatchObject({ points: 78, auto_grade: 4 });
  expect("error" in sc.grade(a.name, { grade: 3, note: "rework: the parser" })).toBe(false);
  expect(rowOf(a.id)).toMatchObject({ grade: 3, points: 63, auto_grade: 3 });
  expect(parts(a.id).rework).toBe(-15);
  const b = await agent({ soul: "backend@v1" }); await closeSteps(b.name); await report(b.name);
  sc.scoreDb().run("UPDATE job_scores SET grade = 1 WHERE agent_id = ?", [b.id]); // a stale grade: confirm takes the machine value
  expect("error" in sc.confirmGrade(b.name, {})).toBe(false);
  expect(rowOf(b.id)).toMatchObject({ grade: 4, grade_source: "root-confirmed" });
});

test("auto grade: a checker's FAIL check lines are findings, not failed checks", async () => {
  const lines = () => ["check: bun test 9 pass 0 fail", "check: FAIL the sheet cuts a long name"];
  const v = await verifier(); await closeSteps(v.name, 3, lines);
  await failedReport(v.name);
  expect(rowOf(v.id)).toMatchObject({ grade: 3, auto_grade: 3, points: 68, note: "auto: 3/3 steps verified, 0 refusals, 0 failed checks" }); // 30 proof (failed) + 20 + 10 own outcome + 8
  const b = await agent({ soul: "backend@v1" }); await closeSteps(b.name, 3, lines);
  await report(b.name);
  expect(rowOf(b.id)).toMatchObject({ grade: 3, auto_grade: 3, points: 63, note: "auto: 3/3 steps verified, 0 refusals, 3 failed checks" }); // 40 + 5 + 10 + 8 // a builder's FAIL still counts
});
