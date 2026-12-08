// The one status writer (docs/plans/sidekick-architecture.md 4.2, 4.3, 5; checks A4 to A7 and A22).
import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-status-"));
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../../core/db");
const { createAgent } = await import("../routes");
const { worksRoutes } = await import("./routes");
const { onWorksEvent } = await import("./events");
const { KINDS } = await import("./kinds");
const { TRANSITIONS, created, migrateWorks, setStatus, NO_RESULT_MS } = await import("./status");
const { sweepDrafts } = await import("./drafts");
const { attachChat, createWork } = await import("./store");
const { setOwnerCapable } = await import("../ownerPlugin");
const st = await import("../store");
import type { Env } from "../../core/http";
import type { Status, By } from "./model";
import type { WorkEvent } from "./api";

const app = new Hono<Env>(); const api = new Hono<Env>(); worksRoutes(api); app.route("/api/v1", api);
const post = (path: string, body: unknown, token?: string) => app.request("/api/v1" + path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
let agent: { id: string; token: string };
beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); agent = createAgent({ name: "writer", by: "t" }); });

const STATUSES: Status[] = ["open", "waiting", "edited", "acting", "done", "failed", "closed"];
const BYS: By[] = ["owner", "agent", "service"];
/** A work of `kind` already at `status`, written as a row (a test fixture, not a move). */
const at = (kind: string, status: Status) => (db().query("INSERT INTO works (title, project, created_at, updated_at, kind, status, agent) VALUES ('w', NULL, 1, 1, ?, ?, 'writer') RETURNING id").get(kind, status) as { id: number }).id;
const statusOf = (id: number) => (db().query("SELECT status, rev FROM works WHERE id = ?").get(id) as { status: Status; rev: number });
const inTable = (from: Status | null, to: Status, by: By, kind: string) => TRANSITIONS.some((t) => t.from === from && t.to === to && t.by === by && (!t.kinds || t.kinds.includes(kind)));

describe("transitions", () => {
  test("every row of the table passes; every pair not in it throws 409 with the allowed moves", () => {
    let pass = 0, refused = 0;
    for (const k of KINDS) for (const from of [null, ...STATUSES]) for (const to of STATUSES) for (const by of BYS) {
      const legal = inTable(from, to, by, k.id) && k.states.includes(to) && (from === null || k.states.includes(from));
      if (from !== null && !k.states.includes(from)) continue;   // a kind never holds a status it does not use
      const id = from === null ? (db().query("INSERT INTO works (title, project, created_at, updated_at, kind) VALUES ('w', NULL, 1, 1, ?) RETURNING id").get(k.id) as { id: number }).id : at(k.id, from);
      const move = () => (from === null ? created(id, to, by) : setStatus(id, to, by, "test"));
      if (legal) { move(); expect(statusOf(id).status).toBe(to); pass++; }
      else { let err: unknown; try { move(); } catch (e) { err = e; } expect(err).toMatchObject({ status: 409 }); expect(statusOf(id).status).toBe(from ?? "open"); refused++; }
    }
    // each row of the table was exercised: rows x kinds they cover
    const rows = TRANSITIONS.reduce((n, t) => n + KINDS.filter((k) => (!t.kinds || t.kinds.includes(k.id)) && k.states.includes(t.to) && (t.from === null || k.states.includes(t.from))).length, 0);
    expect(pass).toBe(rows);
    expect(refused).toBeGreaterThan(pass);
  });
  test("a refusal names the status and the moves that would pass", () => {
    const id = at("text", "done");
    let err: { extra?: { current: string; allowed: string[] } } = {};
    try { setStatus(id, "open", "agent"); } catch (e) { err = e as typeof err; }
    expect(err.extra).toEqual({ current: "done", allowed: [] });
    const w = at("text", "acting");
    try { setStatus(w, "closed", "owner"); } catch (e) { err = e as typeof err; }
    expect(err.extra?.allowed).toEqual([]);
    try { setStatus(w, "closed", "agent"); } catch (e) { err = e as typeof err; }
    expect(err.extra?.allowed).toEqual(["done", "failed"]);
  });
});

describe("one writer", () => {
  test("works.status is written in src/net/works/status.ts only", async () => {
    const out = Bun.spawnSync(["grep", "-rlE", "UPDATE works SET[^;]*\\bstatus *=", "src/net", "--include=*.ts"], { cwd: join(import.meta.dir, "../../..") });
    expect(out.stdout.toString().trim().split("\n")).toEqual(["src/net/works/status.ts"]);
    const scoped = Bun.spawnSync(["grep", "-rlE", "SET[^;]*\\bstatus *=", "src/net/works", "--include=*.ts"], { cwd: join(import.meta.dir, "../../..") });
    expect(scoped.stdout.toString().trim().split("\n")).toEqual(["src/net/works/status.ts"]);
  });
});

