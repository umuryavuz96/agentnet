import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-routes-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../core/db");
const { createAgent } = await import("../routes");
const { worksRoutes, nowNext } = await import("./routes");
const { scanAnchors } = await import("./anchors");
const { addItem, attachChat, createWork } = await import("./store");
const { setLightCall, askLight } = await import("../lightModel");
const { SOURCES } = await import("../sources/index");
const st = await import("../store");
import type { Env } from "../../core/http";
import type { Job } from "../jobs";

const app = new Hono<Env>(); const api = new Hono<Env>(); worksRoutes(api); app.route("/api/v1", api);
const req = (path: string, init?: RequestInit) => app.request("/api/v1" + path, init);
const json = (method: string, body: unknown) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const KEY = /\b[A-Z][A-Z0-9]{1,9}-[1-9]\d{0,6}\b/g;
const ref = { kind: "msg", source: "chat", target: { agent: "a", item: "m1" }, label: "m1" };

beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); });
afterEach(() => { setLightCall(null); });

describe("works routes", () => {
  test("the routes answer with no setting", async () => {
    expect((await req("/agentnet-panel/works")).status).toBe(200);
    expect((await req("/agentnet-panel/works/usage")).status).toBe(200);
  });
  test("the list carries works and the open suggestion rows; Yes answers the new work", async () => {
    scanAnchors({ id: "id-a", name: "a", project: null, branch: null }, [{ id: "m1", kind: "owner", text: "ABC-123", ts: 1 }], SOURCES);
    let l = await (await req("/agentnet-panel/works")).json() as { works: unknown[]; suggestions: { id: number; label: string; agent: string; item: string }[] };
    expect(l.works).toEqual([]);
    expect(l.suggestions.map((s) => [s.label, s.agent, s.item])).toEqual([["ABC-123", "a", "m1"]]);
    const r = await req(`/agentnet-panel/works/suggestions/${l.suggestions[0]!.id}/yes`, { method: "POST" });
    const a = await r.json() as { state: string; work: { id: number; chip: { label: string; questions: number; percent: number | null } } };
    expect(a.state).toBe("yes"); expect(a.work.chip).toEqual({ label: "ABC-123", questions: 0, percent: null });
    l = await (await req("/agentnet-panel/works")).json() as typeof l;
    expect(l.works.length).toBe(1); expect(l.suggestions).toEqual([]);
  });
  test("items: every section heading even with no line, replaced lines hidden, open questions counted", async () => {
    const w = createWork("ABC-123", null);
    let a = await (await req(`/agentnet-panel/works/${w.id}/items`)).json() as { sections: { kind: string; label: string }[]; items: unknown[]; footer: { todayTokens: number } };
    expect(a.sections.map((s) => s.label)).toEqual(["Decisions", "Questions", "Copy changes"]);
    expect(a.items).toEqual([]);
    const q = addItem(w.id, { kind: "question", text: "colour?", ref, by: "extract", state: "open" });
    addItem(w.id, { kind: "question", text: "q2?", ref, by: "extract", state: "open" });
    addItem(w.id, { kind: "question", text: "colour: blue", ref, by: "extract", state: "answered", replaces: q.id });
    const b = await (await req(`/agentnet-panel/works/${w.id}/items`)).json() as { items: { text: string; ref: { target: unknown } }[]; work: { chip: { questions: number } } };
    expect(b.items.map((i) => i.text)).toEqual(["q2?", "colour: blue"]);
    expect(b.items[0]!.ref.target).toEqual({ agent: "a", item: "m1" });
    expect(b.work.chip.questions).toBe(1);
  });
  test("a kind with section false is no Status heading and its lines stay out of the items list", async () => {
    SOURCES.push({ id: "toy-tab", anchors: [], kinds: [{ id: "toy-frame", label: "Toy frames", meaning: "m", schema: {}, extract: false, section: false }] });
    try {
      const w = createWork("ABC-123", null);
      addItem(w.id, { kind: "toy-frame", text: "Login", ref, by: "source" });
      addItem(w.id, { kind: "decision", text: "d", ref, by: "extract" });
      const a = await (await req(`/agentnet-panel/works/${w.id}/items`)).json() as { sections: { label: string }[]; items: { text: string }[] };
      expect(a.sections.map((s) => s.label)).not.toContain("Toy frames");
      expect(a.items.map((i) => i.text)).toEqual(["d"]);
    } finally { SOURCES.pop(); }
  });
  test("usage shows today's light model tokens and no cap", async () => {
    setLightCall(async () => ({ text: "{}", tokens: 1234 }));
    await askLight({ feature: "works-extract", system: "s", input: "i" });
    expect(await (await req("/agentnet-panel/works/usage")).json()).toMatchObject({ todayTokens: 1234, calls: 1, cap: null, note: null });
  });
  test("patch renames, pins and closes a work; done sets doneAt", async () => {
    const w = createWork("x", null);
    const r = await (await req(`/agentnet-panel/works/${w.id}`, json("PATCH", { title: "Sign in", pinned: true, state: "done" }))).json() as { work: { title: string; pinned: boolean; state: string; doneAt: number | null } };
    expect(r.work).toMatchObject({ title: "Sign in", pinned: true, state: "done" });
    expect(r.work.doneAt).toBeGreaterThan(0);
    expect((await req(`/agentnet-panel/works/${w.id}`, json("PATCH", { state: "gone" }))).status).toBe(400);
    expect((await req(`/agentnet-panel/works/999`)).status).toBe(404);
  });
  test("merge moves lines, chats and keys into the other work", async () => {
    const a = createWork("a", null), b = createWork("b", null);
    addItem(a.id, { kind: "decision", text: "d", ref, by: "extract" });
    attachChat(a.id, "id-a", "a", "m1");
    const r = await req(`/agentnet-panel/works/${a.id}/merge`, json("POST", { into: b.id }));
    expect(r.status).toBe(200);
    const items = await (await req(`/agentnet-panel/works/${b.id}/items`)).json() as { items: unknown[]; work: { chats: unknown[] } };
    expect(items.items.length).toBe(1); expect(items.work.chats).toEqual([{ agent: "a" }]);
    const l = await (await req("/agentnet-panel/works")).json() as { works: { id: number }[] };
    expect(l.works.map((x) => x.id)).toEqual([b.id]);
  });
  test("refs: the page makes one, resolves it; an agent reads it only with a grant or a chat in the work", async () => {
    const w = createWork("ABC-123", null);
    const made = await (await req("/agentnet-panel/refs", json("POST", { kind: "text", source: "chat", workId: w.id, target: { agent: "a", item: "m1" }, selector: { type: "quote", exact: "drop it" }, label: "drop it" }))).json() as { ref: { id: string }; label: string };
    expect(made.ref.id).toMatch(/^[A-Za-z0-9]{12}$/);
    expect(((await (await req(`/agentnet-panel/refs/${made.ref.id}`)).json()) as { ref: { selector: unknown } }).ref.selector).toEqual({ type: "quote", exact: "drop it" });
    expect((await req("/agentnet-panel/refs", json("POST", { kind: "nonsense", source: "chat", target: {}, label: "x" }))).status).toBe(400);
    const stranger = createAgent({ name: "stranger", by: "t" }), member = createAgent({ name: "member", by: "t" });
    const as = (t: string) => ({ headers: { authorization: `Bearer ${t}` } });
    expect((await req(`/agentnet/refs/${made.ref.id}`, as(stranger.token))).status).toBe(403);
    attachChat(w.id, member.id, "member", null);
    const got = await req(`/agentnet/refs/${made.ref.id}`, as(member.token));
    expect(got.status).toBe(200);
    expect(((await got.json()) as { ref: { kind: string; workId: number } }).ref).toMatchObject({ kind: "text", workId: w.id });
  });
  test("refs: a kind with resolve answers how the thing looks now; its crop is a page address, never the file path", async () => {
    const dir = mkdtempSync(join(tmpdir(), "an-ref-crop-")), file = join(dir, "c.png");
    writeFileSync(file, Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
    const current = { versionId: "v2", rect: { x: 1, y: 2, w: 3, h: 4 }, changed: true };
    SOURCES.push({ id: "toy-pic", anchors: [], kinds: [], refKinds: [{ id: "toy-node", resolve: async () => ({ available: true, title: "Login", status: "from an older version", picture: file, current }), makeCrop: async () => file }] });
    try {
      const made = await (await req("/agentnet-panel/refs", json("POST", { kind: "toy-node", source: "toy-pic", target: { picture: "1" }, label: "Login" }))).json() as { ref: { id: string } };
      expect(made.ref).not.toHaveProperty("cropPath");
      const a = await (await req(`/agentnet-panel/refs/${made.ref.id}`)).json() as { ref: object; resolved?: Record<string, unknown> };
      expect(a.ref).not.toHaveProperty("cropPath");
      expect(a.resolved).toEqual({ available: true, title: "Login", status: "from an older version", picture: `v1/panel/refs/${made.ref.id}/crop`, current });
      const crop = await req(`/agentnet-panel/refs/${made.ref.id}/crop`);
      expect(crop.status).toBe(200);
      expect(crop.headers.get("content-type")).toBe("image/png");
      const text = await (await req("/agentnet-panel/refs", json("POST", { kind: "text", source: "chat", target: { agent: "a", item: "m1" }, label: "x" }))).json() as { ref: { id: string } };
      expect(((await (await req(`/agentnet-panel/refs/${text.ref.id}`)).json()) as { resolved?: unknown }).resolved).toBeUndefined();
      expect((await req(`/agentnet-panel/refs/${text.ref.id}/crop`)).status).toBe(404);
    } finally { SOURCES.pop(); rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("now and next", () => {
  const step = (n: number, status: "pending" | "active" | "done", text: string) => ({ n, text, status, origin: "brief" as const, originMsg: null, evidence: [], addedAt: 0 });
  test("now is the active step, next the first pending one; no job gives nulls", () => {
    const job = { id: 4, steps: [step(1, "done", "a"), step(2, "active", "b"), step(3, "pending", "c")] } as unknown as Job;
    expect(nowNext(job, "x")).toEqual({ now: { text: "b", agent: "x", job: 4, n: 2 }, next: { text: "c", agent: "x", job: 4, n: 3 } });
    expect(nowNext(null, "x")).toEqual({ now: null, next: null });
  });
});

const { useTrailDb, writeNote } = await import("../trails");
const { jobsOf } = await import("../jobs");
const { startJob } = await import("../routes");
describe("status from joined jobs", () => {
  const agent = (name: string, boss = "root") => createAgent({ name, job: "Builder", boss, goal: "ship the parser well", by: "root" });
  type Status = { status: { now: { agent: string; text: string }[]; next: { agent: string; text: string }[]; header: { stepsDone: number; stepsTotal: number }; team: { agent: string }[] }; now: { agent: string } | null; items: { kind: string; text: string; ref: { label: string } }[] };
  test("now from joined jobs", async () => {
    useTrailDb(new Database(":memory:"));
    const root = createAgent({ name: "root", job: "Director", by: "test" });
    const w = createWork("Benchmark", null);
    attachChat(w.id, root.id, "root", null);
    const lead = agent("bench-lead");
    startJob(lead.id, { by: "root", goal: "run", steps: ["plan the runs", "score"], work: w.id });
    const h = agent("bench-harness", "bench-lead");
    startJob(h.id, { by: "bench-lead", goal: "harness", steps: ["build the harness"] });
    st.flush();
    const a = await (await req(`/agentnet-panel/works/${w.id}/items`)).json() as Status;
    expect(a.status.now.map((x) => [x.agent, x.text])).toEqual([["bench-lead", "plan the runs"], ["bench-harness", "build the harness"]]);
    expect(a.now?.agent).toBe("bench-lead"); // the single line an older page draws
    expect(a.status.next.map((x) => x.agent)).toEqual(["bench-lead"]);
    expect([a.status.header.stepsDone, a.status.header.stepsTotal]).toEqual([0, 3]);
    expect(a.status.team.map((t) => t.agent)).toEqual(["bench-lead", "bench-harness"]);
  });
  test("decision notes", async () => {
    useTrailDb(new Database(":memory:"));
    createAgent({ name: "root", job: "Director", by: "test" });
    const w = createWork("Benchmark", null), lead = agent("bench-lead");
    startJob(lead.id, { by: "root", goal: "run", steps: ["plan the runs"], work: w.id }); st.flush();
    const j = jobsOf(st.get(lead.id)!).at(-1)!;
    writeNote({ agent: "bench-lead", task: "plan the runs", repo: null, agentId: lead.id, job: j.id }, { decisions: [{ chosen: "one trial run first" }] });
    const a = await (await req(`/agentnet-panel/works/${w.id}/items`)).json() as Status;
    const d = a.items.filter((i) => i.kind === "decision");
    expect(d.map((i) => [i.text, i.ref.label])).toEqual([["chose one trial run first", `bench-lead · ${j.id}.1`]]);
  });
  test("a boss or the director joins a report's open job to a work", async () => {
    const root = createAgent({ name: "root", job: "Director", by: "test" });
    const w = createWork("Benchmark", null), lead = agent("bench-lead");
    startJob(lead.id, { by: "root", goal: "run", steps: ["plan"] }); st.flush();
    const r = await req(`/agentnet/works/${w.id}/jobs`, { ...json("POST", { agent: "bench-lead" }), headers: { "content-type": "application/json", authorization: `Bearer ${root.token}` } });
    expect(r.status).toBe(200);
    const other = agent("web-dev-1");
    const r2 = await req(`/agentnet/works/${w.id}/jobs`, { ...json("POST", { agent: "bench-lead" }), headers: { "content-type": "application/json", authorization: `Bearer ${other.token}` } });
    expect(r2.status).toBe(403);
  });
});
