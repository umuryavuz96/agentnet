// Contract tests: each card reader against the answer shape a real MCP server gave. "real shape, scrubbed" = seen in a real
// Claude Code transcript, kept as key names and nesting only, every value replaced by a placeholder. "NOT VERIFIED" = no
// real sample was found (Mac transcripts: Gmail only; the owner's laptop: Atlassian, Notion, Figma, Gmail); the shape is
// then the vendor's documented one (docs/mcp-contracts.md) and a real answer may differ.
import { describe, expect, test } from "bun:test";
import { cardOf } from "../plugin/shared/links";
import { PROVIDERS, typeKey, typeLook } from "../plugin/shared/providers";

const text = (o: unknown) => ({ content: [{ type: "text", text: typeof o === "string" ? o : JSON.stringify(o) }], isError: false });
const user = (n: string) => ({ accountId: "u1", emailAddress: "sam@example.com", displayName: n, active: true, avatarUrls: { "48x48": "https://example.com/a.png" } });
const status = (n: string) => ({ self: "https://example.atlassian.net/rest/api/3/status/1", name: n, id: "1", statusCategory: { id: 4, key: "indeterminate", name: n } });

describe("Jira getJiraIssue — real shape, scrubbed (claude.ai Atlassian Rovo and MCP connectors). Doc: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-get", () => {
  // {issues: {nodes: [{expand, id, self, key, fields: {...}, webUrl}]}, context: {...}}
  const issue = { expand: "renderedFields", id: "1001", self: "https://example.atlassian.net/rest/api/3/issue/1001", key: "ABC-1", webUrl: "https://example.atlassian.net/browse/ABC-1",
    fields: { summary: "Fix it", status: status("In Progress"), assignee: user("Sam Doe"), parent: { id: "9", key: "ABC-9", fields: { summary: "Epic title", status: status("To Do") } } } };
  test("issues.nodes[0] with a parent that has its own key and summary: the requested issue wins", () => {
    const answer = { issues: { nodes: [issue] }, context: { cloudId: "c1", toolName: "getJiraIssue", featureFlags: { a: true } } };
    const want = { title: "Fix it", status: "In Progress", owner: "Sam Doe", parent: "ABC-9 Epic title", avatar: "https://example.com/a.png" };
    expect(cardOf("jira", text(answer), { host: "example.atlassian.net", key: "ABC-1" })).toEqual(want);
    expect(cardOf("jira", text(answer))).toEqual(want);
  });
  test("type, priority, reporter, parent, updated and the assignee's picture ride on the card", () => {
    const rich = { ...issue, fields: { ...issue.fields, issuetype: { name: "Story", iconUrl: "https://example.atlassian.net/i.png" }, priority: { name: "High" }, reporter: user("Alex Roe"), updated: "2026-12-01T10:00:00.000+0100" } };
    expect(cardOf("jira", text({ issues: { nodes: [rich] } }), { key: "ABC-1" })).toEqual({ title: "Fix it", status: "In Progress", owner: "Sam Doe", type: "Story", priority: "High", reporter: "Alex Roe", parent: "ABC-9 Epic title", updated: "2026-12-01T09:00:00.000Z", avatar: "https://example.com/a.png" });
  });
  test("a picture that is not https, or no date that reads, is left off", () => {
    const f = { summary: "x", assignee: { displayName: "A", avatarUrls: { "48x48": "http://example.com/a.png" } }, updated: "soon" };
    expect(cardOf("jira", text({ key: "ABC-1", fields: f }))).toEqual({ title: "x", owner: "A" });
  });
  test("the node matching the requested key is read, not the first", () => {
    const other = { ...issue, key: "ABC-2", fields: { summary: "Other", status: status("Done"), assignee: null } };
    const answer = { issues: { totalCount: 2, nodes: [other, issue] } };
    expect(cardOf("jira", text(answer), { host: "example.atlassian.net", key: "ABC-1" })?.title).toBe("Fix it");
    expect(cardOf("jira", text(answer), { host: "example.atlassian.net", key: "abc-2" })).toEqual({ title: "Other", status: "Done" });
  });
  test("assignee null gives no owner; a server error gives no card", () => {
    expect(cardOf("jira", text({ issues: { nodes: [{ ...issue, fields: { summary: "Fix it", status: status("Done"), assignee: null } }] } }))).toEqual({ title: "Fix it", status: "Done" });
    expect(cardOf("jira", text({ error: true, message: "no access" }))).toBeNull();
  });
  test("older wrappers still read: issue, issues[0], bare REST issue", () => {
    for (const a of [{ issue }, { issues: [issue] }, issue]) expect(cardOf("jira", text(a), { key: "ABC-1" })?.title).toBe("Fix it");
  });
});

