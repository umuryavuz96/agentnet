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

test("asking for a panel or a line twice counts twice, so the same ask works again", () => {
  S.openWork(4); const a = S.works.open!.n; S.openWork(4);
  expect([S.works.open!.id, S.works.open!.n - a]).toEqual([4, 1]);
  S.citeLine("alpha", "x2");
  expect(S.works.cite).toMatchObject({ agent: "alpha", item: "x2" });
});

test("a chip opens a work's panel, and closes it when that panel is the one on screen", () => {
  S.works.shown = null; S.toggleWork(4);
  expect(S.works.open).toMatchObject({ id: 4 }); expect(S.works.open?.shut).toBeUndefined();
  S.works.shown = 4; const n = S.works.open!.n; S.toggleWork(4);
  expect(S.works.open).toMatchObject({ id: 4, shut: true }); expect(S.works.open!.n).toBe(n + 1);
  S.works.shown = 4; S.toggleWork(5); expect(S.works.open).toMatchObject({ id: 5 }); expect(S.works.open?.shut).toBeUndefined();
  S.works.shown = null;
});
