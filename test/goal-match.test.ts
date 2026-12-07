// An owner message joins the goal it belongs to; only new work makes a goal. The classify call sees the title of every goal that is not
// dropped or merged, newest first; the newest and the goal his previous message joined also carry description and last words. The
// model's pick stands (no shared-word veto). Root's `goal new` runs the same match and refuses a
// duplicate unless forced.
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-match-"));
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

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const post = async (who: string, path: string, b: unknown) => { const r = await app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => null) as any }; };

const T0 = Date.parse("2026-11-20T10:00:00Z"), H = 3_600_000, D = 24 * H;
const cfg = { daily_token_cap: 250_000 };
const msg = (id: string, text: string, ts: number) => ({ source: "tg", msgId: id, ts, text });
let inputs: string[] = [], reply: (input: string) => string = () => '{"kind":"goal","list":[],"about":null,"follow_up":null}';
const goalReply = (follow: number | null, kind = "goal") => `{"kind":"${kind}","list":[],"about":null,"follow_up":${follow}}`;
/** A goal as an older server left it: titled and described, made `ago` before T0. */
function goal(text: string, title: string, ago: number, f: Partial<import("../src/net/ownerAsks").GoalRow> = {}) {
  const at = T0 - ago;
  const id = Number(db().run("INSERT INTO owner_goals (source, msg_id, text, status, created_at, updated_at, level_at, title, description, title_by) VALUES ('tg', ?, ?, 'open', ?, ?, ?, ?, ?, 'model')",
    [`m${at}-${title}`, text, at, at, at, title, `${title}: the work. Done when it works.`]).lastInsertRowid);
  db().run("INSERT INTO owner_msgs (source, msg_id, ts, text, kind, goal_id, tokens, at) VALUES ('tg', ?, ?, ?, 'goal', ?, 10, ?)", [`m${at}-${title}`, at, text, id, at]);
  oa.chainAdd(id, "tg", `m${at}-${title}`, "ask", at);
  const k = Object.keys(f); if (k.length) db().run(`UPDATE owner_goals SET ${k.map((x) => `${x} = ?`).join(", ")} WHERE id = ?`, [...k.map((x) => (f as any)[x]), id]);
  return id;
}
const count = () => (db().query("SELECT COUNT(*) AS c FROM owner_goals").get() as { c: number }).c;
const chain = (g: number) => db().query("SELECT msg_id, role FROM owner_goal_msgs WHERE goal_id = ? ORDER BY at, msg_id").all(g) as { msg_id: string; role: string }[];
const RICH_HEAD = "His newest goals";
/** The ids of the title list (every goal by number) and of the newest goals listed again with description and last words. */
const listed = (input: string) => [...(input.split(RICH_HEAD)[0] ?? "").matchAll(/^(\d+): /gm)].map((m) => Number(m[1]));
const richIds = (input: string) => [...(input.split(RICH_HEAD)[1]?.split("The message:")[0] ?? "").matchAll(/^(\d+): /gm)].map((m) => Number(m[1]));
const richRow = (input: string, g: number) => new RegExp(`^${g}: .*$`, "m").exec(input.split(RICH_HEAD)[1] ?? "")?.[0] ?? null;

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true, director: true }).token;
});
beforeEach(() => {
  oa.ensureSchema();
  for (const t of ["owner_msgs", "owner_goals", "owner_links", "owner_items", "owner_goal_msgs"]) db().run(`DELETE FROM ${t}`);
  inputs = []; reply = () => goalReply(null);
  oa.ownerDeps.model = async (sys, input) => { inputs.push(`${sys}\n${input}`); return { text: reply(input), tokens: 10 }; }; oa.ownerDeps.notify = () => {};
});

test("match: the classify call lists every goal by number, also older than 6 h and more than 5; the newest again with description, newest first", async () => {
  const old = goal("the wifi drops in the office", "Mesh Wi-Fi for the house", 3 * D);
  const newer = Array.from({ length: 7 }, (_, i) => goal(`thing ${i}`, `Other work ${i}`, (i + 1) * H));
  await oa.ingest(msg("900", "which mesh kit should we buy for the upstairs rooms", T0), cfg, T0);
  const ids = listed(inputs[0]!), rich = richIds(inputs[0]!);
  expect(ids).toEqual([old, ...newer].sort((a, b) => a - b)); // by number: a stable list the model call reads from its cache
  expect(rich[0]).toBe(newer[0]); expect(rich.at(-1)).toBe(old); // newest first
  expect(richRow(inputs[0]!, old)).toContain("Mesh Wi-Fi for the house: the work.");
});

