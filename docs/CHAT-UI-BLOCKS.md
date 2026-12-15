# Chat UI blocks

An agent's reply in the agentnet chat is markdown. To show something as UI instead of text, the agent puts JSON in a fenced code block with the language `ui`. The chat draws it as a block. Everything else in the reply stays markdown.

````markdown
The build is done.

```ui
{ "type": "card", "tone": "ok", "title": "Build passed", "body": "All **23** tests pass." }
```
````

One fence holds one block (a JSON object) or up to 12 blocks (a JSON array). A reply can hold several fences, with text between them.

## The rule for bad input

A fence that is not valid JSON, names a type this chat does not know, or misses a required field **stays as it was written and shows as a code block**. Nothing is dropped and nothing breaks, so an agent can use a block type that an older chat does not have yet. If one block of an array is not valid, the whole fence stays as code.

Text is cut at a limit (200 characters for labels and titles, 600 for cells and items, 8000 for bodies) and lists are cut at a count. `body` fields are markdown and go through the same cleaning as the rest of the chat. No block can run script.

## Blocks

| type | Use it for | Required | Optional |
|---|---|---|---|
| `card` | A callout: a result, a warning, a note | `title` or `body` | `tone`: `info` (default), `ok`, `warn`, `bad` |
| `stats` | 1 to 8 figures in a row | `items`: `[{label, value}]` | `note` per item |
| `table` | Rows and columns, up to 8 columns and 60 rows. See [tables](#tables) | `columns`: `[text]`, `rows`: `[[text]]` | `align`: `["left" or "right"]` per column |
| `checklist` | A list of things done and not done (read-only) | `items`: `[text]` or `[{text, done}]` | `title` |
| `choices` | A question with 1 to 8 answers the owner can pick | `options`: `[text]` or `[{label, send}]` | `prompt`, `note` per option (what that answer does) |
| `section` | Detail that starts folded | `title`, `body` | `open`: `true` to start open |
| `steps` | Progress through a list of steps | `items`: `[text]` or `[{text, state}]` | `title`, `note` per item. `state`: `done`, `active`, `todo` (default), `failed` |
| `image` | A picture | `src`: the absolute path of a PNG, JPEG, GIF or WebP file on this machine. An `http` or `https` URL shows as a link only: the chat loads no picture from another site | `alt`, `caption` |
| `video` | A video, played in the chat with its controls (seeking works); the expand button opens it large. A video path alone on a line becomes one too | `src`: the absolute path of an MP4, WebM or MOV file on this machine (inside a folder the agent works in; 2 GiB at most; the file's first bytes must say it is a video) | `caption` |
| `file` | A file the agent names: a card with its first lines; tap opens the focus view. A path alone on a line becomes one too | `path` (inside the agent's project folder, with `:40` or `:40-58` for lines) | `lines`, `note`, `content` (the first lines, when the page cannot read the file) |
| `task` | A step, job, ticket or message and where it stands | `id`, `title` | `kind`: `step` (default), `job`, `ticket`, `message`. `state`: `todo` (default), `active`, `done`, `blocked`, `wait`. `owner`, `progress` as `1/3`, `sub` (the line under the title), `note` (replaces the state word, e.g. "Blocked: no login") |
| `draft` | Old chats only: a draft from before Sidekick, drawn flat and read-only. Do not write it: open a `text` work with `work_draft`. See [old drafts](#old-drafts) | `title`, `body` | `kind`, `to` |
| `result` | A deliverable: kind tile, one line, the figure that proves it | `title` | `kind`: `commit`, `shot`, `report`, `pr`, `done` (default). `sub`, `ref` (sha, `PR #12`, `1920 by 1080`), `figures`: `[{value, label}]` (4), `path`, `tags` (4), `checks`: `[text]` or `[{text, state}]` with `state` `done` (default), `todo`, `skip`, `wait`, `foot` (a warning line), `by` (the agent's name), `image` (an absolute picture path) |
| `review` | Old chats only: a review draft from before Sidekick, drawn flat and read-only. Do not write it: open a `review` work with `work_draft`. See [old drafts](#old-drafts) | `pr`, `title` | `state`, `verdict`, `findings` |
| `tickets` | Tickets already in a tracker (`provider`: `jira` default, `linear`, ...): the created tickets, or the ones the tracker refused. Tickets still to create are a `tickets` work (`work_draft`), not this block | `project`, `tickets`: `[{title, key}]` (1 to 12) | see [tickets](#tickets) |

### choices

A `choices` block is a question. It waits **open** in a card docked on the box the owner writes in, with your name, the `prompt` as its title and each answer with its `note`; your reply carries a small marker under it (the question, and the answer once it has one). The marker opens the chat's Questions panel, which lists every open question with the same answers and, folded, the answered ones. Several open questions show one at a time, oldest first, as "1 of 3". Give a `prompt`, so the card says what it asks. Put the answer you suggest first: it is drawn as the suggested one. Give each option a short `note` that says what picking it does.

A tap sends the option's `send` text (or its `label`) to you **as an answer, not as an owner message**. It reaches you as a plugin delivery that you read directly, at once when you are idle and at your next step when you work:

```
The owner answered your question in the agentnet chat. This is the owner's own pick: go on with it.
Question (id <reply>/<n>): "Deploy now?"
Answer: "Yes, deploy"
```

`<n>` counts the `choices` blocks of that reply from 0. Treat the answer as the owner's. The card then goes to the next question, or leaves. When the owner writes a message instead, the question closes too and the message is the answer. A session with an older agentnet plugin still gets the pick as the owner's next message.

```ui
{ "type": "choices", "prompt": "Deploy now?", "options": [{ "label": "Yes, deploy", "note": "ships the build to everyone", "send": "Yes, deploy" }, { "label": "Not yet", "send": "Not yet. Wait for my review." }] }
```

### tables

A table (markdown, or a `table` block) draws a cell by how it starts:

- **Refs first.** A cell that starts with pull request, issue or Jira links shows them as short chips in a row of their own, with the words after them as the title under the row. Write the links, then the plain title: `<pr link> <ticket link> Add the VAT overview`.
- **State first.** A cell that starts with a state marker (`:ok[Approved]`, `:warn[Commented]`, `:bad[...]`, `:info[...]`) keeps the chip on top and puts the words after it on a quiet line under it: `:warn[Commented] The rounding bug, and two questions`.

Keep titles short and plain: drop the `feat:` prefix and the ticket key the chip already shows.

### Drafts live in Sidekick

What the owner edits or approves before you act on it is a work in the Sidekick panel beside the chat, never a chat block: tickets to create, a message, commit, brief or post to send, a checklist or a table to agree on, a pull request review waiting for the verdict. Open it with the `work_draft` tool in the same turn, then reply with one line and the chip it answers (`:ref[...]`). The chip shows the work's live status. For a review, pass the verdicts as actions: `[{"id":"comment","label":"Comment"},{"id":"changes","label":"Request changes"},{"id":"approve","label":"Approve"},{"id":"skip","label":"Skip"}]`, the suggested one `primary`. The owner's ticks on findings arrive as edits (`post: false`); `work_draft get` reads them.

### Old drafts

A `draft` block, a `tickets` block with no `key` yet, and a `review` block were how drafts were sent before Sidekick. Old chats still hold them; they draw flat and read-only, with the caption "Draft from before Sidekick" and no buttons. Do not write them.

```ui
{ "type": "draft", "kind": "message", "to": "Sam", "title": "Release note", "body": "Version 2 is out." }
```

```ui
{ "type": "review", "pr": "https://github.com/acme/api/pull/286", "title": "Add the VAT overview" }
```

### tickets

Tickets the agent has created in a tracker (tickets still to create are a Sidekick work: see above). `provider` names the tracker (an entry of the provider registry, `plugin/shared/providers.ts`; `jira` when left out); the card wears its logo and name. A block of the old type `jira` still reads as a `tickets` block of Jira. The chat never calls the tracker: the agent does, and the card only shows it. **Retry** and **Leave it out** on a refused ticket send the owner's choice to the agent as the owner's next message; the buttons then lock. Press a ticket to open its details in place (description, fields, linked issues); press again to close.

State comes from the tickets when you leave `state` out: any ticket with an `error` makes the card `refused`, all tickets with a `key` make it `created`, otherwise it is a draft from before Sidekick and draws as an [old draft](#old-drafts). A `created` or `refused` card needs at least one `key`.

Block fields: `project` (key, `AGN`), `tickets`; optional `provider`, `state`, `board`, `epic` (`{key, title}`: the draft then shows "New stories under this epic"), `note`, `backlog` (the line at the foot), `url` (https only: shows "Open the epic in Jira", in the tracker's name).

Ticket fields: `title`; optional `kind` (`bug`, `story`, `task` default, `epic`, `subtask`), `key` (`AGN-413`), `status` (`To do`), `priority` (`highest`, `high`, `medium`, `low`, `lowest`), `points`, `description` (markdown, safe), `assignee`, `labels` (6), `component`, `links`: `[{rel, key, title}]` (`rel` as `Child of`, `Relates to`), `error` (the tracker's reason; makes the row red), `fix` (the retry button's label, e.g. `Add a component and retry`).

```ui
{ "type": "tickets", "provider": "jira", "project": "AGN", "board": "agentnet", "epic": { "key": "AGN-400", "title": "Floating chat" },
  "tickets": [
    { "title": "Lift the card surface", "key": "AGN-401", "kind": "story", "priority": "medium", "points": 3, "labels": ["chat"], "description": "Cards float on three shadow levels.\n\n**Done when:** all cards share one surface.", "links": [{ "rel": "Child of", "key": "AGN-400", "title": "Floating chat" }] },
    { "title": "Plan line as a floating pill", "key": "AGN-402", "kind": "story", "priority": "low", "points": 1 }
  ] }
```

### file, task, result

```ui
{ "type": "file", "path": "web/src/a.ts", "lines": "40-58", "note": "The new check" }
```

```ui
{ "type": "task", "kind": "step", "id": "1.2", "title": "Add the parser test", "state": "active", "owner": "web-dev-1", "progress": "1/3" }
```

```ui
{ "type": "result", "kind": "commit", "title": "Parser handles empty fences", "ref": "839475a", "figures": [{ "value": "23", "label": "tests pass" }], "checks": [{ "text": "Typecheck", "state": "done" }, { "text": "Screenshots", "state": "todo" }], "tags": ["chat"] }
```

### Several blocks in one fence

```ui
[
  { "type": "stats", "items": [{ "label": "Tests", "value": "23", "note": "0 fail" }, { "label": "Build", "value": "2.1 s" }] },
  { "type": "steps", "title": "Release", "items": [{ "text": "Build", "state": "done" }, { "text": "Checks", "state": "active" }, "Publish"] },
  { "type": "table", "columns": ["File", "Lines"], "align": ["left", "right"], "rows": [["a.ts", "30"], ["b.ts", "9"]] },
  { "type": "checklist", "title": "Before it ships", "items": [{ "text": "Typecheck", "done": true }, "Screenshots"] },
  { "type": "section", "title": "Why", "body": "The long reason, in **markdown**." },
  { "type": "image", "src": "/home/you/project/shots/after.png", "alt": "The new screen", "caption": "After the change" },
  { "type": "video", "src": "/home/you/project/out/demo.mp4", "caption": "The new flow" }
]
```

## Live UI: your own HTML, CSS and script

When no block fits, an agent can write the UI itself. A fenced code block with the language `ui-html` holds HTML, with `<style>` and `<script>` if it needs them. The chat runs it live, inside the reply, in a sandboxed frame.

````markdown
```ui-html
<h3>Ship the release?</h3>
<p>All 23 tests pass. The build took 2.1 s.</p>
<button data-send="Yes, ship it">Ship it</button>
<button data-send="No, wait for my review">Wait</button>
```
````

A click on an element with `data-send` sends that text to the agent **as the owner's next message**. Without a value, the element's own text is sent.

With script, call `agentnet.send(text)` from a click handler:

````markdown
```ui-html
<h3>How many workers?</h3>
<input id="n" type="range" min="1" max="8" value="3">
<p><b id="v">3</b> workers, about <b id="t">20</b> min</p>
<button id="go">Use this</button>
<script>
  const n = document.getElementById("n"), v = document.getElementById("v"), t = document.getElementById("t");
  n.oninput = () => { v.textContent = n.value; t.textContent = Math.round(60 / n.value); };
  document.getElementById("go").onclick = () => agentnet.send("Use " + n.value + " workers");
</script>
```
````

### What the frame gets

- **The chat's look.** Text, links, buttons, inputs and tables are already styled, in dark and light. For your own styles use the variables `--bg`, `--panel`, `--ink`, `--muted`, `--line`, `--accent`, `--on-accent`, `--agent`, `--ok`, `--warn`, `--bad`, `--font`, `--mono`, `--radius`. The root element has `data-theme="dark"` or `"light"`; a switch fires an `agentnet:theme` event on `window`.
- **Its own height.** The frame is as tall as its content, up to 720 px, and scrolls inside past that. Its width is the reply's.
- **One answer.** `agentnet.send(text)` or `data-send`, up to 2000 characters. After the owner has answered (here or by typing), `[data-send]` elements are disabled, `agentnet.answered` holds the answer and an `agentnet:answered` event fires.

### What the frame cannot do

- **Reach the app.** It runs with `sandbox="allow-scripts"` and no `allow-same-origin`: its origin is opaque. It has no cookies, no storage and no way to the chat's page.
- **Use the network.** Its page is served with `Content-Security-Policy: default-src 'none'`. No fetch, no socket, no remote script, style, font or image. Put everything inline; images as `data:` URLs or inline SVG.
- **Leave.** No popups, no downloads, no form posts, no navigating the page around it. A frame that loads another page is replaced by its source.
- **Send on its own.** A send counts only when the owner has just clicked or pressed a key inside that frame. The chat checks this itself, outside the frame; a script that calls `agentnet.send` on load or on a timer is ignored. If the owner used the chat a moment before the click, the chat shows the line with its own Send button first.

### When it shows as code instead

An empty fence, or one over 60 000 characters, stays a code block. So does a frame that does not start. The **Code** button on every frame shows its source.

## When to use a block

| You have | Write |
|---|---|
| Rows you compare | `table` |
| A sequence and where it stands | `steps` |
| Things done and not done | `checklist` |
| A question for the owner | `choices`. Never `AskUserQuestion`: its picker does not show in the chat. A question with no fixed answers stays plain text |
| A few figures | `stats` |
| One warning, result line or note | `card`, or a `> [!WARN] Title` callout |
| A deliverable with its proof | `result` |
| Where a step, job or ticket stands | `task` |
| Something to approve before it is sent, a code review, tickets to create | a work: the `work_draft` tool, then its chip |
| Tickets already in a tracker (Jira, Linear, ...) | `tickets` |
| A file, a picture, or a video | `file`, `image`, `video` |
| Long detail most readers skip | `section` |
| A control no block has: a slider, a form, a small chart, a preview | `ui-html` |

Use a block when the content has a shape. Keep prose as prose. A reply made only of blocks is harder to read than a sentence followed by one block.

<!-- guide:skip -->
## Where it lives

- The parser: `web/src/chatBlocks.ts` (pure, tested in `web/src/chatBlocks.test.ts`).
- The drawing: `web/src/components/ChatBlock.vue`; the question card is `web/src/next/chat/QuestionCard.vue`; an old draft is `web/src/components/chat/LegacyDraft.vue`; a live draft is a Sidekick kind renderer (`web/src/components/works/kinds/`); a table cell's layout is `web/src/tableCell.ts`.
- A new block type is one case in the parser, one branch in the component, one row in the table above and one example (`web/src/chatGuide.test.ts` checks both).
- This file and `CHAT-TEXT-MARKERS.md` are what the `agentnet_chat_guide` tool gives an agent (`src/net/chatGuide.ts`); the parts between the `guide:skip` comments are left out.
- Live UI: the fence is found by the same parser; the frame is `web/src/components/ChatSandbox.vue`; the send rule, the document it writes and the bridge are `web/src/chatSandbox.ts` (pure, tested in `web/src/chatSandbox.test.ts`); the shell page and its policy are in `src/net/web.ts` (`/sandbox.html`).
<!-- guide:end -->
