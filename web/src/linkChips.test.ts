// Chips filled from an agent's MCP: the card that rides on a feed item names the chip the first time it is drawn.
import { describe, expect, test } from "bun:test";
import { mdParse } from "./md";
import { linkCard, pageCard, withCard } from "./refLookup";

// the page's request helper reads its own address when it is loaded
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { linkMetaOf, linkVersion, putLinks, wantLink } = await import("./linkStore");

const THREAD = "18c2f0a1b2c3d4e5", MAIL = `https://mail.google.com/mail/u/0/#inbox/${THREAD}`;
const draw = (text: string) => mdParse(text, [], undefined, { of: linkMetaOf, version: linkVersion.value });
const chip = (html: string) => {
  const part = (re: RegExp) => re.exec(html)?.[1] ?? "";
  return { name: part(/<b(?: class="cx-title")?>([^<]*)<\/b>/), title: part(/<span class="cx-lt">([^<]*)<\/span>/), status: part(/<span class="cx-st">([^<]*)<\/span>/), owner: part(/<span class="cx-own">([^<]*)<\/span>/) };
};

describe("cards on feed items", () => {
  test("a mail link shows its subject, state and sender on the first draw, with nothing asked", async () => {
    const v = linkVersion.value;
    putLinks([{ links: { [MAIL]: { title: "Quarterly <plan>", status: "Unread", owner: "sam@example.com" } } }, {}]);
    expect(linkVersion.value).toBe(v + 1);
    expect(chip(draw(`see ${MAIL}`))).toEqual({ name: "Quarterly &lt;plan&gt;", title: "", status: "Unread", owner: "sam@example.com" });
    // every address of the thread is the same item; the writer's words still win as the name
    expect(chip(draw(`[the mail](https://mail.google.com/mail/u/1/#all/${THREAD})`))).toMatchObject({ name: "the mail", status: "Unread" });
    const asked: string[] = [];
    await wantLink(MAIL, "pm-1", (async (p: string) => { asked.push(p); return {}; }) as never);
    expect(asked).toEqual([]);
    putLinks([{ links: { [MAIL]: { title: "Quarterly <plan>", status: "Unread", owner: "sam@example.com" } } }]);
    expect(linkVersion.value).toBe(v + 1); // nothing new: nothing redraws
  });
  test("a ticket, a design and a page take the card's title; a ticket keeps its key", () => {
    const jira = "https://example.atlassian.net/browse/ABC-5", figma = "https://www.figma.com/design/AbC123/Old-name", notion = "https://www.notion.so/Old-0123456789abcdef0123456789abcdef";
    putLinks([{ links: { [jira]: { title: "Fix it", status: "In Progress", owner: "Sam Doe" }, [figma]: { title: "New frame" }, [notion]: { title: "New page" } } }]);
    expect(chip(draw(jira))).toEqual({ name: "ABC-5", title: "Fix it", status: "In Progress", owner: "Sam Doe" });
    expect(chip(draw(figma)).name).toBe("New frame");
    expect(chip(draw(notion)).name).toBe("New page");
    for (const u of [jira, figma, notion]) expect(draw(u)).toContain('data-fetch="link"');
  });
  test("a pull request chip stays as before: its own read has more", () => {
    const pr = "https://github.com/o/r/pull/501";
    putLinks([{ links: { [pr]: { title: "From MCP", status: "Open" } } }]);
    expect(linkMetaOf(pr)).toBeUndefined();
    expect(draw(pr)).toContain('data-fetch="pr"');
  });
  test("a chip without a card asks the service, naming the chat's agent, and a later page preview does not undo a card", async () => {
    const link = "https://linear.app/acme/issue/ENG-9/x", asked: string[] = [];
    let t = 1_000, answer: object = { title: "Ship it", status: "Done", mcp: true, freshMs: 1_000 };
    const get = (async (p: string) => { asked.push(p); return answer; }) as never;
    await wantLink(link, "pm-1", get, () => t);
    expect(asked).toEqual([`v1/panel/link?url=${encodeURIComponent(link)}&agent=pm-1`]);
    expect(chip(draw(link))).toMatchObject({ title: "Ship it", status: "Done" });
    answer = { title: "Sign in", freshMs: 60_000 }; t += 2_000; await wantLink(link, "pm-1", get, () => t);
    expect([asked.length, linkMetaOf(link)?.title]).toEqual([2, "Ship it"]);
  });
  test("a page preview's title never names a ticket", () => {
    const jira = "https://example.atlassian.net/browse/ABC-6";
    expect(chip(mdParse(jira, [], undefined, { of: () => ({ title: "Log in" }), version: 1 }))).toMatchObject({ name: "ABC-6", title: "" });
  });
});

describe("a mail link", () => {
  test("wears the Gmail mark, with or without a card", () => {
    expect(draw(`see https://mail.google.com/mail/u/0/#inbox/${"a".repeat(16)}`)).toContain('data-logo="gmail"');
    expect(draw("see https://mail.google.com/mail/u/0/")).toContain('data-logo="gmail"');
  });
});

describe("the hover card", () => {
  test("one shape: title, state and owner from the card, over what the chat already knew", () => {
    expect(withCard(pageCard(MAIL, "the mail"), { title: "Quarterly plan", status: "Unread", owner: "sam@example.com", mcp: true }, MAIL))
      .toMatchObject({ title: "Quarterly plan", state: { tone: "info", text: "Unread" }, rows: [["From", "sam@example.com"]] });
    const jira = "https://example.atlassian.net/browse/ABC-5";
    const known = linkCard("ticket", "ABC-5", "", jira, undefined, { title: "Old", status: "To Do", assignee: "Kim", priority: "high", kind: "story" });
    expect(withCard(known, { title: "Fix it", status: "Done", owner: "Sam Doe", mcp: true }, jira))
      .toMatchObject({ head: "ABC-5", tag: "Story", title: "Fix it", state: { tone: "ok", text: "Done" }, rows: [["Priority", "High"], ["Assignee", "Sam Doe"]], line: null });
    expect(withCard(known, { title: "A page" }, jira)).toBe(known); // a page preview adds nothing
  });
});
