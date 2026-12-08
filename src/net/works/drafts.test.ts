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
const { applyDraftOp, draftPatch, draftNeeded, postsDraft, DRAFT_NEEDED, _setEditWindow } = await import("./drafts");
const st = await import("../store");
import type { Env } from "../../core/http";
import type { DraftState } from "./drafts";

const app = new Hono<Env>(); const api = new Hono<Env>(); worksRoutes(api); app.route("/api/v1", api);
const req = (path: string, init?: RequestInit) => app.request("/api/v1" + path, init);
const json = (method: string, body: unknown, token?: string) => ({ method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const tickets = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, title: `Ticket ${i + 1}`, kind: "story", points: 2 }));
const ACTIONS = [{ id: "create", label: "Create tickets", primary: true }, { id: "copy", label: "Copy as markdown" }];

let agent: { id: string; token: string };
beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); ownerReset(); agent = createAgent({ name: "writer", by: "t" }); });

async function open(n = 8): Promise<DraftState> {
  const r = await req("/agentnet/works/draft", json("POST", { op: "open", kind: "tickets", title: "Sign-in tickets", meta: { project: "ABC" }, items: tickets(n), actions: ACTIONS }, agent.token));
  expect(r.status).toBe(200);
  const a = (await r.json()) as { id: number; chip: string; status: string; rev: number; next: string };
  expect(a.next).toContain("Do not paste the list");
  return panel(a.id);
}
const panel = async (id: number) => ((await (await req(`/agentnet-panel/works/${id}/draft`)).json()) as { draft: DraftState }).draft;
const tool = (b: object) => req("/agentnet/works/draft", json("POST", b, agent.token));
const inbox = () => db().query("SELECT body FROM messages WHERE to_agent = ? ORDER BY id").all(agent.id) as { body: string }[];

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
  test("an agent opens a draft: not a tracked work, listed under drafts, chat attached, events sent", async () => {
    const seen: { type: string }[] = []; const off = onWorksEvent((e) => seen.push(e));
    const d = await open();
    off();
    expect(d).toMatchObject({ kind: "tickets", title: "Sign-in tickets", agent: "writer", status: "open", state: "open", rev: 1, run: null, parent: null });
    expect(d.items.length).toBe(8);
    expect(d.chip).toMatch(/^:ref\[[A-Za-z0-9]{12} Sign-in tickets\]$/); // the chip the agent writes instead of the list
    const ref = await (await req(`/agentnet-panel/refs/${d.chip!.slice(5, 17)}`)).json() as { ref: { workId: number } };
    expect(ref.ref.workId).toBe(d.id); // a click opens the draft's panel
    const works = await (await req("/agentnet-panel/works")).json() as { works: unknown[] };
    expect(works.works).toEqual([]); // never under Current, never a suggestion
    const drafts = await (await req("/agentnet-panel/works/drafts")).json() as { drafts: { id: number; agent: string; title: string }[] };
    expect(drafts.drafts).toEqual([expect.objectContaining({ id: d.id, agent: "writer", title: "Sign-in tickets" })]);
    expect(seen.map((e) => e.type)).toEqual(["work", "work-draft"]);
    expect((await tool({ op: "get", id: d.id, token: undefined }) as Response).status).toBe(200);
    expect((await req("/agentnet/works/draft", json("POST", { op: "get", id: d.id }))).status).toBe(401);
    expect((await tool({ op: "nope" })).status).toBe(400);
  });
  test("three agent updates change the same draft in place; rev rises; ready asks the owner", async () => {
    const d = await open();
    expect((await tool({ op: "update", id: d.id, set: [{ id: "t9", title: "Ticket 9", kind: "bug" }] })).status).toBe(200);
    expect((await tool({ op: "update", id: d.id, set: [{ id: "t2", title: "Ticket 2, sharper" }] })).status).toBe(200);
    const last = await (await tool({ op: "update", id: d.id, remove: ["t5"], ready: true })).json() as { id: number; status: string; rev: number };
    expect(last).toEqual({ id: d.id, status: "waiting", rev: 4 });
    const p = await panel(d.id);
    expect(p.items.map((i) => i.id)).toEqual(["t1", "t2", "t3", "t4", "t6", "t7", "t8", "t9"]);
    expect(p.items[1]!.title).toBe("Ticket 2, sharper");
    expect((await (await tool({ op: "update", id: d.id, title: "Sign-in, v2" })).json() as { status: string }).status).toBe("open"); // without ready: back to open
    const other = createAgent({ name: "other", by: "t" });
    expect((await req("/agentnet/works/draft", json("POST", { op: "update", id: d.id, remove: ["t1"] }, other.token))).status).toBe(403);
    expect((await tool({ op: "update", id: 999 })).status).toBe(404);
  });
  test("owner edit: status edited, the agent's get answers the edits and moves it back to open", async () => {
    const d = await open();
    const r = await req(`/agentnet-panel/works/${d.id}/draft`, json("PATCH", { op: "set", key: "t3", fields: { title: "Owner title" } }));
    expect(r.status).toBe(200);
    expect(((await r.json()) as { draft: DraftState }).draft).toMatchObject({ status: "edited", edits: 1 });
    const got = await (await tool({ op: "get", id: d.id })).json() as { head: { status: string }; content: { items: { title: string }[] }; ownerEdits: unknown[] };
    expect(got.content.items[2]!.title).toBe("Owner title");
    expect(got.ownerEdits).toEqual([{ key: "t3", fields: { title: "Owner title" } }]);
    expect(got.head.status).toBe("open");
    expect(((await (await tool({ op: "get", id: d.id })).json()) as { ownerEdits: unknown[] }).ownerEdits).toEqual([]); // since the last read
    expect((await req(`/agentnet-panel/works/${d.id}/draft`, json("PATCH", { op: "set", key: "zz", fields: {} }))).status).toBe(400);
    expect((await req(`/agentnet-panel/works/${d.id}/draft`, json("PATCH", { op: "set", key: "t1", fields: { title: "" } }))).status).toBe(400); // the schema holds for the owner too
  });
  test("action: acting, the agent gets one structured prompt (no list), edits refused both sides, result done", async () => {
    const d = await open();
    setOwnerCapable("writer", true);
    const r = await (await req(`/agentnet-panel/works/${d.id}/draft/action`, json("POST", { action: "create" }))).json() as { draft: DraftState };
    expect(r.draft).toMatchObject({ status: "acting", run: { action: "create", state: "running" } });
    const p = ownerTake("writer");
    expect(p.length).toBe(1);
    expect(p[0]!.text).toMatch(/^\[draft-action\] \{"draft":\d+,"action":"create","label":"Create tickets","rev":2,"items":8\}/);
    expect(p[0]!.text).not.toContain("Ticket 3"); // the list is read with work_draft get, never pasted in the chat
    expect((await req(`/agentnet-panel/works/${d.id}/draft/action`, json("POST", { action: "create" }))).status).toBe(409); // one run at a time
    expect((await req(`/agentnet-panel/works/${d.id}/draft/action`, json("POST", { action: "nope" }))).status).toBe(400);
    expect((await req(`/agentnet-panel/works/${d.id}/draft`, json("PATCH", { op: "remove", key: "t1" }))).status).toBe(409);
    const locked = await tool({ op: "update", id: d.id, remove: ["t1"] });
    expect(locked.status).toBe(409);
    expect(await locked.json()).toMatchObject({ status: 409, allowed: ["result", "get"] });
    const done = await (await tool({ op: "result", id: d.id, action: "create", state: "done", note: "8 created", set: [{ id: "t1", key: "ABC-101" }] })).json() as { status: string };
    expect(done.status).toBe("done");
    const after = await panel(d.id);
    expect(after).toMatchObject({ status: "done", state: "closed", run: { action: "create", state: "done", note: "8 created" } });
    expect(after.items[0]!.key).toBe("ABC-101");
    expect(((await (await req("/agentnet-panel/works/drafts")).json()) as { drafts: unknown[] }).drafts).toEqual([]);
    expect((await tool({ op: "close", id: d.id })).status).toBe(409); // done is final
  });
  test("Change asks for the owner's words: no run, the work stays open until the agent posts a new revision (AGENT-722)", async () => {
    const o = await (await tool({ op: "open", kind: "checklist", title: "Own things", items: [{ id: "c1", text: "Fix the label" }], ready: true })).json() as { id: number };
    setOwnerCapable("writer", true);
    expect((await panel(o.id)).actions.find((a) => a.id === "change")!.ask).toBeTruthy(); // the panel opens a text box for it
    const act = (b: object) => req(`/agentnet-panel/works/${o.id}/draft/action`, json("POST", b));
    expect((await act({ action: "change" })).status).toBe(400);               // no words: nothing is sent
    expect((await act({ action: "change", text: "   " })).status).toBe(400);
    expect(ownerTake("writer")).toEqual([]);
    expect((await panel(o.id)).status).toBe("waiting");
    const r = await (await act({ action: "change", text: "Add a second line for the release note" })).json() as { draft: DraftState };
    expect(r.draft).toMatchObject({ status: "edited", state: "open", run: null });
    const p = ownerTake("writer");
    expect(p.length).toBe(1);
    expect(p[0]!.text).toStartWith("[draft-action] ");
    expect(p[0]!.text).toContain("Add a second line for the release note");
    expect(p[0]!.text).toContain('op:"update"');
    expect(p[0]!.text).not.toContain('op:"result"');
    expect((await tool({ op: "result", id: o.id, action: "change", state: "done" })).status).toBe(409); // it cannot end the work
    const got = await (await tool({ op: "get", id: o.id })).json() as { ownerEdits: unknown[] };
    expect(got.ownerEdits).toEqual([{ key: "change", fields: { text: "Add a second line for the release note" } }]);
    const u = await (await tool({ op: "update", id: o.id, set: [{ id: "c2", text: "Release note" }], ready: true })).json() as { status: string };
    expect(u.status).toBe("waiting");                                          // the new revision asks the owner again
    expect((await act({ action: "change", text: "again" })).status).toBe(200);  // and Change works a second time
  });
  test("an agent's own change, edit and another buttons ask for words too", async () => {
    const o = await (await tool({ op: "open", kind: "text", title: "Note", body: "hi", actions: [{ id: "done", label: "Send", primary: true }, { id: "change", label: "Change" }, { id: "another", label: "Another" }, { id: "edit", label: "Edit" }] })).json() as { id: number };
    expect((await panel(o.id)).actions.map((a) => !!a.ask)).toEqual([false, true, true, true]);
  });
  test("a failed result offers Retry; Discard closes and tells the agent; Undo reopens", async () => {
    const d = await open(2);
    await req(`/agentnet-panel/works/${d.id}/draft/action`, json("POST", { action: "copy" }));
    expect((await (await tool({ op: "result", id: d.id, action: "copy", state: "failed", note: "no clipboard" })).json() as { status: string }).status).toBe("failed");
    expect(await panel(d.id)).toMatchObject({ status: "failed", state: "open", run: { state: "failed", note: "no clipboard" } });
    expect((await req(`/agentnet-panel/works/${d.id}/draft/action`, json("POST", { action: "copy" }))).status).toBe(200); // Retry
    await tool({ op: "result", id: d.id, action: "copy", state: "failed" });
    const c = await (await req(`/agentnet-panel/works/${d.id}/draft/close`, { method: "POST" })).json() as { draft: DraftState };
    expect(c.draft).toMatchObject({ status: "closed", state: "closed" });
    expect(inbox().at(-1)!.body).toBe(`[draft-closed] {"draft":${d.id},"by":"owner"}`);
    expect((await tool({ op: "update", id: d.id, remove: ["t1"] })).status).toBe(409);
    const u = await req(`/agentnet-panel/works/${d.id}/draft/reopen`, { method: "POST" });
    expect(u.status).toBe(200);
    expect(inbox().at(-1)!.body).toMatch(/^\[draft-reopened\] \{"draft":\d+,"rev":\d+\}$/);
  });
  test("the agent withdraws its draft with close", async () => {
    const d = await open(1);
    expect(await (await tool({ op: "close", id: d.id, note: "not needed" })).json()).toMatchObject({ id: d.id, status: "closed" });
  });
  test("a tracked work has no draft", async () => {
    const { createWork } = await import("./store");
    const w = createWork("p", null);
    expect((await req(`/agentnet-panel/works/${w.id}/draft`)).status).toBe(404);
  });
});

