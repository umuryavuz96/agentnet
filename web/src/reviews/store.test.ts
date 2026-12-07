// One store for the Reviews page and the Sidekick (owner 11947): a decision made in one shows in the other at once, and a
// change made elsewhere (another window, the agent) is read again when the review's work revision moves.
import { describe, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { reviews, act, followDetail } = await import("./store");

const detail = (rev: number, post: boolean | null) => ({ draft: { id: 9, rev, items: [{ id: "f1", kind: "bug", text: "x", ...(post === null ? {} : { post }) }] }, card: { id: 9 }, state: {}, preview: {} }) as never;

describe("reviews store", () => {
  test("an approve from either view lands in the one detail both views draw", async () => {
    reviews.details[9] = detail(3, null);
    const calls: string[] = [];
    const send = (async (path: string, init?: { method?: string; body?: unknown }) => { calls.push(`${init?.method} ${path} ${JSON.stringify(init?.body)}`); return detail(4, true); }) as never;
    await act(9, "/finding/f1", { post: true }, "PATCH", send);
    expect(calls[0]).toBe('PATCH v1/panel/reviews/9/finding/f1 {"post":true}');
    expect((reviews.details[9] as unknown as { draft: { items: { post?: boolean }[] } }).draft.items[0]!.post).toBe(true);
  });
  test("followDetail reads again only when the work's revision is newer than the detail", async () => {
    reviews.details[9] = detail(4, true);
    let reads = 0;
    const get = (async () => { reads++; return detail(5, false); }) as never;
    await followDetail(9, 4, get);
    expect(reads).toBe(0);
    await followDetail(9, 5, get);
    expect(reads).toBe(1);
    delete reviews.details[9];
    await followDetail(9, 1, get);
    expect(reads).toBe(2);
  });
  test("a read that started before an action never overwrites the action's newer answer (live 3096: a reject on the page was undone on screen)", async () => {
    reviews.details[9] = detail(4, null);
    let release!: () => void;
    const slowGet = (async () => { await new Promise<void>((r) => { release = r; }); return detail(4, null); }) as never;
    const reading = followDetail(9, 5, slowGet); // the other window's approve moved the rev: a read starts
    await act(9, "/finding/f1", { post: false }, "PATCH", (async () => detail(5, false)) as never); // the owner rejects meanwhile
    release(); await reading; // the old read answers last
    expect((reviews.details[9] as unknown as { draft: { items: { post?: boolean }[] } }).draft.items[0]!.post).toBe(false);
  });
});
