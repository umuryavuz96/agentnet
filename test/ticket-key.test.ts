// AGENT-1160 (flows.md F8): ticket_split takes an outside tracker key and url per ticket. The key binds to the ticket's tracked work
// through work_anchors, the same way work_draft op track {key} binds it, so the key lives in one place and the child row shows its chip.
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-ticketkey-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { db, useDatabase } = await import("../src/core/db");
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const dr = await import("../src/net/works/drafts");
const ws = await import("../src/net/works/store");
const wr = await import("../src/net/works/routes");
const { Hono } = await import("hono");
type Env = import("../src/core/http").Env;
const app = new Hono<Env>(); const api = new Hono<Env>(); wr.worksRoutes(api); app.route("/api/v1", api);
const call = (path: string, method: string, body: unknown, token?: string) =>
  app.request(`/api/v1${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

oa.ownerDeps.notify = () => {};
const T0 = Date.parse("2026-12-13T10:00:00Z");
let n = 0;
const epic = () => (oa.rootGoal(`an epic with outside tickets ${++n}`, T0) as { id: number }).id;
const split = (goal: number, tickets: unknown[]) => oa.ticketSplit(goal, tickets, "lead-x", T0);
const ok = (r: ReturnType<typeof split>) => { if ("error" in r) throw new Error(r.error); return r; };
const anchors = (key: string) => db().query("SELECT work_id, source, kind, ref_json FROM work_anchors WHERE key = ?").all(key) as { work_id: number; source: string; kind: string; ref_json: string }[];
const chipOf = (goal: number) => { const w = ws.listWorks().find((x) => x.goalId === goal); return w ? ws.workView(w, []).chip.label : null; };
const workGoal = (id: number) => (db().query("SELECT goal_id FROM works WHERE id = ?").get(id) as { goal_id: number | null }).goal_id;

beforeAll(() => { useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:")); });
beforeEach(() => { oa.ensureSchema(); ws.ensureSchema(); });

describe("ticket_split with a tracker key", () => {
  test("a key binds to the ticket's tracked work through one work_anchors row, with its url", () => {
    const t = ok(split(epic(), [{ title: "Add the export", check: "bun test test/x.test.ts passes", key: "ZQA-41", url: "https://tracker.test/ZQA-41" }])).tickets[0]!;
    const a = anchors("ZQA-41");
    expect(a.length).toBe(1);
    expect(workGoal(a[0]!.work_id)).toBe(t.id);
    expect(JSON.parse(a[0]!.ref_json).target).toEqual({ key: "ZQA-41", url: "https://tracker.test/ZQA-41" });
  });
  test("the child row's work shows the key as its chip", () => {
    const t = ok(split(epic(), [{ title: "Add the import", check: "it passes", key: "ZQA-42" }])).tickets[0]!;
    expect(chipOf(t.id)).toBe("ZQA-42");
  });
  test("a ticket with no key makes no work", () => {
    const g = epic(), before = ws.listWorks().length;
    ok(split(g, [{ title: "No outside ticket", check: "it passes" }]));
    expect(ws.listWorks().length).toBe(before);
  });
  test("a later work_draft track {key} by the member joins the same work and goal", () => {
    const t = ok(split(epic(), [{ title: "Fix the sync", check: "it passes", key: "ZQA-43" }])).tickets[0]!;
    const wid = anchors("ZQA-43")[0]!.work_id;
    const m = rt.createAgent({ name: `member-${++n}`, boss: "root", job: "t", goal: "g", by: "test" }, T0);
    const out = dr.trackWork({ id: m.id, name: `member-${n}`, project: null }, { title: "Fix the sync", key: "ZQA-43" }, T0);
    expect(out.id).toBe(wid);
    expect(out.goal).toBe(`G${t.id}`);
    expect(anchors("ZQA-43").length).toBe(1);
  });
  test("a key that names another goal's work is refused, and no ticket is made", () => {
    ok(split(epic(), [{ title: "First owner", check: "it passes", key: "ZQA-44" }]));
    const g = epic(), r = split(g, [{ title: "Second owner", check: "it passes", key: "ZQA-44" }]);
    expect("error" in r && r.error).toContain("ZQA-44");
    expect(db().query("SELECT count(*) AS n FROM owner_goals WHERE parent_id = ?").get(g)).toEqual({ n: 0 });
  });
  test("the same key twice in one call is refused", () => {
    const r = split(epic(), [{ title: "One", check: "it passes", key: "ZQA-45" }, { title: "Two", check: "it passes", key: "zqa-45" }]);
    expect("error" in r && r.error).toContain("ZQA-45");
  });
  test("a url that is not http or https is refused", () => {
    const r = split(epic(), [{ title: "Bad link", check: "it passes", key: "ZQA-46", url: "javascript:alert(1)" }]);
    expect("error" in r && r.error).toContain("url");
  });
  test("a key no source knows still binds, so the chip shows it", () => {
    const t = ok(split(epic(), [{ title: "Free key", check: "it passes", key: "item 77" }])).tickets[0]!;
    expect(chipOf(t.id)).toBe("item 77");
  });
});

// AGENT-1160 (flows.md F8): a tickets draft names its epic as meta.parent "G<n>"; its create action makes the tickets through ticketSplit
describe("a tickets draft with a parent", () => {
  const kids = (g: number) => db().query("SELECT id, title FROM owner_goals WHERE parent_id = ? ORDER BY id").all(g) as { id: number; title: string }[];
  async function drafted(who: { token: string }, parent: string, items: Record<string, unknown>[]) {
    const o = await call("/agentnet/works/draft", "POST", { op: "open", kind: "tickets", title: "Epic tickets", meta: { parent }, items }, who.token);
    expect(o.status).toBe(200);
    const id = ((await o.json()) as { id: number }).id;
    expect((await call(`/agentnet-panel/works/${id}/draft/action`, "POST", { action: "done" })).status).toBe(200);
    return id;
  }
  const result = (who: { token: string }, id: number, set: unknown[], state = "done") => call("/agentnet/works/draft", "POST", { op: "result", id, action: "done", state, set }, who.token);
  const ITEMS = [{ id: "t1", title: "Add the export", check: "bun test test/x.test.ts passes" }, { id: "t2", title: "Add the import", check: "bun test test/y.test.ts passes" }];

  test("result done of the create action splits the epic, with the keys the agent set", async () => {
    const boss = rt.createAgent({ name: `boss-${++n}`, by: "test", director: true }), g = epic();
    const id = await drafted(boss, `G${g}`, ITEMS);
    const r = await result(boss, id, [{ id: "t1", key: "ZQA-51", url: "https://tracker.test/ZQA-51" }, { id: "t2", key: "ZQA-52" }]);
    expect(r.status).toBe(200);
    const made = kids(g);
    expect(made.map((k) => k.title)).toEqual(["Add the export", "Add the import"]);
    expect(chipOf(made[0]!.id)).toBe("ZQA-51");
    expect(chipOf(made[1]!.id)).toBe("ZQA-52");
    expect(((await r.json()) as { tickets: unknown }).tickets).toEqual([{ id: `G${made[0]!.id}`, key: "ZQA-51" }, { id: `G${made[1]!.id}`, key: "ZQA-52" }]);
  });
  test("a failed result makes no ticket", async () => {
    const boss = rt.createAgent({ name: `boss-${++n}`, by: "test", director: true }), g = epic();
    const id = await drafted(boss, `G${g}`, ITEMS);
    expect((await result(boss, id, [], "failed")).status).toBe(200);
    expect(kids(g)).toEqual([]);
  });
  test("an agent that neither directs nor holds the epic is refused, the draft stays acting and no ticket is made", async () => {
    const other = rt.createAgent({ name: `other-${++n}`, by: "test" }), g = epic();
    const id = await drafted(other, `G${g}`, ITEMS);
    expect((await result(other, id, [])).status).toBe(403);
    expect(kids(g)).toEqual([]);
    expect(((await (await app.request(`/api/v1/agentnet-panel/works/${id}/draft`)).json()) as { draft: { status: string } }).draft.status).toBe("acting");
  });
  test("a ticket with no check line is refused before any ticket is made", async () => {
    const boss = rt.createAgent({ name: `boss-${++n}`, by: "test", director: true }), g = epic();
    const id = await drafted(boss, `G${g}`, [{ id: "t1", title: "No check" }]);
    const r = await result(boss, id, []);
    expect(r.status).toBe(400);
    expect(JSON.stringify(await r.json())).toContain("check");
    expect(kids(g)).toEqual([]);
  });
  test("a parent that is not G<n> is refused at open", async () => {
    const boss = rt.createAgent({ name: `boss-${++n}`, by: "test", director: true });
    expect((await call("/agentnet/works/draft", "POST", { op: "open", kind: "tickets", title: "Epic tickets", meta: { parent: "epic" }, items: ITEMS }, boss.token)).status).toBe(400);
  });
  test("a tickets draft with no parent makes no goal, as before", async () => {
    const boss = rt.createAgent({ name: `boss-${++n}`, by: "test", director: true });
    const before = (db().query("SELECT count(*) AS n FROM owner_goals").get() as { n: number }).n;
    const o = await call("/agentnet/works/draft", "POST", { op: "open", kind: "tickets", title: "Plain tickets", items: ITEMS }, boss.token);
    const id = ((await o.json()) as { id: number }).id;
    await call(`/agentnet-panel/works/${id}/draft/action`, "POST", { action: "done" });
    expect((await result(boss, id, [{ id: "t1", key: "ZQA-59" }])).status).toBe(200);
    expect((db().query("SELECT count(*) AS n FROM owner_goals").get() as { n: number }).n).toBe(before);
  });
});
