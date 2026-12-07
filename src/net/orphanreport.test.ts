import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-orphan-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const st = await import("./store");
const rt = await import("./routes");
const tr = await import("./teamRoutes");
const tm = await import("./teams");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); tr.agentnetTeamPanelRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const j = async (r: Response) => ({ status: r.status, body: await r.json().catch(() => null) });
const mk = (name: string, boss: string | null, kind: "agent" | "member" = "member") => { tok[name] = rt.createAgent({ name, boss: boss ?? undefined, job: "t", by: "test", kind }).token; };
const bossOf = (name: string) => rt.byName(name)!.boss;
const foldBoss = (name: string) => st.get(rt.byName(name)!.id)!.boss;
/** What a despawn does to the row: the same call as finish.ts and the despawn route, with no process to kill. */
const despawn = (name: string) => { rt.retireAgent(rt.byName(name)!, "despawn", Date.now(), () => {}); st.flush(); };
const inbox = async (who: string) => (await j(await call(who, "POST", "/inbox", { peek: true }))).body.messages as { from: string; kind: string; subject: string; body: string }[];

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset();
  mk("root", null, "agent");
});

describe("a boss that finishes hands its live reports up", () => {
  test("the reports of a top-level lead move to root; each gets one info message naming the new boss", async () => {
    mk("or-lead", "root"); mk("or-m1", "or-lead"); mk("or-m2", "or-lead"); mk("or-sub", "or-m1");
    tm.createTeam({ id: "or-team", name: "or-team", goal: "orphan", lead: "or-lead", members: ["or-lead", "or-m1", "or-m2"] });
    despawn("or-lead");
    expect(bossOf("or-m1")).toBe("root"); expect(bossOf("or-m2")).toBe("root");
    expect(foldBoss("or-m1")).toBe("root"); expect(foldBoss("or-m2")).toBe("root"); // the Cards page reads the fold
    expect(bossOf("or-sub")).toBe("or-m1"); // not a report of the lead: unchanged
    const told = (await inbox("or-m1")).filter((m) => m.kind === "info" && m.body.includes("or-lead"));
    expect(told).toHaveLength(1); expect(told[0]!.body).toContain("root");
  });

  test("a lead with its own boss hands the reports to that boss, not to root", async () => {
    mk("or-top", "root"); mk("or-lead2", "or-top"); mk("or-m3", "or-lead2");
    despawn("or-lead2");
    expect(bossOf("or-m3")).toBe("or-top"); expect(foldBoss("or-m3")).toBe("or-top");
    expect((await inbox("or-m3")).some((m) => m.kind === "info" && m.body.includes("or-top"))).toBe(true);
  });

  test("a boss chain with a gone link: the reports go to the first live boss up", async () => {
    mk("or-l1", "root"); mk("or-l2", "or-l1"); mk("or-m4", "or-l2");
    rt.retireAgent(rt.byName("or-l1")!, "replaced", Date.now(), () => {}); // gone without the despawn hook: or-l2 still names it
    despawn("or-l2");
    expect(bossOf("or-m4")).toBe("root");
  });
});

describe("a done report to a gone boss goes to the next boss up", () => {
  const job = (name: string) => rt.startJob(rt.byName(name)!.id, { by: "root", goal: "do the thing", steps: ["only step"] });
  test("old data: the report names a gone boss; the done report is accepted and routed to root", async () => {
    mk("or-l3", "root"); mk("or-m5", "or-l3");
    job("or-m5"); st.flush();
    despawn("or-l3");
    db().run("UPDATE agents SET boss = 'or-l3' WHERE name = 'or-m5'"); // data from before the hand-up: the row still names the gone lead
    expect((await j(await call("or-m5", "POST", "/steps/done", { evidence: ["none: checked"] }))).status).toBe(200);
    const r = await j(await call("or-m5", "POST", "/report", { summary: "all done", state: "done" }));
    expect(r.status).toBe(200); expect(r.body.to).toBe("root"); expect(r.body.job_closed).toBeGreaterThan(0);
    expect((db().query("SELECT body FROM messages WHERE id = ?").get(r.body.msg_id) as { body: string }).body).toContain("all done");
  });

  test("after the hand-up the report path needs no fallback: a progress report lands with the new boss", async () => {
    mk("or-l4", "or-top"); mk("or-m6", "or-l4");
    despawn("or-l4");
    const r = await j(await call("or-m6", "POST", "/report", { summary: "halfway", state: "progress" }));
    expect(r.status).toBe(200); expect(r.body.to).toBe("or-top");
  });

  test("a report with no live boss up the chain still reaches the director", async () => {
    mk("or-l5", "or-ghost"); mk("or-m7", "or-l5"); // or-ghost never existed
    despawn("or-l5");
    const r = await j(await call("or-m7", "POST", "/report", { summary: "ping", state: "progress" }));
    expect(r.status).toBe(200); expect(r.body.to).toBe("root");
  });
});

describe("the team closes with its last member", () => {
  test("the lead leaves: the team stays active while a member lives, and its lead gate lifts", async () => {
    mk("tq-lead", "root"); mk("tq-m1", "tq-lead"); mk("tq-m2", "tq-lead");
    tm.createTeam({ id: "tq-team", name: "tq-team", goal: "last member", lead: "tq-lead", members: ["tq-lead", "tq-m1", "tq-m2"] });
    despawn("tq-lead");
    expect(tm.getTeam("tq-team")).toMatchObject({ state: "active", members: ["tq-m1", "tq-m2"] });
    despawn("tq-m1");
    expect(tm.getTeam("tq-team")).toMatchObject({ state: "active", members: ["tq-m2"] });
  });
  test("the last member goes: the team is archived", async () => {
    despawn("tq-m2");
    expect(tm.getTeam("tq-team")).toMatchObject({ state: "archived", members: [] });
  });
  test("a later change of the team does not give the members back to the gone lead", async () => {
    mk("tq2-lead", "root"); mk("tq2-m1", "tq2-lead"); mk("tq2-m2", "root");
    tm.createTeam({ id: "tq2-team", name: "tq2-team", goal: "no relapse", lead: "tq2-lead", members: ["tq2-lead", "tq2-m1"] });
    despawn("tq2-lead");
    tm.addMember("tq2-team", "tq2-m2"); rt.syncBosses("tq2-team"); st.flush();
    expect(bossOf("tq2-m1")).toBe("root"); expect(bossOf("tq2-m2")).toBe("root");
  });
});
