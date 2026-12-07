import { beforeEach, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const D = await import("./draft");
const S = await import("./store");

const head = (id: number, extra: Record<string, unknown> = {}) => ({ id, kind: "tickets", title: "Sign-in", agent: "writer", chats: [{ agent: "writer" }], status: "open", statusBy: "agent", statusReason: null, statusAt: 1, rev: 1, parent: null, needsOwner: false, chip: { label: "Sign-in", questions: 0, percent: null }, run: null, ...extra }) as never;
const state = (id: number, extra: Record<string, unknown> = {}) => ({ id, agent: "writer", kind: "tickets", title: "Sign-in", status: "open", rev: 1, items: [], actions: [], run: null, ...extra }) as never;
beforeEach(() => S.resetWorks());

test("a read keeps the content by id; a newer rev in the answer moves the one status (the head)", async () => {
  S.putHead(head(1));
  const d = await D.loadContent(1, (async (p: string) => { expect(p).toBe("v1/panel/works/1/draft"); return { draft: state(1, { rev: 3, status: "waiting" }) }; }) as never);
  expect(d?.rev).toBe(3);
  expect(D.contentOf(1)?.rev).toBe(3);
  expect([S.workHead(1)?.status, S.workHead(1)?.rev]).toEqual(["waiting", 3]);
});
test("a failed read answers null and keeps the head", async () => {
  S.putHead(head(2));
  expect(await D.loadContent(2, (async () => { throw new Error("HTTP 500"); }) as never)).toBeNull();
  expect(S.workHead(2)?.status).toBe("open");
});
test("owner writes go to the draft routes: patch, body, action, close (Discard) and reopen (Undo)", async () => {
  S.putHead(head(3));
  const calls: string[] = [];
  const send = (async (p: string, o: { method?: string }) => { calls.push(`${o?.method ?? "GET"} ${p}`); return { draft: state(3, { rev: calls.length + 1 }) }; }) as never;
  await D.editContent(3, { op: "remove", key: "t1" } as never, send);
  await D.editBody(3, "hi", send);
  await D.runAction(3, "create", send);
  await D.discardDraft(3, send);
  await D.reopenDraft(3, send);
  expect(calls).toEqual(["PATCH v1/panel/works/3/draft", "PUT v1/panel/works/3/draft/body", "POST v1/panel/works/3/draft/action", "POST v1/panel/works/3/draft/close", "POST v1/panel/works/3/draft/reopen"]);
});
test("Discard: the guessed head is dated now, so the ended draft keeps its header chip this turn; the service's head of that rev replaces the guess", async () => {
  S.works.enabled = true; S.putHead(head(4, { statusAt: 1 }));
  const t = Date.now();
  await D.discardDraft(4, (async () => ({ draft: state(4, { rev: 2, status: "closed" }) })) as never);
  expect(S.workHead(4)?.status).toBe("closed");
  expect(S.workHead(4)!.statusAt).toBeGreaterThanOrEqual(t);
  expect(S.chatHeads("writer", t).map((h) => h.id)).toEqual([4]);
  expect(S.putHead(head(4, { rev: 2, status: "closed", statusAt: t + 5, statusBy: "owner" }))).toBe(true);
  expect(S.workHead(4)?.statusBy).toBe("owner");
  expect(S.putHead(head(4, { rev: 2, status: "open" }))).toBe(false);
});
test("a button that asks posts the owner's words with its id", async () => {
  S.putHead(head(5));
  const sent: unknown[] = [];
  await D.askAction(5, "change", "shorter", (async (p: string, o: { body?: unknown }) => { sent.push([p, o.body]); return { draft: state(5, { rev: 2, status: "edited" }) }; }) as never);
  expect(sent).toEqual([["v1/panel/works/5/draft/action", { action: "change", text: "shorter" }]]);
  expect(S.workHead(5)?.status).toBe("edited");
});
test("the run line says running, done or failed", () => {
  const run = { action: "create", label: "Create tickets", note: null };
  expect(D.runLine({ status: "acting", run } as never)?.tone).toBe("run");
  expect(D.runLine({ status: "done", run: { ...run, note: "4 made" } } as never)?.text).toBe("Create tickets: done · 4 made");
  expect(D.runLine({ status: "failed", run } as never)?.tone).toBe("bad");
  expect(D.runLine({ status: "open", run } as never)).toBeNull();
});