describe("one line", () => {
  test("owner edits inside 3 s reach the agent as one [draft-edit] line", async () => {
    _setEditWindow(40);
    const d = await open(3);
    for (const [k, t] of [["t1", "a"], ["t2", "b"], ["t1", "c"]] as const) await req(`/agentnet-panel/works/${d.id}/draft`, json("PATCH", { op: "set", key: k, fields: { title: t } }));
    expect(inbox().filter((m) => m.body.startsWith("[draft-edit]"))).toEqual([]);
    await Bun.sleep(80);
    const lines = inbox().filter((m) => m.body.startsWith("[draft-edit]"));
    expect(lines.length).toBe(1);
    expect(lines[0]!.body.split("\n")[0]).toBe(`[draft-edit] {"draft":${d.id},"rev":4,"edits":3}`);
    expect(lines[0]!.body).toContain("t1, t2");
    await req(`/agentnet-panel/works/${d.id}/draft`, json("PATCH", { op: "set", key: "t3", fields: { title: "d" } }));
    await Bun.sleep(80);
    expect(inbox().filter((m) => m.body.startsWith("[draft-edit]")).length).toBe(2); // a later burst is its own line
    _setEditWindow(3000);
  });
  test("an action sends the pending edit line first; none while acting", async () => {
    const d = await open(2);
    await req(`/agentnet-panel/works/${d.id}/draft`, json("PATCH", { op: "set", key: "t1", fields: { title: "x" } }));
    await req(`/agentnet-panel/works/${d.id}/draft/action`, json("POST", { action: "create" }));
    expect(inbox().filter((m) => m.body.startsWith("[draft-edit]")).length).toBe(1);
  });
});

