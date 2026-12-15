// Which links the plugin can fill from an MCP of its session, with which read-only tool, and what it keeps of the answer.
import { describe, expect, test } from "bun:test";
import { cardOf, itemOf, linkScan, linksIn, ownCall, providerOfServer, TOOLS, type Provider } from "../plugin/shared/links";

const THREAD = "18c2f0a1b2c3d4e5", DEC = BigInt("0x" + THREAD).toString(10);

describe("itemOf: the item behind a link", () => {
  test("a Gmail thread in each address form is one item", () => {
    for (const u of [
      `https://mail.google.com/mail/u/0/#inbox/${THREAD}`,
      `https://mail.google.com/mail/?authuser=a@example.com#all/thread-f:${DEC}`,
      `https://mail.google.com/mail/?authuser=•••#all/thread-f:${DEC}%7Cmsg-f:${DEC}`,
      `https://mail.google.com/mail/u/1/?th=${THREAD}`,
    ]) expect(itemOf(u)).toEqual({ provider: "gmail", key: `gmail:${THREAD}`, id: { thread: THREAD } });
  });
  test("the other kinds", () => {
    expect(itemOf("https://example.atlassian.net/browse/ABC-12")?.key).toBe("jira:example.atlassian.net/ABC-12");
    expect(itemOf("https://example.atlassian.net/jira/software/projects/ABC/boards/1?selectedIssue=ABC-7")?.key).toBe("jira:example.atlassian.net/ABC-7");
    expect(itemOf("https://example.atlassian.net/wiki/spaces/ABC/pages/12345/A+page")?.key).toBe("confluence:example.atlassian.net/12345");
    expect(itemOf("https://www.figma.com/design/AbC123/Name?node-id=4-2")).toEqual({ provider: "figma", key: "figma:AbC123/4:2", id: { file: "AbC123", node: "4:2" } });
    expect(itemOf("https://www.notion.so/Plan-0123456789abcdef0123456789abcdef")?.key).toBe("notion:0123456789abcdef0123456789abcdef");
    expect(itemOf("https://linear.app/acme/issue/eng-4/some-words")?.key).toBe("linear:ENG-4");
    expect(itemOf("https://github.com/Acme/App/pull/12/files")).toEqual({ provider: "github", key: "github:acme/app#12", id: { owner: "Acme", repo: "App", number: "12", what: "pull" } });
    expect(itemOf("https://github.com/acme/app/issues/3")?.id.what).toBe("issues");
  });
  test("anything else is none", () => {
    for (const u of ["https://mail.google.com/mail/u/0/#inbox", "https://mail.google.com/mail/u/0/#inbox/FMfcgzQbfLpHkWzVnRtqXcDjSgMnBvKl",
      "https://mail.google.com.evil.example/mail/#inbox/18c2f0a1b2c3d4e5", "https://example.com/browse/ABC-12", "https://example.atlassian.net/jira/your-work",
      "https://www.figma.com/pricing", "https://github.com/acme/app", "https://github.com/settings/pull/1", "ftp://mail.google.com/#inbox/18c2f0a1b2c3d4e5", "not a link"])
      expect(itemOf(u)).toBeNull();
  });
});

describe("links in a text", () => {
  test("bare, markdown and angle-bracket links, without the closing punctuation", () => {
    expect(linksIn("See https://example.com/a, [words](https://example.com/b) and <https://example.com/c>. Done: https://example.com/d."))
      .toEqual(["https://example.com/a", "https://example.com/b", "https://example.com/c", "https://example.com/d"]);
  });
  test("while the reply streams, a link is reported once, when it is whole", () => {
    const s = linkScan();
    expect(s.text(0, "Here: https://mail.google.com/mail/u/0/#inbox/18c2")).toEqual([]);
    expect(s.text(0, "f0a1b2c3d4e5")).toEqual([]);
    expect(s.text(0, " and again ")).toEqual([`https://mail.google.com/mail/u/0/#inbox/${THREAD}`]);
    expect(s.text(0, `https://mail.google.com/mail/u/0/#inbox/${THREAD} `)).toEqual([]);
  });
  test("a link at the very end comes out when the block ends; a next block starts clean", () => {
    const s = linkScan();
    expect(s.text(0, "https://example.com/end")).toEqual([]);
    expect(s.text(1, "x https://example.com/two")).toEqual(["https://example.com/end"]);
    expect(s.end()).toEqual(["https://example.com/two"]);
    expect(s.end()).toEqual([]);
  });
  test("a pause that may be inside a link reports it but keeps the text, so a longer link is still found", () => {
    const s = linkScan();
    s.text(0, "https://example.com/a");
    expect(s.pause()).toEqual(["https://example.com/a"]);
    s.text(0, "bc ");
    expect(s.end()).toEqual([]);
    const t = linkScan();
    t.text(0, "https://example.com/a"); t.pause();
    expect(t.text(0, "bc ")).toEqual(["https://example.com/abc"]);
  });
});