describe("Jira getAccessibleAtlassianResources — real shape, scrubbed (two connectors, two shapes)", () => {
  const patch = (data: unknown) => PROVIDERS.find((p) => p.id === "jira")!.tools![0]!.lookup!.patch({ host: "example.atlassian.net", key: "ABC-1" }, data);
  test("Rovo: a bare list [{id, url, name, scopes, avatarUrl}]", () => {
    expect(patch([{ id: "site-1", url: "https://example.atlassian.net", name: "example", scopes: ["a", "b"], avatarUrl: "https://example.com/x.png" }])).toEqual({ cloudId: "site-1" });
  });
  test("MCP: {data: {resources: [{cloudId, url, products}]}}", () => {
    expect(patch({ data: { resources: [{ cloudId: "site-2", url: "https://example.atlassian.net", products: [{ id: "jira", access: "full" }] }] } })).toEqual({ cloudId: "site-2" });
  });
  test("another site only: no patch", () => {
    expect(patch([{ id: "site-3", url: "https://other.atlassian.net" }])).toBeNull();
  });
});

describe("Notion notion-fetch — real shape, scrubbed. Doc: https://developers.notion.com/docs/mcp-supported-tools", () => {
  // {metadata: {type}, title, url, text, cover, icon, full_width, path, verification: {state}, page_last_edited_at}
  const page = { metadata: { type: "page" }, title: "Plan", url: "https://www.notion.so/0123456789abcdef0123456789abcdef", text: "long page text", cover: null, icon: { type: "emoji" }, full_width: false, path: "Plan", verification: { state: "unverified" }, page_last_edited_at: "2026-01-01T00:00:00.000Z" };
  test("the title is the card; the item is found by the page id in its url", () => {
    expect(cardOf("notion", text(page), { page: "01234567-89ab-cdef-0123-456789abcdef" })).toEqual({ title: "Plan" });
    expect(cardOf("notion", text(page))).toEqual({ title: "Plan" });
  });
});

describe("Gmail get_thread — real shape, scrubbed. Doc: https://developers.google.com/gmail/api/reference/rest/v1/users.threads/get", () => {
  const msg = (extra: object) => ({ id: "m1", threadId: "18c2f0a1b2c3d4e5", date: "2026-01-01T00:00:00Z", subject: "Quarterly plan", sender: "Sam <sam@example.com>", snippet: "text", sizeEstimate: 100, toRecipients: ["kim@example.com"], viewUrl: "https://mail.google.com/mail/u/0/#all/18c2f0a1b2c3d4e5", ...extra });
  test("messages[] with subject, sender, labelIds; UNREAD marks the thread", () => {
    const answer = { id: "18c2f0a1b2c3d4e5", messageCount: 1, viewUrl: "https://mail.google.com/mail/u/0/#all/18c2f0a1b2c3d4e5", messages: [msg({ labelIds: ["INBOX", "UNREAD", "CATEGORY_UPDATES"], htmlBody: "<p>x</p>" })] };
    expect(cardOf("gmail", text(answer), { thread: "18c2f0a1b2c3d4e5" })).toEqual({ title: "Quarterly plan", status: "Unread", owner: "Sam <sam@example.com>" });
    expect(cardOf("gmail", text({ ...answer, messages: [msg({ labelIds: ["INBOX"], plaintextBody: "x" })] }))?.status).toBeUndefined();
  });
});