test("match: the model's pick joins the goal even with no shared word (no veto); no new goal; the description is due", async () => {
  const g = goal("set up the plane board for agentnet tickets", "Plane board for agent work", 2 * D);
  reply = (input) => input.includes("Plane board") ? goalReply(g) : goalReply(null);
  const before = count();
  expect(await oa.ingest(msg("901", "these should show summaries, never my raw prompts", T0), cfg, T0)).toBe(g);
  expect(count()).toBe(before);
  expect(chain(g).map((c) => c.role)).toEqual(["ask", "detail"]);
  expect(oa.goalById(g)!.desc_due).toBe(1);
});

test("match: done goals are listed (also old ones) and a join reopens them; dropped and merged goals are not listed", async () => {
  const recent = goal("make the works rows one standard", "One row standard on Works", 3 * D, { status: "done", done_at: T0 - 2 * D });
  const stale = goal("old done work", "Old finished thing", 20 * D, { status: "done", done_at: T0 - 10 * D });
  const dropped = goal("not work", "Dropped thing", D, { status: "dropped" });
  const merged = goal("a copy", "Copy of other", D, { dup_of: recent });
  reply = () => goalReply(recent);
  expect(await oa.ingest(msg("902", "the row standard still misses who worked on it", T0), cfg, T0)).toBe(recent);
  const ids = listed(inputs[0]!);
  expect(ids).toContain(recent); expect(ids).toContain(stale); expect(ids).not.toContain(dropped); expect(ids).not.toContain(merged);
  expect(inputs[0]).toContain(`${recent}: [done]`);
  expect(oa.goalById(recent)!.status).not.toBe("done");
});

test("match: older goals show by title only; the newest and the goal his previous message joined carry description and last words", async () => {
  const prev = goal("the first big topic", "First big topic", 6 * D);
  const fill = Array.from({ length: 30 }, (_, i) => goal(`filler ${i}`, `Filler work ${i}`, (i + 1) * 60_000));
  db().run("INSERT INTO owner_msgs (source, msg_id, ts, text, kind, goal_id, tokens, at) VALUES ('tg', 'p1', ?, 'one more thing on the first topic', 'goal', ?, 10, ?)", [T0 - 30_000, prev, T0 - 30_000]);
  await oa.ingest(msg("903", "and also the other part of it", T0), cfg, T0);
  const ids = listed(inputs[0]!), rich = richIds(inputs[0]!), row = (g: number) => new RegExp(`^${g}: .*$`, "m").exec(inputs[0]!)![0];
  expect(ids).toHaveLength(31); expect(rich).toHaveLength(11); expect(rich.at(-1)).toBe(prev);
  expect(richRow(inputs[0]!, prev)).toContain("First big topic: the work."); expect(richRow(inputs[0]!, prev)).toContain("previous message");
  expect(richRow(inputs[0]!, fill[0]!)).toContain("Filler work 0: the work."); expect(richRow(inputs[0]!, fill[0]!)).toContain("his last words");
  expect(row(fill[25]!)).toBe(`${fill[25]}: [open] Filler work 25`); expect(richRow(inputs[0]!, fill[25]!)).toBeNull();
}); 

test("match: a question about a goal's work is filed on that goal as chat; no new goal, no item, no description change", async () => {
  const g = goal("buy a mesh wifi kit", "Mesh Wi-Fi for the house", 2 * H);
  reply = () => goalReply(g, "chat");
  const before = count();
  expect(await oa.ingest(msg("904", "does the deco one support wired backhaul?", T0), cfg, T0)).toBe(g);
  expect(count()).toBe(before);
  expect(chain(g)).toEqual([{ msg_id: expect.any(String), role: "ask" }, { msg_id: "904", role: "chat" }]);
  expect(oa.itemsOf(g)).toHaveLength(0); expect(oa.goalById(g)!.desc_due).toBe(0);
});

test("match: `goal new` refuses work a goal already covers and names it; --force files it anyway; tokens count as a match call", async () => {
  const g = goal("goal context cli for agents", "Goal context CLI", 5 * H);
  reply = (input) => input.includes("Goal context CLI") ? goalReply(g) : goalReply(null);
  const r = await post("root", "/goals", { text: "agentnet context command prints the goal's owner words" });
  expect(r.status).toBe(409); expect(r.body.match).toBe(g); expect(r.body.title).toBe("Goal context CLI");
  expect(count()).toBe(1);
  expect((db().query("SELECT tokens FROM owner_msgs WHERE kind = 'match'").get() as { tokens: number }).tokens).toBe(10);
  const f = await post("root", "/goals", { text: "agentnet context command prints the goal's owner words", force: true });
  expect(f.status).toBe(201); expect(count()).toBe(2);
  reply = () => goalReply(null);
  expect((await post("root", "/goals", { text: "a brand new internal clean-up of the logs" })).status).toBe(201);
});

