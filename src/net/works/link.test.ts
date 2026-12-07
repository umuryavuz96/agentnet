// work_draft op link: an agent links design frames and a code plan to a tracked work with one call, and the answer says what the
// Design and Code tabs now show. The owner's case (4 Dec): "make sure to add their designs to sidekick as well" after op track.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-link-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../core/db");
const { createAgent } = await import("../routes");
const { worksRoutes } = await import("./routes");
const { setReadDoor } = await import("../sources/index");
const { fixtureDoor } = await import("./sourceRead");
const { overview, setPicturesRoot } = await import("./pictures");
const { setMarker } = await import("./picturesRoutes");
const st = await import("../store");
import type { Env } from "../../core/http";

const FIX = join(import.meta.dir, "../../../test/fixtures/design");
const pics = mkdtempSync(join(tmpdir(), "an-link-pics-"));
setPicturesRoot(pics);
setMarker(async () => []);
afterAll(() => { setPicturesRoot(null); setReadDoor(null); setMarker(null); rmSync(pics, { recursive: true, force: true }); });

const app = new Hono<Env>(); const api = new Hono<Env>(); worksRoutes(api); app.route("/api/v1", api);
const req = (path: string, init?: RequestInit) => app.request("/api/v1" + path, init);
const json = (method: string, body: unknown, token?: string) => ({ method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const URL1 = "https://www.figma.com/design/SAMPLEFILE/App?node-id=12-1", URL2 = "https://www.figma.com/design/SAMPLEFILE/App?node-id=12-2";

let agent: { id: string; token: string };
const tool = (b: unknown, token = agent.token) => req("/agentnet/works/draft", json("POST", b, token));
beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); setReadDoor(fixtureDoor(FIX)); agent = createAgent({ name: "director", by: "t" }); });
const track = async () => (await (await tool({ op: "track", title: "iOS sign-in" })).json() as { id: number }).id;

