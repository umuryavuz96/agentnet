import { beforeEach, expect, test } from "bun:test";
// the page's request helper reads its own address when it is loaded
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const S = await import("./store");

const w = (id: number, agent: string, extra: Record<string, unknown> = {}) => ({ id, title: "W" + id, state: "active", project: null, pinned: false, updatedAt: 1, chip: { label: "W" + id, questions: 0, percent: null }, chats: [{ agent }], tabs: [], ...extra });
const usage = { todayTokens: 5, calls: 1, note: null, cap: null };
beforeEach(() => S.resetWorks());

test("no route (flag off, older service) means disabled and nothing to draw", async () => {
  await S.loadWorks((async () => { throw new Error("HTTP 404"); }) as never);
  expect([S.works.enabled, S.works.list.length]).toEqual([false, 0]);
  expect(S.workChips("alpha")).toEqual([]);
  expect(S.suggestionsOf("alpha")).toEqual([]);
});

test("a read fills the list and the open rows; a chat finds its works; a done work has no chip", async () => {
  await S.loadWorks((async () => ({ works: [w(1, "alpha"), w(2, "beta"), w(3, "alpha", { state: "done" })], suggestions: [{ id: 7, agent: "alpha", item: "i1", label: "ABC-123", state: "open" }] })) as never);
  expect(S.works.enabled).toBe(true);
  expect(S.workChips("alpha").map((x) => x.id)).toEqual([1]);
  expect(S.suggestionsOf("alpha").map((s) => s.id)).toEqual([7]);
  expect(S.suggestionsOf("beta")).toEqual([]);
});

test("a work event patches the chip in place, keeps the row's identity, moves the changed parts and re-reads the footer", async () => {
  const asked: string[] = [];
  const get = (async (p: string) => { asked.push(p); return p.endsWith("usage") ? usage : { works: [w(1, "alpha")] }; }) as never;
  await S.loadWorks(get);
  const row = S.works.list[0]!;
  S.applyWorkEvent({ id: 1, rev: 2, changed: ["items", "pictures"], chip: { label: "W1", questions: 2, percent: 40 } }, get);
  await Promise.resolve();
  expect(S.works.list[0]).toBe(row);
  expect(row.chip).toEqual({ label: "W1", questions: 2, percent: 40 });
  expect([S.revOf(1, "items"), S.revOf(1, "pictures"), S.revOf(1, "graph")]).toEqual([1, 1, 0]);
  expect(asked.filter((p) => p.endsWith("usage")).length).toBe(1);
});

test("a work event that carries the tabs sets the row's tab counts (Code count after Approve plan)", async () => {
  const get = (async (p: string) => (p.endsWith("usage") ? usage : { works: [w(1, "alpha")] })) as never;
  await S.loadWorks(get);
  const tabs = [{ id: "status", label: "Status", views: ["list"] }, { id: "code", label: "Code", views: ["graph"], count: "5", tone: "bad" as const }];
  S.applyWorkEvent({ id: 1, rev: 3, changed: ["graph"], chip: { label: "W1", questions: 0, percent: null }, tabs }, get);
  expect(S.works.list[0]!.tabs.find((t) => t.id === "code")).toMatchObject({ count: "5", tone: "bad" });
});

test("a work event for a work not in the list reads the list once while that read runs", async () => {
  const asked: string[] = [];
  const get = (async (p: string) => { asked.push(p); return p.endsWith("usage") ? usage : { works: [w(5, "alpha")] }; }) as never;
  await S.loadWorks(get);
  S.applyWorkEvent({ id: 9, rev: 1, changed: ["meta"], chip: { label: "W9", questions: 0, percent: null } }, get);
  S.applyWorkEvent({ id: 9, rev: 2, changed: ["meta"], chip: { label: "W9", questions: 0, percent: null } }, get);
  await Promise.resolve();
  expect(asked.filter((p) => p.endsWith("works")).length).toBe(2); // the first read, one for work 9
});

