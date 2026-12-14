// Owner goals ledger (docs/internal/SPEC-asks-ledger.md, step 2: capture, link, gates, stall). Scratch home, in-memory DBs, fixture
// transcripts, a stub model (no claude call), an injected clock.
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-owner-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { dir } = await import("../src/core/config");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const pj = await import("../src/net/projects");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const j = async (p: Response | Promise<Response>) => { const r = await p; return { status: r.status, body: await r.json().catch(() => null) as any }; };

// ---------- the stub model ----------
let calls: string[] = [], reply: (system: string, input: string) => string = () => '{"kind":"goal","list":[],"about":null}';
oa.ownerDeps.model = async (system, input) => { calls.push(input); return { text: reply(system, input), tokens: 767 }; };
const notified: { kind: string; md: string }[] = [];
oa.ownerDeps.notify = (kind, _g, md) => { notified.push({ kind, md }); };
const T0 = Date.parse("2026-11-18T10:00:00Z");
const msg = (id: string, text: string, ts = T0) => ({ source: "tg", msgId: id, ts, text });
const toRoot = () => { const r = rt.byName("root")!; return db().query("SELECT * FROM messages WHERE to_agent IN (?, '@admin') AND from_agent = '@agentnet' ORDER BY id").all(r.id) as { body: string; subject: string }[]; };
const toAgentMsgs = (id: string) => db().query("SELECT * FROM messages WHERE to_agent = ? AND from_agent = '@agentnet' ORDER BY id").all(id) as { body: string }[];

let n = 0;
async function agent(steps: string[], brief?: string, goalId?: number) {
  const name = `ow-${++n}`, made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test" }, T0 - 60_000);
  tok[name] = made.token;
  await call(name, "POST", "/hello", { session: `s-${name}`, pid: 50_000 + n });
  let briefPath: string | null = null;
  if (brief != null) { briefPath = join(process.env.AGENTNET_HOME!, `brief-${name}.md`); writeFileSync(briefPath, brief); }
  const r = rt.startJob(made.id, { by: "root", goal: "fixture job", brief: briefPath, steps, goalId }, T0);
  return { name, id: made.id, warnings: r.warnings };
}
const goals = () => db().query("SELECT * FROM owner_goals ORDER BY id").all() as import("../src/net/ownerAsks").GoalRow[];

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true }).token;
});
beforeEach(() => {
  oa.ensureSchema();
  for (const t of ["owner_msgs", "owner_goals", "owner_links", "owner_items", "owner_goal_msgs"]) db().run(`DELETE FROM ${t}`);
  db().run("DELETE FROM messages"); calls = []; notified.length = 0;
  reply = () => '{"kind":"goal","list":[],"about":null}';
});

test("owner-asks: scan reads only owner messages, dedupes by msg id, keeps offsets", () => {
  const home = process.env.AGENTNET_HOME!, main = join(home, "tx", "main"), voice = join(home, "tx", "voice");
  mkdirSync(main, { recursive: true }); mkdirSync(voice, { recursive: true });
  const ch = (id: string, uid: string, text: string) => JSON.stringify({ type: "queue-operation", operation: "enqueue", timestamp: "2026-11-18T10:00:01Z",
    content: `<channel source="plugin:telegram:telegram" chat_id="1" message_id="${id}" user="o" user_id="${uid}" ts="2026-11-18T10:00:00.000Z">\n${text}\n</channel>` });
  const f = join(main, "a.jsonl");
  writeFileSync(f, [ch("100", "42", "make the office desks look real"), ch("101", "99", "someone else"), JSON.stringify({ type: "user", message: { content: [{ type: "text", text: `<channel source="plugin:telegram:telegram" chat_id="1" message_id="100" user="o" user_id="42" ts="2026-11-18T10:00:00.000Z">\nmake the office desks look real\n</channel>` }] } }), ch("100", "42", "make the office desks look real")].join("\n") + "\n");
  writeFileSync(join(voice, "v.jsonl"), [JSON.stringify({ type: "user", uuid: "u-1", timestamp: "2026-11-18T10:05:00Z", message: { content: "[Voice tr] ofis masalarını düzelt lütfen" } }),
    JSON.stringify({ type: "user", uuid: "u-2", timestamp: "2026-11-18T10:06:00Z", message: { content: "not a voice turn" } })].join("\n") + "\n");
  const c: import("../src/net/ownerAsks").OwnerCfg = { owner_user_id: "42", sources: [{ name: "tg", glob: join(main, "*.jsonl"), format: "telegram-channel" }, { name: "voice", glob: join(voice, "*.jsonl"), format: "voice-prefix" }] };
  const NOW = Date.parse("2026-11-18T12:00:00Z"), first = oa.scanFiles(c, NOW);
  expect(first.map((m) => `${m.source}:${m.msgId}`).sort()).toEqual(["tg:100", "tg:100", "tg:100", "voice:u-1"]); // queue row, user turn, repeat: ingest keeps one by (source, msg_id)
  expect(first.find((m) => m.source === "voice")!.text).toBe("ofis masalarını düzelt lütfen");
  expect(oa.scanFiles(c, NOW)).toEqual([]); // offsets kept: nothing new
  appendFileSync(f, ch("102", "42", "and the lamp") + "\n" + '{"type":"queue-ope'); // a half-written line waits
  expect(oa.scanFiles(c, NOW).map((m) => m.msgId)).toEqual(["102"]);
  // the ledger starts on the day of its first scan: an older message in a long-lived file is never read
  appendFileSync(f, '"}\n' + ch("103", "42", "old ask from yesterday").replace("2026-11-18T10:00:00.000Z", "2026-11-17T20:00:00.000Z") + "\n");
  expect(oa.scanFiles(c, NOW)).toEqual([]);
});

