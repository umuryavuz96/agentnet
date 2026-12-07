// Goal title and description by the light model (brief: the model writes every goal's title and description). The classify call that
// makes a goal returns both; a later owner message, a job close or root's `goal new` marks the goal due and one describe call rewrites
// them on the next tick. Root's `goal title` wins until a new owner message lands. A one-time backfill fills old goals.
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-desc-"));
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
const ctx = await import("../src/net/ownerContext");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const callJson = (who: string, path: string, b: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: JSON.stringify(b) });

const T0 = Date.parse("2026-11-18T10:00:00Z");
const msg = (id: string, text: string, ts = T0) => ({ source: "tg", msgId: id, ts, text });
let classifyReply = '{"kind":"goal","list":[],"about":null,"follow_up":null,"title":"Dark mode for settings","description":"Add a dark theme to the settings page. Done when every settings screen follows the system theme."}';
let describeReply = '{"title":"Dark mode across the app","description":"Dark theme for settings and the chat. The settings part is done. Left: the chat page."}';
const inputs: string[] = [];
const fake: typeof oa.ownerDeps.model = async (system, input) => {
  if (system.startsWith("You write the title")) { inputs.push(input); return { text: describeReply, tokens: 40 }; }
  return { text: classifyReply, tokens: 10 };
};

let n = 0; const BRIEFS = mkdtempSync(join(tmpdir(), "an-desc-briefs-")); // our own folder: other files in the run clean AGENTNET_HOME
function agentOn(goal: number) {
  const name = `ds-${++n}`, made = rt.createAgent({ name, boss: "root", job: "Settings dark theme", goal: "g", by: "test" }, T0 - 60_000);
  tok[name] = made.token;
  const bp = join(BRIEFS, `brief-${name}.md`); writeFileSync(bp, `Goal: G${goal}\n`);
  rt.startJob(made.id, { by: "root", goal: "fixture job", brief: bp, steps: ["build it"] }, T0);
  return made.id;
}

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true, director: true }).token;
});
beforeEach(() => {
  oa.ensureSchema();
  for (const t of ["owner_msgs", "owner_goals", "owner_links", "owner_items", "owner_goal_msgs"]) db().run(`DELETE FROM ${t}`);
  inputs.length = 0;
  oa.ownerDeps.model = fake; oa.ownerDeps.notify = () => {}; // set per test: other files in the same run set their own fakes
});

test("describe: the classify call that makes a goal gives its title and description; rows and context show them", async () => {
  const g = (await oa.ingest(msg("500", "settings page needs a dark mode, it hurts my eyes at night"), T0))!;
  const row = oa.goalById(g)!;
  expect(row.title).toBe("Dark mode for settings");
  expect(row.description).toContain("dark theme");
  expect(row.title_by).toBe("model");
  expect(inputs.length).toBe(0); // no second call
  expect(ctx.goalSummaries(10).goals.find((x) => x.id === g)).toMatchObject({ title: "Dark mode for settings", description: row.description });
  const c = ctx.goalContext(g)!;
  expect(c.goal).toMatchObject({ title: "Dark mode for settings", description: row.description });
  const text = ctx.contextText(c);
  expect(text).toContain("Dark mode for settings");
  expect(text).toContain(row.description!);
  expect(oa.goalsView(0).find((x) => x.id === g)).toMatchObject({ title: "Dark mode for settings", description: row.description }); // owner_goals
  expect(ctx.chainOf(g).map((m) => m.role)).toEqual(["ask"]); // the owner's words stay the chain, not the title
});

test("describe: a follow-up marks the goal due; the tick rewrites title and description from all his messages, items and jobs", async () => {
  const g = (await oa.ingest(msg("510", "settings page needs a dark mode"), T0))!;
  agentOn(g);
  classifyReply = `{"kind":"goal","list":[],"about":null,"follow_up":${g}}`;
  await oa.ingest(msg("511", "the settings dark mode should also cover the chat page", T0 + 60_000), T0 + 60_000);
  expect(oa.goalById(g)!.desc_due).toBe(1);
  await oa.describeTick(T0 + 120_000);
  const row = oa.goalById(g)!;
  expect(row.title).toBe("Dark mode across the app");
  expect(row.description).toContain("Left: the chat page");
  expect(row.desc_due).toBe(0);
  expect(inputs.length).toBe(1);
  expect(inputs[0]).toContain("settings page needs a dark mode");
  expect(inputs[0]).toContain("also cover the chat page");
  expect(inputs[0]).toContain("Settings dark theme"); // the linked job's line
  expect(inputs[0]).toContain("build it"); // its items
  expect((db().query("SELECT tokens FROM owner_msgs WHERE kind = 'describe'").get() as { tokens: number }).tokens).toBe(40);
  await oa.describeTick(T0 + 180_000);
  expect(inputs.length).toBe(1); // nothing due: no call
  classifyReply = '{"kind":"goal","list":[],"about":null,"follow_up":null,"title":"Dark mode for settings","description":"Add a dark theme to the settings page. Done when every settings screen follows the system theme."}';
});

