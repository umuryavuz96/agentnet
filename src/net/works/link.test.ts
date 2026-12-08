// work_draft op link: an agent links design frames and a code plan to a tracked work with one call, and the answer says what the
// Design and Code tabs now show. The owner's case (4 Dec): "make sure to add their designs to sidekick as well" after op track.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
const { frameView, overview, setPicturesRoot } = await import("./pictures");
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

describe("every tracked-work answer says what the panel draws (G634)", () => {
  type Shows = { id: string; tabs: { id: string; label: string; count?: number; flows?: number }[]; line: string };
  const ids = (s: Shows) => s.tabs.map((t) => t.id);
  const graph = (b: unknown) => req("/agentnet/works/graph", json("POST", b, agent.token));

  test("track, link, get and work_plan name the goal and only the drawn tabs, with their counts", async () => {
    const t = await (await tool({ op: "track", title: "iOS sign-in" })).json() as { id: number; goal: string; shows: Shows; next: string };
    expect(t.goal).toMatch(/^G\d+$/);
    expect(t.shows).toMatchObject({ id: t.goal, line: `${t.goal}: no tab has data yet.` });
    expect(ids(t.shows)).toEqual(["status"]);
    expect(t.next).toContain("copy shows.line");

    const a = await (await tool({ op: "link", id: t.id, design: { add: [URL1, URL2] } })).json() as { tabs?: unknown; shows: Shows; next: string };
    expect(a.tabs).toBeUndefined();
    expect(ids(a.shows)).toEqual(["status", "design"]); // no Code, no Objects: the page hides them at 0 rows
    expect(a.shows.tabs.at(-1)).toEqual({ id: "design", label: "Design", count: 2 });
    expect(a.shows.line).toBe(`${t.goal}: Design tab 2 frames.`);
    expect(a.next).toContain("copy shows.line");

    const p = await (await graph({ work: t.id, graph: { nodes: [{ name: "SignInView" }, { name: "AuthAPI" }], edges: [] } })).json() as { work: number; rev: number; shows: Shows; next: string };
    expect(p).toMatchObject({ work: t.id, rev: 1 });
    expect(p.shows.line).toBe(`${t.goal}: Design tab 2 frames; Code tab 2 parts.`);
    expect(p.shows.tabs.find((x) => x.id === "code")).toEqual({ id: "code", label: "Code", count: 2, flows: 0 });
    expect(p.next).toContain("copy shows.line");

    const g = await (await tool({ op: "get", id: t.id })).json() as { shows: Shows; next: string };
    expect(g.shows).toEqual(p.shows);
    expect(g.next).toContain("copy shows.line");
  });

  test("two identical picture files share one frame, and the answer names the merge", async () => {
    const id = await track(), one = join(FIX, "SAMPLEFILE/12-4.png"), copy = join(pics, "same-bytes.png"), third = join(pics, "third.png");
    copyFileSync(one, copy); copyFileSync(one, third);
    const a = await (await tool({ op: "link", id, design: { add: [one, copy] } })).json() as { design: { frames: { name: string }[]; merged: unknown[] }; shows: Shows };
    expect(a.design.frames.map((f) => f.name)).toEqual(["12-4"]);
    expect(a.design.merged).toEqual([{ frame: copy, same_as: one }]);
    expect(a.shows.line).toContain("Design tab 1 frame.");
    const b = await (await tool({ op: "link", id, design: { add: [third] } })).json() as { design: { frames: { name: string }[]; merged: unknown[] } };
    expect(b.design.frames.map((f) => f.name)).toEqual(["12-4"]); // the first name stays
    expect(b.design.merged).toEqual([{ frame: third, same_as: "12-4" }]);
    const again = await (await tool({ op: "link", id, design: { add: [one] } })).json() as { design: { merged: unknown[] } };
    expect(again.design.merged).toEqual([]);
  });

  test("a dropped flow is named; flows of a plan with no code read are saved and not on the tab yet", async () => {
    const id = await track();
    const plan = { nodes: [{ name: "SignInView" }], edges: [], flows: [{ name: "Sign in", entry: "SignInView" }, { name: "Sign out", entry: "Nope" }] };
    type Code = { dropped?: unknown[]; shows: string };
    const a = await (await tool({ op: "link", id, plan })).json() as { code: Code; shows: Shows };
    expect(a.code.dropped).toEqual([{ name: "Sign out", entry: "Nope" }]);
    expect(a.code.shows).toContain('flow "Sign out" dropped');
    expect(a.code.shows).toContain("1 flow saved, not on the tab yet");
    expect(a.shows.tabs.find((x) => x.id === "code")).toMatchObject({ count: 1, flows: 0 });
    const p = await (await graph({ work: id, graph: plan })).json() as { flows: Code };
    expect(p.flows.dropped).toEqual([{ name: "Sign out", entry: "Nope" }]);
    expect(p.flows.shows).toContain("1 flow saved, not on the tab yet");
  });
});