test("a suggestion event adds or updates its row; Yes adds the new work and hides the row; No keeps it for Undo", async () => {
  await S.loadWorks((async () => ({ works: [] })) as never);
  S.applySuggestEvent({ id: 3, agent: "alpha", item: "i", label: "ABC-1", state: "open" });
  S.applySuggestEvent({ id: 3, agent: "alpha", item: "i", label: "ABC-1", state: "open" });
  expect(S.works.suggestions.length).toBe(1);
  const calls: string[] = [];
  const post = (op: string) => (async (p: string) => { calls.push(p); return op === "yes" ? { state: "yes", work: w(1, "alpha") } : { state: op === "no" ? "no" : "open", work: null }; }) as never;
  await S.answerSuggestion(3, "no", post("no"));
  expect(S.suggestionsOf("alpha").map((s) => s.state)).toEqual(["no"]);
  await S.answerSuggestion(3, "undo", post("undo"));
  expect(S.suggestionsOf("alpha").map((s) => s.state)).toEqual(["open"]);
  const made = await S.answerSuggestion(3, "yes", post("yes"));
  expect(calls).toEqual(["v1/panel/works/suggestions/3/no", "v1/panel/works/suggestions/3/undo", "v1/panel/works/suggestions/3/yes"]);
  expect(made?.id).toBe(1);
  expect(S.suggestionsOf("alpha")).toEqual([]);
  expect(S.workChips("alpha").map((x) => x.id)).toEqual([1]);
});

test("usage is read from the usage route and a failed read keeps the last number", async () => {
  await S.loadUsage((async () => usage) as never);
  expect(S.works.usage?.todayTokens).toBe(5);
  await S.loadUsage((async () => { throw new Error("x"); }) as never);
  expect(S.works.usage?.todayTokens).toBe(5);
});

const head = (id: number, agent: string, extra: Record<string, unknown> = {}) => ({ id, kind: "tickets", title: "D" + id, agent, chats: [{ agent }], status: "open", statusBy: "agent", statusReason: null, statusAt: 10, rev: 1, parent: null, needsOwner: false, chip: { label: "D" + id, questions: 0, percent: null }, run: null, ...extra }) as never;

test("lighting a line twice counts twice, so the same ask works again; a cited line is kept", () => {
  S.lightLine(4, 9); const a = S.works.line!.n; S.lightLine(4, 9);
  expect([S.works.line!.id, S.works.line!.line, S.works.line!.n - a]).toEqual([4, 9, 1]);
  S.citeLine("alpha", "x2");
  expect(S.works.cite).toMatchObject({ agent: "alpha", item: "x2" });
});

test("a work event drops a rev it already has; a new head fires the created listeners once", async () => {
  await S.loadWorks((async () => ({ works: [], heads: [] })) as never);
  const seen: number[] = [];
  const off = S.onCreated((h) => seen.push(h.id));
  S.applyWorkEvent({ id: 8, rev: 2, changed: ["created"], chip: { label: "D8", questions: 0, percent: null }, head: head(8, "alpha", { rev: 2 }) });
  S.applyWorkEvent({ id: 8, rev: 2, changed: ["created"], chip: { label: "D8", questions: 0, percent: null }, head: head(8, "alpha", { rev: 2, title: "again" }) });
  S.applyWorkEvent({ id: 8, rev: 1, changed: ["status"], chip: { label: "D8", questions: 0, percent: null }, head: head(8, "alpha", { rev: 1, status: "closed" }) });
  off();
  expect(seen).toEqual([8]);
  expect([S.workHead(8)?.title, S.workHead(8)?.status]).toEqual(["D8", "open"]);
});

test("the header chips are the chat's live works, plus drafts that ended since the chat's last turn started", async () => {
  await S.loadWorks((async () => ({ works: [], heads: [head(1, "alpha"), head(2, "alpha", { status: "done", statusAt: 50 }), head(3, "alpha", { status: "closed", statusAt: 5 }), head(4, "beta")] })) as never);
  expect(S.headerChips("alpha", 20).map((c) => c.id)).toEqual([1, 2]);
  expect(S.headerChips("alpha", 60).map((c) => c.id)).toEqual([1]);
});

test("a stream hello reads the works list again: after a failed read, and after a good one (the gap's events never come, G578)", async () => {
  const { helloed } = await import("../frames");
  const realFetch = globalThis.fetch;
  let up = true, n = 0;
  globalThis.fetch = (async (u: string) => { if (String(u).endsWith("v1/panel/works")) n++; if (!up) throw new TypeError("Failed to fetch"); return new Response(JSON.stringify({ works: [w(1, "alpha")] })); }) as typeof fetch;
  try {
    await S.loadWorks(); expect(S.works.enabled).toBe(true);
    helloed(); await Bun.sleep(5); expect(n).toBe(2);
    up = false; await S.loadWorks(); expect(S.works.behind).toBe(true);
    up = true; n = 0; helloed(); await Bun.sleep(5);
    expect(n).toBe(1); expect(S.works.behind).toBe(false);
  } finally { globalThis.fetch = realFetch; }
});