// ---------- related goals (owner 12193): other work on the same app or feature, or work that builds on another ----------
const ctxMod = await import("../src/net/ownerContext");
const relReply = (follow: number | null, related: number[], kind = "goal") => `{"kind":"${kind}","list":[],"about":null,"follow_up":${follow},"related":[${related.join(",")}],"title":${follow ? "null" : '"New work"'},"description":${follow ? "null" : '"The new work. Done when it works."'}}`;

test("related: the classify call names up to 3 related goals; a new goal and a joined goal keep them both ways; unknown ids and itself are ignored", async () => {
  const a = goal("plane tracker for agentnet", "Plane tracker", 2 * D), b = goal("works tab rows", "Works tab rows", D), c = goal("goal titles by model", "Goal titles", H), d = goal("x", "Other", H);
  reply = () => relReply(null, [a, b, 9999, c, d]);
  const n = (await oa.ingest(msg("910", "link related works together on plane and the works tab", T0), cfg, T0))!;
  expect(oa.relatedOf(n).map((r) => [r.id, r.kind])).toEqual([[a, "related"], [b, "related"], [c, "related"]]); // at most 3, listed ids only
  expect(oa.relatedOf(a).map((r) => r.id)).toEqual([n]);
  reply = () => relReply(c, [c, d]);
  expect(await oa.ingest(msg("911", "also the goal titles should show in plane", T0 + 1000), cfg, T0 + 1000)).toBe(c);
  expect(oa.relatedOf(c).map((r) => r.id).sort()).toEqual([d, n].sort()); // not itself
  expect(inputs[0]).toContain("The message:"); // the related ask rides on the same call
});

test("related: root relates two goals by hand; owner goals, the context text and the panel read list them with title and kind", async () => {
  const a = goal("plane tracker for agentnet", "Plane tracker", 2 * D), b = goal("works tab rows", "Works tab rows", D);
  expect((await post("root", `/goals/G${a}/relate`, { to: `G${b}` })).status).toBe(200);
  expect((await post("root", `/goals/G${a}/relate`, { to: `G${a}` })).status).toBe(422);
  expect((await post("root", `/goals/G${a}/relate`, { to: "G99999" })).status).toBe(404);
  expect(oa.goalsView(0).find((g) => g.id === a)!.related).toEqual([{ id: b, title: "Works tab rows", status: "open", kind: "related" }]);
  const cx = ctxMod.goalContext(b)!;
  expect(cx.related).toEqual([{ id: a, title: "Plane tracker", status: "open", kind: "related" }]);
  expect(ctxMod.contextText(cx)).toContain(`Related: G${a} Plane tracker (open)`);
});

test("related: `goal new` keeps the related goals of its match call", async () => {
  const a = goal("plane tracker for agentnet", "Plane tracker", 2 * D);
  reply = () => relReply(null, [a]);
  const r = await post("root", "/goals", { text: "sync goal relations into plane as issue links" });
  expect(r.status).toBe(201); expect(oa.relatedOf(r.body.goal).map((x) => x.id)).toEqual([a]);
});

// ---------- the merge pass over existing duplicates ----------
test("merge: a duplicate's messages, items and links move onto the kept goal; the copy is marked; the kept goal reopens and is described again", async () => {
  const a = goal("goal context cli", "Goal context CLI", 2 * D, { status: "done", done_at: T0 - D }), b = goal("collect jobs under the goal id", "Jobs under goal id", D);
  db().run("INSERT INTO owner_msgs (source, msg_id, ts, text, kind, goal_id, tokens, at) VALUES ('tg', 'b2', ?, 'and the old jobs too', 'goal', ?, 10, ?)", [T0 - H, b, T0 - H]);
  oa.chainAdd(b, "tg", "b2", "detail", T0 - H);
  db().run("INSERT INTO owner_items (goal_id, origin, text, status, at) VALUES (?, 'owner', 'old jobs too', 'open', ?)", [b, T0]);
  for (const g of [a, b]) db().run("INSERT INTO owner_links (goal_id, agent_id, agent, job_id, how, at) VALUES (?, 'x#1', 'x', 1, 'cited', ?)", [g, T0]); // the same job on both
  db().run("INSERT INTO owner_links (goal_id, agent_id, agent, job_id, how, at) VALUES (?, 'y#1', 'y', 2, 'cited', ?)", [b, T0]);
  const r = oa.mergeGoals(a, [b], T0);
  expect("error" in r).toBe(false);
  const gb = oa.goalById(b)!, ga = oa.goalById(a)!;
  expect(gb.dup_of).toBe(a); expect(gb.status).toBe("dropped"); expect(gb.drop_reason).toContain(`G${a}`);
  expect(chain(a).map((c) => c.role)).toEqual(["ask", "detail", "detail"]); // b's ask is a detail of a now
  expect(chain(b)).toEqual([]);
  expect((db().query("SELECT COUNT(*) AS c FROM owner_msgs WHERE goal_id = ?").get(b) as { c: number }).c).toBe(0);
  expect(oa.itemsOf(a).map((i) => i.text)).toEqual(["old jobs too"]);
  expect(oa.linksOf(a).map((l) => l.agent).sort()).toEqual(["x", "y"]); expect(oa.linksOf(b)).toEqual([]);
  expect(oa.relatedOf(a)).toEqual([{ id: b, title: "Jobs under goal id", status: "dropped", kind: "duplicate" }]);
  expect(ga.status).not.toBe("done"); expect(ga.desc_due).toBe(1);
  expect("error" in oa.mergeGoals(a, [a], T0)).toBe(true); expect("error" in oa.mergeGoals(b, [a], T0)).toBe(true); // not itself, not onto a copy
});