describe("one event", () => {
  test("a status move emits exactly one work event whose head has the new status and the new rev", () => {
    const id = at("tickets", "open");
    const seen: WorkEvent[] = []; const off = onWorksEvent((e) => { if (e.type === "work") seen.push(e); });
    const h = setStatus(id, "waiting", "agent", "ready");
    off();
    expect(seen.length).toBe(1);
    expect(seen[0]!.head).toMatchObject({ id, status: "waiting", statusBy: "agent", statusReason: "ready", needsOwner: true, rev: 2 });
    expect(seen[0]).toMatchObject({ rev: 2, changed: ["status"] });
    expect(h.rev).toBe(2);
  });
  test("one route op is one work event: an owner edit moves to edited and carries the content", async () => {
    const a = await (await post("/agentnet/works/draft", { op: "open", kind: "checklist", title: "x", items: [{ id: "c1", text: "a" }] }, agent.token)).json() as { id: number };
    const seen: WorkEvent[] = []; const off = onWorksEvent((e) => { if (e.type === "work") seen.push(e); });
    await app.request(`/api/v1/agentnet-panel/works/${a.id}/draft`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "set", key: "c1", fields: { text: "b" } }) });
    off();
    expect(seen.map((e) => [e.head.status, e.changed])).toEqual([["edited", ["status", "content"]]]);
  });
});

describe("no result", () => {
  async function acting() {
    const a = await (await post("/agentnet/works/draft", { op: "open", kind: "checklist", title: "x", items: [{ id: "c1", text: "a" }] }, agent.token)).json() as { id: number };
    setOwnerCapable("writer", true);
    await post(`/agentnet-panel/works/${a.id}/draft/action`, { action: "done" });
    expect(statusOf(a.id).status).toBe("acting");
    return { id: a.id, since: (db().query("SELECT status_at FROM works WHERE id = ?").get(a.id) as { status_at: number }).status_at };
  }
  test("acting with no result 60 s after the turn ended becomes failed, with the reason", async () => {
    const { id, since } = await acting();
    const ended = since + 2_000;
    const look = () => ({ gone: false, turnOpen: false, idleSince: ended });
    expect(sweepDrafts(ended + NO_RESULT_MS - 1, look)).toEqual([]);
    expect(statusOf(id).status).toBe("acting");
    expect(sweepDrafts(ended + NO_RESULT_MS, look)).toEqual([{ id, to: "failed" }]);
    expect(db().query("SELECT status, status_by, status_reason FROM works WHERE id = ?").get(id)).toEqual({ status: "failed", status_by: "service", status_reason: "no result reported" });
  });
  test("a turn still open, or a turn that ended before the action, never fails it", async () => {
    const { id, since } = await acting();
    expect(sweepDrafts(since + 10 * NO_RESULT_MS, () => ({ gone: false, turnOpen: true, idleSince: null }))).toEqual([]);
    expect(sweepDrafts(since + 10 * NO_RESULT_MS, () => ({ gone: false, turnOpen: false, idleSince: since - 1 }))).toEqual([]);
    expect(sweepDrafts(since + 10 * NO_RESULT_MS, () => null)).toEqual([]);
    expect(statusOf(id).status).toBe("acting");
  });
  test("a gone agent: acting fails, a live draft closes, an ended one stays", async () => {
    const { id } = await acting();
    const open = await (await post("/agentnet/works/draft", { op: "open", kind: "text", title: "t", body: "b" }, agent.token)).json() as { id: number };
    const moved = sweepDrafts(Date.now(), () => ({ gone: true, turnOpen: false, idleSince: null }));
    expect(moved).toEqual([{ id, to: "failed" }, { id: open.id, to: "closed" }]);
    expect(sweepDrafts(Date.now(), () => ({ gone: true, turnOpen: false, idleSince: null }))).toEqual([]);
  });
});

describe("parent", () => {
  test("a draft opened in a chat of one tracked work shows in that work's Drafts section with its live status", async () => {
    const w = createWork("ABC-1 sign-in", null); created(w.id, "open", "owner");
    attachChat(w.id, agent.id, "writer", null);
    const a = await (await post("/agentnet/works/draft", { op: "open", kind: "tickets", title: "Sign-in tickets", items: [{ id: "t1", title: "Page" }] }, agent.token)).json() as { id: number };
    expect((db().query("SELECT parent FROM works WHERE id = ?").get(a.id) as { parent: number }).parent).toBe(w.id);
    const items = async () => (await (await app.request(`/api/v1/agentnet-panel/works/${w.id}/items`)).json()) as { drafts: { id: number; status: string; kind: string; parent: number }[] };
    expect((await items()).drafts).toEqual([expect.objectContaining({ id: a.id, kind: "tickets", status: "open", parent: w.id })]);
    await post(`/agentnet-panel/works/${a.id}/draft/close`, {});
    expect((await items()).drafts[0]!.status).toBe("closed");
  });
  test("a chat with two tracked works, or none, gives no parent", async () => {
    const none = await (await post("/agentnet/works/draft", { op: "open", kind: "text", title: "t", body: "b" }, agent.token)).json() as { id: number };
    for (const t of ["A", "B"]) { const w = createWork(t, null); attachChat(w.id, agent.id, "writer", null); }
    const two = await (await post("/agentnet/works/draft", { op: "open", kind: "text", title: "t", body: "b" }, agent.token)).json() as { id: number };
    expect(db().query(`SELECT parent FROM works WHERE id IN (${none.id}, ${two.id})`).all()).toEqual([{ parent: null }, { parent: null }]);
  });
});

