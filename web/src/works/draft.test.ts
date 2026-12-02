import { beforeEach, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const D = await import("./draft");
const S = await import("./store");

const draft = (id: number, n: number, extra: Record<string, unknown> = {}) => ({ id, agent: "writer", kind: "tickets", title: "Sign-in", meta: { project: "ABC" },
  items: Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, title: `Ticket ${i + 1}`, kind: "story" })), actions: [{ id: "create", label: "Create tickets", primary: true }],
  run: null, state: "open", rev: 1, edits: 0, at: 1, chip: null, ...extra }) as never;
beforeEach(() => { D.resetDrafts(); S.resetWorks(); });

test("a ticket draft draws as the chat's tickets block, keeps item ids and holds more than a chat reply's 12", () => {
  const b = D.draftBlock(draft(1, 20)) as { type: string; state: string; tickets: { id?: string }[] };
  expect(b.type).toBe("tickets"); expect(b.state).toBe("draft");
  expect(b.tickets.length).toBe(20); expect(b.tickets[3]!.id).toBe("t4");
});
test("other kinds draw with their own chat block", () => {
  const c = D.draftBlock({ ...(draft(2, 0) as object), kind: "checklist", items: [{ id: "a", text: "one", done: true }] } as never) as { type: string; items: unknown[] };
  expect(c.type).toBe("checklist"); expect(c.items.length).toBe(1);
});
test("an open event reads the draft and opens its panel once; an older rev is not read again", async () => {
  let reads = 0; const get = (async () => { reads++; return { draft: draft(5, 8, { rev: 2 }) }; }) as never;
  await D.applyDraftEvent({ id: 5, agent: "writer", state: "open", rev: 2 }, get);
  expect(S.works.open?.id).toBe(5); const n = S.works.open!.n;
  await D.applyDraftEvent({ id: 5, agent: "writer", state: "open", rev: 2 }, get);
  expect(reads).toBe(1); expect(S.works.open!.n).toBe(n);
});
test("the run line says running, done or failed", () => {
  expect(D.runLine(draft(1, 1))).toBeNull();
  expect(D.runLine(draft(1, 1, { run: { action: "create", label: "Create tickets", state: "running", note: null, at: 1 } }))!.tone).toBe("run");
  expect(D.runLine(draft(1, 1, { run: { action: "create", label: "Create tickets", state: "done", note: "8 created", at: 1 } }))!.text).toBe("Create tickets: done · 8 created");
  expect(D.runLine(draft(1, 1, { run: { action: "create", label: "Create tickets", state: "failed", note: "no access", at: 1 } }))!.tone).toBe("bad");
});
test("a closed ticket draft whose items have keys draws as created, like the agent's result in the chat", () => {
  const items = Array.from({ length: 3 }, (_, i) => ({ id: `t${i + 1}`, title: `T${i + 1}`, kind: "task", key: `ABC-${i + 1}` }));
  expect((D.draftBlock(draft(1, 0, { state: "closed", items })) as { state: string }).state).toBe("created");
  expect((D.draftBlock(draft(1, 0, { items })) as { state: string }).state).toBe("draft");
});
test("a panel asks for a draft only once the works list is read and the id is neither a work nor a known draft", () => {
  expect(D.needsDraftRead(1)).toBe(false); // the list is not read yet: id 1 may be a work
  S.works.enabled = true; S.works.list = [{ id: 1 } as never];
  expect(D.needsDraftRead(1)).toBe(false);
  expect(D.needsDraftRead(2)).toBe(true);
  D.drafts.byId[2] = draft(2, 1);
  expect(D.needsDraftRead(2)).toBe(false);
  S.works.enabled = false; expect(D.needsDraftRead(3)).toBe(false); // Sidekick off: no draft routes
});