describe("draft-needed", () => {
  const fence = (b: unknown) => "Here it is:\n```ui\n" + JSON.stringify(b) + "\n```";
  test("a reply with a draft block makes exactly one [draft-needed] line for that agent", () => {
    const items = [
      { id: "a1", kind: "assistant" as const, text: fence([{ type: "draft", title: "Note", body: "x" }, { type: "draft", title: "Two", body: "y" }]), ts: 1 },
      { id: "o1", kind: "owner" as const, text: fence({ type: "draft", title: "pasted by the owner", body: "x" }), ts: 2 },
      { id: "a2", kind: "assistant" as const, text: fence({ type: "table", columns: ["a"], rows: [["1"]] }), ts: 3 },
    ];
    expect(draftNeeded("writer", items)).toBe(1);
    expect(inbox().map((m) => m.body)).toEqual([DRAFT_NEEDED]);
  });
  test("draft-state tickets count; created tickets do not", () => {
    expect(postsDraft(fence({ type: "tickets", project: "ABC", tickets: [{ title: "a" }] }))).toBe(true);
    expect(postsDraft(fence({ type: "tickets", state: "draft", tickets: [{ title: "a", key: "ABC-1" }] }))).toBe(true);
    expect(postsDraft(fence({ type: "tickets", project: "ABC", tickets: [{ title: "a", key: "ABC-1" }] }))).toBe(false);
    expect(postsDraft("```ui\nnot json\n```")).toBe(false);
  });
  test("the reader sends it once per reply: the cursor never reads a reply twice", async () => {
    const { processChat } = await import("./tick");
    const items = [{ id: "a1", kind: "assistant" as const, text: fence({ type: "draft", title: "n", body: "b" }), ts: 10 }];
    const read = () => ({ agent: { id: agent.id, name: "writer", project: null, branch: null }, items });
    await processChat(agent.id, read, [], 0);
    await processChat(agent.id, read, [], 0);
    expect(inbox().filter((m) => m.body === DRAFT_NEEDED).length).toBe(1);
  });
});

