import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-drafts-"));
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../../core/db");
const { createAgent } = await import("../routes");
const { worksRoutes } = await import("./routes");
const { onWorksEvent } = await import("./events");
const { ownerReset, ownerTake, setOwnerCapable } = await import("../ownerPlugin");
const { applyDraftOp, draftPatch } = await import("./drafts");
const st = await import("../store");
import type { Env } from "../../core/http";
import type { DraftState } from "./drafts";

const app = new Hono<Env>(); const api = new Hono<Env>(); worksRoutes(api); app.route("/api/v1", api);
const req = (path: string, init?: RequestInit) => app.request("/api/v1" + path, init);
const json = (method: string, body: unknown, token?: string) => ({ method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const tickets = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, title: `Ticket ${i + 1}`, kind: "story", points: 2 }));
const ACTIONS = [{ id: "create", label: "Create tickets", primary: true }, { id: "copy", label: "Copy as markdown" }];

let agent: { id: string; token: string };
beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); ownerReset(); process.env.AGENTNET_WORKS = "1"; agent = createAgent({ name: "writer", by: "t" }); });
afterEach(() => { delete process.env.AGENTNET_WORKS; });

async function open(n = 8): Promise<DraftState> {
  const r = await req("/agentnet/works/draft", json("POST", { op: "open", kind: "tickets", title: "Sign-in tickets", meta: { project: "ABC" }, items: tickets(n), actions: ACTIONS }, agent.token));
  expect(r.status).toBe(200);
  return ((await r.json()) as { draft: DraftState }).draft;
}

describe("draft ops (pure)", () => {
  const base = { items: tickets(3), title: "x" };
  test("set upserts by id, keeps order; new ids go last", () => {
    const r = applyDraftOp(base, { set: [{ id: "t2", title: "Two" }, { id: "t9", title: "Nine" }] });
    expect(r.items.map((i) => [i.id, i.title])).toEqual([["t1", "Ticket 1"], ["t2", "Two"], ["t3", "Ticket 3"], ["t9", "Nine"]]);
    expect(r.items[1]).toMatchObject({ kind: "story", points: 2 }); // a set merges fields, it does not drop the others
  });
  test("remove and order; an order that names unknown ids keeps the rest at the end", () => {
    const r = applyDraftOp(base, { remove: ["t1"], order: ["t3", "zz"] });
    expect(r.items.map((i) => i.id)).toEqual(["t3", "t2"]);
  });
  test("an item without an id gets the next free one", () => {
    const r = applyDraftOp({ items: [{ id: "i1", text: "a" }], title: "x" }, { set: [{ text: "b" }] });
    expect(r.items.map((i) => i.id)).toEqual(["i1", "i2"]);
  });
  test("bad input is refused with a reason", () => {
    expect(() => applyDraftOp(base, { set: [{ id: "t1", title: "x".repeat(5000) }] })).toThrow(/too big/);
    expect(() => applyDraftOp(base, { set: Array.from({ length: 61 }, (_, i) => ({ id: "n" + i })) })).toThrow(/60/);
  });
  test("owner patch: set fields, remove, move", () => {
    expect(draftPatch(base.items, { op: "set", key: "t2", fields: { title: "Edited" } }).find((i) => i.id === "t2")!.title).toBe("Edited");
    expect(draftPatch(base.items, { op: "remove", key: "t2" }).map((i) => i.id)).toEqual(["t1", "t3"]);
    expect(draftPatch(base.items, { op: "move", key: "t3", to: 0 }).map((i) => i.id)).toEqual(["t3", "t1", "t2"]);
    expect(() => draftPatch(base.items, { op: "set", key: "nope", fields: {} })).toThrow(/no item/);
  });
});