describe("a saved plan always has its Code tab (G578, AGENT-683)", () => {
  // the owner's case: the chat's folder is no repository, so no source reads code. Plan revision 2 was saved and nothing showed.
  test("with no code source for the folder, the work shows Code once a plan is saved, and the plan waits for approval", async () => {
    agent = createAgent({ name: "nogit", by: "t", project: pics });
    const id = await track();
    const tabs = async () => ((await (await req("/agentnet-panel/works")).json()) as { works: { id: number; tabs: { id: string; rows?: number }[] }[] }).works.find((w) => w.id === id)!.tabs.filter((t) => t.rows !== 0).map((t) => t.id);
    expect(await tabs()).not.toContain("code");
    const a = await (await tool({ op: "link", id, plan: { nodes: [{ name: "SignInView", change: "add" }], edges: [] } })).json() as { shows: { tabs: { id: string }[] } };
    expect(a.shows.tabs.map((t) => t.id)).toContain("code");
    expect(await tabs()).toContain("code");
    const g = await (await req(`/agentnet-panel/works/${id}/graph`)).json() as { plan: { rev: number; approvedAt: number | null }; diff: unknown };
    expect([g.plan.rev, g.plan.approvedAt, g.diff]).toEqual([1, null, null]);
  });
});

describe("design.flows: arrows between the frames (G745)", () => {
  type Design = { design: { shows: string; flows: { saved: number; dropped: { flow: number; why: string }[] } } };
  const png = (n: number) => join(FIX, `SAMPLEFILE/12-${n}.png`);
  const call = async (id: number, design: unknown) => (await tool({ op: "link", id, design })).json() as Promise<Design>;
  const arrows = (id: number) => overview(id).flows.map((f) => [f.from, f.to, f.label, f.box?.key ?? null]);

  test("one call adds three screenshots and joins them; a later list replaces it; [] clears it", async () => {
    const id = await track();
    const a = await call(id, { add: [png(1), png(2), png(3)], flows: [{ from: png(1), to: png(2), label: "Tap Sign in" }, { from: png(2), to: png(3) }] });
    expect(a.design.flows).toEqual({ saved: 2, dropped: [] });
    expect(a.design.shows).toEndWith("2 arrows between 3 screens");
    const [one, two, three] = overview(id).frames.map((f) => f.id);
    expect(arrows(id)).toEqual([[one!, two!, "Tap Sign in", null], [two!, three!, "", null]]);
    const b = await call(id, { flows: [{ from: three, to: String(one), label: "Back" }] }); // only flows: a valid link
    expect(b.design.flows).toEqual({ saved: 1, dropped: [] });
    expect(b.design.shows).toEndWith("1 arrow between 2 screens");
    expect(arrows(id)).toEqual([[three!, one!, "Back", null]]);
    const c = await call(id, { flows: [] });
    expect(c.design.flows).toEqual({ saved: 0, dropped: [] });
    expect(arrows(id)).toEqual([]);
  });

  test("a box of the source frame is stored; a bad from, to, box or label is dropped with a reason", async () => {
    const id = await track();
    await tool({ op: "link", id, design: { add: [URL1, URL2] } });
    const [one, two] = overview(id).frames.map((f) => f.id);
    const key = frameView(id, one!)!.boxes[0]!.key, other = frameView(id, two!)!.boxes[0]!.key;
    const a = await call(id, { flows: [
      { from: URL1, to: URL2, box: key }, { from: "/no/such.png", to: URL2 }, { from: URL1, to: "999999" },
      { from: URL1, to: URL2, box: other }, { from: URL1, to: URL1 }, { from: URL1, to: URL2, label: "x".repeat(81) }, "no",
    ] });
    expect(a.design.flows.saved).toBe(1);
    expect(a.design.flows.dropped.map((d) => d.flow)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(a.design.flows.dropped.map((d) => d.why)).toEqual([
      "from names no tracked frame", "to names no tracked frame", "box is not a box key of the from frame",
      "from and to are the same frame", "label is text of at most 80 characters", "a flow is {from, to, box?, label?}",
    ]);
    expect(arrows(id)).toEqual([[one!, two!, "", key]]);
  });

  test("a name that matches more than one frame is dropped; a removed frame's arrows are gone", async () => {
    const id = await track();
    await tool({ op: "link", id, design: { add: ["SAMPLEFILE/0:1"] } });
    const [one, two] = overview(id).frames.map((f) => f.id);
    const a = await call(id, { flows: [{ from: "SAMPLEFILE/0:1", to: two }, { from: one, to: two }] });
    expect(a.design.flows).toEqual({ saved: 1, dropped: [{ flow: 0, why: "from names more than one frame" }] });
    await tool({ op: "link", id, design: { remove: [two] } });
    expect(arrows(id)).toEqual([]);
  });

  test("a to that is no frame of the work is an outside place by its text; a path or an id that matches nothing is still dropped", async () => {
    const id = await track();
    await tool({ op: "link", id, design: { add: [png(1)] } });
    const [one] = overview(id).frames.map((f) => f.id);
    const a = await call(id, { flows: [{ from: one, to: "Mail app", label: "Open the link" }, { from: one, to: "x".repeat(61) }, { from: one, to: "/no/such.png" }, { from: one, to: 999999 }, { from: "Mail app", to: one }] });
    expect(a.design.flows.saved).toBe(1);
    expect(a.design.flows.dropped.map((d) => d.why)).toEqual(["an outside place is a name of at most 60 characters", "to names no tracked frame", "to names no tracked frame", "from names no tracked frame"]);
    expect(overview(id).flows).toEqual([{ from: one!, to: null, toName: "Mail app", label: "Open the link", box: null }]);
    expect(a.design.shows).toEndWith("1 arrow between 2 screens");
    await tool({ op: "link", id, design: { remove: [one] } });
    expect(overview(id).flows).toEqual([]);
  });

  test("flows that is not a list is a 400 and changes nothing", async () => {
    const id = await track();
    expect((await tool({ op: "link", id, design: { add: [png(1)], flows: "x" } })).status).toBe(400);
    expect(overview(id).frames).toEqual([]);
  });
});
