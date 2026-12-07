import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-jobs-"));
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../../core/db");
const { useTrailDb, writeNote } = await import("../trails");
const routes = await import("../routes");
const store = await import("../store");
const { jobsOf } = await import("../jobs");
const { createWork } = await import("./store");
await import("./drafts");
const { setStatus } = await import("./status");
const { citedWork, jobsOfWork, joinJob, workStatus } = await import("./workJobs");

const agent = (name: string, boss = "root") => routes.createAgent({ name, job: "Builder", boss, goal: "ship the parser well", by: "root" });
const jobOf = (id: string) => jobsOf(store.get(id)!).at(-1)!;

beforeEach(() => { useDatabase(new Database(":memory:")); useTrailDb(new Database(":memory:")); store._reset(); routes.createAgent({ name: "root", job: "Director", by: "test" }); });

describe("work jobs", () => {
  test("cited and inherited", () => {
    const w = createWork("Benchmark", null);
    const lead = agent("bench-lead");
    routes.startJob(lead.id, { by: "root", goal: "run the benchmark", steps: ["plan"], work: w.id });
    const harness = agent("bench-harness", "bench-lead");
    routes.startJob(harness.id, { by: "bench-lead", goal: "build the harness", steps: ["build"] });
    const other = agent("web-dev-1");
    routes.startJob(other.id, { by: "root", goal: "something else", steps: ["x"] });
    store.flush();
    expect(jobsOfWork(w.id).map((j) => [j.agent, j.how])).toEqual([["bench-lead", "cited"], ["bench-harness", "inherited"]]);
  });
  test("a brief line Work: W<id> cites; a done or unknown work is not cited", () => {
    const w = createWork("Benchmark", null), d = createWork("Old", null);
    setStatus(d.id, "done", "owner");
    expect(citedWork("Title\nWork: W" + w.id + "\n", null)).toBe(w.id);
    expect(citedWork("", String(w.id))).toBe(w.id);
    expect(citedWork("Work: W" + d.id, null)).toBeNull();
    expect(citedWork("Work: W999", null)).toBeNull();
    expect(citedWork("a benchmark brief that names no work", null)).toBeNull();
  });
  test("a brief line Work: G<n> cites the open tracked work bound to goal G<n>", () => {
    const w = createWork("Benchmark", null), d = createWork("Old", null);
    db().run("UPDATE works SET goal_id = 633 WHERE id = ?", [w.id]);
    db().run("UPDATE works SET goal_id = 634 WHERE id = ?", [d.id]);
    setStatus(d.id, "done", "owner");
    expect(citedWork("Title\nWork: G633\n", null)).toBe(w.id);
    expect(citedWork("Work: G634", null)).toBeNull();
    expect(citedWork("Work: G999", null)).toBeNull();
  });
  test("a job whose brief says Work: G633 joins the agent to that goal's work", async () => {
    const w = createWork("Benchmark", null);
    db().run("UPDATE works SET goal_id = 633 WHERE id = ?", [w.id]);
    const a = agent("bench-g633");
    const brief = join(mkdtempSync(join(tmpdir(), "an-brief-")), "brief.md");
    writeFileSync(brief, "Title\nWork: G633\n");
    routes.startJob(a.id, { by: "root", goal: "run", steps: ["plan"], brief });
    store.flush();
    expect(jobsOfWork(w.id).map((j) => [j.agent, j.how])).toEqual([["bench-g633", "cited"]]);
  });
  test("status: now per agent, next per job, steps done of total, decision notes with their step chip", () => {
    const w = createWork("Benchmark", null);
    const lead = agent("bench-lead");
    routes.startJob(lead.id, { by: "root", goal: "run", steps: ["plan the runs", "score the runs"], work: w.id });
    const sc = agent("bench-scorer", "bench-lead");
    routes.startJob(sc.id, { by: "bench-lead", goal: "score", steps: ["write rules"] });
    store.flush();
    const j = jobOf(lead.id);
    writeNote({ agent: "bench-lead", task: "plan the runs", repo: null, agentId: lead.id, job: j.id }, { decisions: [{ chosen: "one trial run first", why: "cheap check" }] });
    const s = workStatus(w.id, 1_000_000_000_000);
    expect(s.now.map((x) => [x.agent, x.text])).toEqual([["bench-lead", "plan the runs"], ["bench-scorer", "write rules"]]);
    expect(s.next.map((x) => [x.agent, x.text])).toEqual([["bench-lead", "score the runs"]]);
    expect([s.header.stepsDone, s.header.stepsTotal]).toEqual([0, 3]);
    expect(s.team.map((t) => t.agent)).toEqual(["bench-lead", "bench-scorer"]);
    expect(s.decisions.map((d) => [d.text, d.ref.label])).toEqual([["chose one trial run first because cheap check", `bench-lead · ${j.id}.1`]]);
  });
  test("a job joins a work once", () => {
    const w = createWork("Benchmark", null), lead = agent("bench-lead");
    routes.startJob(lead.id, { by: "root", goal: "run", steps: ["plan"] }); store.flush();
    const j = jobOf(lead.id);
    expect(joinJob(w.id, lead.id, "bench-lead", j.id, "cited")).toBe(true);
    expect(joinJob(w.id, lead.id, "bench-lead", j.id, "tracker")).toBe(false);
    expect(jobsOfWork(w.id).length).toBe(1);
  });
});
