# Chat text markers

What an agent writes in a chat reply. A marker that does not parse stays as typed.

<!-- guide:skip -->
Code: `web/src/chatMarkers.ts` (markers), `web/src/chatLinks.ts` (links and ticket keys), styles: `web/src/components/chat/chatText.css`.
<!-- guide:end -->

| Write | Result |
|---|---|
| `:ok[4/4 pass]` `:warn[..]` `:bad[..]` `:info[..]` `:skip[..]` | State chip (passed, needs review, failed, running, skipped), up to 40 characters |
| `:val[142 of 142]`, `:val[+3 −1]` | Value chip; a number with `+` or `−` reads as a rise or a fall |
| `:tag[swift]` | Tag chip |
| `:key[⌘ K]` | Keys to press, one cap each |
| `:ref[abc123def456 Use port 4100]` | Sidekick reference chip: the 12-letter id of a reference the owner made in the work panel, then its words. The page writes it on send; a click opens the work's panel at the line. |
| `==the build is clean==` inside a sentence | Highlighted words |
| `:mark[the sidebar needs a look]` | Highlighted words in blue: something to look at |
| `==One thing needs you.==` alone on a line | Key line with a dot (use one per reply) |
| `> [!OK] Title` then quoted lines (also `NOTE`, `WARN`, `BAD`) | Callout card; without text after the tag, the first quoted line is the title |
| `#8931`, `step 1.2`, `job 14`, `PR #12` in plain text, `` `839475a` `` in backticks | Reference chip: the owner hovers it for a card and clicks it to open |
| `` `web/src/a.ts:47` `` | File chip |
| `@ios` (an agent's exact name after `@`) | Agent chip: mark, name and state; click opens that agent's chat. A gone agent's chip is muted and says `gone`. The name without `@` is plain text |
| `:ticket[plane ABC-123]`, `:ticket[jira ABC-123 https://example.atlassian.net/browse/ABC-123]` | Ticket chip: tracker logo and key. The tracker is `jira`, `plane` or `linear`; the https address is optional. Without a known address the chip is no link |
| A link to a Jira ticket, `[ABC-123 Title](https://example.atlassian.net/browse/ABC-123)` | One chip: key and title, see below |
| A link to a GitHub pull request or issue | One chip: `owner/repo#N` and title |
| Any other `http(s)` link | One chip: logo or site icon, then the link's words, else the page's title, else the site's name |
| A bare `ABC-123` | The same chip, only when this chat already links that project; else plain text |
| ```` ```ts title=web/src/a.ts:30 ```` | Code block with file header and line numbers from 30 |
| ```` ```diff ```` | Added and removed lines washed in green and red, `+` and `-` kept |

## Link rules

- An agent: write `@ios` when you mean the agent. A bare name (`ios`, `root`) stays a plain word, and so does `@name` in backticks.
- A pull request: write its full GitHub link `https://github.com/<owner>/<repo>/pull/<n>`, never a bare `#n` (that is a message number here). The chat reads the repository only from the link.
- A ticket: write `:ticket[<tracker> <KEY>]`, and add its https address as a third word when you know it. The address must be that tracker's page of that key, else the marker stays as typed. To show your own title on the chip, write a markdown link instead, `[ABC-123 Title](https://example.atlassian.net/browse/ABC-123)`. A bare key is a link chip when this chat already links its project; else it is a chip with no link.
- A commit or branch: put it in backticks. A file: backticks with an optional line, `` `src/a.ts:47` ``. A file path or `![alt](path)` alone on a line becomes a file card.

<!-- guide:skip -->
## Links and ticket keys

The markdown is parsed first, so a link is never cut apart. Every `http(s)` link is one chip, written out or not: the address itself is never shown as text, and words that only repeat the address count as no words. The chip is a real link and opens in a new tab. `mailto:` links stay normal links; addresses in a code span or block stay code. An address written without `http(s)://` or `www.` stays text.

| Address | Mark | Name and title |
|---|---|---|
| GitHub pull request or issue (`/pull/N`, `/issues/N`, also with `/files`, `?query` or `#comment`) | GitHub | `owner/repo#N`; the link's words, else the pull request's title; then `files`, `commits` or `comment` when it points there and has no words |
| GitHub commit (`/commit/<sha>`, `/pull/N/commits/<sha>`) | GitHub | `owner/repo@1a2b3c4` and the link's words |
| GitHub repository and any page in it | GitHub | `owner/repo`; the link's words, else the file or folder name |
| Jira ticket (`/browse/KEY`, `?selectedIssue=KEY`) | Jira | The key and the link's words; `comment` for a link to a comment |
| Linear issue | Linear | The key; the link's words, else the title in the address |
| Figma file, Notion page | Figma, Notion | The link's words, else the name in the address |
| Anything else, also other pages of the sites above | The brand logo, else the site's icon, else a globe | The link's words, else the page's title, else the host |

Logos are the files the tool rows use (`web/src/next/chat/Logos`), in the colors of the provider registry (`plugin/shared/providers.ts`).

Page titles and site icons are read by the service, once per address and kept ten minutes: `GET /v1/panel/link?url=…` (`src/net/linkMeta.ts`). It connects only to public addresses (checked inside the request's own name lookup, and again after each of at most three redirects), on the default ports, with no cookies. It does not read local or `.home` names, addresses with a login, sign-in, confirm or unsubscribe pages, or addresses with a key or token in the query. It reads at most 512 KB of a page and 48 KB of an icon within 5 s. A page it cannot read keeps the host name.

The secret filter keeps a link whole: it reads an address one part at a time, and keeps a GitHub commit id and a Notion page id where the address holds them. A part it still takes for a secret shows as `•••`; the chip then names the site and says that part of the address is hidden.

A bare key becomes a link chip the way a GitHub autolink does: its project prefix must map to an address. The map comes from ticket links and `:ticket` addresses in the replies and prompts of this chat up to and including the message (the newest address wins), and from the sites the service names. A `:ticket` marker without an address uses the same map, and only when that address is its tracker's. There is no guessed address: a key with an unknown prefix is the chip of a `:ticket[jira KEY]` marker with no address, and no link. Such a key needs a number of two digits or more and a prefix that is not a standard's name (`UTF-16`, `ISO-8601`, `SHA-256` stay text; the list is `NOT_PROJECTS` in `web/src/chatLinks.ts`). Any key in a code span, a code block or a link's words stays as it is.

## Reference chips

The text itself needs no lookup. In an agent's chat a chip then does this:

| Chip | Hover or keyboard focus | Click, Enter or Space |
|---|---|---|
| Commit sha (`` `839475a` ``, 7 to 10 hex) | After 300 ms (at once on keyboard focus), a card: subject, `pushed`, `local only` or `not pushed`, author, date, branches, files with added and removed lines | A pane in the chat: message, file list, Copy sha |
| `PR #12`, or a link to a pull request | A card: title, `open`, `merged`, `draft` or `closed`, failed checks, author, branch and base | The pull request in a new tab |
| Branch (`` `main` ``, `` `feat/x` ``, and `feature/`, `fix/`, `chore/`, `refactor/`, `perf/`, `build/`, `ci/`, `release/`, `hotfix/`, `bugfix/`, `agentnet/`) | A card: latest commit, author, date, commits ahead of and behind the main branch | The branch on GitHub in a new tab, when it is pushed there; else the card |
| `#8931` | A card: subject, kind, sender, recipient, time | Opens that message's row in the chat, when it is there; else the card |
| `step 1.2`, `job 14` | A card from the agent's plan: state, text, and the job or how many steps are done | Opens the plan, for the current job |
| Jira ticket | A card: key, the link's title, and what a `jira` block of this chat says about it (type, status, assignee, priority); with no title anywhere, the site it opens on | The ticket in a new tab |
| GitHub issue | A card: repository, number, title | The issue in a new tab |
| Any other link | A card: logo or icon, kind, title and the address | The page in a new tab |
| File path (a chip once the service finds the file) | The chip is marked; no card | The file view |

A `step` or `job` chip the plan does not have stays plain text. The card stays while the pointer is on it. Esc, or scrolling by hand, closes it; Esc also closes the commit pane. `step 3` without a job number means a step of the current job.

Ticket, issue and other link cards are built from the chip and the chat: a hover asks the service nothing while a page's title and icon are fresh. Commits, branches, pull requests and messages are read by `GET /v1/panel/agents/{name}/ref?kind=sha|branch|pr|msg&id=…` (`src/net/chatRefs.ts`, read only). For a commit or branch the agent's project folder is asked first, then the folder its terminal stands in, then every folder an agent ran in (git repositories only). The first that has it wins, and the card names that repository. A pull request needs a remote and a signed-in `gh`. Its number means something else in every repository, so the repository is read from the link (`repo=owner/repo`); a `PR #12` without a link takes the repository this chat links for that number, else only the agent's own folder is asked. What cannot be read answers `available: false` with the reason, and the card shows that reason.

### Card data is read once

A pull request chip's data is read when the chip is drawn, not when it is hovered. The service keeps it for ten minutes under `owner/repo#N` (a read that failed: 60 s), so every chip of that pull request, in every message and chat, shares one `gh` run, also while the run is still going. The answer says how long it stays good (`freshMs`), and the page keeps it exactly that long; a hover reads the page's copy, and asks again only when it is missing or old. Page titles and icons work the same way under the address without its `#part`. A Jira card is built from the chip and the chat's `jira` blocks; the service reads nothing from Jira. Commits, branches and messages are read on hover and kept 60 s.

Code blocks longer than eight lines are cut with "Show all N lines". Copy answers "Copied" for 2 seconds.

### Cards from the agents' MCP servers

A mail thread, a Jira ticket, a Confluence or Notion page, a Figma file, a Linear issue and a GitHub pull request or issue can be read through an MCP server the writing agent's session has (`plugin/shared/links.ts`: which addresses, and the one read tool per server that is ever called). The plugin reads the link while the reply is written, beside the turn: nothing waits for it, nothing is said to the model, and a read is given up after 3 s. The agent's own read of the same item is reused. The service puts the card on the feed item and holds a fresh item for a read that runs (at most 3.5 s), so the chip shows its title, status and owner the first time it is drawn. For an older link whose agent is gone or lacks the server, `GET /v1/panel/link` asks another live agent that has it; with none, the page preview stays. Cards live in the service's memory for five minutes. Only links that appear in a chat are read. A pull request chip keeps the card described above.
<!-- guide:end -->
