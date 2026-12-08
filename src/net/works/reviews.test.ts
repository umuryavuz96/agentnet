import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-reviews-"));
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../../core/db");
const { createAgent } = await import("../routes");
const { worksRoutes } = await import("./routes");
const { ownerReset, ownerItems } = await import("../ownerPlugin");
const { setHold, buildPost, reviewQueue, RISK_ORDER } = await import("./reviews");
const st = await import("../store");
import type { Env } from "../../core/http";

const app = new Hono<Env>(); const api = new Hono<Env>(); worksRoutes(api); app.route("/api/v1", api);
const req = (path: string, init?: RequestInit) => app.request("/api/v1" + path, init);
const json = (method: string, body: unknown, token?: string) => ({ method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const P = "/agentnet-panel/reviews";
let agent: { id: string; token: string }; let prN = 0;
// The review flow starts no process: each spawn is recorded, does not run, and fails the test.
const REAL = { spawn: Bun.spawn, spawnSync: Bun.spawnSync };
let spawns: unknown[] = [];
const refuseSpawn = (cmd: unknown) => { spawns.push(cmd); throw new Error("a review test must not start a process"); };
afterEach(() => { Object.assign(Bun, REAL); expect(spawns).toEqual([]); });
beforeEach(() => {
  spawns = []; Object.assign(Bun, { spawn: refuseSpawn, spawnSync: refuseSpawn });
  useDatabase(new Database(":memory:")); st._reset(); ownerReset();
  agent = createAgent({ name: "reviewer-api", by: "t" });
  prN = 0;
  setHold({ normal: 40, high: 80 });
});

const FINDINGS = [
  { id: "f1", kind: "bug", text: "Paused accounts have no endpoint.", file: "src/webhooks/deliver.ts", line: 39, sure: true, note: "214 live accounts are paused.", evidence: { label: "accounts.paused", detail: "214 rows" },
    diff: [{ k: "ctx", n: 38, t: "const endpoint = await getEndpoint(id);" }, { k: "del", n: 39, t: "if (!endpoint) return;" }, { k: "add", n: 39, t: "// endpoint is always set" }], mark: "if (!endpoint) return;" },
  { id: "f2", kind: "question", text: "Is maxAttempts 10 meant?", file: "src/queue/config.ts", line: 8, sure: false },
  { id: "f3", kind: "nit", text: "The test name says 3 times.", file: "src/webhooks/deliver.test.ts", line: 52, sure: true },
  { id: "f4", kind: "bug", text: "General remark without a line.", sure: true },
];
/** Opens a review for its own pull request (4127, 4128, ...) and approves its findings, unless `_pending` is set: the agent's findings start undecided. */
async function open(over: Record<string, unknown> = {}, items: unknown[] = FINDINGS, title = "Retry failed webhook deliveries") {
  const { _pending, ...rest } = over;
  const meta = { pr: `https://github.com/acme/billing-api/pull/${4127 + prN++}`, what: "Retries", why: "Timeouts", suggested: "changes", risk: "high", riskWhy: ["Removes a null check"], summary: "Two blockers.", author: "mira-o", add: 186, del: 42, files: 7, ci: "passed", ...rest };
  const r = await req("/agentnet/works/draft", json("POST", { op: "open", kind: "review", title, meta, items, ready: true }, agent.token));
  expect(r.status).toBe(200);
  const id = ((await r.json()) as { id: number }).id;
  if (!_pending) for (const f of items as { id: string }[]) await req(`${P}/${id}/finding/${f.id}`, json("PATCH", { post: true }));
  return id;
}
const post = (path: string, body: unknown = {}) => req(`${P}${path}`, json("POST", body));
const queue = async () => (await (await req(P)).json()) as ReturnType<typeof reviewQueue>;
const detail = async (id: number) => (await (await req(`${P}/${id}`)).json()) as { draft: { items: Record<string, unknown>[] }; state: Record<string, unknown>; preview: ReturnType<typeof buildPost> };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("the schema keeps the new review fields", () => {
  test("risk, note, evidence, diff and sure are stored and read back", async () => {
    const id = await open();
    const d = await detail(id);
    expect(d.draft.items[0]).toMatchObject({ sure: true, note: "214 live accounts are paused.", evidence: { label: "accounts.paused", detail: "214 rows" }, mark: "if (!endpoint) return;" });
  });
  test("a bad risk is refused", async () => {
    const r = await req("/agentnet/works/draft", json("POST", { op: "open", kind: "review", title: "x", meta: { pr: "https://github.com/a/b/pull/1", risk: "scary" } }, agent.token));
    expect(r.status).toBe(400);
  });
});

describe("the queue", () => {
  test("risk first, then oldest; counts and the oldest age", async () => {
    const low = await open({ risk: "low" }, [], "Low one");
    await sleep(5);
    const high = await open({ risk: "high" }, FINDINGS, "High one");
    await sleep(5);
    const high2 = await open({ risk: "high" }, FINDINGS, "High two");
    const med = await open({ risk: "medium" }, [], "Medium one");
    const q = await queue();
    expect(q.items.map((i) => i.id)).toEqual([high, high2, med, low]);
    expect(RISK_ORDER).toEqual(["high", "medium", "low"]);
    expect(q.open).toBe(4); expect(q.reviewedToday).toBe(0); expect(q.total).toBe(4);
    expect(q.items[0]).toMatchObject({ agent: "reviewer-api", risk: "high", repo: "acme/billing-api", number: 4128, findings: 4, unsure: 1, author: "mira-o", add: 186, del: 42, files: 7, ci: "passed" });
    expect(q.oldestAt).toBe(q.items.find((i) => i.id === low)!.createdAt);
  });
  test("a review's detail carries the same card the queue lists, so the Sidekick opens it without the queue", async () => {
    const id = await open();
    const d = (await (await req(`${P}/${id}`)).json()) as { card: Record<string, unknown> };
    expect(d.card).toEqual((await queue()).items.find((i) => i.id === id) as never);
  });
  test("a review still in preparation is listed but cannot be posted", async () => {
    const id = await open({ preparing: "reading 12 files" });
    expect((await queue()).items[0]).toMatchObject({ id, preparing: "reading 12 files" });
    expect((await post(`/${id}/post`)).status).toBe(409);
  });
});

describe("what gets posted", () => {
  test("follows the verdict, drops and the owner's edits", async () => {
    const id = await open();
    let d = await detail(id);
    expect(d.preview).toMatchObject({ event: "REQUEST_CHANGES", counts: { posted: 4, left: 0 } });
    expect(d.preview.comments.map((c) => [c.path, c.line])).toEqual([["src/webhooks/deliver.ts", 39], ["src/queue/config.ts", 8], ["src/webhooks/deliver.test.ts", 52]]);
    expect(d.preview.body).toContain("Two blockers.");
    expect(d.preview.body).toContain("General remark without a line.");
    await post(`/${id}/verdict`, { verdict: "approve" });
    await req(`${P}/${id}/finding/f3`, json("PATCH", { post: false }));
    await req(`${P}/${id}/finding/f2`, json("PATCH", { text: "Keep 10? Raise it in infra." }));
    d = await detail(id);
    expect(d.preview.event).toBe("APPROVE");
    expect(d.preview.counts).toEqual({ posted: 3, left: 1 });
    expect(d.preview.comments.find((c) => c.path === "src/queue/config.ts")!.body).toBe("Keep 10? Raise it in infra.");
    expect(d.draft.items.find((i) => i.id === "f2")).toMatchObject({ was: "Is maxAttempts 10 meant?" });
  });
  test("add a finding", async () => {
    const id = await open();
    const r = await post(`/${id}/finding`, { kind: "nit", text: "Rename x.", file: "a.ts", line: 3 });
    expect(r.status).toBe(200);
    const d = await detail(id);
    expect(d.draft.items.at(-1)).toMatchObject({ kind: "nit", text: "Rename x.", file: "a.ts", line: 3, by: "owner", post: true });
    expect(d.preview.counts.posted).toBe(5);
  });
});

/** The [draft-action] prompts the owning agent got: the header line parsed, and the text after it. */
const actions = () => ownerItems("reviewer-api").filter((i) => i.text.startsWith("[draft-action] ")).map((i) => {
  const [head, ...rest] = i.text.split("\n");
  return { head: JSON.parse(head!.slice("[draft-action] ".length)) as { draft: number; action: string; label: string; final: Record<string, unknown> }, text: rest.join("\n") };
});
const tool = (b: Record<string, unknown>) => req("/agentnet/works/draft", json("POST", b, agent.token));
const statusOf = async (id: number) => ((await detail(id)).draft as unknown as { status: string }).status;
const FINAL = (n: number, event: string) => ({
  event, pr: `https://github.com/acme/billing-api/pull/${n}`, head: "abc123",
  body: "Two blockers.\n\nGeneral remark without a line.",
  comments: [
    { path: "src/webhooks/deliver.ts", line: 39, side: "RIGHT", body: "Paused accounts have no endpoint." },
    { path: "src/queue/config.ts", line: 8, side: "RIGHT", body: "Is maxAttempts 10 meant?" },
    { path: "src/webhooks/deliver.test.ts", line: 52, side: "RIGHT", body: "The test name says 3 times." },
  ],
});

describe("post: the hold, undo, and the action to the agent", () => {
  test("nothing is sent before the hold ends; undo cancels it", async () => {
    const id = await open({ risk: "low" });
    const r = await post(`/${id}/post`);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { state: { hold: { ms: number } } }).state.hold.ms).toBe(40);
    expect(actions()).toEqual([]);
    expect((await post(`/${id}/undo`)).status).toBe(200);
    await sleep(80);
    expect(actions()).toEqual([]);
    expect((await detail(id)).state.hold).toBeNull();
    expect((await queue()).open).toBe(1);
  });
  for (const [verdict, event, label] of [["approve", "APPROVE", "Approve"], ["comment", "COMMENT", "Comment"], ["changes", "REQUEST_CHANGES", "Request changes"]] as const) {
    test(`${label}: one [draft-action] with the final body and event, and the service starts no process`, async () => {
      const id = await open({ risk: "low", head: "abc123" });
      await post(`/${id}/verdict`, { verdict });
      expect((await detail(id)).preview).toMatchObject(FINAL(4127, event));
      await post(`/${id}/post`);
      await sleep(120);
      expect(spawns).toEqual([]);
      const got = actions();
      expect(got.length).toBe(1);
      expect(got[0]!.head).toMatchObject({ draft: id, action: "done", label });
      expect(got[0]!.head.final).toEqual(FINAL(4127, event));
      expect(got[0]!.text).toContain("Add no text");
      expect(got[0]!.text).toContain('op:"result"');
    });
  }
  test("the card waits for the agent's result: in the queue, not in the count, not editable", async () => {
    const id = await open({ risk: "low" });
    await post(`/${id}/post`);
    await sleep(120);
    const q = await queue();
    expect(q.items[0]).toMatchObject({ id, status: "acting" });
    expect(q.open).toBe(0); expect(q.reviewedToday).toBe(0);
    expect((await detail(id)).state).toMatchObject({ decision: null, url: null, hold: null });
    expect((await post(`/${id}/post`)).status).toBe(409);
    expect((await post(`/${id}/verdict`, { verdict: "approve" })).status).toBe(409);
    expect((await post(`/${id}/undo`)).status).toBe(409);
  });
  test("a second open for the same pull request while acting is refused and changes nothing", async () => {
    const id = await open({ risk: "low" });
    await post(`/${id}/post`);
    await sleep(120);
    const r = await tool({ op: "open", kind: "review", title: "Again", meta: { pr: "https://github.com/acme/billing-api/pull/4127" }, items: [] });
    expect(r.status).toBe(409);
    expect((await detail(id)).draft.items.length).toBe(4);
  });
  test("the agent's result done makes it posted, with the first https address of the note", async () => {
    const id = await open({ risk: "low" });
    await post(`/${id}/post`);
    await sleep(120);
    const r = await tool({ op: "result", id, action: "done", state: "done", note: "Posted: https://github.com/acme/billing-api/pull/4127#pullrequestreview-1 (and https://x.test)" });
    expect(r.status).toBe(200);
    const url = "https://github.com/acme/billing-api/pull/4127#pullrequestreview-1";
    const q = await queue();
    expect(q.items).toEqual([]); expect(q.reviewedToday).toBe(1);
    expect(q.today[0]).toMatchObject({ id, decision: "posted", event: "REQUEST_CHANGES", url });
    expect((await detail(id)).state).toMatchObject({ decision: "posted", url, postError: null });
  });
  test("a failed result keeps the card with the note, and the owner can press again", async () => {
    const id = await open({ risk: "low" });
    await post(`/${id}/post`);
    await sleep(120);
    await tool({ op: "result", id, action: "done", state: "failed", note: "line 39 is not in the diff" });
    expect((await detail(id)).state).toMatchObject({ decision: null, postError: "line 39 is not in the diff" });
    expect((await queue()).open).toBe(1);
    expect((await post(`/${id}/post`)).status).toBe(200);
    await sleep(120);
    expect(actions().length).toBeGreaterThan(0);
    expect(await statusOf(id)).toBe("acting");
  });
  test("result takes the running action even when the card does not list it", async () => {
    const r = await tool({ op: "open", kind: "review", title: "Own buttons", meta: { pr: "https://github.com/acme/billing-api/pull/5", summary: "Fine." }, items: [], actions: [{ id: "approve", label: "Approve it" }], ready: true });
    const id = ((await r.json()) as { id: number }).id;
    await post(`/${id}/post`);
    await sleep(120);
    expect(actions()[0]!.head.action).toBe("done");
    expect((await tool({ op: "result", id, action: "done", state: "done", note: "" })).status).toBe(200);
    expect(await statusOf(id)).toBe("done");
  });
  test("an action id that names a verdict wins over the owner's verdict", async () => {
    const r = await tool({ op: "open", kind: "review", title: "Own buttons", meta: { pr: "https://github.com/acme/billing-api/pull/6", suggested: "changes", summary: "Fine." }, items: [], actions: [{ id: "approve", label: "Approve it" }], ready: true });
    const id = ((await r.json()) as { id: number }).id;
    expect((await req(`/agentnet-panel/works/${id}/draft/action`, json("POST", { action: "approve" }))).status).toBe(200);
    expect(actions()[0]!.head.final).toEqual({ event: "APPROVE", pr: "https://github.com/acme/billing-api/pull/6", head: null, body: "Fine.", comments: [] });
  });
  test("a high risk review holds longer", async () => {
    const id = await open();
    const s = ((await (await post(`/${id}/post`)).json()) as { state: { hold: { ms: number } } }).state;
    expect(s.hold.ms).toBe(80);
    await post(`/${id}/undo`);
  });
  test("an address that is not a GitHub pull request is refused", async () => {
    const id = await open({ pr: "https://example.com/x" });
    expect((await post(`/${id}/post`)).status).toBe(400);
  });
});