describe("the allowlist", () => {
  test("only these tools, each of them a read", () => {
    const names = Object.fromEntries(Object.entries(TOOLS).map(([p, list]) => [p, list.map((t) => t.name)]));
    expect(names).toEqual({
      gmail: ["get_thread"], jira: ["getJiraIssue"], confluence: ["getConfluenceContent"], figma: ["get_metadata"], notion: ["notion-fetch"], linear: ["get_issue"],
      github: ["pull_request_read", "issue_read"],
    });
    for (const n of Object.values(names).flat()) expect(n).not.toMatch(/create|send|update|delete|add|remove|edit|post|write|move|label|trash/i);
  });
  test("the arguments name the item and nothing else", () => {
    const of = (u: string) => { const ref = itemOf(u)!; return TOOLS[ref.provider].flatMap((t) => { const a = t.args(ref.id); return a ? [[t.name, a]] : []; }); };
    expect(of(`https://mail.google.com/mail/u/0/#inbox/${THREAD}`)).toEqual([["get_thread", { threadId: THREAD, messageFormat: "MINIMAL" }]]);
    expect(of("https://example.atlassian.net/browse/ABC-12")).toEqual([["getJiraIssue", { cloudId: "example.atlassian.net", issueIdOrKey: "ABC-12", fields: ["summary", "status", "assignee", "issuetype", "priority", "reporter", "parent", "updated"] }]]);
    expect(of("https://github.com/acme/app/pull/12")).toEqual([["pull_request_read", { method: "get", owner: "acme", repo: "app", pullNumber: 12 }]]);
    expect(of("https://github.com/acme/app/issues/3")).toEqual([["issue_read", { method: "get", owner: "acme", repo: "app", issue_number: 3 }]]);
  });
  test("a server is known by its name, under any of its spellings", () => {
    const cases: [string, Provider | null][] = [["claude.ai Gmail", "gmail"], ["claude_ai_Gmail", "gmail"], ["claude.ai Atlassian", "jira"], ["plugin:figma:figma", "figma"], ["Notion", "notion"], ["linear-server", "linear"], ["github", "github"],
      ["claude.ai Google Calendar", null], ["agentnet", null], ["gitlab", null]];
    for (const [name, p] of cases) expect(providerOfServer(name)).toBe(p);
  });
});

