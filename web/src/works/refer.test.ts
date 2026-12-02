import { beforeEach, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const R = await import("./refer");

const line = { id: 4, text: "Use port 4100 for the scratch server", ref: { kind: "msg", source: "chat", label: "msg", target: { agent: "alpha", item: "a9" } } };
beforeEach(() => { for (const k of Object.keys(R.held)) delete R.held[k]; R.referTarget.agent = "alpha"; });

test("a whole line is an item ref; a selection inside it is a text ref with the quote; both keep the message they cite", () => {
  expect(R.makeForItem(2, line, null)).toMatchObject({ kind: "item", source: "work", workId: 2, target: { work: "2", line: "4", agent: "alpha", item: "a9" }, label: line.text });
  expect(R.makeForItem(2, line, "port 4100")).toMatchObject({ kind: "text", selector: { type: "quote", exact: "port 4100" }, label: "port 4100" });
  expect(R.makeForItem(2, line, "words from elsewhere").kind).toBe("item"); // a selection outside the line is not a quote of it
});

test("several chips can be held, the same one once, and each can be removed", async () => {
  let n = 0;
  const post = (async (_p: string, init: { body: { label: string } }) => ({ ref: { id: "r" + ++n, kind: "item" }, label: init.body.label })) as never;
  await R.referItem(2, line as never, null, post);
  await R.referItem(2, line as never, "port", post);
  expect(R.held.alpha!.map((h) => h.id)).toEqual(["r1", "r2"]);
  R.drop("alpha", "r1");
  expect(R.held.alpha!.map((h) => h.id)).toEqual(["r2"]);
});

test("sending writes one marker per chip after the text, gives their ids and lets them go", () => {
  R.held.alpha = [{ id: "abc123def456", label: "Use [B]", kind: "item" }, { id: "zzz", label: "q", kind: "text" }];
  expect(R.takeRefs("alpha", "Why this?")).toEqual({ text: "Why this?\n\n:ref[abc123def456 Use B] :ref[zzz q]", refs: ["abc123def456", "zzz"] });
  expect(R.held.alpha).toBeUndefined();
  expect(R.takeRefs("alpha", "plain")).toEqual({ text: "plain", refs: [] });
});

test("with no chat open nothing is made", async () => {
  R.referTarget.agent = null;
  let asked = false;
  expect(await R.referItem(2, line as never, null, (async () => { asked = true; }) as never)).toBeNull();
  expect(asked).toBe(false);
});