describe("a dry run card has no post action", () => {
  test("post answers 409, the action route refuses, and only ask buttons are listed", async () => {
    const id = await open({ dryRun: true, risk: "low" });
    expect((await queue()).items[0]).toMatchObject({ id, dryRun: true });
    expect((await post(`/${id}/post`)).status).toBe(409);
    const d = (await detail(id)).draft as unknown as { actions: { id: string; ask?: string }[] };
    expect(d.actions.map((a) => a.id)).toEqual(["change"]);
    expect((await req(`/agentnet-panel/works/${id}/draft/action`, json("POST", { action: "done" }))).status).toBe(400);
    await sleep(80);
    expect(actions()).toEqual([]);
  });
});

describe("reject and skip", () => {
  test("reject sends one [draft-action] with the reason; the review leaves the queue until the agent sets it ready", async () => {
    const id = await open({ head: "abc123" });
    const r = await post(`/${id}/reject`, { reason: 5, text: "Check the worker timeout first" });
    expect(r.status).toBe(200);
    const got = actions();
    expect(got.length).toBe(1);
    expect(got[0]!.head).toMatchObject({ draft: id, action: "reject", label: "Reject", final: FINAL(4127, "REQUEST_CHANGES") });
    expect(got[0]!.text).toContain("Other: Check the worker timeout first");
    expect(got[0]!.text).toContain("Do not report a result");
    expect(db().query("SELECT body FROM messages WHERE to_agent = ? AND body LIKE '[review-%'").all(agent.id)).toEqual([]);
    let q = await queue();
    expect(q.open).toBe(0); expect(q.today[0]).toMatchObject({ id, decision: "sent_back", reason: "Other" });
    await tool({ op: "get", id }); // a read alone does not bring it back
    expect((await queue()).open).toBe(0);
    await tool({ op: "update", id, set: [{ id: "f1", text: "Reworked." }], ready: true });
    q = await queue();
    expect(q.open).toBe(1);
    expect((await detail(id)).state.decision).toBeNull();
  });
  const readies = {
    update: (id: number) => tool({ op: "update", id, set: [{ id: "f1", text: "Reworked." }], ready: true }),
    "second open": () => tool({ op: "open", kind: "review", title: "Again", meta: { pr: "https://github.com/acme/billing-api/pull/4127" }, items: FINDINGS, ready: true }),
  };
  for (const [how, ready] of Object.entries(readies)) {
    test(`a returned review (${how}) stays in the queue through the owner's edits`, async () => {
      const id = await open();
      await post(`/${id}/reject`, { reason: 1 });
      await tool({ op: "get", id });
      expect((await ready(id)).status).toBe(200);
      expect((await req(`${P}/${id}/finding/f1`, json("PATCH", { post: false }))).status).toBe(200);
      expect(await statusOf(id)).toBe("edited");
      const q = await queue();
      expect(q.items.map((i) => i.id)).toEqual([id]);
      expect(q.today).toEqual([]);
      expect((await detail(id)).state.decision).toBeNull();
    });
  }
  test("a reason needs a number 1 to 5; Other needs a line", async () => {
    const id = await open();
    expect((await post(`/${id}/reject`, { reason: 9 })).status).toBe(400);
    expect((await post(`/${id}/reject`, { reason: 5 })).status).toBe(400);
    expect(actions()).toEqual([]);
    expect((await post(`/${id}/reject`, { reason: 2 })).status).toBe(200);
  });
  test("skip keeps the review in the queue, flagged, and sends one [draft-action]", async () => {
    const id = await open();
    await post(`/${id}/skip`, { skipped: true });
    let q = await queue();
    expect(q.items[0]).toMatchObject({ id, skipped: true }); expect(q.open).toBe(1);
    expect(actions().map((a) => a.head.action)).toEqual(["skip"]);
    expect(actions()[0]!.text).toContain("Do not report a result");
    await post(`/${id}/skip`, { skipped: false });
    q = await queue();
    expect(q.items[0]!.skipped).toBe(false);
    expect(actions().length).toBe(1);
  });
});