test("owner-asks: pre-filter skips acks with no model call; classify makes one goal and his explicit list items, with tokens", async () => {
  expect(await oa.ingest(msg("1", "ok"), T0)).toBeNull();
  expect(await oa.ingest(msg("2", "tamam 👍"), T0)).toBeNull();
  expect(calls.length).toBe(0);
  reply = () => '{"kind":"goal","list":["fix the lamp","send shots at 390"],"about":null}';
  const id = (await oa.ingest(msg("3", "Bot, two things: 1. fix the lamp 2. send shots at 390"), T0))!;
  expect(calls.length).toBe(1);
  expect(await oa.ingest(msg("3", "same id again"), T0)).toBeNull(); // dedupe by msg id: no second call
  expect(calls.length).toBe(1);
  const g = oa.goalById(id)!;
  expect(g.text).toContain("two things"); expect(g.status).toBe("open"); expect(g.msg_id).toBe("3");
  expect(oa.itemsOf(id).map((x) => [x.origin, x.text])).toEqual([["owner", "fix the lamp"], ["owner", "send shots at 390"]]);
  expect(oa.tokensToday(T0)).toBe(767);
  reply = () => '{"kind":"chat","list":[],"about":null}';
  expect(await oa.ingest(msg("4", "what is the disk usage right now?"), T0)).toBeNull();
  expect(goals().length).toBe(1);
});

test("owner-asks: repeat of an open goal is a dup; repeat of a done goal reopens it (rework)", async () => {
  const events: string[] = []; oa.learnFns.push((e) => events.push(e.type));
  const id = (await oa.ingest(msg("10", "redesign the agent map in 2d with the new cards"), T0))!;
  expect(await oa.ingest(msg("11", "redesign the agent map in 2d with the new cards please"), T0 + 1000)).toBe(id);
  expect(goals().length).toBe(1);
  expect(oa.goalById(id)!.note).toContain("again");
  db().run("UPDATE owner_goals SET status = 'done', done_at = ? WHERE id = ?", [T0 + 2000, id]);
  expect(await oa.ingest(msg("12", "redesign the agent map in 2d with the new cards"), T0 + 3000)).toBe(id);
  expect(oa.goalById(id)!.status).toBe("open");
  expect(events).toEqual(["rework"]);
  oa.learnFns.length = 0;
});

test("owner-asks: job links by Goal: line only (no msg-id guess, no word overlap); brief steps become items; step_add and step_drop follow", async () => {
  const g1 = (await oa.ingest(msg("6260", "build the trail page exactly like the board"), T0))!;
  const g2 = (await oa.ingest(msg("6261", "the boiler card shows the wrong temperature on the dashboard"), T0))!;
  const a = await agent(["port the board", "match motion"], `# Brief\nGoal: G${g2}\nOwner msg 6260 said something.\n`);
  expect(oa.linksOf(g2).map((l) => l.how)).toEqual(["cited"]); // cited beats the msg id
  expect(a.warnings.join(" ")).toContain(`G${g2}`);
  const b = await agent(["port it"], "# Brief\nFrom Telegram msg 6260: the trail page.\n");
  expect(oa.linksOf(g1)).toEqual([]); expect(b.warnings.join(" ")).toContain("no owner goal linked");
  const g3 = (await oa.ingest(msg("6262", "make the asks page show proof links for every finished goal"), T0))!;
  expect((await agent(["page"], "# Brief\nWe build an asks page that shows proof links for every finished goal, with push.\n")).warnings.join(" ")).toContain("no owner goal linked");
  const c = await agent(["page", "push"], `# Brief\nGoal: G${g3}\n`);
  expect(oa.linksOf(g3).map((l) => l.how)).toEqual(["cited"]);
  expect(oa.itemsOf(g3).map((x) => [x.origin, x.step_n, x.status])).toEqual([["brief", 1, "doing"], ["brief", 2, "doing"]]);
  expect(oa.goalById(g3)!.status).toBe("doing");
  expect((await call(c.name, "POST", "/steps", { text: "digest", because: "self" })).status).toBe(200);
  expect((await call(c.name, "POST", "/steps/2/drop", { reason: "push moves to the next job" })).status).toBe(200);
  oa.syncGoal(g3);
  expect(oa.itemsOf(g3).map((x) => [x.step_n, x.status])).toEqual([[1, "doing"], [2, "dropped"], [3, "doing"]]);
  const none = await agent(["x"], "# Brief\nSomething unrelated about minecraft backups.\n");
  expect(none.warnings.join(" ")).toContain("no owner goal linked");
});

/** Close every step with proof and report done: the job closes at the real clock. */
async function finish(name: string, steps: number) {
  const f = join(process.env.AGENTNET_HOME!, "done.txt"); writeFileSync(f, "x");
  for (let i = 0; i < steps; i++) expect((await call(name, "POST", "/steps/done", { evidence: [`file: ${f}`] })).status).toBe(200);
  expect((await call(name, "POST", "/report", { summary: "done", state: "done" })).status).toBe(200);
  return Date.now();
}
const MIN = 60_000;
let coverCalls = 0;
const uncovered = (...phrases: string[]) => { coverCalls = 0; reply = (system) => {
  if (!system.includes("to-do items")) return '{"kind":"goal","list":[],"about":null}';
  coverCalls++; return JSON.stringify({ uncovered: phrases }); }; };
const pings = () => toRoot().filter((m) => m.subject.includes("not covered"));
const ticket = (g: number, title: string) => (oa.ticketSplit(g, [{ title, check: "the check passes" }], "lead", T0) as { tickets: { id: number }[] }).tickets[0]!.id;

test("owner-asks: coverage flags uncovered words to root once, 10 min after the last job closed", async () => {
  const g = (await oa.ingest(msg("20", "fix the 3d desks and also the door and the lamp"), T0))!;
  const a = await agent(["desks", "door"], `Goal: G${g}\n`);
  uncovered("the lamp");
  await oa.coverageTick(Date.now() + 60 * MIN);
  expect(coverCalls).toBe(0); // the job is open
  const end = await finish(a.name, 2);
  await oa.coverageTick(end + 9 * MIN);
  expect(coverCalls).toBe(0);
  await oa.coverageTick(end + 11 * MIN);
  await oa.coverageTick(end + 12 * MIN);
  expect(coverCalls).toBe(0); // the goal is done: no model call, no ping (G628, G677)
  expect(pings()).toEqual([]);
  expect(oa.goalById(g)!.coverage_at).toBeNull(); // the done goal was skipped before the call (G677)
  const b = await agent(["lamp"], `Goal: G${g}\n`);
  await oa.coverageTick((await finish(b.name, 1)) + 11 * MIN);
  expect(coverCalls).toBe(0); // the goal stays done after a later job: still no call (G677)
});