describe("Figma get_metadata — real shape, scrubbed: text, a node list then an XML outline. Doc: https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/", () => {
  test("the first node's name is the card, entities decoded", () => {
    const xml = 'Nodes available:\n- 1:2: Home\n\n\n<frame id="1:2" name="Home &amp; more" x="0" y="0" width="10" height="10">\n  <text id="1:3" name="Label" x="0" y="0" width="1" height="1" />\n</frame>';
    expect(cardOf("figma", text(xml))).toEqual({ title: "Home & more" });
  });
  test("the large-file answer (a page list in prose) gives no card", () => {
    expect(cardOf("figma", text("File is large. Pages: [{id: 0:1, name: Cover}]. Pass a node id."))).toBeNull();
  });
});

// NOT VERIFIED: no real answer found in any transcript. Shapes follow the vendor docs (docs/mcp-contracts.md); each test
// says which doc. If a real answer differs, the real one wins and these must change.
describe("Confluence getConfluenceContent — doc shape, no real sample, arg and answer names NOT VERIFIED. Doc: https://support.atlassian.com/atlassian-rovo-mcp-server/docs/supported-tools/ (tool listed, no schema); answer shape from REST https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-id-get", () => {
  test("{id, title, status} flat or inside a wrapper", () => {
    expect(cardOf("confluence", text({ id: "12345", status: "current", title: "A page" }), { host: "example.atlassian.net", page: "12345" })).toEqual({ title: "A page" });
    expect(cardOf("confluence", text({ data: { page: { id: "12345", title: "A page" } } }), { page: "12345" })).toEqual({ title: "A page" });
  });
});
describe("Linear get_issue — NOT VERIFIED. Doc: https://linear.app/developers/graphql (Issue: identifier, title, state.name, assignee.name)", () => {
  test("flat issue and a GraphQL-style wrapper", () => {
    expect(cardOf("linear", text({ id: "u1", identifier: "ENG-4", title: "Ship", state: { name: "Done" }, assignee: { name: "Kim" } }), { key: "ENG-4" })).toEqual({ title: "Ship", status: "Done", owner: "Kim" });
    expect(cardOf("linear", text({ data: { issue: { identifier: "ENG-4", title: "Ship", state: { name: "Done" } } } }), { key: "ENG-4" })).toEqual({ title: "Ship", status: "Done" });
  });
});
describe("GitHub pull_request_read / issue_read — NOT VERIFIED. Docs: https://github.com/github/github-mcp-server, https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request", () => {
  test("REST-style pull and issue, flat or wrapped", () => {
    const pr = { number: 12, title: "Add x", state: "closed", merged: true, draft: false, user: { login: "sam" } };
    expect(cardOf("github", text(pr), { owner: "acme", repo: "app", number: "12", what: "pull" })).toEqual({ title: "Add x", status: "Merged", owner: "sam" });
    expect(cardOf("github", text({ pull_request: { ...pr, merged: false, state: "open", draft: true } }), { number: "12" })).toEqual({ title: "Add x", status: "Draft", owner: "sam" });
    expect(cardOf("github", text({ number: 3, title: "Bug", state: "open", user: { login: "kim" } }), { number: "3" })).toEqual({ title: "Bug", status: "Open", owner: "kim" });
  });
});

describe("the type table of the Jira entry", () => {
  const names = ["Story", "Epic", "Task", "Spike", "Bug", "Improvement", "Sub-task", "[System] Incident"];
  test("each named type has its own hue and its own mark", () => {
    const looks = names.map((n) => typeLook("jira", n)!);
    expect(new Set(looks.map((l) => l.hue)).size).toBe(names.length);
    expect(new Set(looks.map((l) => l.mark)).size).toBe(names.length);
  });
  test("a name is matched without case, tags, spaces or dashes", () => {
    expect(typeKey("[System] Incident")).toBe("incident");
    expect(typeLook("jira", "SUB-TASK")).toBe(typeLook("jira", "Subtask"));
    expect(typeLook("jira", "bug")).toBe(typeLook("jira", "Bug"));
  });
  test("any other name gets the one neutral look; a provider without a table gets none", () => {
    const jira = PROVIDERS.find((p) => p.id === "jira")!;
    for (const n of ["Initiative", "Change request", "", "Ünknown"]) expect(typeLook("jira", n)).toBe(jira.typeFallback!);
    expect(Object.values(jira.types!)).not.toContain(jira.typeFallback!);
    expect(typeLook("linear", "Bug")).toBeNull();
    expect(typeLook(undefined, "Bug")).toBeNull();
  });
});