test("the review flow holds no gh call and starts no process", async () => {
  expect(readFileSync(join(import.meta.dir, "reviews.ts"), "utf8")).not.toMatch(/spawn|\bgh\b|child_process/);
  const id = await open({ risk: "low" });
  await post(`/${id}/post`);
  await sleep(120);
  await post(`/${id}/skip`, { skipped: true });
  expect(spawns).toEqual([]);
});

describe("buildPost: the final answer", () => {
  test("only approved findings go out, in the owner's words, with no heading or prefix", () => {
    const p = buildPost({ pr: "https://github.com/o/r/pull/9", head: null, verdict: "comment", summary: "Hi.  ", items: [{ id: "a", kind: "bug", text: "T", file: "x.ts", line: 2, post: true }, { id: "b", kind: "nit", text: "U", post: true }, { id: "c", kind: "nit", text: "V", file: "y.ts", line: 1, post: false }, { id: "d", kind: "bug", text: "W", file: "z.ts", line: 4 }] });
    expect(p).toEqual({ event: "COMMENT", pr: "https://github.com/o/r/pull/9", head: null, body: "Hi.  \n\nU", comments: [{ path: "x.ts", line: 2, side: "RIGHT", body: "T" }], counts: { posted: 2, left: 2 } });
  });
  test("no summary and no finding: the body is empty", () => {
    expect(buildPost({ pr: "p", head: null, verdict: "approve", summary: "", items: [] }).body).toBe("");
  });
});

