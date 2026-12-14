// The events the desktop app notifies (src/net/notices.ts): one item per event, from rows the server already holds.
import { beforeAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-notices-"));
const { db } = await import("../src/core/db");
await import("../src/net/routes"); // routes first: it and ownerAsks import each other
const { ensureSchema } = await import("../src/net/ownerAsks");
const works = await import("../src/net/works/store");
const { addPermit, permitsReset } = await import("../src/net/permits");
const { notices, verdictsOf } = await import("../src/net/notices");

const NOW = 1_800_000_000_000;
const none = { usage: [], lines: { five_hour: 90, seven_day: 95 }, latest: null, snapshots: [] };
const of = (kind: string, deps: Partial<Parameters<typeof notices>[1]> = {}) => notices(NOW, { ...none, ...deps }).filter((n) => n.kind === kind);
const goal = (id: number, status: string, source = "chat", extra: { done_at?: number; parent_id?: number } = {}) =>
  db().run("INSERT INTO owner_goals (id, source, msg_id, text, title, status, created_at, updated_at, done_at, parent_id) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?)", [id, source, `m${id}`, `ask ${id}`, `goal ${id}`, status, extra.done_at ?? null, extra.parent_id ?? null]);

// AGENTNET_HOME is shared with the files that ran before this one (??=): start from no goals, so the fixed ids below never collide
beforeAll(() => { ensureSchema(); works.ensureSchema(); db().run("DELETE FROM owner_links"); db().run("DELETE FROM owner_goals"); });

test("a waiting permission prompt, with only the yes and no it can take", () => {
  permitsReset();
  const p = addPermit("builder", { tool: "Bash", input: { command: "rm -r build" } });
  expect(of("permit")).toEqual([{ kind: "permit", id: p.id, title: "builder needs permission", body: "Bash: rm -r build", agent: "builder", options: ["yes", "no"] }]);
  permitsReset();
  expect(of("permit")).toEqual([]);
});

test("a work that waits for the owner's decision", () => {
  const add = (title: string, status: string) => Number(db().run("INSERT INTO works (title, status, status_at, created_at, updated_at, agent) VALUES (?, ?, 7, 1, 1, 'writer')", [title, status]).lastInsertRowid);
  const id = add("Reply to the mail", "waiting");
  add("Still open", "open");
  expect(of("work")).toEqual([{ kind: "work", id: `${id}@7`, title: "Ready for your decision", body: "Reply to the mail", page: `#/works?work=${id}` }]);
});

test("an owner goal that closed; not root's own, a ticket or an old one", () => {
  goal(11, "done", "chat", { done_at: NOW - 1000 });
  goal(12, "done", "root", { done_at: NOW - 1000 });
  goal(13, "done", "chat", { done_at: NOW - 1000, parent_id: 11 });
  goal(14, "done", "chat", { done_at: NOW - 30 * 86_400_000 });
  expect(of("goal")).toEqual([{ kind: "goal", id: `11@${NOW - 1000}`, title: "G11 is done", body: "goal 11", page: "#/works?work=G11" }]);
});

test("a stuck goal names the last agent on it", () => {
  goal(21, "stuck", "root");
  db().run("INSERT INTO owner_links (goal_id, agent_id, agent, job_id, how, at) VALUES (21, 'a#1', 'builder', 1, 'cited', 1)");
  expect(of("stuck")).toEqual([{ kind: "stuck", id: "21", title: "builder is stuck", body: "G21: goal 21", agent: "builder" }]);
});

test("a verifier's closed job is PASS or FAIL; another agent's job is not a verdict", () => {
  const job = (id: number, outcome: string | null) => ({ id, goal: `check ${id}`, openedAt: 5, closedAt: outcome ? NOW - 10 : null, outcome });
  const snapshots = [{ name: "checker", soul: "verifier@v3", jobs: [job(1, "done"), job(2, "failed"), job(3, "blocked"), job(4, null)] }, { name: "builder", soul: "backend@v6", jobs: [job(1, "done")] }];
  expect(verdictsOf(snapshots as never, NOW).map((v) => [v.id, v.title])).toEqual([["checker:1@5", "checker: PASS"], ["checker:2@5", "checker: FAIL"]]);
});

test("the newest release the update check found", () => {
  expect(of("release", { latest: "9.9.9" })).toEqual([{ kind: "release", id: "9.9.9", title: "agentnet 9.9.9 is published", body: "Open Settings to read the release notes.", page: "#/settings" }]);
  expect(of("release")).toEqual([]);
});

test("a usage window at or over its stop line", () => {
  const usage = [{ key: "five_hour", pct: 89, resetsAt: 7200 }, { key: "seven_day", pct: 95, resetsAt: 7200 }] as never;
  expect(of("usage", { usage })).toEqual([{ kind: "usage", id: "seven_day@2", title: "Weekly usage reached the stop line", body: "95% used. The stop line is 95%.", page: "#/usage" }]);
});

test("the snapshot carries notices for the owner's page, never for an agent's token", async () => {
  const { Hono } = await import("hono");
  const { agentnetStreamRoutes } = await import("../src/net/stream");
  const as = async (auth: string) => {
    const api = new Hono<{ Variables: { auth: string } }>();
    api.use("*", async (c, next) => { c.set("auth", auth); await next(); });
    agentnetStreamRoutes(api as never);
    return (await api.request("/agentnet/snapshot")).json() as Promise<{ notices?: unknown[] }>;
  };
  expect((await as("panel")).notices).toBeArray();
  expect((await as("agent")).notices).toBeUndefined();
});

test("the 'is done' notice fires for a goal under a project, not for the project or a ticket of an epic", () => {
  db().run("INSERT INTO owner_goals (id, source, msg_id, text, title, status, created_at, updated_at, done_at, kind) VALUES (990, 'chat', 'm990', 'ask', 'a project', 'done', 1, 1, ?, 'project')", [NOW - 1000]);
  goal(991, "done", "chat", { done_at: NOW - 1000, parent_id: 990 }); // an epic under the project
  goal(992, "done", "chat", { done_at: NOW - 1000, parent_id: 991 }); // a ticket of that epic
  const ids = of("goal").map((n) => n.title).filter((t) => /G99\d/.test(t));
  expect(ids).toEqual(["G991 is done"]);
});
