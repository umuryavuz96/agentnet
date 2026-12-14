// Goal handover (docs/plans/goal-handover-and-sidekick-split-2026-12-08.md Part A, section 6): the spawner sets the child's goal, one open
// job holds one goal, "lead" is one fact (teams.lead), and a lead switches between the goals it holds. The steps run in order.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-hand-"));
const prevAsks = process.env.AGENTNET_OWNER_ASKS, prevCfg = process.env.AGENTNET_HIERARCHY_FILE;
process.env.AGENTNET_OWNER_ASKS = "1";
const cfgFile = join(mkdtempSync(join(tmpdir(), "an-hand-cfg-")), "hierarchy.json");
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
type AgentRow = import("../src/net/routes").AgentRow;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const tm = await import("../src/net/teams");
const { jobsOf, openJob } = await import("../src/net/jobs");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const post = async (who: string, path: string, body: unknown = {}) => {
  const r = await app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, any> };
};
const poll = async (who: string) => (await app.request("/api/v1/agentnet/poll?wait=0", { headers: { authorization: `Bearer ${tok[who]}` } })).json() as Promise<Record<string, any>>;
const product = mkdtempSync(join(tmpdir(), "an-hand-repo-"));
const row = (name: string) => db().query("SELECT * FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as AgentRow | null;
const goal = (text: string) => (oa.rootGoal(text) as { id: number }).id;
const parentOf = (g: number) => (db().query("SELECT parent_id FROM owner_goals WHERE id = ?").get(g) as { parent_id: number | null }).parent_id;
const goalsOfJob = (name: string, job: number) => (db().query("SELECT goal_id FROM owner_links WHERE agent_id = ? AND job_id = ?").all(row(name)!.id, job) as { goal_id: number }[]).map((r) => r.goal_id);
const snap = (name: string) => st.get(row(name)!.id)!;
const activeGoals = (name: string) => goalsOfJob(name, openJob(snap(name))!.id);
const hello = (name: string) => app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${tok[name]}` } });
/** Spawn through the real route with the caller's own token; the new agent says hello. */
async function spawn(by: string, name: string, more: Record<string, unknown> = {}) {
  const r = await post(by, "/spawn", { name, role: "backend", job: `build the ${name} part`, goal: `the ${name} check passes`, project: product, ...more });
  if (r.status === 201) { tok[name] = readFileSync(r.json.token_file, "utf8"); await hello(name); }
  return r;
}

let g1 = 0, g2 = 0, g9 = 0;
beforeAll(async () => {
  writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(readFileSync(join(import.meta.dir, "..", "config", "hierarchy.example.json"), "utf8")), leads: { max_parallel: 9, max_agents: 50, min_free_gb: 0, fix_rounds: 2 } }));
  process.env.AGENTNET_HIERARCHY_FILE = cfgFile;
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  oa._resetSchema(); oa.ensureSchema();
  const root = rt.createAgent({ name: "root", director: true, by: "root" }); tok.root = root.token; await hello("root");
  g1 = goal("epic: the whole app");
});
afterAll(() => {
  if (prevCfg) process.env.AGENTNET_HIERARCHY_FILE = prevCfg; else delete process.env.AGENTNET_HIERARCHY_FILE;
  if (prevAsks) process.env.AGENTNET_OWNER_ASKS = prevAsks; else delete process.env.AGENTNET_OWNER_ASKS;
});

describe("goals flow down the hierarchy", () => {
  test("1. root spawns lead ios on the epic", async () => {
    const r = await spawn("root", "ios", { lead: true, lead_type: "product-lead", goal_id: `G${g1}`, standing: true });
    expect(r.status).toBe(201);
    expect(row("ios")!.lead).toBe(1);
    expect(activeGoals("ios")).toEqual([g1]);
  });

  test("2. ios spawns sub-team lead s1 on a ticket", async () => {
    const split = await post("ios", `/goals/${g1}/split`, { tickets: [{ title: "the backend of the app", check: "bun test passes" }] });
    expect(split.status).toBe(200);
    g2 = Number(split.json.tickets[0].id.slice(1));
    const r = await spawn("ios", "s1", { lead: true, lead_type: "backend-lead", goal_id: `G${g2}` });
    expect(r.json.detail).toBeUndefined();
    expect(row("s1")!.lead).toBe(1);
    expect(activeGoals("s1")).toEqual([g2]);
  });

  test("3. ios spawns a member with no goal_id: a new child of the epic, and only it", async () => {
    const r = await spawn("ios", "backend-1");
    expect(r.json.detail).toBeUndefined();
    const [g, ...rest] = activeGoals("backend-1");
    expect(rest).toEqual([]);
    expect(g).not.toBe(g1); expect(g).not.toBe(g2);
    expect(parentOf(g!)).toBe(g1);
    expect(oa.goalById(g!)!.title).toBe("build the backend-1 part");
    expect(oa.goalById(g!)!.text).toContain("the backend-1 check passes");
    expect(r.json.goal_ids).toEqual([g!]);
  });

  test("4. s1 spawns a member with no goal_id: a child of the ticket", async () => {
    const r = await spawn("s1", "backend-2");
    expect(r.json.detail).toBeUndefined();
    expect(activeGoals("backend-2").map(parentOf)).toEqual([g2]);
  });

  test("5. no call of steps 2 to 4 used the root token", () => {
    for (const n of ["s1", "backend-1"]) expect((db().query("SELECT spawned_by FROM agents WHERE name = ?").get(n) as { spawned_by: string }).spawned_by).toBe("ios");
    expect((db().query("SELECT spawned_by FROM agents WHERE name = 'backend-2'").get() as { spawned_by: string }).spawned_by).toBe("s1");
  });

  test("a member's message to its lead names the member's goal", async () => {
    const [g] = activeGoals("backend-1");
    const r = await post("backend-1", "/send", { to: "ios", body: "a question about my part", kind: "question" });
    const m = db().query("SELECT body FROM messages WHERE id = ?").get(r.json.msg_id) as { body: string };
    expect(m.body).toEndWith(`Goal: G${g} (under G${g1})`);
  });

  test("refusals name the rule, the fact and the next action", async () => {
    const member = await spawn("backend-1", "x1");
    expect(member.status).toBe(403);
    expect(member.json.rule).toBe("not-lead");
    expect(member.json.detail).toStartWith("agentnet: spawn refused (not-lead): ");
    expect(member.json.detail).toContain(". Do: ");
    const stray = await spawn("ios", "x2", { goal_id: `G${goal("some other work")}` });
    expect(stray.status).toBe(403);
    expect(stray.json.rule).toBe("goal-not-held");
    const sub = await spawn("s1", "x3", { goal_id: `G${g1}` });
    expect(sub.json.rule).toBe("goal-not-held");
  });

  test("a brief with 2 goals is refused for a non-lead", async () => {
    const brief = join(product, "two.md"); writeFileSync(brief, `Goal: G${g1}\nGoal: G${g2}\n`);
    const r = await spawn("root", "x4", { brief, goal_id: undefined, project: undefined });
    expect(r.json.rule).toBe("one-goal");
  });

  test("6. root may not spawn under a led goal, nor give a lead a ticket", async () => {
    const plain = await spawn("root", "x5", { goal_id: `G${g2}` });
    expect(plain.status).toBe(422);
    expect(plain.json.rule).toBe("goal-has-lead");
    expect(plain.json.detail).toContain("ios");
    const lead = await spawn("root", "x6", { lead: true, lead_type: "product-lead", goal_id: `G${g2}` });
    expect(lead.status).toBe(422);
    expect(lead.json.rule).toBe("lead-goal-narrow");
    const part = goal("a ticket of an epic with no lead"); db().run("UPDATE owner_goals SET parent_id = ? WHERE id = ?", [goal("an epic with no lead"), part]);
    const assign = await post("root", `/goals/${part}/assign`, { lead: "ios" });
    expect(assign.json.rule).toBe("lead-goal-narrow");
    expect(row("x5")).toBeNull(); expect(row("x6")).toBeNull();
  });

  test("a member holds one goal: a second job on a busy member is refused", async () => {
    const r = await post("ios", "/jobs", { agent: "backend-1", goal: "one more thing is done" });
    expect(r.status).toBe(409);
    expect(r.json.rule).toBe("one-goal");
    const brief = join(product, "new-brief.md"); writeFileSync(brief, `Goal: G${goal("a goal it does not hold")}\n## Steps\n1. Other work\n`);
    expect((await post("ios", "/jobs", { agent: "backend-1", goal: "another goal's work", brief })).json.rule).toBe("one-goal");
  });
  test("a new brief on a busy member keeps its goal and replaces its open steps", async () => {
    const held = activeGoals("backend-1"), brief = join(product, "re-brief.md"); writeFileSync(brief, "# Part\n\n## Steps\n1. The new step\n");
    const r = await post("ios", "/jobs", { agent: "backend-1", goal: "the part is done another way", brief });
    expect(r.status).toBe(201); expect(r.json.replaced).toBeGreaterThanOrEqual(0); expect(activeGoals("backend-1")).toEqual(held);
  });

  test("7. a plain agent that becomes teams.lead gets lead: true on its next poll, and may spawn", async () => {
    const g5 = goal("a work of a plain agent");
    expect((await spawn("root", "p1", { goal_id: `G${g5}`, project: undefined })).status).toBe(201);
    expect((await spawn("root", "p0", { goal_id: `G${goal("a holder work")}`, project: undefined })).status).toBe(201);
    tm.createTeam({ name: "crew", lead: "p0", members: ["p1"] });
    expect((await poll("p1")).lead).toBeUndefined();
    expect((await spawn("p1", "x7")).json.rule).toBe("not-lead");
    expect((await post("root", "/teams/crew", { lead: "p1" })).status).toBe(200);
    const polled = await poll("p1");
    expect(polled.lead).toBe(true);
    expect(polled.messages.map((m: { body: string }) => m.body).join("\n")).toContain("You lead team crew. You now have spawn, grade, ticket_split, goal_switch.");
    expect(row("p0")!.lead).toBe(0);
    const r = await spawn("p1", "backend-5");
    expect(r.json.detail).toBeUndefined();
    expect(activeGoals("backend-5").map(parentOf)).toEqual([g5]);
  });

  test("8. a second work on a busy lead is a paused job; the lead switches, and its report closes the active one only", async () => {
    g9 = goal("a second epic");
    const first = openJob(snap("ios"))!.id;
    const a = await post("root", `/goals/${g9}/assign`, { lead: "ios" });
    expect(a.status).toBe(201);
    const second = a.json.job as number;
    expect(second).not.toBe(first);
    expect(goalsOfJob("ios", second)).toEqual([g9]);
    expect(openJob(snap("ios"))!.id).toBe(first); // paused: the active job stays
    expect(rt.agentRow(snap("ios")).held.map((h: { goal: number }) => h.goal).sort()).toEqual([g1, g9].sort());
    expect(rt.agentRow(snap("ios")).held[0]!.goal).toBe(g1); // the active one first

    const no = await post("ios", `/goals/${g2 + 999}/focus`);
    expect(no.json.rule).toBe("goal-not-held");
    const sw = await post("ios", `/goals/${g9}/focus`);
    expect(sw.status).toBe(200);
    expect(sw.json.plan).toContain(`Plan of job ${second}`);
    expect(openJob(snap("ios"))!.id).toBe(second);

    // a ticket of a held work makes no job: the lead gets a message
    const split = await post("ios", `/goals/${g9}/split`, { tickets: [{ title: "a part of the second epic", check: "it works" }] });
    const t = Number(split.json.tickets[0].id.slice(1));
    const jobs = jobsOf(snap("ios")).length;
    const msg = await post("root", "/jobs", { agent: "ios", goal: "do that ticket too", goal_id: `G${t}` });
    expect(msg.status).toBe(200);
    expect(jobsOf(snap("ios")).length).toBe(jobs);

    expect((await post("ios", "/plan", { steps: ["finish the second epic"] })).status).toBe(200);
    expect((await post("ios", "/steps/done", { evidence: ["check: bun test 1 pass 0 fail"] })).status).toBe(200);
    const rep = await post("ios", "/report", { body: "the second epic is done", state: "done" });
    expect(rep.json.job_closed).toBe(second);
    expect(openJob(snap("ios"))!.id).toBe(first);
    expect(activeGoals("ios")).toEqual([g1]);
    expect(row("ios")).not.toBeNull(); // not finished
  });

  test("a paused job keeps its goal when root switches the lead to it", async () => {
    const g10 = goal("a third epic");
    const a = await post("root", `/goals/${g10}/assign`, { lead: "ios" });
    const sw = await post("root", `/goals/${g10}/focus`, { agent: "ios" });
    expect(sw.status).toBe(200);
    expect(openJob(snap("ios"))!.id).toBe(a.json.job);
  });

  test("goal parent repairs a flat goal and refuses a cycle", async () => {
    const flat = goal("a goal that was made flat");
    expect((await post("root", `/goals/${flat}/parent`, { parent: g1 })).status).toBe(200);
    expect(parentOf(flat)).toBe(g1);
    expect((await post("root", `/goals/${g1}/parent`, { parent: flat })).status).toBe(422);
    expect((await post("backend-1", `/goals/${flat}/parent`, { parent: g1 })).status).toBe(403);
  });

  test("9. boot migration: teams.lead with agents.lead = 0 gets the flag, and spawn works", async () => {
    db().run("UPDATE agents SET lead = 0 WHERE id = ?", [row("ios")!.id]);
    expect((await spawn("ios", "x8")).json.rule).toBe("not-lead");
    tm.migrateLeads();
    expect(row("ios")!.lead).toBe(1);
    expect((await spawn("ios", "backend-6")).status).toBe(201);
    tm.migrateLeads(); // safe to run again
    expect(row("ios")!.lead).toBe(1);
  });
});