describe("one review per pull request", () => {
  const reopen = (pr: string, items: unknown[], title: string) => req("/agentnet/works/draft", json("POST", { op: "open", kind: "review", title, meta: { pr, risk: "low" }, items, ready: true }, agent.token));
  test("a second review for the same address updates the first and adds no queue item", async () => {
    const pr = "https://github.com/acme/billing-api/pull/77";
    const first = ((await (await reopen(pr, [{ id: "f1", kind: "bug", text: "One" }, { id: "f2", kind: "nit", text: "Two" }], "First")).json()) as { id: number }).id;
    await req(`${P}/${first}/finding/f1`, json("PATCH", { post: true }));
    const second = ((await (await reopen(pr + "/", [{ id: "f1", kind: "bug", text: "One, changed" }, { id: "f3", kind: "nit", text: "Three" }], "Second")).json()) as { id: number }).id;
    expect(second).toBe(first);
    const q = await queue();
    expect(q.items.length).toBe(1); expect(q.items[0]!.title).toBe("Second");
    const d = await detail(first);
    expect(d.draft.items.map((i) => i.id)).toEqual(["f1", "f3"]);
    expect(d.draft.items[0]).toMatchObject({ text: "One, changed", post: true });
  });
  test("a different address is a new review", async () => {
    await reopen("https://github.com/acme/billing-api/pull/80", [], "A"); await reopen("https://github.com/acme/billing-api/pull/81", [], "B");
    expect((await queue()).items.length).toBe(2);
  });
});