test("merge: the plan asks the model once over open and last-7-day goals; groups keep the oldest goal; bad ids and repeats are dropped", async () => {
  const a = goal("mesh wifi", "Buy mesh Wi-Fi", 5 * H), b = goal("any in bol", "Mesh on bol", 4 * H), c = goal("plane", "Plane tracker", 3 * H), d = goal("epics", "Plane epics", 2 * H);
  const old = goal("old", "Old done", 20 * D, { status: "done", done_at: T0 - 10 * D });
  const copy = goal("plane epics again", "Plane epics copy", H, { status: "dropped" }), lone = goal("x", "Dropped alone", H, { status: "dropped" });
  const oldDrop = goal("y", "Old dropped", 20 * D, { status: "dropped" });
  let seen = "";
  oa.ownerDeps.model = async (_s, input) => { seen = input; return { text: `{"same":[[${b},${a},9999],[${a},${c}],[${d}],[${copy},${d}],[${lone},${copy}]],"related":[[${c},${d}],[${a},${a}],[${c},77777]]}`, tokens: 50 }; };
  const p = await oa.mergePlan(T0);
  expect(seen).toContain("Buy mesh Wi-Fi"); expect(seen).toContain("he asked: any in bol"); // his own words show what a weak title is about
  expect(seen).not.toContain("Old done"); expect(seen).not.toContain("Old dropped");
  expect(seen).toContain("Plane epics copy"); // a goal dropped this week can be a copy of another
  expect(p.groups).toEqual([{ keep: a, dups: [b] }, { keep: d, dups: [copy] }]); // [a, c] repeats a; [d] alone is no group; a dropped goal is never kept
  expect(p.related).toEqual([[c, d]]);
  expect(p.tokens).toBe(50); expect(p.goals).toBe(6); void old; void oldDrop;
});

test("match: a proposed join is checked by a second call on that goal alone; 'different' files a new goal with the old one related", async () => {
  const sim = goal("card game avatars", "Card Game avatars", 2 * H, { description: "Draw an avatar on each card." });
  let checks: string[] = [], same = false;
  oa.ownerDeps.model = async (sys, input) => {
    if (sys.startsWith("You check")) { checks.push(input); return { text: `{"same":${same}}`, tokens: 7 }; }
    return { text: `{"kind":"goal","list":[],"about":null,"follow_up":${sim},"related":[],"title":"Other company types","description":"Make them playable."}`, tokens: 10 };
  };
  const g = await oa.ingest(msg("n1", "make all other company types available", T0), { daily_token_cap: 1e9 }, T0);
  expect(g).not.toBe(sim); expect(oa.relatedOf(g!).map((r) => r.id)).toEqual([sim]);
  expect(checks[0]).toContain("Card Game avatars"); expect(checks[0]).toContain("Draw an avatar on each card."); expect(checks[0]).toContain("make all other company types available");
  expect((db().query("SELECT tokens FROM owner_msgs WHERE msg_id = 'n1'").get() as { tokens: number }).tokens).toBe(17); // both calls count
  same = true; checks = [];
  expect(await oa.ingest(msg("n2", "avatars bigger please", T0 + 60_000), { daily_token_cap: 1e9 }, T0 + 60_000)).toBe(sim);
  expect(checks).toHaveLength(1);
  // a joined ask is an open owner item on the goal: when the join was wrong, coverage flags it because no job covers it
  expect(oa.itemsOf(sim).map((i) => [i.origin, i.text, i.status])).toEqual([["owner", "avatars bigger please", "open"]]);
  expect(oa.goalById(sim)!.coverage_at).toBeNull();
});