const text = (o: unknown) => ({ content: [{ type: "text", text: JSON.stringify(o) }], isError: false });
describe("cardOf: title, status and owner of an answer", () => {
  test("Gmail: the subject, who sent it, unread", () => {
    expect(cardOf("gmail", text({ id: THREAD, messages: [{ subject: "Quarterly  plan", sender: "sam@example.com", snippet: "secret body", labelIds: ["INBOX"] }, { subject: "Re: Quarterly plan", sender: "kim@example.com", labelIds: ["UNREAD"] }] })))
      .toEqual({ title: "Quarterly plan", status: "Unread", owner: "sam@example.com" });
  });
  test("Jira: the REST issue, wrapped or flat, status as a name or a word", () => {
    const f = { summary: "Fix it", status: { name: "In Progress" }, assignee: { displayName: "Sam Doe" } }, want = { title: "Fix it", status: "In Progress", owner: "Sam Doe" };
    expect(cardOf("jira", text({ issue: { key: "ABC-1", fields: f } }))).toEqual(want);
    expect(cardOf("jira", text({ issues: [{ key: "ABC-1", fields: f }] }))).toEqual(want);
    // the claude.ai Atlassian connector's real answer (shape read from a live call)
    expect(cardOf("jira", text({ issues: { nodes: [{ expand: "renderedFields", id: "67724", key: "ABC-1", fields: { ...f, issuetype: { name: "Story" }, components: [] } }] } }))).toEqual({ ...want, type: "Story" });
    expect(cardOf("jira", text({ key: "ABC-1", ...f }))).toEqual(want);
    expect(cardOf("jira", text({ key: "ABC-1", fields: { summary: "Fix it", status: "Done", assignee: null } }))).toEqual({ title: "Fix it", status: "Done" });
    expect(cardOf("jira", { structuredContent: { key: "ABC-1", fields: f }, content: [] })).toEqual(want);
  });
  test("Jira, Confluence, Linear, Notion, Figma, GitHub", () => {
    expect(cardOf("jira", text({ key: "ABC-12", fields: { summary: "Fix it", status: { name: "In Progress" }, assignee: { displayName: "Sam Doe" } } }))).toEqual({ title: "Fix it", status: "In Progress", owner: "Sam Doe" });
    expect(cardOf("confluence", text({ id: "1", title: "A page", status: "current" }))).toEqual({ title: "A page" });
    expect(cardOf("linear", text({ title: "Ship", state: { name: "Done" }, assignee: "Kim" }))).toEqual({ title: "Ship", status: "Done", owner: "Kim" });
    expect(cardOf("notion", text({ title: "Plan", text: "long page" }))).toEqual({ title: "Plan" });
    expect(cardOf("figma", { content: [{ type: "text", text: '<canvas id="0:1" name="Home &amp; more" x="0"></canvas>' }], isError: false })).toEqual({ title: "Home & more" });
    expect(cardOf("github", text({ title: "Add x", state: "closed", merged: true, user: { login: "sam" } }))).toEqual({ title: "Add x", status: "Merged", owner: "sam" });
    expect(cardOf("github", text({ title: "Add y", state: "open", draft: true }))).toEqual({ title: "Add y", status: "Draft" });
  });
  test("the shapes a tool.call result may have: a text, bare blocks, structured content", () => {
    const o = { title: "Plan" };
    for (const r of [JSON.stringify(o), [{ type: "text", text: JSON.stringify(o) }], { structuredContent: o, content: [] }]) expect(cardOf("notion", r)).toEqual({ title: "Plan" });
  });
  test("an error or an answer with no title is no card; long words are cut", () => {
    expect(cardOf("gmail", { content: [{ type: "text", text: "not found" }], isError: true })).toBeNull();
    expect(cardOf("gmail", text({ messages: [] }))).toBeNull();
    expect(cardOf("jira", text({ error: "no" }))).toBeNull();
    expect(cardOf("notion", text({ title: "t".repeat(900) }))!.title.length).toBe(200);
  });
});

describe("ownCall: the agent's own read, reused", () => {
  test("its Gmail thread read gives the same item as the link", () => {
    expect(ownCall("mcp__claude_ai_Gmail__get_thread", { threadId: THREAD }, [{ type: "text", text: JSON.stringify({ messages: [{ subject: "Hi" }] }) }])).toEqual({ key: `gmail:${THREAD}`, card: { title: "Hi" } });
  });
  test("Jira by site name or from the answer; Notion by address", () => {
    const issue = { key: "ABC-1", fields: { summary: "S" } };
    expect(ownCall("mcp__claude_ai_Atlassian__getJiraIssue", { cloudId: "https://example.atlassian.net", issueIdOrKey: "abc-1" }, text(issue))!.key).toBe("jira:example.atlassian.net/ABC-1");
    expect(ownCall("mcp__claude_ai_Atlassian__getJiraIssue", { cloudId: "11111111-2222", issueIdOrKey: "ABC-1" }, text({ ...issue, webUrl: "https://example.atlassian.net/browse/ABC-1" }))!.key).toBe("jira:example.atlassian.net/ABC-1");
    expect(ownCall("mcp__claude_ai_Atlassian__getJiraIssue", { cloudId: "11111111-2222", issueIdOrKey: "ABC-1" }, text(issue))).toBeNull();
    expect(ownCall("mcp__claude_ai_Notion__notion-fetch", { id: "https://www.notion.so/Plan-0123456789abcdef0123456789abcdef" }, text({ title: "Plan" }))!.key).toBe("notion:0123456789abcdef0123456789abcdef");
  });
  test("another tool, another server or a write is never read", () => {
    expect(ownCall("mcp__claude_ai_Gmail__send_message", { threadId: THREAD }, text({ messages: [{ subject: "Hi" }] }))).toBeNull();
    expect(ownCall("mcp__house__get_thread", { threadId: THREAD }, text({ messages: [{ subject: "Hi" }] }))).toBeNull();
    expect(ownCall("mcp__github__pull_request_read", { method: "get_diff", owner: "a", repo: "b", pullNumber: 1 }, text({ title: "x" }))).toBeNull();
    expect(ownCall("Bash", { command: "ls" }, "ok")).toBeNull();
  });
});