describe("track", () => {
  test("work_draft track makes one tracked work for the owner's ask, attached to the chat; a second call joins it", async () => {
    const a = await (await tool({ op: "track", title: "Build the sign-in page" })).json() as { id: number; chip: string; status: string };
    expect(a).toMatchObject({ status: "open" });
    expect(a.chip).toMatch(/^:ref\[[A-Za-z0-9]{12} Build the sign-in page\]$/);
    const works = (await (await req("/agentnet-panel/works")).json()) as { works: { id: number; state: string; chats: { agent: string }[] }[] };
    expect(works.works).toEqual([expect.objectContaining({ id: a.id, state: "active", chats: [{ agent: "writer" }] })]);
    expect(db().query("SELECT kind, status, status_by FROM works WHERE id = ?").get(a.id)).toEqual({ kind: "tracked", status: "open", status_by: "agent" });
    expect((await tool({ op: "track" })).status).toBe(400);
  });
  test("in one job, a track after a close makes a new work, and the next track joins that one", async () => {
    const { startJob } = await import("../routes");
    startJob(agent.id, { by: "t", goal: "build two pages", steps: ["build"] });
    const track = async (title: string) => (await (await tool({ op: "track", title })).json()) as { id: number; status: string };
    const first = await track("Build the sign-in page");
    expect((await track("Build the sign-in page")).id).toBe(first.id);
    expect((await tool({ op: "close", id: first.id })).status).toBe(200);
    const second = await track("Build the sign-up page");
    expect(second.id).not.toBe(first.id);
    expect(second.status).toBe("open");
    expect((await track("Build the sign-up page")).id).toBe(second.id);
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
