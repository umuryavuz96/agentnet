// The `:ref[<id> label]` marker (docs/CHAT-TEXT-MARKERS.md): what the page writes on send is drawn back as one chip, the
// block the service appends for the agent never shows in the owner's bubble, and a click opens the panel at the line.
import { beforeEach, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
import { mdParse } from "../md";
import { buildRows, feedItems, type FeedItem } from "../chatFeed";
import { REFS_CLOSE, REFS_OPEN } from "../../../src/net/works/refs";
const R = await import("../refLookup");
const S = await import("./store");
const P = await import("./panel");

beforeEach(() => S.resetWorks());

test("a :ref marker is one chip that names the reference by id; a malformed one stays text", () => {
  const html = mdParse("Why this? :ref[abc123def456 Use port 4100]");
  expect(html).toContain('data-ref="ref"');
  expect(html).toContain('data-id="abc123def456"');
  expect(html).toContain("<b>Use port 4100</b>");
  expect(mdParse(":ref[short Use B]")).not.toContain("data-ref");
  expect(mdParse(":ref[abc123def456]")).not.toContain("data-ref"); // no label
  expect(mdParse(":ref[abc123def456 <i>x</i>]")).toContain("&lt;i&gt;x&lt;/i&gt;");
});

const block = REFS_OPEN + JSON.stringify([{ id: "abc123def456", kind: "item" }]) + REFS_CLOSE;
test("the block the service appends for the agent is not shown in the owner's bubble", () => {
  const items: FeedItem[] = [{ id: "u1", ts: 1, kind: "owner", text: "Why this?\n\n:ref[abc123def456 Use B]\n\n" + block }];
  const row = buildRows([], items, "all").find((r) => r.type === "owner") as { text: string } | undefined;
  expect(row?.text).toBe("Why this?\n\n:ref[abc123def456 Use B]");
});

test("a send with references lands on its transcript line, which carries the block", () => {
  const sent = "Why this?\n\n:ref[abc123def456 Use B]";
  const line: FeedItem = { id: "u1", ts: 1000, kind: "owner", text: sent + "\n\n" + block };
  const pending: FeedItem = { id: "p1", ts: 999, kind: "owner", text: sent, nonce: "n1" };
  expect(feedItems(new Map([["u1", line]]), [pending]).map((i) => i.id)).toEqual(["u1"]);
});

test("a reference is read once by id; a click opens its work at its line", async () => {
  let asked = 0;
  const get = (async (p: string) => { asked++; expect(p).toBe("v1/panel/refs/abc123def456"); return { ref: { id: "abc123def456", kind: "item", source: "work", target: { work: "4", line: "9" } }, label: "Use B" }; }) as never;
  const a = await R.loadPanelRef("abc123def456", get), b = await R.loadPanelRef("abc123def456", get);
  expect([asked, a?.label, b?.label]).toEqual([1, "Use B", "Use B"]);
  expect(R.panelRefPlace(a!)).toEqual({ work: 4, line: 9 });
  P.openWork(4, { line: 9 });
  expect([P.shownWork.value, S.works.line]).toEqual([4, { id: 4, line: 9, n: 1 }]);
  P.dismiss();
  expect(R.panelRefPlace({ ref: { id: "x", kind: "msg", source: "chat", target: { agent: "a" } }, label: "" } as never)).toBeNull();
});
