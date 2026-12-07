import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-reviews-"));
process.env.AGENTNET_REVIEWS_DRY_RUN = "1"; // a test never posts to a real pull request
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../../core/db");
const { createAgent } = await import("../routes");
const { worksRoutes } = await import("./routes");
const { ownerReset } = await import("../ownerPlugin");
const { setGhRunner, setHold, buildPost, formatParent, reviewQueue, RISK_ORDER } = await import("./reviews");
const st = await import("../store");
import type { Env } from "../../core/http";
import type { GhCall } from "./reviews";

const app = new Hono<Env>(); const api = new Hono<Env>(); worksRoutes(api); app.route("/api/v1", api);
const req = (path: string, init?: RequestInit) => app.request("/api/v1" + path, init);
const json = (method: string, body: unknown, token?: string) => ({ method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const P = "/agentnet-panel/reviews";
let agent: { id: string; token: string }; let calls: GhCall[]; let prN = 0;
beforeEach(() => {
  useDatabase(new Database(":memory:")); st._reset(); ownerReset();
  agent = createAgent({ name: "reviewer-api", by: "t" });
  calls = []; prN = 0;
  setGhRunner(async (c) => { calls.push(c); return { url: `${c.pr}#pullrequestreview-1` }; });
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
    expect(d.preview.comments.find((c) => c.path === "src/queue/config.ts")!.body).toContain("Keep 10? Raise it in infra.");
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

describe("post: the hold, undo, and the gh call", () => {
  test("nothing is posted before the hold ends; undo cancels it", async () => {
    const id = await open({ risk: "low" });
    const r = await post(`/${id}/post`);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { state: { hold: { ms: number } } }).state.hold.ms).toBe(40);
    expect(calls.length).toBe(0);
    expect((await post(`/${id}/undo`)).status).toBe(200);
    await sleep(80);
    expect(calls.length).toBe(0);
    expect((await detail(id)).state.hold).toBeNull();
    expect((await queue()).open).toBe(1);
  });
  test("after the hold the runner gets the right body, the review leaves the queue and counts as reviewed", async () => {
    const id = await open({ risk: "low" });
    await post(`/${id}/verdict`, { verdict: "comment" });
    await post(`/${id}/post`);
    await sleep(120);
    expect(calls.length).toBe(1);
    expect(calls[0]).toMatchObject({ repo: "acme/billing-api", number: 4127, event: "COMMENT" });
    expect(calls[0]!.comments.length).toBe(3);
    expect(calls[0]!.body).toContain("Two blockers.");
    const q = await queue();
    expect(q.open).toBe(0); expect(q.reviewedToday).toBe(1);
    expect(q.today[0]).toMatchObject({ id, decision: "posted", event: "COMMENT", url: "https://github.com/acme/billing-api/pull/4127#pullrequestreview-1" });
    expect((await detail(id)).state).toMatchObject({ decision: "posted" });
    expect((await post(`/${id}/undo`)).status).toBe(409); // after the hold, undo is gone
  });
  test("a high risk review holds longer", async () => {
    const id = await open();
    const s = ((await (await post(`/${id}/post`)).json()) as { state: { hold: { ms: number } } }).state;
    expect(s.hold.ms).toBe(80);
    await post(`/${id}/undo`);
  });
  test("a failed gh call keeps the review in the queue with the error", async () => {
    setGhRunner(async () => { throw new Error("gh: HTTP 422 line not in the diff"); });
    const id = await open({ risk: "low" });
    await post(`/${id}/post`);
    await sleep(120);
    const d = await detail(id);
    expect(d.state).toMatchObject({ hold: null, decision: null, postError: "gh: HTTP 422 line not in the diff" });
    expect((await queue()).open).toBe(1);
  });
  test("an address that is not a GitHub pull request is refused", async () => {
    const id = await open({ pr: "https://example.com/x" });
    expect((await post(`/${id}/post`)).status).toBe(400);
  });
});

describe("reject and skip", () => {
  test("reject sends the reason to the agent and the review leaves the queue until the agent updates it", async () => {
    const id = await open();
    const r = await post(`/${id}/reject`, { reason: 5, text: "Check the worker timeout in infra#377 first" });
    expect(r.status).toBe(200);
    const msgs = db().query("SELECT body FROM messages WHERE to_agent = ? ORDER BY id").all(agent.id) as { body: string }[];
    expect(msgs.at(-1)!.body).toContain("Other: Check the worker timeout in infra#377 first");
    expect(msgs.at(-1)!.body).toContain(`${id}`);
    let q = await queue();
    expect(q.open).toBe(0); expect(q.today[0]).toMatchObject({ id, decision: "sent_back", reason: "Other" });
    await req("/agentnet/works/draft", json("POST", { op: "update", id, set: [{ id: "f1", text: "Reworked." }], ready: true }, agent.token));
    q = await queue();
    expect(q.open).toBe(1);
  });
  test("a reason needs a number 1 to 5; Other needs a line", async () => {
    const id = await open();
    expect((await post(`/${id}/reject`, { reason: 9 })).status).toBe(400);
    expect((await post(`/${id}/reject`, { reason: 5 })).status).toBe(400);
    expect((await post(`/${id}/reject`, { reason: 2 })).status).toBe(200);
  });
  test("skip keeps the review in the queue and the count, flagged", async () => {
    const id = await open();
    await post(`/${id}/skip`, { skipped: true });
    let q = await queue();
    expect(q.items[0]).toMatchObject({ id, skipped: true }); expect(q.open).toBe(1);
    await post(`/${id}/skip`, { skipped: false });
    q = await queue();
    expect(q.items[0]!.skipped).toBe(false);
  });
});

describe("buildPost and the parent comment", () => {
  test("only approved findings go out: a line makes an inline comment, no line goes into the parent", () => {
    const p = buildPost({ pr: "https://github.com/o/r/pull/9", verdict: "comment", summary: "Hi.", items: [{ id: "a", kind: "bug", text: "T", file: "x.ts", line: 2, post: true }, { id: "b", kind: "nit", text: "U", post: true }, { id: "c", kind: "nit", text: "V", file: "y.ts", line: 1, post: false }, { id: "d", kind: "bug", text: "W", file: "z.ts", line: 4 }] });
    expect(p.comments).toEqual([{ path: "x.ts", line: 2, side: "RIGHT", body: "**Bug.** T" }]);
    expect(p.body).toContain("- **Nit.** U");
    expect(p.body).not.toContain("**Nit.** V"); expect(p.body).not.toContain("**Bug.** W"); expect(p.body).not.toContain("z.ts");
    expect(p.counts).toEqual({ posted: 2, left: 2 });
  });
  test("the parent comment has What, Why, Who, Findings, Verdict, in this order", () => {
    const body = formatParent({ what: "Retries.", why: "Timeouts.", agent: "code-reviewer", model: "claude-opus-5-5", verdict: "changes", summary: "Two blockers.", kept: [{ id: "a", kind: "bug", text: "T", file: "x.ts", line: 2 }, { id: "b", kind: "question", text: "Q", file: "y.ts", line: 8 }], loose: [] });
    expect(body).toBe("**What:** Retries.\n\n**Why:** Timeouts.\n\n**Who:** code-reviewer (claude-opus-5-5), reviewed for the owner\n\n**Findings:** 2 · Bug x.ts:2; Question y.ts:8\n\n**Verdict:** Request changes. Two blockers.");
    const heads = [...body.matchAll(/\*\*(\w+):\*\*/g)].map((m) => m[1]);
    expect(heads).toEqual(["What", "Why", "Who", "Findings", "Verdict"]);
  });
  test("no findings: the parent still has all five parts and no inline comment", () => {
    const p = buildPost({ pr: "https://github.com/o/r/pull/9", verdict: "approve", summary: "", items: [], what: "W", why: "Y", agent: "a", model: null });
    expect(p.comments).toEqual([]);
    expect(p.body).toBe("**What:** W\n\n**Why:** Y\n\n**Who:** a, reviewed for the owner\n\n**Findings:** 0\n\n**Verdict:** Approve");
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