test("owner-asks: a done goal with an uncovered item sends no 'not covered' ping", async () => {
  const g = (await oa.ingest(msg("30", "fix the 3d desks and also the door and the lamp"), T0))!;
  const a = await agent(["desks", "door"], `Goal: G${g}\n`);
  const end = await finish(a.name, 2);
  db().run("UPDATE owner_goals SET status = 'done' WHERE id = ?", [g]);
  uncovered("the lamp");
  await oa.coverageTick(end + 11 * MIN);
  expect(coverCalls).toBe(0); // a done goal gets no model call (G677)
  expect(pings()).toEqual([]);
});

test("owner-asks: an open goal with an uncovered item still pings root", async () => {
  const g = (await oa.ingest(msg("31", "fix the 3d desks and also the door and the lamp"), T0))!;
  const a = await agent(["desks", "door"], `Goal: G${g}\n`);
  const end = await finish(a.name, 2);
  db().run("UPDATE owner_goals SET status = 'open' WHERE id = ?", [g]);
  uncovered("the lamp");
  await oa.coverageTick(end + 11 * MIN);
  expect(coverCalls).toBe(1);
  expect(pings().length).toBe(1);
});

test("owner-asks: a dropped item with a reason counts as covered (no ping)", async () => {
  const g = (await oa.ingest(msg("32", "fix the 3d desks and also the door and the lamp"), T0))!;
  const a = await agent(["desks", "door"], `Goal: G${g}\n`);
  const end = await finish(a.name, 2);
  db().run("UPDATE owner_goals SET status = 'open' WHERE id = ?", [g]);
  db().run("INSERT INTO owner_items (goal_id, origin, text, status, at, drop_reason) VALUES (?, 'owner', 'the lamp', 'dropped', ?, 'no bug')", [g, T0]);
  uncovered("the lamp");
  await oa.coverageTick(end + 11 * MIN);
  expect(coverCalls).toBe(1);
  expect(pings()).toEqual([]);
});

test("owner-asks: coverage skips a ticket, and waits for the family's jobs and tickets", async () => {
  const g = (await oa.ingest(msg("21", "fix the desks and the lamp in the office"), T0))!;
  const t = ticket(g, "Warm the lamp");
  const a = await agent(["desks"], `Goal: G${g}\n`);
  const b = await agent(["warm it"], `Goal: G${t}\n`), end = await finish(a.name, 1); // the ticket has its job before the parent's report: it stays open
  uncovered("the lamp");
  await oa.coverageTick(end + 11 * MIN);
  expect(coverCalls).toBe(0); // a ticket job is open
  const bEnd = await finish(b.name, 1);
  const open = ticket(g, "Move the desks");
  await oa.coverageTick(bEnd + 11 * MIN);
  expect(coverCalls).toBe(0); // a ticket is open; the done ticket itself gets no call
  db().run("UPDATE owner_goals SET status = 'dropped' WHERE id = ?", [open]);
  await oa.coverageTick(bEnd + 25 * 60 * MIN);
  expect(coverCalls).toBe(0); // old history
  await oa.coverageTick(bEnd + 11 * MIN);
  expect(coverCalls).toBe(1);
  expect(oa.goalById(t)!.coverage_at).toBeNull();
});

test("owner-asks: coverage drops item texts, report lines and phrases that are not his words", async () => {
  const g = (await oa.ingest(msg("22", "rebuild the trail page, commit it on a work branch, report the commit hash and test lines, show the commit in the chat"), T0))!;
  const a = await agent(["rebuild the trail page"], `Goal: G${g}\n`), end = await finish(a.name, 1);
  uncovered("rebuild the trail page", "Commit on work/G561", "report commit hash", "report test PASS lines", "commit 3facbd8a", "paint the garage door");
  db().run("UPDATE owner_goals SET status = 'open' WHERE id = ?", [g]); // a done goal gets no call (G677)
  await oa.coverageTick(end + 11 * MIN);
  expect(coverCalls).toBe(1); expect(pings()).toEqual([]);
  expect(JSON.parse(oa.goalById(g)!.coverage!)).toEqual([]);
  db().run("UPDATE owner_goals SET coverage_at = NULL WHERE id = ?", [g]);
  uncovered("show the commit in the chat");
  await oa.coverageTick(end + 12 * MIN);
  expect(pings().length).toBe(1); // open goal: his own words ask for it; report lines stay out (G677)
  expect(pings()[0]!.body).toContain("show the commit in the chat");
});

test("owner-asks: a ticket's step or title covers a parent phrase", async () => {
  const g = (await oa.ingest(msg("23", "fix the desks, warm the lamp and oil the door"), T0))!;
  const t = ticket(g, "Oil the door");
  const a = await agent(["desks"], `Goal: G${g}\n`);
  const b = await agent(["warm the lamp"], `Goal: G${t}\n`); await finish(a.name, 1);
  const end = await finish(b.name, 1);
  let seen = ""; reply = (system, input) => { if (system.includes("to-do items")) seen = input; return '{"uncovered":["warm the lamp","oil the door"]}'; };
  await oa.coverageTick(end + 11 * MIN);
  expect(seen.split("Items:")[1]).toContain("warm the lamp"); expect(seen.split("Items:")[1]).toContain("Oil the door");
  expect(pings()).toEqual([]);
});

