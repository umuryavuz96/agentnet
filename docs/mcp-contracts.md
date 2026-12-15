# MCP read-tool contracts behind link cards

What each read tool in `plugin/shared/providers.ts` is called with and answers, per vendor docs, checked against real answers
(structure only; every value here is an example). **Real answer wins; the doc is the fallback where there is no sample.**
The general reader (`itemIn` in providers.ts) finds the item node anywhere in the answer by the provider's `idFields`, so a
wrapper difference does not break a card; field names still matter.

| Provider | Tool | Real sample | Answer wrapper (real) | Item node, title / status / owner |
|---|---|---|---|---|
| Jira | getJiraIssue | yes (2 connectors) | `{issues:{nodes:[{key,fields}]}, context?}` | node `key`; `fields.summary`, `fields.status.name`, `fields.assignee.displayName` (assignee may be null) |
| Jira | getAccessibleAtlassianResources | yes | Rovo: bare `[{id,url,name,scopes}]`; MCP: `{data:{resources:[{cloudId,url,products}]}}` | site: `url` host, id in `id` or `cloudId` |
| Notion | notion-fetch | yes | flat `{metadata,title,url,text,...}` | root; `title`; no status/owner; item found by page id at the end of `url` |
| Gmail | get_thread | yes (Mac + laptop) | flat `{id,messageCount?,messages:[...],viewUrl}` | root `id` = thread; `messages[0].subject`, `.sender`, `labelIds` has `UNREAD` |
| Figma | get_metadata | yes | text: node list, then XML outline `<frame id name ...>`; large file: prose with pages | first `name="..."` of the XML |
| Figma | get_screenshot | yes | text: one JSON line with a picture URL + prose | not a card tool (picture only) |
| Confluence | getConfluenceContent | **no** | unknown | doc (REST page shape): `id`, `title`, `status` |
| Linear | get_issue | **no** | unknown | doc: `identifier`, `title`, `state.name`, `assignee.name` |
| GitHub | pull_request_read, issue_read | **no** | unknown | doc: `number`, `title`, `state`, `merged`, `draft`, `user.login` |

Real samples came from Claude Code transcripts of this Mac (Gmail only) and the owner's laptop (Atlassian, Notion, Figma,
Gmail), read as structure only.

## Per tool: contract from the docs, and where real answers differ

**Jira getJiraIssue.** Rovo MCP tool list: https://support.atlassian.com/atlassian-ai-gateway/docs/supported-tools/ (name,
group `read_jira`; no input or output schema on the page). Underlying REST issue:
https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-get
(page returned no body: NOT READ). Real inputs seen: `cloudId`, `issueIdOrKey`, optional `fields`, `responseContentFormat`,
`view`. Differs from REST: answer wrapped in `issues.nodes[]`, plus `webUrl`, `descriptionEditable`, `context`.
`cloudId` is the site id; a `https://<site>` address also worked in some servers (hence `alt`).

**Jira getAccessibleAtlassianResources.** Same tool page: "List all Atlassian sites ... including their `cloudId` values.
Required first call for any tool." Real answers use two shapes (table); the doc names `cloudId`, one real server answers `id`.

**Confluence getConfluenceContent.** Rovo MCP tool list https://support.atlassian.com/atlassian-rovo-mcp-server/docs/supported-tools/
(read 2026-12-03): `getConfluenceContent` is the "(Primary)" read tool: "Read any Confluence content such as page, blog, live
doc, comment, whiteboard, embed, database, or folder." Scope `read:confluence:agent-interface`. There is **no**
`getConfluencePage`. The page lists names only: no input or output schema. The page says every tool call needs a `cloudId`.
Our call sends `cloudId` (site host) and `contentId` (page id from the URL); `contentId` is a **guess**, NOT VERIFIED. The
answer is assumed REST-like (`id`, `title`, `status`; REST v2 page https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-id-get,
body not read). The general reader finds the node by `id`, so a wrapper difference is tolerated; a different id arg name
only shows up in a real call. `own` also accepts `pageId` / `id` as the id arg.

**Gmail get_thread.** Underlying REST: https://developers.google.com/gmail/api/reference/rest/v1/users.threads/get (`id`,
`format` full|metadata|minimal; the Thread fields page was not read). Real MCP answer is NOT the REST `payload.headers`
shape: it is flattened (`subject`, `sender`, `labelIds`, `snippet`, `plaintextBody` or `htmlBody`, `viewUrl`). Real wins.

**Notion notion-fetch.** Hosted MCP: https://developers.notion.com/docs/mcp-supported-tools (tool not detailed on that page;
reference https://developers.notion.com/guides/mcp/tools-search-reference was not read). REST page for comparison:
https://developers.notion.com/reference/retrieve-a-page (title sits in `properties.<Name>.title[]`, owner in `created_by`).
Real MCP answer is NOT the REST page: flat `title`, `url`, `text`, no `properties`. Real wins.

**Figma get_metadata / get_screenshot.** https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/ : metadata is
"a lightweight XML outline with layer IDs, names, types, positions and sizes"; an invalid node id returns the page list in
the error. Matches real answers. REST comparison https://developers.figma.com/docs/rest-api/file-endpoints/ (`name` at top
level, `nodes[id].document.name`): not what the MCP answers.

**Linear get_issue.** https://linear.app/developers/graphql and https://linear.app/docs/mcp: GraphQL `issue(id:"ENG-4")
{ id title assignee { name } state { name } }`. The MCP page lists no tool shapes: NOT VERIFIED.

**GitHub.** https://github.com/github/github-mcp-server README (read 2026-12-03): `pull_request_read` needs `owner, repo,
pullNumber, method` (`get` = details of one pull request); `issue_read` needs `owner, repo, issue_number, method` (`get` =
issue details). `get_pull_request` and `get_issue` appear nowhere in the README tool list, so they were removed here. No
output shape documented; the README says output schemas and `structuredContent` come with newer protocol versions (the
reader accepts both). REST answers it mirrors:
https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request (`title`, `state`, `merged`, `draft`, `user.login`) and
https://docs.github.com/en/rest/issues/issues#get-an-issue (`pull_request` present on PRs). NOT VERIFIED.

## Not verified (no real sample)
Confluence, Linear, GitHub answers; Confluence `contentId` arg name; Figma/Notion/Gmail input details beyond real calls.