describe("draft routes", () => {
  test("off: 404 while AGENTNET_WORKS is not 1", async () => {
    delete process.env.AGENTNET_WORKS;
    expect((await req("/agentnet/works/draft", json("POST", { op: "get", id: 1 }, agent.token))).status).toBe(404);
    expect((await req("/agentnet-panel/works/drafts")).status).toBe(404);
  });
  test("an agent opens a draft: not a project work, listed under drafts, chat attached, event sent", async () => {
    const seen: unknown[] = []; const off = onWorksEvent((e) => seen.push(e));
    const d = await open();
    off();
    expect(d).toMatchObject({ kind: "tickets", title: "Sign-in tickets", agent: "writer", state: "open", rev: 1, run: null });
    expect(d.items.length).toBe(8);
    expect(d.chip).toMatch(/^:ref\[[A-Za-z0-9]{12} Sign-in tickets\]$/); // the chip the agent writes instead of the list
    const ref = await (await req(`/agentnet-panel/refs/${d.chip!.slice(5, 17)}`)).json() as { ref: { workId: number } };
    expect(ref.ref.workId).toBe(d.id); // a click opens the draft's panel
    const works = await (await req("/agentnet-panel/works")).json() as { works: unknown[] };
    expect(works.works).toEqual([]); // never under Current, never a suggestion
    const drafts = await (await req("/agentnet-panel/works/drafts")).json() as { drafts: { id: number; agent: string; title: string }[] };
    expect(drafts.drafts).toEqual([expect.objectContaining({ id: d.id, agent: "writer", title: "Sign-in tickets" })]);
    expect(seen).toContainEqual(expect.objectContaining({ type: "work-draft", id: d.id, agent: "writer", state: "open" }));
    expect((await req("/agentnet/works/draft", json("POST", { op: "open", kind: "nope", title: "x", items: [] }, agent.token))).status).toBe(400);
    expect((await req("/agentnet/works/draft", json("POST", { op: "get", id: d.id }))).status).toBe(401);
  });
  test("three agent updates change the same draft in place; rev rises; the panel reads it", async () => {
    const d = await open();
    const up = (b: object) => req("/agentnet/works/draft", json("POST", { op: "update", id: d.id, ...b }, agent.token));
    expect((await up({ set: [{ id: "t9", title: "Ticket 9", kind: "bug" }] })).status).toBe(200);
    expect((await up({ set: [{ id: "t2", title: "Ticket 2, sharper" }] })).status).toBe(200);
    const last = await (await up({ remove: ["t5"] })).json() as { draft: DraftState };
    expect(last.draft.rev).toBe(4);
    expect(last.draft.items.map((i) => i.id)).toEqual(["t1", "t2", "t3", "t4", "t6", "t7", "t8", "t9"]);
    const panel = await (await req(`/agentnet-panel/works/${d.id}/draft`)).json() as { draft: DraftState };
    expect(panel.draft.items[1]!.title).toBe("Ticket 2, sharper");
    const other = createAgent({ name: "other", by: "t" });
    expect((await req("/agentnet/works/draft", json("POST", { op: "update", id: d.id, remove: ["t1"] }, other.token))).status).toBe(403);
  });
  test("owner edit: draft changes, the agent gets a short note, the agent's next get sees it", async () => {
    const d = await open();
    const r = await req(`/agentnet-panel/works/${d.id}/draft`, json("PATCH", { op: "set", key: "t3", fields: { title: "Owner title" } }));
    expect(r.status).toBe(200);
    const msg = db().query("SELECT body FROM messages WHERE to_agent = ? ORDER BY id DESC LIMIT 1").get(agent.id) as { body: string };
    expect(msg.body).toContain(`draft ${d.id}`); expect(msg.body).toContain("t3"); expect(msg.body).toContain("Owner title");
    const got = await (await req("/agentnet/works/draft", json("POST", { op: "get", id: d.id }, agent.token))).json() as { draft: DraftState };
    expect(got.draft.items[2]!.title).toBe("Owner title");
    expect(got.draft.edits).toBe(1);
    expect((await req(`/agentnet-panel/works/${d.id}/draft`, json("PATCH", { op: "set", key: "zz", fields: {} }))).status).toBe(400);
  });
  test("action: running, the agent gets one structured prompt (no list), result done closes the draft", async () => {
    const d = await open();
    setOwnerCapable("writer", true);
    const r = await (await req(`/agentnet-panel/works/${d.id}/draft/action`, json("POST", { action: "create" }))).json() as { draft: DraftState };
    expect(r.draft.run).toMatchObject({ action: "create", state: "running" });
    const p = ownerTake("writer");
    expect(p.length).toBe(1);
    expect(p[0]!.text).toMatch(/^\[draft-action\] \{"draft":\d+,"action":"create","label":"Create tickets","rev":1,"items":8\}/);
    expect(p[0]!.text).not.toContain("Ticket 3"); // the list is read with work_draft get, never pasted in the chat
    expect((await req(`/agentnet-panel/works/${d.id}/draft/action`, json("POST", { action: "create" }))).status).toBe(409); // one run at a time
    expect((await req(`/agentnet-panel/works/${d.id}/draft/action`, json("POST", { action: "nope" }))).status).toBe(400);
    const done = await (await req("/agentnet/works/draft", json("POST", { op: "result", id: d.id, action: "create", state: "done", note: "8 created", set: [{ id: "t1", key: "ABC-101" }] }, agent.token))).json() as { draft: DraftState };
    expect(done.draft.run).toMatchObject({ action: "create", state: "done", note: "8 created" });
    expect(done.draft.state).toBe("closed");
    expect(done.draft.items[0]!.key).toBe("ABC-101");
    const drafts = await (await req("/agentnet-panel/works/drafts")).json() as { drafts: unknown[] };
    expect(drafts.drafts).toEqual([]);
  });
  test("a failed result keeps the draft open for a retry; the owner can close it", async () => {
    const d = await open(2);
    await req(`/agentnet-panel/works/${d.id}/draft/action`, json("POST", { action: "copy" }));
    const f = await (await req("/agentnet/works/draft", json("POST", { op: "result", id: d.id, action: "copy", state: "failed", note: "no clipboard" }, agent.token))).json() as { draft: DraftState };
    expect(f.draft).toMatchObject({ state: "open", run: { state: "failed", note: "no clipboard" } });
    const c = await (await req(`/agentnet-panel/works/${d.id}/draft/close`, { method: "POST" })).json() as { draft: DraftState };
    expect(c.draft.state).toBe("closed");
    expect((await req("/agentnet/works/draft", json("POST", { op: "update", id: d.id, remove: ["t1"] }, agent.token))).status).toBe(409);
  });
  test("a project work has no draft", async () => {
    const { createWork } = await import("./store");
    const w = createWork("p", null);
    expect((await req(`/agentnet-panel/works/${w.id}/draft`)).status).toBe(404);
  });
});

describe("chat brief rule", () => {
  test("every session is told to update an open draft and reply with its chip, within the brief's size", async () => {
    const { chatBrief, CHAT_BRIEF_MAX } = await import("../../core/chatKinds");
    const b = chatBrief();
    expect(b).toContain("work_draft"); expect(b).toContain("never the list again"); expect(b).toContain("[draft-action]");
    expect(b.length).toBeLessThanOrEqual(CHAT_BRIEF_MAX);
  });
});

describe("auth", () => {
  test("the agent route is an agent path: the panel guard lets agent tokens through to their own check", async () => {
    const { agentPath } = await import("../routes");
    expect(agentPath("/api/v1/agentnet/works/draft")).toBe(true);
  });
});