test("owner-asks: coverage sees the text of a step that an owner item takes, once, and not of a dropped step", async () => {
  const g = (await oa.ingest(msg("24", "fix the desks, warm the lamp and oil the door"), T0))!;
  db().run("INSERT INTO owner_items (goal_id, origin, text, status, at) VALUES (?, 'owner', 'warm the lamp', 'open', ?)", [g, T0]);
  const a = await agent(["desks", "warm the lamp with amber light", "oil the door"], `Goal: G${g}\n`);
  expect(oa.itemsOf(g).filter((i) => i.step_n === 2).map((i) => i.origin)).toEqual(["owner"]); // no brief item for that step
  expect((await call(a.name, "POST", "/steps/3/drop", { reason: "not needed" })).status).toBe(200);
  const end = await finish(a.name, 2);
  let seen = ""; reply = (system, input) => { if (system.includes("to-do items")) seen = input; return '{"uncovered":["warm the lamp"]}'; };
  db().run("UPDATE owner_goals SET status = 'open' WHERE id = ?", [g]); // a done goal gets no call (G677)
  await oa.coverageTick(end + 11 * MIN);
  const items = seen.split("Items:")[1]!.trim().split("\n");
  expect(items).toEqual(["- desks", "- warm the lamp with amber light"]);
  expect(pings()).toEqual([]);
});

test("owner-asks: step_done with only none: on an item step is refused; verified evidence closes the item", async () => {
  const g = (await oa.ingest(msg("30", "write the owner asks spec and commit it"), T0))!;
  const a = await agent(["spec"], `Goal: G${g}\n`);
  const no = await j(call(a.name, "POST", "/steps/done", { evidence: ["none: it is a doc"] }));
  expect(no.status).toBe(422); expect(no.body.detail).toContain(`G${g}`);
  const bad = await j(call(a.name, "POST", "/steps/done", { evidence: ["file: /no/such/file.md"] }));
  expect(bad.status).toBe(422);
  const f = join(process.env.AGENTNET_HOME!, "spec.md"); writeFileSync(f, "x");
  expect((await call(a.name, "POST", "/steps/done", { evidence: [`file: ${f}`] })).status).toBe(200);
  expect(oa.itemsOf(g)[0]).toMatchObject({ status: "done", proof: `file: ${f}` });
  expect(oa.goalById(g)!.status).toBe("done");
  expect(notified.map((x) => x.kind)).toEqual(["done"]);
});

test("owner-asks: done report refused while an item has no proof; last item closes the goal", async () => {
  process.env.AGENTNET_OWNER_ASKS = "0"; // the job runs before the goal exists: steps close with none:
  const a = await agent(["one", "two"]);
  for (let i = 0; i < 2; i++) expect((await call(a.name, "POST", "/steps/done", { evidence: ["none: before the goal"] })).status).toBe(200);
  process.env.AGENTNET_OWNER_ASKS = "1";
  const g = (await oa.ingest(msg("40", "two outcomes for the release"), T0))!;
  expect(oa.rootLink(g, a.name)).toMatchObject({ id: g });
  const r = await j(call(a.name, "POST", "/report", { summary: "done", state: "done" }));
  expect(r.status).toBe(409); expect(r.body.detail).toContain("no proof");
  const items = oa.itemsOf(g);
  const f = join(process.env.AGENTNET_HOME!, "proof.txt"); writeFileSync(f, "x");
  expect((await j(call("root", "POST", `/owner-items/${items[0]!.id}/done`, { proof: "none: nope" }))).status).toBe(422);
  expect((await j(call("root", "POST", `/owner-items/${items[0]!.id}/done`, { proof: `file: ${f}` }))).status).toBe(200);
  expect(oa.goalById(g)!.status).not.toBe("done");
  expect((await j(call("root", "POST", `/owner-items/${items[1]!.id}/done`, { proof: `file: ${f}` }))).status).toBe(200);
  expect(oa.goalById(g)!.status).toBe("done");
  expect((await j(call(a.name, "GET", "/owner-goals"))).status).toBe(403);
  expect((await j(call("root", "GET", "/owner-goals"))).body.goals.some((x: { id: number }) => x.id === g)).toBe(true);
});

test("owner-asks: unlinked open goal pings root once after 30 min; backfilled goals (before the first scan) never ping", async () => {
  writeFileSync(join(dir("data"), "owner-scan.json"), JSON.stringify({ _start: T0 - 3_600_000, _first: T0 - 60_000 }));
  await oa.ingest(msg("49", "old ask from the backfill about the lamp colours", T0 - 30 * 60_000), T0);
  await oa.ingest(msg("50", "set up the evening digest for the asks page"), T0);
  await oa.ownerTick(T0 + 29 * 60_000);
  expect(toRoot().filter((m) => m.subject.includes("without a job")).length).toBe(0);
  await oa.ownerTick(T0 + 31 * 60_000);
  await oa.ownerTick(T0 + 40 * 60_000);
  const r = toRoot().filter((m) => m.subject.includes("without a job"));
  expect(r.length).toBe(1); expect(r[0]!.body).toContain("evening digest"); expect(r[0]!.body).not.toContain("lamp");
});

test("owner-asks: stall ladder agent 45, root 90, owner 135; a closed item resets", async () => {
  const g = (await oa.ingest(msg("60", "port the 3d office monitors to every desk"), T0))!;
  const a = await agent(["monitors", "shots"], `Goal: G${g}\n`);
  const L = oa.linksOf(g)[0]!.at; // link time is the clock start
  await oa.ownerTick(L + 44 * 60_000); expect(toAgentMsgs(a.id).length).toBe(0);
  await oa.ownerTick(L + 46 * 60_000); expect(toAgentMsgs(a.id).length).toBe(1);
  await oa.ownerTick(L + 50 * 60_000); expect(toAgentMsgs(a.id).length).toBe(1);
  await oa.ownerTick(L + 91 * 60_000); expect(toRoot().filter((m) => m.subject.includes("stalling")).length).toBe(1);
  await oa.ownerTick(L + 136 * 60_000);
  expect(oa.goalById(g)!.status).toBe("stuck"); expect(notified.map((x) => x.kind)).toEqual(["stuck"]);
  await oa.ownerTick(L + 140 * 60_000); expect(notified.length).toBe(1);
  const f = join(process.env.AGENTNET_HOME!, "m.png"); writeFileSync(f, "x");
  expect((await call(a.name, "POST", "/steps/done", { evidence: [`shot: ${f}`] })).status).toBe(200);
  await oa.ownerTick(Date.now() + 60_000);
  expect(oa.goalById(g)).toMatchObject({ status: "doing", stuck_level: 0 });
});

