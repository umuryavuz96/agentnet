import { describe, expect, test } from "bun:test";
import { keysOf, mdParse } from "./md";
import { knownLink, learnKeys, linkTitle, splitKeys } from "./chatLinks";
import { chatTickets, linkCard, pageCard } from "./refLookup";
import { logoRules } from "./next/chat/Logos/logoSheet";
import { brandOf } from "../../plugin/hooks/providers";

const SITE = "https://example.atlassian.net/browse/";
const t = (key: string, words = key) => `[${words}](${SITE}${key})`;
/** The chips of some HTML: kind, name and title of each. */
const chips = (html: string) => [...html.matchAll(/<a class="cx-chip cx-ref"[^>]*data-ref="(\w+)"[^>]*>.*?<b(?: class="cx-title")?>([^<]*)<\/b>(?:<span class="cx-lt">([^<]*)<\/span>)?<\/a>/g)].map((m) => [m[1], m[2], m[3] ?? ""]);
/** What the reader reads: the HTML without its tags. */
const read = (html: string) => html.replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]*>/g, "");

describe("known links", () => {
  const kinds = (hrefs: string[]) => hrefs.map((h) => { const l = knownLink(h)!; return [l.kind, l.id, l.logo ?? "", l.part ?? ""]; });
  test("GitHub: a pull request or issue in every shape, a commit, a repository", () => {
    const pr = "https://github.com/Acme-Corp/Acme-iOS/pull/12";
    expect(knownLink(pr)).toEqual({ kind: "pr", id: "12", repo: "Acme-Corp/Acme-iOS", name: "Acme-Corp/Acme-iOS#12", provider: "github", logo: "github" });
    expect(kinds([pr + "/", pr + "?w=1", pr.replace("https://", "http://www."), pr + "/files", pr + "#discussion_r123", pr + "#issuecomment-1", pr + "/commits"])).toEqual(
      ["", "", "", "files", "comment", "comment", "commits"].map((part) => ["pr", "12", "github", part]));
    const sha = "0123456789abcdef0123456789abcdef01234567";
    expect(kinds([`https://github.com/o/r/commit/${sha}`, `https://github.com/o/r/pull/12/commits/${sha}`, "https://github.com/o/r/issues/7", "https://github.com/o/r", "https://github.com/o/r/blob/main/a/b.ts"])).toEqual([
      ["commit", "0123456", "github", ""], ["commit", "0123456", "github", ""], ["issue", "7", "github", ""], ["repo", "o/r", "github", ""], ["repo", "o/r", "github", ""]]);
    for (const href of ["https://github.com", "https://github.com/o", "https://github.com/orgs/acme/projects/1", "https://github.com/settings/tokens", "https://github.com/o/.%2F/pull/1"])
      expect(knownLink(href)).toMatchObject({ kind: "web", logo: "github", name: "github.com" });
  });
  test("Jira, Figma, Linear and Notion by their address", () => {
    expect(knownLink(SITE + "ABC-12")).toEqual({ kind: "ticket", id: "ABC-12", name: "ABC-12", provider: "jira", logo: "jira" });
    expect(kinds([SITE + "ABC-12?focusedCommentId=1", "https://example.atlassian.net/jira/software/projects/ABC/boards/1?selectedIssue=ABC-3", "https://example.atlassian.net/wiki/spaces/A/pages/1"])).toEqual(
      [["ticket", "ABC-12", "jira", "comment"], ["ticket", "ABC-3", "jira", ""], ["web", "https://example.atlassian.net/wiki/spaces/A/pages/1", "atlassian", ""]]);
    expect(knownLink("https://www.figma.com/design/AbC123/Chat-Link-Chips?node-id=1-2")).toMatchObject({ kind: "page", id: "AbC123", name: "Chat Link Chips", logo: "figma" });
    expect(knownLink("https://linear.app/acme/issue/ENG-42/fix-the-chips")).toMatchObject({ kind: "ticket", id: "ENG-42", slug: "fix the chips", logo: "linear" });
    expect(knownLink("https://acme.notion.site/Quarterly-Plan-0123456789abcdef0123456789abcdef")).toMatchObject({ kind: "page", name: "Quarterly Plan", logo: "notion" });
    for (const [href, logo] of [["https://figma.com/files", "figma"], ["https://linear.app/acme/team", "linear"], ["https://notion.so/product", "notion"]]) expect(knownLink(href!)).toMatchObject({ kind: "web", logo: logo! });
  });
  test("any other page is its host; a lookalike host gets no logo; other schemes are not known", () => {
    expect(knownLink("https://www.example.com/a/b")).toEqual({ kind: "web", id: "https://www.example.com/a/b", name: "example.com" });
    for (const href of ["https://github.com.example.com/o/r/pull/1", "https://notatlassian.net/browse/ABC-1"]) expect(knownLink(href)!.logo).toBeUndefined();
    for (const href of ["mailto:a@example.com", "javascript:alert(1)", "/a/b", "github.com/o/r"]) expect(knownLink(href)).toBeNull();
  });
  test("a hidden part of an address is said, never shown as a strange host", () => {
    expect(knownLink("https://github.•••")).toMatchObject({ kind: "web", name: "Hidden address", hidden: true });
    expect(knownLink("https://hooks.example.com/services/•••")).toMatchObject({ kind: "web", name: "hooks.example.com", hidden: true });
    expect(chips(mdParse("see https://hooks.example.com/services/••• now"))).toEqual([["link", "hooks.example.com", "part of the address is hidden"]]);
  });
  test("the title is the link's words without the name the chip shows", () => {
    const jira = { kind: "ticket", id: "ABC-1" } as const, pr = { kind: "pr", id: "12", repo: "o/r" } as const;
    for (const [words, title] of [["ABC-1 Report export", "Report export"], ["ABC-1: Report export", "Report export"], ["[ABC-1] Report export", "Report export"],
      ["Report export (ABC-1)", "Report export"], ["ABC-1", ""], [SITE + "ABC-1", ""], ["the epic", "the epic"], ["ABC-12 is another", "ABC-12 is another"]]) expect(linkTitle(words!, jira)).toBe(title!);
    for (const [words, title] of [["PR #12", ""], ["#12", ""], ["o/r#12", ""], ["PR #12: Chips", "Chips"], ["Chips (#12)", "Chips"]]) expect(linkTitle(words!, pr)).toBe(title!);
  });
});