describe("migration", () => {
  test("an old works table gets the columns and its status from state and the draft's run; a second run changes nothing", () => {
    const d = new Database(":memory:");
    d.run(`CREATE TABLE works (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'active', project TEXT, pinned INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, done_at INTEGER, merged_into INTEGER)`);
    d.run(`CREATE TABLE work_drafts (work_id INTEGER PRIMARY KEY, agent_id TEXT NOT NULL, agent TEXT NOT NULL, kind TEXT NOT NULL, meta_json TEXT NOT NULL DEFAULT '{}',
      items_json TEXT NOT NULL, actions_json TEXT NOT NULL, run_json TEXT, state TEXT NOT NULL DEFAULT 'open', rev INTEGER NOT NULL, edits INTEGER NOT NULL DEFAULT 0, ref_id TEXT, at INTEGER NOT NULL)`);
    const W = (state: string) => (d.query("INSERT INTO works (title, state, created_at, updated_at) VALUES ('w', ?, 5, 7) RETURNING id").get(state) as { id: number }).id;
    const D = (kind: string, state: string, run: string | null, items = "[]", meta = "{}") => { const id = W(state === "closed" ? "done" : "active"); d.run("INSERT INTO work_drafts (work_id, agent_id, agent, kind, meta_json, items_json, actions_json, run_json, state, rev, at) VALUES (?, 'a1', 'writer', ?, ?, ?, '[]', ?, ?, 4, 1)", [id, kind, meta, items, run, state]); return id; };
    const ids = [W("active"), W("paused"), W("done"),
      D("tickets", "open", JSON.stringify({ action: "create", label: "Create", state: "running" })),
      D("tickets", "open", JSON.stringify({ state: "failed" })),
      D("checklist", "closed", JSON.stringify({ state: "done" })),
      D("table", "closed", null),
      D("draft", "open", null, JSON.stringify([{ id: "i1", text: "one" }, { id: "i2", text: "two" }])),
      D("draft", "open", null, "[]", JSON.stringify({ body: "from meta", to: "team" }))];
    migrateWorks(d);
    const rows = d.query("SELECT id, kind, status, rev, agent FROM works ORDER BY id").all() as { kind: string; status: string; rev: number; agent: string | null }[];
    expect(rows.map((r) => r.status)).toEqual(["open", "closed", "done", "acting", "failed", "done", "closed", "open", "open"]);
    expect(rows.map((r) => r.kind)).toEqual(["tracked", "tracked", "tracked", "tickets", "tickets", "checklist", "table", "text", "text"]);
    expect(rows[3]).toMatchObject({ rev: 4, agent: "writer" });
    expect(d.query("SELECT body, items_json, meta_json, kind FROM work_drafts WHERE work_id IN (?, ?) ORDER BY work_id").all(ids[7]!, ids[8]!)).toEqual([
      { body: "one\n\ntwo", items_json: "[]", meta_json: "{}", kind: "text" }, { body: "from meta", items_json: "[]", meta_json: '{"to":"team"}', kind: "text" }]);
    d.run("INSERT INTO works (title, created_at, updated_at, state) VALUES ('later', 1, 1, 'paused')");
    migrateWorks(d);   // the fill runs once: a row written after it keeps the column default
    expect((d.query("SELECT status FROM works WHERE title = 'later'").get() as { status: string }).status).toBe("open");
    expect(d.query("SELECT status FROM works ORDER BY id").all().length).toBe(10);
  });
});

// G669: a head needs the chip only. The tab counts of a work are read for the tracked works of the list, not for every head.
test("the works list reads no tab counts for a work that is not tracked", async () => {
  at("checklist", "open"); at("text", "waiting");
  const spy = spyOn(db(), "query");
  let res: Response, sql: string[] = [];
  try { res = await app.request("/api/v1/agentnet-panel/works"); sql = spy.mock.calls.map((c) => String(c[0])); } finally { spy.mockRestore(); }
  const body = await res!.json() as { heads: { chip: unknown }[] };
  expect(body.heads).toHaveLength(2);
  expect(sql.filter((q) => /work_pictures|work_graphs/.test(q))).toEqual([]);
});