test("owner-asks: a message is classified however many tokens the day used, and root gets no budget notice", async () => {
  db().run("INSERT INTO owner_msgs (source, msg_id, ts, text, kind, tokens, at) VALUES ('tg', 'big', ?, '', 'chat', 5000000, ?)", [T0, T0]);
  expect(oa.tokensToday(T0)).toBeGreaterThan(450_000);
  expect(await oa.ingest(msg("70", "first real request about the backup job"), T0)).not.toBeNull();
  expect(calls.length).toBe(1);
  expect(db().query("SELECT kind FROM owner_msgs WHERE msg_id = '70'").get()).toEqual({ kind: "goal" });
  expect(toRoot().filter((m) => /token.cap/.test(m.subject))).toEqual([]);
});

test("owner-asks: panel lists goals with items; owner marks wrong, not wanted and missing tell root; heart is a praise event", async () => {
  const { asksPanelRoutes } = await import("../src/net/asksPanel");
  const papi = new Hono<Env>(); asksPanelRoutes(papi); const panel = new Hono<Env>(); panel.route("/api/v1", papi);
  const P = (method: string, path: string, body?: unknown) => j(panel.request(`/api/v1/agentnet-panel${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }));
  const events: string[] = []; oa.learnFns.push((e) => events.push(`${e.type}:${e.mark ?? ""}`));
  const g = (await oa.ingest(msg("80", "fix the desks and the lamp in the office"), T0))!;
  await agent(["desks", "lamp", "monitors"], `Goal: G${g}\n`);
  const list = await P("GET", "/goals");
  expect(list.body.on).toBe(true);
  const goal = list.body.goals.find((x: { id: number }) => x.id === g);
  expect(goal.items.map((i: { text: string }) => i.text)).toEqual(["desks", "lamp", "monitors"]);
  const [, lamp, mon] = goal.items as { id: number }[];
  expect((await P("POST", `/items/${mon!.id}/mark`, { mark: "unwanted" })).status).toBe(200);
  expect((await P("POST", `/items/${lamp!.id}/mark`, { mark: "wrong" })).status).toBe(200);
  expect((await P("POST", `/items/${lamp!.id}/mark`, { mark: "bogus" })).status).toBe(422);
  expect((await P("POST", `/goals/${g}/missing`, { text: "the door" })).status).toBe(200);
  expect((await P("POST", `/goals/${g}/heart`)).status).toBe(200);
  expect((await P("POST", `/goals/9999/heart`)).status).toBe(404);
  const items = oa.itemsOf(g);
  expect(items.find((i) => i.id === mon!.id)).toMatchObject({ status: "dropped", mark: "unwanted" });
  oa.syncGoal(g); // a sync must not bring the owner's drop back
  expect(oa.itemsOf(g).find((i) => i.id === mon!.id)!.status).toBe("dropped");
  expect(items.find((i) => i.text === "the door")).toMatchObject({ origin: "owner", mark: "missing", status: "open" });
  expect(toRoot().filter((m) => m.subject.startsWith(`G${g}: owner`)).length).toBe(3);
  expect(events).toEqual(["mark:unwanted", "mark:wrong", "mark:missing", "praise:"]);
  oa.learnFns.length = 0;
});

test("owner-asks: pushes are batched per tick with one retry; the digest goes once a day after its time, only when a goal changed", async () => {
  const sent: string[] = []; let ok = false; const realSend = oa.ownerDeps.send, realNotify = oa.ownerDeps.notify;
  oa.ownerDeps.send = (md) => { sent.push(md); return ok; }; oa.ownerDeps.notify = (_k, _g, md) => oa.queueNotify(md); oa._resetNotify();
  try {
    oa.queueNotify("a"); oa.queueNotify("b");
    expect(oa.flushNotify()).toBe(0); expect(sent).toEqual(["a\n\nb"]);
    ok = true; expect(oa.flushNotify()).toBe(2); expect(oa.flushNotify()).toBe(0);
    ok = false; oa.queueNotify("c"); oa.flushNotify(); oa.flushNotify(); oa.flushNotify();
    expect(sent.filter((s) => s === "c").length).toBe(2); // first try plus one retry, then dropped
    sent.length = 0; ok = true;
    const day = new Date(2026, 10, 18, 21, 0).getTime();
    expect(oa.digestTick(day, "21:30")).toBeNull(); // before the time
    expect(oa.digestTick(day + 31 * 60_000, "21:30")).toBeNull(); // nothing changed today
    const d2 = new Date(2026, 10, 19, 10, 0).getTime();
    await oa.ingest(msg("90", "add a evening summary of the asks"), d2);
    const md = oa.digestTick(d2 + 12 * 3_600_000, "21:30")!;
    expect(md).toContain("1 without a job"); expect(md).toContain("evening summary");
    expect(oa.digestTick(d2 + 13 * 3_600_000, "21:30")).toBeNull(); // once a day
    expect(sent.length).toBe(1);
  } finally { oa.ownerDeps.send = realSend; oa.ownerDeps.notify = realNotify; oa._resetNotify(); }
});

test("owner-asks: a follow-up detail lands as an owner item on its open goal; coverage compares his words with the brief items", async () => {
  reply = (sys, input) => (input = `${sys}\n${input}`).includes("His goals") ? `{"kind":"goal","list":[],"about":null,"follow_up":${/^(\d+):/m.exec(input.split(/His goals[^\n]*\n/)[1]!)![1]}}` : '{"kind":"goal","list":[],"about":null}';
  const g = (await oa.ingest(msg("95", "set up the daily brief for the stock bot with charts"), T0))!;
  expect(await oa.ingest(msg("96", "make the chart wider so support and resistance are not tight", T0 + 60_000), T0 + 60_000)).toBe(g);
  expect(goals().length).toBe(1);
  expect(oa.itemsOf(g).map((i) => [i.origin, i.text])).toEqual([["owner", "make the chart wider so support and resistance are not tight"]]);
  expect(calls[1]).toContain(`${g}: [open] set up the daily brief`);
  const a = await agent(["brief job", "charts"], `Goal: G${g}\n`), end = await finish(a.name, 2);
  let seen = ""; reply = (system, input) => { if (system.includes("to-do items")) seen = input; return '{"uncovered":[]}'; };
  await oa.coverageTick(end + 11 * MIN);
  expect(seen).toContain("make the chart wider"); expect(seen.split("Items:")[1]).not.toContain("make the chart wider");
});
test("owner-asks: an owner item added after the brief items never takes a step that has an item (no unique-key crash)", async () => {
  const g = (await oa.ingest(msg("97", "redraw the agents map with rounded cards and motion"), T0))!;
  await agent(["redraw the agents map with rounded cards", "motion on state change"], `Goal: G${g}\n`);
  expect(oa.itemsOf(g).map((i) => [i.origin, i.step_n])).toEqual([["brief", 1], ["brief", 2]]);
  const it = oa.ownerMissing(g, "redraw the agents map with rounded cards and soft lines");
  expect("error" in it).toBe(false);
  expect(() => oa.syncGoal(g)).not.toThrow();
  expect(oa.itemsOf(g).find((i) => i.origin === "owner")!.step_n).toBeNull();
});
test("owner-asks: a message the model files on no goal starts a new goal; yesterday's open goal is still offered", async () => {
  reply = () => '{"kind":"goal","list":[],"about":null,"follow_up":null}';
  const g = (await oa.ingest(msg("97", "https://x.com/someone/status/1 look at this tool"), T0))!;
  const h = (await oa.ingest(msg("98", "cards almost borderless on the dashboard"), T0 + 60_000))!;
  expect(h).not.toBe(g); expect(oa.itemsOf(g)).toHaveLength(0);
  calls = []; await oa.ingest(msg("99", "make the office lamps warmer", T0 + 8 * 3_600_000), T0 + 8 * 3_600_000);
  expect(calls[0]).toContain(`${g}: [open]`); expect(calls[0]).toContain(`${h}: [open]`);
});
test("owner-asks: the page view shows proof lines without the home and projects prefix", async () => {
  const g = (await oa.ingest(msg("120", "ship the trail page with real proof lines"), T0))!;
  db().run("INSERT INTO owner_items (goal_id, origin, text, status, proof, at) VALUES (?, 'brief', 'x', 'done', ?, ?)", [g, "commit: ab12cd3 /Users/someone/projects/app; shot: /home/u/projects/app/docs/a.png", T0]);
  expect(oa.goalsView().find((x) => x.id === g)!.items[0]!.proof).toBe("commit: ab12cd3 app; shot: app/docs/a.png");
});
test("owner-asks: a blocked report while the agent keeps calling tools does not jump the stall ladder; a real block does", async () => {
  const g = (await oa.ingest(msg("130", "tune the card difficulty for four rounds"), T0))!;
  const a = await agent(["tune", "rounds"], `Goal: G${g}\n`);
  const L = oa.linksOf(g)[0]!.at, ev = (type: string, data: Record<string, unknown>, ts: number) => { st.emit({ agent: a.id, type, data, source: "mcp", ts }); st.flush(); };
  ev("StatusReported", { phase: "blocked", blockedOn: "upgrade hook refused proof" }, L + 5 * 60_000);
  ev("ToolFinished", { tool: "Bash", target: "bun test" }, L + 6 * 60_000);
  await oa.ownerTick(L + 10 * 60_000);
  expect(toRoot().filter((m) => m.subject === `G${g} stalling`).length).toBe(0);
  ev("StatusReported", { phase: "blocked", blockedOn: "waiting for root" }, L + 12 * 60_000);
  await oa.ownerTick(L + 15 * 60_000);
  expect(toRoot().filter((m) => m.subject === `G${g} stalling`).length).toBe(1);
});
const blocks = (id: string, blockedOn: string, ts: number) => { st.emit({ agent: id, type: "StatusReported", data: { phase: "blocked", blockedOn }, source: "mcp", ts }); st.flush(); };
test("owner-asks: a blocked agent's goal alarm names the agent and what it waits for, not a time; the blocked one gets none", async () => {
  const g = (await oa.ingest(msg("140", "sort the backlog by how much each task can break"), T0))!;
  const a = await agent(["sort"], `Goal: G${g}\n`), b = await agent(["show"], `Goal: G${g}\n`), L = oa.linksOf(g)[0]!.at;
  blocks(b.id, "Blocked: the login of the test site.", L + 60_000); await oa.ownerTick(L + 2 * 60_000);
  const mail = toAgentMsgs(a.id); expect(mail).toHaveLength(1); expect(mail[0]!.body).toContain(`${b.name} is blocked: the login of the test site`);
  expect(mail[0]!.body).not.toMatch(/\d+ min|report blocked/); expect(toAgentMsgs(b.id)).toHaveLength(0);
  const r = toRoot().filter((m) => m.subject === `G${g} stalling`); expect(r).toHaveLength(1); expect(r[0]!.body).toContain(`${b.name} is blocked: the login of the test site`); expect(r[0]!.body).not.toContain("0 min");
});
for (const [what, column] of [["standing", "standing = 1"], ["with a channel", `channel = '{"spec":"server:stub","state":"/s"}'`]] as const)
  test(`owner-asks: an agent ${what} never sets the goal alarm off and never gets it`, async () => {
    const g = (await oa.ingest(msg(`141-${what}`, `order the tasks and answer the chat ${what}`), T0))!;
    const bot = await agent(["answer"], `Goal: G${g}\n`); db().run(`UPDATE agents SET ${column} WHERE id = ?`, [bot.id]);
    const L = oa.linksOf(g)[0]!.at, alarms = () => toRoot().filter((m) => m.subject === `G${g} stalling`);
    blocks(bot.id, "the owner's next message", L + 60_000); await oa.ownerTick(L + 2 * 60_000); await oa.ownerTick(L + 136 * 60_000);
    expect(alarms()).toHaveLength(0); expect(toAgentMsgs(bot.id)).toHaveLength(0); expect(notified).toHaveLength(0); expect(oa.goalById(g)!.status).not.toBe("stuck");
    const a = await agent(["order"], `Goal: G${g}\n`), A = oa.linksOf(g).find((l) => l.agent === a.name)!.at;
    await oa.ownerTick(A + 91 * 60_000); // the job beside it still gets the alarm, and the bot is not in the list
    expect(toAgentMsgs(a.id)).toHaveLength(1); expect(toAgentMsgs(bot.id)).toHaveLength(0); expect(alarms()).toHaveLength(1); expect(alarms()[0]!.body).toContain(a.name); expect(alarms()[0]!.body).not.toContain(bot.name);
  });
test("owner-asks: an agent that waits for its first prompt is no stall; once it has one, it is", async () => {
  const g = (await oa.ingest(msg("142", "test the life of an agent from start to end"), T0))!;
  const a = await agent(["answer the first prompt", "report it"], undefined, g), L = oa.linksOf(g)[0]!.at;
  st.emit({ agent: a.id, type: "TurnStarted", data: { turn: "boot" }, source: "mod", ts: L }); st.flush();
  blocks(a.id, "no prompt arrived", L + 60_000); await oa.ownerTick(L + 2 * 60_000); await oa.ownerTick(L + 50 * 60_000);
  expect(toRoot().filter((m) => m.subject === `G${g} stalling`)).toHaveLength(0); expect(toAgentMsgs(a.id)).toHaveLength(0);
  rt.enqueueMessage(rt.byName("root")!, rt.byName(a.name)!, "T1: answer this", "task", null, undefined, L + 50 * 60_000);
  st.emit({ agent: a.id, type: "StatusReported", data: { phase: "progress", doing: "answers" }, source: "mcp", ts: L + 51 * 60_000 }); st.flush();
  await oa.ownerTick(L + 94 * 60_000); expect(toAgentMsgs(a.id)).toHaveLength(0); // the clock starts at the prompt
  await oa.ownerTick(L + 96 * 60_000); expect(toAgentMsgs(a.id)).toHaveLength(1); expect(toAgentMsgs(a.id)[0]!.body).toContain("no step closed for 46 min");
});
test("owner-asks: an agent without a brief that worked and then blocked is a stall", async () => {
  const g = (await oa.ingest(msg("143", "measure the disk before the move"), T0))!;
  const a = await agent(["measure"], undefined, g), L = oa.linksOf(g)[0]!.at;
  st.emit({ agent: a.id, type: "TurnStarted", data: { turn: "boot" }, source: "mod", ts: L }); st.emit({ agent: a.id, type: "ToolFinished", data: { tool: "Bash", target: "df -h" }, source: "mod", ts: L + 1000 }); st.flush();
  blocks(a.id, "the disk is not mounted", L + 60_000); await oa.ownerTick(L + 2 * 60_000);
  expect(toRoot().filter((m) => m.subject === `G${g} stalling`)).toHaveLength(1);
});
test("owner-asks: root links a finished (archived) agent's closed job", async () => {
  const g = (await oa.ingest(msg("131", "write more drawn cards per company type"), T0))!;
  const a = await agent(["cards", "grid"]);
  db().run("UPDATE agents SET archived_at = ? WHERE id = ?", [T0 + 1, a.id]);
  expect((await call("root", "POST", `/owner-goals/${g}/link`, { agent: a.name })).status).toBe(200);
  expect(oa.linksOf(g).map((l) => l.agent)).toEqual([a.name]);
  expect(oa.itemsOf(g).filter((i) => i.origin === "brief")).toHaveLength(2);
});

test("owner-asks: root links an owner item to a step that already has its brief item (no unique-constraint 500)", async () => {
  reply = () => '{"kind":"goal","list":["make the limits adjustable in the app"],"about":null}';
  const g = (await oa.ingest(msg("90", "make the limits adjustable in the app"), T0))!;
  reply = () => '{"kind":"goal","list":[],"about":null}';
  const a = await agent(["config", "web control"]);
  expect(oa.rootLink(g, a.name)).toMatchObject({ id: g });
  const owner = oa.itemsOf(g).find((x) => x.origin === "owner")!;
  expect(oa.itemsOf(g).some((x) => x.origin === "brief" && x.step_n === 2)).toBe(true);
  const r = await j(call("root", "POST", `/owner-items/${owner.id}/link`, { agent: a.name, step: 2 }));
  expect(r.status).toBe(200);
  const items = oa.itemsOf(g);
  expect(items.find((x) => x.id === owner.id)).toMatchObject({ agent: a.name, step_n: 2 });
  expect(items.filter((x) => x.step_n === 2).length).toBe(1);
});

test("owner-asks: a brief line that names an open ticket of the goal links the job to the ticket, not the parent", async () => {
  const g = (await oa.ingest(msg("700", "ship the export feature"), T0))!, t = ticket(g, "export button");
  const a = await agent(["button"], `# Brief\nGoal: G${t}\n`, g);
  expect(oa.linksOf(t).map((l) => [l.agent, l.how])).toEqual([[a.name, "cited"]]);
  expect(oa.linksOf(g)).toEqual([]);
});

test("owner-asks: a done report closes the open tickets that have no job, then the parent", async () => {
  const g = (await oa.ingest(msg("701", "ship the import feature"), T0))!, t = ticket(g, "import button");
  const a = await agent(["button"], undefined, g);
  await finish(a.name, 1);
  expect(oa.goalById(t)).toMatchObject({ status: "done", drop_reason: `with G${g}: no job of its own` });
  expect(oa.goalById(t)!.done_at).not.toBeNull();
  expect(oa.goalById(g)!.status).toBe("done");
});

test("owner-asks: a done report leaves a ticket open while another job on the parent is open", async () => {
  const g = (await oa.ingest(msg("702", "ship the search feature"), T0))!, t = ticket(g, "search box");
  const a = await agent(["box"], undefined, g);
  await agent(["index"], undefined, g);
  await finish(a.name, 1);
  expect(oa.goalById(t)!.status).toBe("open");
  expect(oa.goalById(g)!.status).not.toBe("done");
});

test("owner-asks: a failed report closes no ticket", async () => {
  const g = (await oa.ingest(msg("703", "ship the print feature"), T0))!, t = ticket(g, "print view");
  const a = await agent(["view"], undefined, g);
  expect((await call(a.name, "POST", "/report", { summary: "it failed", state: "failed" })).status).toBe(200);
  expect(oa.goalById(t)!.status).toBe("open");
});

test("owner-asks: a parent with an open ticket and no open job leaves doing (member done, lead gone)", async () => {
  const ao = await import("../src/net/ageout");
  const g = (await oa.ingest(msg("704", "ship the share feature"), T0))!, t = ticket(g, "share link");
  const lead = await agent(["lead it"], undefined, g), member = await agent(["link"], undefined, g);
  await finish(member.name, 1);
  const goneAt = Date.now();
  st.emit({ agent: lead.id, type: "AgentGone", data: { reason: "other" }, source: "mod", ts: goneAt }); st.flush();
  expect(oa.goalById(g)!.status).toBe("doing");
  expect(ao.closeGoneJobs(goneAt + ao.GONE_JOB_MS)).toContain(lead.name);
  expect(oa.goalById(g)!.status).toBe("open");
  expect(oa.goalById(t)!.status).toBe("open");
});

// ---------- one owner-goal helper (works-projects go-live): a goal under a project is the owner's own goal; a project row is not ----------
const mkProject = (title: string, status = "open") => Number(db().run("INSERT INTO owner_goals (source, msg_id, text, title, status, created_at, updated_at, kind) VALUES ('root', ?, ?, ?, ?, 1, 1, 'project')", [`proj-${title}`, `the ${title} project`, title, status]).lastInsertRowid);

test("owner-goal: the helper says yes on top and under a project, no for a project and a ticket", async () => {
  const p = mkProject("Orchard");
  const g = (await oa.ingest(msg("og1", "plant the apple trees in the orchard rows"), T0))!, h = (await oa.ingest(msg("og2", "paint the orchard fence white"), T0))!;
  oa.goalParent(g, p, "root");
  const t = ticket(h, "buy the paint");
  expect([g, h, p, t].map((x) => oa.isOwnerGoal(oa.goalById(x)!))).toEqual([true, true, false, false]);
  const sql = (db().query(`SELECT id FROM owner_goals WHERE ${oa.ownerGoalSql()} ORDER BY id`).all() as { id: number }[]).map((r) => r.id);
  expect(sql).toEqual([g, h]); // the SQL and the JS say the same
});

test("owner-goal: coverage checks a goal under a project, never the project row", async () => {
  const p = mkProject("Beehive");
  const g = (await oa.ingest(msg("og3", "build the hive stand and also the smoker and the veil"), T0))!;
  oa.goalParent(g, p, "root");
  const a = await agent(["stand", "smoker"], `Goal: G${g}\n`);
  const end = await finish(a.name, 2);
  db().run("UPDATE owner_goals SET status = 'open' WHERE id = ?", [g]);
  uncovered("the veil");
  await oa.coverageTick(end + 11 * MIN);
  expect(coverCalls).toBe(1);
  expect(pings().length).toBe(1);
  expect(oa.goalById(p)!.coverage_at).toBeNull();
});

test("owner-goal: a project with an open epic is not dropped or archived; a closed project takes no new epic", async () => {
  const p = mkProject("Kitchen"), e = (await oa.ingest(msg("og4", "replace the kitchen tap in the sink"), T0))!;
  oa.goalParent(e, p, "root");
  const drop = oa.rootDrop(p, "not wanted") as { error: string; status: number };
  expect(drop.status).toBe(409); expect(drop.error).toContain(`G${e}`);
  expect(oa.goalById(p)!.status).toBe("open");
  const arch = pj.archiveProject(p, "drop", "", "root") as { error: string; status: number };
  expect(arch.status).toBe(409); expect(oa.goalById(p)!.status).toBe("open");
  const closed = mkProject("Attic", "done");
  const ne = pj.newEpic(closed, "insulate the attic roof beams", "root") as { error: string; status: number };
  expect(ne.status).toBe(409); expect(ne.error).toContain("refused");
  expect(db().query("SELECT COUNT(*) AS n FROM owner_goals WHERE parent_id = ?").get(closed)).toEqual({ n: 0 });
  oa.rootDrop(e, "not wanted"); // with no open epic the project drops
  expect((oa.rootDrop(p, "not wanted") as { status: string }).status).toBe("dropped");
});

test("owner-goal: digest, cleanup and merge plan leave project rows out", async () => {
  const p = mkProject("Greenhouse");
  db().run("UPDATE owner_goals SET created_at = ?, updated_at = ? WHERE id = ?", [T0 - 3 * 86_400_000, T0, p]);
  const g = (await oa.ingest(msg("og5", "water the seedlings every morning"), T0))!;
  oa.goalParent(g, p, "root");
  const d = new Date(2026, 10, 25, 10, 0).getTime();
  db().run("UPDATE owner_goals SET updated_at = ? WHERE id IN (?, ?)", [d, p, g]);
  const sent = oa.ownerDeps.send; oa.ownerDeps.send = () => true;
  try { const md = oa.digestTick(d + 12 * 3_600_000, "21:30")!; expect(md).toContain("1 without a job"); expect(md).not.toContain("Greenhouse"); expect(md).not.toContain("greenhouse project"); }
  finally { oa.ownerDeps.send = sent; }
  const c = oa.goalCleanup(false, T0 + 3 * 86_400_000);
  expect(c.noJob.map((x) => x.id)).toEqual([g]); expect(c.scanned).toBe(1);
  calls = []; await oa.mergePlan(T0 + 1000);
  expect(calls.join("\n")).not.toContain("Greenhouse");
});