describe("ticket and GitHub links in a message", () => {
  test("a link whose words start with the key is one chip: key, title, the address inside", () => {
    const h = mdParse(`Epic ${t("ABC-100", "ABC-100 Export a report")} is in progress.`);
    expect(chips(h)).toEqual([["ticket", "ABC-100", "Export a report"]]);
    expect(h).toContain(`href="${SITE}ABC-100" target="_blank" rel="noopener noreferrer" data-ref="ticket" data-id="ABC-100"`);
    expect(read(h)).toBe("Epic ABC-100Export a report is in progress.\n");
    expect(h).toContain('<span class="cx-logo" data-logo="jira" aria-hidden="true"></span>');
  });
  test("words that are only the key, or only the address, give a chip without a title", () => {
    for (const text of [t("ABC-1"), SITE + "ABC-1", `<${SITE}ABC-1>`, t("ABC-1", SITE + "ABC-1")]) expect(chips(mdParse(`see ${text} now`))).toEqual([["ticket", "ABC-1", ""]]);
  });
  test("a message full of links: one chip each, no bracket or address left to read", () => {
    const text = `Epic ${t("ABC-100", "ABC-100 Export a report")} is in progress.\n\n- **Web:** ${t("ABC-101", "ABC-101 Add a filter")}, in review. API (${t("ABC-102")} and ${t("ABC-103")})\n- other tickets ${t("ABC-104")} and ${t("ABC-105")}`;
    const h = mdParse(text);
    expect(chips(h).map((c) => c[1])).toEqual(["ABC-100", "ABC-101", "ABC-102", "ABC-103", "ABC-104", "ABC-105"]);
    expect(read(h)).not.toMatch(/https?:|\]\(|\[/);
  });
  test("formatting, entities and markers inside the words end up as plain title text", () => {
    expect(chips(mdParse(t("ABC-1", "ABC-1 Save **and** `close` &amp; <go> #4")))).toEqual([["ticket", "ABC-1", "Save and close &amp; &lt;go&gt; #4"]]);
  });
  test("a pasted address is never left to read: one chip in every shape", () => {
    const pr = "https://github.com/Acme-Corp/Acme-iOS/pull/12";
    for (const text of [pr, `<${pr}>`, `(${pr})`, `${pr}/files`, `${pr}#discussion_r9`, `${pr}?w=1`, "www.github.com/Acme-Corp/Acme-iOS/pull/12", `[${pr}](${pr})`, "[github.com/Acme-Corp/Acme-iOS/pull/12](" + pr + ")",
      "https://github.com/o/r/commit/0123456789abcdef0123456789abcdef01234567", "https://github.com/o/r/compare/main...next", "https://docs.example.org/a/very/long/path?with=a&query=1", "![a shot](https://example.com/a.png)"]) {
      const h = mdParse(`see ${text} now`);
      expect(chips(h)).toHaveLength(1);
      expect(read(h)).not.toMatch(/https?:|www\.|\/pull\//);
    }
    expect(chips(mdParse(`${pr}/files and ${pr}#discussion_r9`))).toEqual([["pr", "Acme-Corp/Acme-iOS#12", "files"], ["pr", "Acme-Corp/Acme-iOS#12", "comment"]]);
  });
  test("what was read about a link names it: a page's title and icon, a pull request's title", () => {
    const page = "https://example.com/n", pr = "https://github.com/o/r/pull/12", icon = "data:image/png;base64,iVBORw0KGgo=";
    const meta = new Map([[page, { title: "Release notes", icon }], [pr, { title: "Fix the chips" }]]), links = { of: (h: string) => meta.get(h), version: 1 };
    const h = mdParse(`${page} and ${pr}`, [], undefined, links);
    expect(chips(h)).toEqual([["link", "Release notes", ""], ["pr", "o/r#12", "Fix the chips"]]);
    expect(h).toContain(`<img class="cx-fav" src="${icon}" alt="">`);
    expect(h).toContain('data-fetch="link"');
    expect(h).toContain('data-fetch="pr"');
    expect(chips(mdParse(`[my notes](${page})`, [], undefined, links))).toEqual([["link", "my notes", ""]]); // the writer's words win
    expect(mdParse(page, [], undefined, { of: () => ({ icon: "https://example.com/i.png" }), version: 2 })).not.toContain("<img"); // only a picture the service handed over
    // a pull request is read ahead whatever its words, for its card, and so is an issue an MCP server can read
    expect(mdParse(`[words](${pr})`)).toContain('data-fetch="pr"');
    expect(mdParse("[words](https://github.com/o/r/issues/7)")).toContain('data-fetch="link"');
    expect(mdParse("[words](https://github.com/o/r)")).not.toContain("data-fetch");
  });
  test("a pull request and an issue keep their words as the title", () => {
    expect(chips(mdParse("[Fix the chips](https://github.com/o/r/pull/12) closes [issue #7](https://github.com/o/r/issues/7)"))).toEqual([["pr", "o/r#12", "Fix the chips"], ["issue", "o/r#7", ""]]);
    expect(chips(mdParse("https://github.com/o/r/issues/7"))).toEqual([["issue", "o/r#7", ""]]);
  });
  test("any other web link is a chip too, and a key in its words stays words; a mail link stays a link", () => {
    const h = mdParse(`${t("ABC-1")} and [notes on ABC-2](https://example.com/n)`);
    expect(chips(h)).toEqual([["ticket", "ABC-1", ""], ["link", "notes on ABC-2", ""]]);
    expect(mdParse("write a@example.com")).toContain('<a href="mailto:a@example.com" target="_blank" rel="noopener noreferrer">a@example.com</a>');
    expect(mdParse("[ABC-1](javascript:alert(1))")).not.toContain("<a");
  });
});

describe("bare ticket keys", () => {
  const known = { ABC: SITE };
  test("with no known address a key is never a link; one digit or a standard's name is no chip", () => {
    for (const text of ["Filed ABC-388 for the rail.", "see (ABC-412)"]) expect(mdParse(text)).not.toContain("<a");
    for (const text of ["[ABC-9] later", "UTF-8, SHA-256, CVE-2024-1234"]) expect(mdParse(text)).not.toContain("cx-chip");
  });
  test("a link to the same project in the message makes it a chip with that address", () => {
    const h = mdParse(`ABC-2 blocks ${t("ABC-1")}, XYZ-3 does not.`);
    expect(chips(h).map((c) => c[1])).toEqual(["ABC-2", "ABC-1"]);
    expect(h).toContain(`href="${SITE}ABC-2"`);
    expect(read(h)).toContain("XYZ-3 does not.");
  });
  test("a link earlier in the conversation does the same, in any prose", () => {
    const h = mdParse("# ABC-1\n\n**ABC-2**, (ABC-3)\n\n| k |\n|---|\n| ABC-4 |\n\n- ABC-5\n\n> [!OK] ABC-6\n> ABC-7\n\n==ABC-8==", [], known);
    expect(chips(h).map((c) => c[1])).toEqual(["ABC-1", "ABC-2", "ABC-3", "ABC-4", "ABC-5", "ABC-6", "ABC-7", "ABC-8"]);
  });
  test("code spans, code blocks, paths, longer words and other links stay text", () => {
    const h = mdParse(`\`ABC-1\` xABC-2 a/ABC-3 ABC-4.5 ABC-5-fix [on ABC-6](https://example.com) **[ABC-7 *and ABC-8*](https://example.com)**\n\n\`\`\`\nABC-9\n\`\`\``, [], known);
    expect(chips(h).map((c) => c[0])).toEqual(["link", "link"]);
    expect(h.match(/<a /g)).toHaveLength(2);
  });
  test("a link teaches its project; the newest address wins; code teaches nothing", () => {
    expect(keysOf(`see ${t("ABC-1")}`)).toEqual(known);
    expect(keysOf(`\`${t("ABC-1")}\``)).toEqual({});
    expect(keysOf("no links here", known)).toBe(known);
    expect(keysOf(t("ABC-2"), known)).toBe(known);
    expect(learnKeys(known, ["https://other.atlassian.net/browse/ABC-9"])).toEqual({ ABC: "https://other.atlassian.net/browse/" });
    expect(splitKeys("nothing", known)).toBeNull();
  });
});

describe("ticket and issue cards", () => {
  const block = (status: string) => "```ui\n" + JSON.stringify({ type: "jira", project: "ABC", state: "created", epic: { key: "ABC-1", title: "Export" }, tickets: [{ key: "ABC-2", title: "Filter", kind: "story", status, priority: "high", assignee: "Sam" }] }) + "\n```";
  test("the chat's jira blocks say what a ticket is; the newest word wins", () => {
    const all = chatTickets(["jira later", block("To Do"), block("In Review")]);
    expect(linkCard("ticket", "ABC-2", "old words", SITE + "ABC-2", undefined, all.get("ABC-2"))).toEqual({
      head: "ABC-2", tag: "Story", state: { tone: "warn", text: "In Review" }, title: "Filter", rows: [["Assignee", "Sam"], ["Priority", "High"]], line: null, foot: "Click to open the ticket in a new tab", logo: "jira",
    });
    expect(all.get("ABC-1")).toEqual({ title: "Export", kind: "epic" });
  });
  test("a ticket the chat holds no data on shows its key and the link's words; with none, where it leads", () => {
    expect(linkCard("ticket", "ABC-3", "Daily run", SITE + "ABC-3", undefined, null)).toMatchObject({ head: "ABC-3", title: "Daily run", rows: [], state: null, line: null });
    expect(linkCard("ticket", "ABC-3", "", SITE + "ABC-3")).toMatchObject({ title: null, line: "Opens on example.atlassian.net" });
  });
  test("an issue shows repository, number and title", () => {
    expect(linkCard("issue", "7", "Chips break", "https://github.com/o/r/issues/7", "o/r")).toMatchObject({ head: "#7", tag: "Issue", title: "Chips break", line: "o/r" });
  });
});

describe("cards of other links", () => {
  test("what it is, its title, the address it opens", () => {
    expect(pageCard("https://example.com/docs/a%20b", "Release notes")).toEqual({ head: "example.com", tag: "", state: null, title: "Release notes", rows: [], line: "example.com/docs/a b", foot: "Click to open in a new tab", logo: undefined });
    expect(pageCard("https://www.figma.com/design/AbC123/Chips", "Chips")).toMatchObject({ head: "www.figma.com", tag: "Figma", logo: "figma" });
    expect(pageCard("https://github.com/o/r", "o/r")).toMatchObject({ head: "o/r", tag: "Repository", title: null, logo: "github" });
    expect(pageCard("https://example.com/x/•••", "example.com").line).toBe("A part of this address looked like a secret and is hidden");
  });
});

describe("the logos are the tool rows' own", () => {
  test("every logo a chip can wear has its file and its brand colour", async () => {
    const files = Object.fromEntries(["github", "jira", "atlassian", "figma", "linear", "notion", "gmail"].map((k) => [`./connector-${k}.svg`, `/${k}.svg`]));
    const css = logoRules(files);
    for (const key of ["github", "jira", "atlassian", "figma", "linear", "notion", "gmail"]) {
      expect(await Bun.file(new URL(`./next/chat/Logos/connector-${key}.svg`, import.meta.url)).exists()).toBe(true);
      const rule = css.split("\n").find((l) => l.startsWith(`.cx-logo[data-logo="${key}"]{`))!;
      expect(rule).toContain(`/${key}.svg`);
      expect(/background:(#[0-9A-Fa-f]{6})/.exec(rule)?.[1]).toBe(brandOf(key));
    }
  });
});