describe("a finding the agent made is not posted until the owner approves it", () => {
  test("it starts undecided, approve and reject change what gets posted", async () => {
    const id = await open({ _pending: true });
    let d = await detail(id);
    expect(d.preview.counts).toEqual({ posted: 0, left: 4 }); expect(d.preview.comments).toEqual([]);
    await req(`${P}/${id}/finding/f1`, json("PATCH", { post: true }));
    d = await detail(id);
    expect(d.preview.counts).toEqual({ posted: 1, left: 3 }); expect(d.preview.comments.map((c) => c.path)).toEqual(["src/webhooks/deliver.ts"]);
    await req(`${P}/${id}/finding/f1`, json("PATCH", { post: false }));
    expect((await detail(id)).preview.counts.posted).toBe(0);
  });
  test("a comment on one finding goes to the agent and stays on the finding", async () => {
    const id = await open({ _pending: true });
    const r = await post(`/${id}/finding/f2/comment`, { text: "Ask infra before you raise it." });
    expect(r.status).toBe(200);
    expect((await detail(id)).draft.items.find((i) => i.id === "f2")).toMatchObject({ asked: "Ask infra before you raise it." });
    expect((await post(`/${id}/finding/f2/comment`, { text: "  " })).status).toBe(400);
    expect((await post(`/${id}/finding/nope/comment`, { text: "x" })).status).toBe(404);
  });
});