describe("work_draft link", () => {
  test("one call links two Figma frames and a plan to a tracked work; the answer says what the tabs show", async () => {
    const id = await track();
    const r = await tool({ op: "link", id, design: { add: [URL1, URL2] }, plan: { nodes: [{ name: "SignInView", group: "Screens", change: "add" }, { name: "AuthAPI", group: "Data", change: "keep" }], edges: [{ from: "SignInView", to: "AuthAPI" }], notes: ["Email field and send code"] } });
    expect(r.status).toBe(200);
    const a = await r.json() as { work: number; design: { frames: { name: string; state: string }[]; added: number; failed: unknown[]; shows: string }; code: { rev: number; approved: boolean; shows: string } };
    expect(a.work).toBe(id);
    expect(a.design.added).toBe(2);
    expect(a.design.failed).toEqual([]);
    expect(a.design.frames.map((f) => f.state)).toEqual(["tracked", "tracked"]);
    expect(a.design.shows).toContain("2 frames");
    expect(a.code).toMatchObject({ rev: 1, approved: false });
    expect(a.code.shows).toContain("your OK");
    expect(overview(id).tracked).toBe(2);
  });

  test("a page link tracks every frame under it (the agent asked); remove by link takes one off", async () => {
    const id = await track();
    const a = await (await tool({ op: "link", id, design: { add: ["SAMPLEFILE/0:1"] } })).json() as { design: { frames: { state: string }[] } };
    expect(a.design.frames.length).toBeGreaterThan(1);
    expect(a.design.frames.every((f) => f.state === "tracked")).toBe(true);
    const n = a.design.frames.length;
    const b = await (await tool({ op: "link", id, design: { remove: [URL1] } })).json() as { design: { frames: unknown[]; removed: number } };
    expect(b.design.removed).toBe(1);
    expect(b.design.frames).toHaveLength(n - 1);
  });

  test("a bare node id resolves against the work's one design file; an image file becomes a frame", async () => {
    const id = await track();
    await tool({ op: "link", id, design: { add: [URL1] } });
    const a = await (await tool({ op: "link", id, design: { add: ["12:3", join(FIX, "SAMPLEFILE/12-4.png")] } })).json() as { design: { frames: { name: string }[]; failed: unknown[] } };
    expect(a.design.failed).toEqual([]);
    expect(a.design.frames).toHaveLength(3);
    expect(a.design.frames.at(-1)!.name).toBe("12-4");
    expect(readFileSync(join(FIX, "SAMPLEFILE/12-4.png")).length).toBeGreaterThan(0);
  });

  test("a bare node id in the same call as a link reads under that link's file", async () => {
    const id = await track();
    const a = await (await tool({ op: "link", id, design: { add: [URL1, "12:3"] } })).json() as { design: { added: number; failed: unknown[] } };
    expect(a.design.failed).toEqual([]);
    expect(a.design.added).toBe(2);
  });

  test("op update on a tracked work points at op link; a chat not attached is refused; nothing to link is a 400", async () => {
    const id = await track();
    const u = await tool({ op: "update", id, set: [] });
    expect(u.status).toBe(404);
    expect(JSON.stringify(await u.json())).toContain("op link");
    const other = createAgent({ name: "stranger", by: "t" });
    expect((await tool({ op: "link", id, design: { add: [URL1] } }, other.token)).status).toBe(403);
    expect((await tool({ op: "link", id })).status).toBe(400);
  });

  test("a frame that cannot be read is named in failed with the reason", async () => {
    const id = await track();
    const a = await (await tool({ op: "link", id, design: { add: ["https://www.figma.com/design/NOFILE/App?node-id=9-9", "/no/such/picture.png"] } })).json() as { design: { added: number; failed: { frame: string; why: string }[] } };
    expect(a.design.added).toBe(0);
    expect(a.design.failed).toHaveLength(2);
    expect(a.design.failed[0]!.why).toContain("not reachable");
  });

  test("a failed link changes neither the work chip nor the Design tab's line (verifier, 4 Dec)", async () => {
    const id = await track();
    setReadDoor(null); // no running agent has the connector
    const a = await (await tool({ op: "link", id, design: { add: [URL1, join(FIX, "SAMPLEFILE/12-4.png")] } })).json() as { design: { added: number; failed: { why: string }[] } };
    expect(a.design.added).toBe(1);
    expect(a.design.failed[0]!.why).toContain("not reachable");
    const w = await (await req(`/agentnet-panel/works/${id}`)).json() as { work: { chip: { label: string } } };
    expect(w.work.chip.label).toBe("iOS sign-in");
    const p = await (await req(`/agentnet-panel/works/${id}/pictures`)).json() as { note: string | null };
    expect(p.note).toBeNull();
  });

  test("op close marks a tracked work done for an agent whose chat is attached; another agent is refused", async () => {
    const id = await track();
    const other = createAgent({ name: "stranger", by: "t" });
    expect((await tool({ op: "close", id }, other.token)).status).toBe(403);
    const r = await tool({ op: "close", id, note: "test work" });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ id, status: "done" });
    const w = await (await req(`/agentnet-panel/works/${id}`)).json() as { work: { state: string } };
    expect(w.work.state).toBe("done");
  });
});

describe("a saved plan always has its Code tab (G578, AGENT-683)", () => {
  // the owner's case: the chat's folder is no repository, so no source reads code. Plan revision 2 was saved and nothing showed.
  test("with no code source for the folder, the work shows Code once a plan is saved, and the plan waits for approval", async () => {
    agent = createAgent({ name: "nogit", by: "t", project: pics });
    const id = await track();
    const tabs = async () => ((await (await req("/agentnet-panel/works")).json()) as { works: { id: number; tabs: { id: string; rows?: number }[] }[] }).works.find((w) => w.id === id)!.tabs.filter((t) => t.rows !== 0).map((t) => t.id);
    expect(await tabs()).not.toContain("code");
    const a = await (await tool({ op: "link", id, plan: { nodes: [{ name: "SignInView", change: "add" }], edges: [] } })).json() as { tabs: string[] };
    expect(a.tabs).toContain("code");
    expect(await tabs()).toContain("code");
    const g = await (await req(`/agentnet-panel/works/${id}/graph`)).json() as { plan: { rev: number; approvedAt: number | null }; diff: unknown };
    expect([g.plan.rev, g.plan.approvedAt, g.diff]).toEqual([1, null, null]);
  });
});