test("describe: root's title wins on a job close; a new owner message replaces it", async () => {
  const g = (await oa.ingest(msg("520", "settings page needs a dark mode"), T0))!;
  const id = agentOn(g);
  expect((await callJson("root", `/goals/G${g}/title`, { title: "Root names it" })).status).toBe(200);
  expect(oa.goalById(g)!.title_by).toBe("root");
  st.emit({ agent: id, type: "JobClosed", data: { outcome: "done", reason: "done", msg_id: null }, source: "service", ts: T0 + 60_000 }); st.flush();
  await oa.describeTick(T0 + 120_000);
  expect(inputs.length).toBe(1); // the close refreshes the description
  expect(oa.goalById(g)).toMatchObject({ title: "Root names it", title_by: "root", description: expect.stringContaining("Left: the chat page") });
  await oa.describeTick(T0 + 180_000);
  expect(inputs.length).toBe(1); // a job closes once
  classifyReply = `{"kind":"goal","list":[],"about":null,"follow_up":${g}}`;
  await oa.ingest(msg("521", "the settings dark mode should also cover the chat page", T0 + 200_000), T0 + 200_000);
  await oa.describeTick(T0 + 240_000);
  expect(oa.goalById(g)).toMatchObject({ title: "Dark mode across the app", title_by: "model" });
  classifyReply = '{"kind":"goal","list":[],"about":null,"follow_up":null,"title":"Dark mode for settings","description":"Add a dark theme to the settings page. Done when every settings screen follows the system theme."}';
});

test("describe: a done or dropped goal keeps its description byte for byte when a job closes on it", async () => {
  for (const status of ["done", "dropped"]) {
    const g = (await oa.ingest(msg(`530-${status}`, `settings page needs a dark mode (${status})`), T0))!;
    const id = agentOn(g);
    db().run("UPDATE owner_goals SET status = ?, desc_due = 1 WHERE id = ?", [status, g]);
    const was = oa.goalById(g)!;
    st.emit({ agent: id, type: "JobClosed", data: { outcome: "done", reason: "done", msg_id: null }, source: "service", ts: T0 + 60_000 }); st.flush();
    await oa.describeTick(T0 + 120_000);
    await oa.describeGoal(g, T0 + 130_000);
    expect(oa.goalById(g)).toMatchObject({ title: was.title!, description: was.description! });
    expect(inputs.length).toBe(0); // no model call, no tokens
  }
});

test("describe: a goal that closes while the model answers keeps its description", async () => {
  const g = (await oa.ingest(msg("540", "settings page needs a dark mode"), T0))!;
  const was = oa.goalById(g)!.description;
  oa.ownerDeps.model = async (system, input) => { db().run("UPDATE owner_goals SET status = 'done' WHERE id = ?", [g]); return fake(system, input); };
  await oa.describeGoal(g, T0 + 60_000);
  expect(oa.goalById(g)!.description).toBe(was!);
});

test("describe: root's `goal new` gets a title and description on the next tick", async () => {
  const T = T0 + 3 * 86_400_000;
  const g = oa.rootGoal("internal: move the trail index to the new folder", T);
  if ("error" in g) throw new Error(g.error);
  expect(oa.goalById(g.id)!.desc_due).toBe(1);
  await oa.describeTick(T + 60_000);
  expect(oa.goalById(g.id)).toMatchObject({ title: "Dark mode across the app", desc_due: 0 });
});

test("backfill: a dry run lists the goals with no description (dropped ones never); apply fills them; its tokens stay out of today's tokens", async () => {
  const mk = (text: string, status = "open") => Number(db().run("INSERT INTO owner_goals (source, msg_id, text, status, created_at, updated_at) VALUES ('tg', ?, ?, ?, ?, ?)", [`b${text}`, text, status, T0, T0]).lastInsertRowid);
  const a = mk("old goal one"), b = mk("old goal two", "done"); mk("dropped goal", "dropped");
  const dry = await oa.describeBackfill(false, T0);
  expect(dry).toMatchObject({ apply: false, goals: [a, b], calls: 0, tokens: 0 });
  expect(inputs.length).toBe(0);
  const before = oa.tokensToday(T0);
  const run = await oa.describeBackfill(true, T0 + 3_600_000);
  expect(run).toMatchObject({ apply: true, goals: [a, b], calls: 2, tokens: 80, failed: [] });
  expect(oa.goalById(a)).toMatchObject({ title: "Dark mode across the app", title_by: "model", updated_at: T0 }); // the row keeps its last change
  expect(oa.tokensToday(T0)).toBe(before);
  expect((await oa.describeBackfill(false, T0)).goals).toEqual([]);
});
