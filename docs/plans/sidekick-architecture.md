# Sidekick: architecture, control surface and status

Date: 2026-12-03. Status: design, waits for the owner's OK. No code changes in this job.
Builds on `docs/plans/sidekick-plan.md` (the build plan of the five jobs). This document does not replace that plan. It
fixes the parts the plan never decided: who owns a draft's state, how the panel is opened, dismissed and resized, and what
the chat may draw.

Why Sidekick exists (the owner, 2 and 3 Dec): he builds features from tickets, conversations, decisions, questions,
translation keys and designs, and with several agents he loses track and has to ask each agent for status. He does not
want an agent to make a separate page or document. The chat plus Sidekick keep track. So Sidekick is a work tracker
attached to the chat, and a draft is one part of a tracked work, not a second product. Section 13 maps each of his
earlier asks to the part of this document that covers it.

Words used here, one meaning each:

- **Sidekick**: the panel beside the chat.
- **Work**: one thing Sidekick shows. It is the `works` row that exists today. A draft is already a work
  (`src/net/works/drafts.ts:118`), so there is no new entity.
- **Kind**: what a work holds: `tracked`, `tickets`, `checklist`, `table`, `text`.
- **Status**: the one lifecycle state of a work.
- **Dismiss**: hide the panel. The work does not change.
- **Discard**: the owner ends a draft without acting on it. The work's status changes.

## 0. Decisions at a glance

| # | Decision | Rejected, and why |
|---|---|---|
| D1 | One model: every Sidekick thing is a `works` row with a `kind` and one `status`. | A new `sidekick_items` table: drafts are works already, a second entity would copy the list, the chip and the events. |
| D2 | One writer of status: `setStatus()` on the server checks a transition table, bumps `rev`, emits one `work` event. | Status set in each route (today: `save()` in drafts.ts, `patchWork()` in routes.ts, and `run.state` beside both): three places, three truths. |
| D3 | The chat draws no draft. It draws one chip per work (`:ref[...]`), and the chip reads the live status from the page's one works store. | Keeping `DraftCard` for small drafts: two renderers and two states for the same thing is what broke today. |
| D4 | The panel's open or dismissed state is view state. It lives in the page address (`work=<id>`), the width in localStorage. The server never stores it. | Server-side panel state: two windows of the same owner would fight over it. |
| D5 | "Close" names only the panel's X. Ending a work is "Discard" (draft) or "Mark done" (tracked). A status change the owner makes that ends the work also dismisses the panel. One the agent or the service makes never moves the panel. | One "Close draft" button: the owner pressed it and expected the panel to go (point 3 of his report). |
| D6 | A kind is one registry entry: fields, schema, one renderer. `work_draft` checks the schema when the work is opened and on every update. What does not pass is refused with the failing paths. | Checking on the page: that is the empty panel with "This draft does not draw as a draft block". |
| D7 | The tool keeps its name `work_draft` and its line prefixes (`[draft-action]`, `[draft-edit]`). New: `ready`, op `close`, kind `text`, error list. | A new tool name: every running session has the old rule text; a rename buys nothing. |
| D8 | Resize reuses `web/src/ui/panelResize.ts`; the panel names its resize key in a `data-resize` attribute. | A second resize module for Sidekick: breaks rule 4 of CLAUDE.md (one component per shared thing). |

## 1. Inventory: what exists today

Every row was read in the code at `a0e981d3`. "On screen" says what the owner sees. 51 rows.

### 1.1 Server

| # | Thing | Where | On screen / effect |
|---|---|---|---|
| 1 | Work row: title, state `active`, `paused`, `done`, pinned, project | `src/net/works/model.ts:6`, `src/net/works/schema.ts:7` | A row on the Works page, a chip in the chat header |
| 2 | Anchor: a known key joins a chat to a work | `src/net/works/model.ts:8`, `src/net/works/anchors.ts:17` | None by itself; the chat gets the work's chip |
| 3 | Suggestion: "Track X as a work?" with yes, no, undo | `src/net/works/model.ts:23`, `src/net/works/anchors.ts:41`, `src/net/works/routes.ts:56` | The dashed row under a chat message |
| 4 | Item: one Status line, append-only, always cites a source | `src/net/works/model.ts:11`, `src/net/works/store.ts:35` | A line in the Status tab |
| 5 | Ref: what a chip carries (kind, source, target, selector, version) | `src/net/works/model.ts:19`, `src/net/works/refs.ts:19` | A `:ref` chip |
| 6 | Make a ref from a selection; read a ref; its crop | `src/net/works/routes.ts:113`, `src/net/works/routes.ts:128`, `src/net/works/routes.ts:138` | The held chip above the composer; the chip's "from an older version" text |
| 7 | Agent reads a ref it was sent | `src/net/works/routes.ts:145`, `src/net/works/store.ts:155` | None |
| 8 | Refs block added to the owner's prompt | `src/net/works/refs.ts:37`, `src/net/ownerChat.ts:96` | None; the agent sees the block |
| 9 | Reader: turn end schedules a read; 60 s tick | `src/net/works/tick.ts:67` | Status lines appear after a turn |
| 10 | Extraction with the light model | `src/net/works/extract.ts:96` | New Status lines; tokens in the footer |
| 11 | Source reads through a live session's connector | `src/net/works/sourceRead.ts:40` | Design frames and source lines |
| 12 | Pictures, versions, boxes, vision marking | `src/net/works/pictures.ts:85`, `src/net/works/picturesRoutes.ts:69`, `src/net/works/boxes.ts:67`, `src/net/works/vision.ts:17` | The Design tab |
| 13 | Plan graph, actual graph, diff, approve | `src/net/works/graph.ts:197`, `plugin/claude/hooks/register.ts:79` | The Code tab; tool `work_plan` |
| 14 | Tabs and views by what the enabled sources can do | `src/net/works/views.ts:11`, `src/net/works/views.ts:18` | Status, Design, Code tabs |
| 15 | Works list, one work, patch (title, pinned, state), merge, split | `src/net/works/routes.ts:54`, `src/net/works/routes.ts:65`, `src/net/works/routes.ts:73` | Works page, "Mark done", "Reopen" |
| 16 | Status lines of a work with Now and Next | `src/net/works/routes.ts:85` | Status tab |
| 17 | Footer: today's tokens and a note | `src/net/works/routes.ts:40` | The panel's footer line |
| 18 | Which sources are on for a project | `src/net/works/routes.ts:99`, `src/net/works/routes.ts:105` | None in the panel today |
| 19 | Draft row: kind, meta, items, actions, run, state `open` or `closed`, rev, edits | `src/net/works/drafts.ts:18`, `src/net/works/drafts.ts:30` | The draft panel |
| 20 | Draft kinds `tickets`, `checklist`, `table`, `draft` and the list field of each | `src/net/works/drafts.ts:24` | Which chat block the panel borrows |
| 21 | `openDraft`: checks kind and title only; any item shape and zero items pass | `src/net/works/drafts.ts:110` | Root cause of the empty panel |
| 22 | Agent update: set, remove, order, title | `src/net/works/drafts.ts:52` | Rows change in place |
| 23 | Owner edit route; one message to the agent per edit | `src/net/works/drafts.ts:142`, `src/net/works/drafts.ts:130` | Row edits; the agent gets `[draft-edit]` |
| 24 | Action route: sends the prompt as the owner, sets `run` to running | `src/net/works/drafts.ts:156`, `src/net/works/drafts.ts:132` | Button spins; "the agent is on it" |
| 25 | Close route: state `closed`, the work's state `done` | `src/net/works/drafts.ts:168`, `src/net/works/drafts.ts:98` | The pill says Closed; nothing else moves |
| 26 | Agent tool route: open, update, get, result | `src/net/works/drafts.ts:174`, `plugin/claude/hooks/register.ts:75` | Tool `work_draft` |
| 27 | The draft rule every session gets at start | `src/core/chatKinds.ts:54` | None |
| 28 | Stream events `work`, `work-suggest`, `work-draft` | `src/net/works/api.ts:35`, `src/net/works/api.ts:37`, `src/net/works/drafts.ts:36`, `src/net/stream.ts:79` | Live updates |

### 1.2 Web

| # | Thing | Where | On screen / effect |
|---|---|---|---|
| 29 | Works store: list, suggestions, usage, per-part rev, and three page-local signals `open`, `shown`, `cite` | `web/src/works/store.ts:12` | Drives the panel and the chips |
| 30 | Drafts store: a second store beside the first, with `seen` | `web/src/works/draft.ts:16` | Open drafts and their content |
| 31 | A new open draft opens its panel by itself, always | `web/src/works/draft.ts:57` | The panel takes the place of whatever was there |
| 32 | `draftBlock`: turns a draft into a chat block; null when the chat parser refuses it | `web/src/works/draft.ts:29` | Null gives the empty panel |
| 33 | Panel shell: title, X, facts row, tabs, view switch, body, footer | `web/src/components/works/WorkPanel.vue:49` | The Sidekick panel |
| 34 | Draft facts row with "Close draft" | `web/src/components/works/WorkPanel.vue:59` | Calls the close route; the panel stays |
| 35 | Tracked facts row with "Mark done" and "Reopen" | `web/src/components/works/WorkPanel.vue:66` | Patches the work's state |
| 36 | Fixed width 560 px | `web/src/components/works/WorkPanel.vue:89` | No resize |
| 37 | Draft body: borrows `ChatBlock` and the chat's tickets block; the "does not draw" line; action pills; run line | `web/src/components/works/DraftView.vue:23`, `web/src/components/works/DraftView.vue:26` | The draft in the panel |
| 38 | Header chip per work and per open draft; closed drafts are dropped | `web/src/components/works/WorkChip.vue:14`, `web/src/works/draft.ts:25`, `web/src/next/chat/ChatHeader.vue:37`, `web/src/next/chat/ChatTabs.vue:68` | Chip in the chat header; it disappears on close |
| 39 | Suggestion row in the feed | `web/src/components/works/SuggestRow.vue:21`, `web/src/next/chat/Feed.vue:235` | "Track ABC-123 as a work?" Yes, No, Undo |
| 40 | `:ref` chip in chat text; click opens the work; a status text only for kinds that resolve; read once per page | `web/src/chatMarkers.ts:79`, `web/src/next/chat/ChatBody.vue:77`, `web/src/works/refer.ts:50`, `web/src/components/chat/useRefChips.ts:80`, `web/src/refLookup.ts:53` | A chip with no draft status |
| 41 | Refer in chat: a line or a selection becomes a held chip, sent as `:ref` | `web/src/works/refer.ts:27`, `web/src/next/chat/Composer.vue:92`, `web/src/components/works/views/ListView.vue:66` | Chips above the composer |
| 42 | A Status line scrolls the chat to the message it cites | `web/src/components/works/views/ListView.vue:28`, `web/src/next/chat/ChatBody.vue:42`, `web/src/pages/Agents.vue:140` | The message lights once |
| 43 | Views: list, picture (two levels), graph, sequence; the view registry | `web/src/components/works/views/registry.ts:13`, `web/src/components/works/views/ListView.vue:2`, `web/src/components/works/views/PictureView.vue:2`, `web/src/components/works/views/PictureFrame.vue:2`, `web/src/components/works/views/GraphView.vue:2`, `web/src/components/works/views/SequenceView.vue:2` | Status, Design, Code tabs |
| 44 | Hosts: Agents page (docked right of the chat, or a sheet on a phone) and Works page; deep link `work=<id>`; Esc and focus return | `web/src/pages/Agents.vue:303`, `web/src/pages/Agents.vue:138`, `web/src/pages/Agents.vue:73`, `web/src/pages/Agents.vue:178`, `web/src/pages/Works.vue:67` | Where the panel sits |
| 45 | Dock: the flush panel has its X hidden | `web/src/components/ChatDock.vue:104` | No visible way to dismiss |
| 46 | Resize: left-edge drag, kept per kind, for kinds `ap` and `tp` only | `web/src/ui/panelResize.ts:6`, `web/src/ui/panelResize.ts:13` | Agent and team panels resize; Sidekick does not |
| 47 | Chat blocks that are drafts: `draft` (Send, Edit; flips to "Sent" on any later owner message), `tickets` in draft state (Create, Edit), `review` | `web/src/components/chat/DraftCard.vue:25`, `web/src/components/ChatBlock.vue:141`, `web/src/chatBlocks.ts:148`, `web/src/components/chat/TicketsBlock.vue:16`, `src/core/chatKinds.ts:32`, `src/core/chatKinds.ts:34`, `src/core/chatKinds.ts:35` | Draft cards inside the chat |
| 48 | Refer popover: right-click or drag on a line, a box, an area or a flow step offers "Refer in chat" | `web/src/components/works/views/PictureFrame.vue:245`, `web/src/components/works/views/SequenceView.vue:91`, `web/src/components/works/views/GraphView.vue:156`, `web/src/components/works/views/ListView.vue:61` | A small menu; the chip lands above the composer |
| 49 | Questions panel: the agent's open and answered questions, opened by a toggle in the chat header. It is a section of the agent's side panel, not of Sidekick. | `web/src/next/chat/QuestionsPanel.vue:3`, `web/src/next/chat/ChatHeader.vue:39` | A second panel kind beside Sidekick |
| 50 | Windowless surface: the docked panel continues the chat's surface, with a hairline, no card, no radius, no shadow | `web/src/components/ChatDock.vue:103` (commit f28dc437) | Sidekick looks like the chat grew to the right |
| 51 | Slot motion: the container slides open through its margin, in step with the chat; the earlier whole-pane change was reverted | `web/src/next/split/split.css:9` (commits 5b0c74b3, 0913e617) | The panel slides in; no black box appears at once |

Not there today: the map shows nothing about works (no import of the works store outside the files above). The native
Mac app was not checked in this job.

### 1.3 Root cause of the four reported points

| Owner's point | Root cause | Where |
|---|---|---|
| 1. No way to dismiss the panel | The windowless surface dropped the panel's X on purpose ("the chat header's chip closes it") and put nothing in its place. Esc works, nothing shows it. | `web/src/components/ChatDock.vue:104`, `web/src/pages/Agents.vue:178` |
| 2. No resize | The resize module lists two panel kinds by class name; Sidekick's class is not one, and it sets a fixed width. | `web/src/ui/panelResize.ts:6`, `web/src/components/works/WorkPanel.vue:89` |
| 3. "Close draft" marks closed, the panel stays, the chip says nothing | One button name for two things. No rule ties a status change to the panel. The header chip drops closed drafts; the chat chip is read once and has no status field. | `web/src/components/works/WorkPanel.vue:59`, `web/src/works/draft.ts:25`, `web/src/refLookup.ts:53` |
| 4. Empty panel | The tool takes any payload. Kind `draft` builds its text from `items[].text`; root sent `meta.body` and no items, so the body was empty and the chat parser returned null. | `src/net/works/drafts.ts:110`, `web/src/works/draft.ts:34`, `web/src/chatBlocks.ts:150` |

All four have one cause above them: a draft's state is kept in three places (`work_drafts.state`, `works.state`,
`run.state`) and each surface reads a different one or keeps its own copy.

## 2. Research: how others do it

Sources are official pages unless marked. "Hands-on" is a third-party write-up. Not found is said as such.

| Product | Open | Dismiss | Resize | Switch | Pointer in the chat | Status |
|---|---|---|---|---|---|---|
| Claude artifacts [1][2] | Opens beside the conversation; Return on the artifact in the conversation moves focus into the panel | Close button in the header. Esc goes outward one layer at a time, the last press closes the panel and focus returns to the opener. Closing deletes nothing. | Not documented | A page that lists all artifacts | One focusable element in the conversation | Error: a "Try fixing" button by the error. Open comment count on the button label. |
| ChatGPT canvas [3][4] | By itself for long content, or on ask; right half of the window (hands-on) | X beside the title (hands-on) | Not documented | Previous and next version arrows, "Show changes" | A clickable element in the chat (hands-on) | Not documented |
| VS Code agent review [5] | From the changed-files list in the Chat view; `⌥⌘B` toggles the side bar | The same toggle; pending edits are already on disk | Drag the sash | The changed-files list | A changed-files list with Keep and Undo | "Mark as Reviewed" per file; clears when the file changes again |
| VS Code layout [6][7] | Secondary side bar holds the chat | Toggle; Esc does not close side bars | Drag; layout is remembered across sessions | Views in containers | n/a | n/a |
| Linear peek, Notion side peek [8][9] | Space on a row (Linear); a click on a row (Notion, per view setting) | Space again (Linear). The record never changes. | Notion: drag the left edge, width not kept (hands-on) | J and K move the list, the peek follows | The list row is the pointer | n/a |
| Gemini Canvas [10] | Picked as a tool | Not documented | Not documented | Previous and next version | Not documented | Auto-saved |

Rules of practice:

- WAI-ARIA window splitter [11]: the divider has role `separator`, `aria-valuenow`, `aria-valuemin`, `aria-valuemax`,
  `aria-controls`; Left and Right move it, Home and End go to the smallest and largest size, Enter collapses and restores.
- Material side sheets [12]: a standard side sheet lives beside the main region and both stay usable; on a phone it turns
  modal and must be dismissed first; a sheet that is not permanent needs a visible way to open and close it.
- WAI-ARIA dialog [13]: Esc closes; focus moves in on open and back to the opener on close.

What Sidekick takes, each seen in three or more products:

1. The panel sits right of the chat and the chat stays usable (Claude, ChatGPT, VS Code, Notion).
2. A visible close control in the panel's header (Claude, ChatGPT, Material).
3. Closing only hides. The thing lives on the server (Claude, Gemini, VS Code, Notion, Linear).
4. The chat holds one small pointer to the thing, and a click on it opens the panel (Claude, ChatGPT, VS Code).
5. A list of everything exists outside the chat (Claude's Artifacts page, VS Code's Changes view, Notion's list). Ours is the Works page.
6. Layered Esc with focus back to the opener (Claude, ARIA).

What no product documents, so Sidekick decides alone: a live status on the chat pointer (only VS Code's "Reviewed" comes
close), and a remembered width (only VS Code keeps layout).

[1] https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them
[2] https://support.claude.com/en/articles/17457950-use-artifacts-with-a-keyboard-or-screen-reader
[3] https://help.openai.com/en/articles/9930697-what-is-the-canvas-feature-in-chatgpt-and-how-do-i-use-it (read through a search snippet; the page did not load)
[4] https://zapier.com/blog/chatgpt-canvas/ (hands-on)
[5] https://code.visualstudio.com/docs/agents/run/review-code-edits
[6] https://code.visualstudio.com/docs/configure/custom-layout
[7] https://code.visualstudio.com/api/ux-guidelines/sidebars
[8] https://linear.app/changelog/2019-09-23-improved-peek
[9] https://www.notion.com/help/views-filters-and-sorts
[10] https://support.google.com/gemini/answer/16047321?hl=en
[11] https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/
[12] https://material.io/components/sheets-side (text read from a mirror; the page needs scripts)
[13] https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/

## 3. What lives where

| Thing | Chat | Sidekick |
|---|---|---|
| A draft's content (rows, text, buttons) | Never | Always |
| A pointer to a work | One chip where the agent wrote `:ref[...]`, plus the header chip | n/a |
| A work's status | On the chip, read live | In the panel header, the same value |
| Editing | Never | Rows and text edit in place |
| The owner's decision on a draft | Never | The action buttons |
| The agent's open questions list (row 49) | The question card on the composer stays | The list moves in: "Questions" is the first entry of Sidekick's switcher for a chat, with its count. The header toggle opens Sidekick there. One panel beside the chat, never two. |
| A question (`choices` block, ask pins) | Stays in the chat | Never |
| Read-only results the agent posts (`table`, `checklist`, `tickets` already created, `result`) | Stay in the chat | Never |
| "Track X as a work?" row | Stays in the chat feed | Never |

Rule: if the owner can change it or must decide on it over more than one turn, it is a work and lives in Sidekick. If it
is said once and only read, it is a chat block.

## 4. One model

### 4.1 Kinds

One registry, `src/net/works/kinds.ts`, is the only list of kinds. The tool schema, the validation, the route answers and
the web renderers read it. No kind name is typed anywhere else.

```ts
export interface KindDef {
  id: string;                    // "tracked" | "tickets" | "checklist" | "table" | "text"
  label: string;                 // "Tickets"
  icon: string;                  // an icon name of web/src/ui/icons
  opens: "agent" | "owner";      // who may create one: the tool, or a suggestion's Yes
  content: JsonSchema | null;    // the shape work_draft must send; null for tracked
  states: Status[];              // the statuses this kind uses
  labels?: Partial<Record<Status, string>>;  // tracked: { closed: "Paused" }
}
```

| Kind | Content the tool must send | Refused when |
|---|---|---|
| `tickets` | `items: [{id, title, description?, type?, points?, parent?}]`, `meta: {project?}` | no items; an item without `title`; over 60 items |
| `checklist` | `items: [{id, text, done?}]` | no items; an item without `text` |
| `table` | `meta.columns: string[1..8]`, `items: [{id, cells: string[]}]` | no columns; no items; a row whose `cells` length differs from `columns` |
| `text` | `body: string (1..16000)`, `meta: {format?, to?}` (format: message, commit, brief or post) | no `body` |
| `tracked` | not opened by the tool; made by a suggestion's Yes | n/a |

`text` is today's kind `draft`, renamed because "draft" is also the word for the whole family. The tool still accepts
`kind: "draft"` and reads it as `text`; it takes the body from `body`, else `meta.body`, else the joined `items[].text`.
That is the exact call root made, and it now draws.

The existing limits stay: 60 items, 4096 bytes an item, 4 actions (`src/net/works/drafts.ts:25`).

### 4.2 Status: one state machine

Seven statuses. A kind uses a subset (`KindDef.states`).

| Status | Means | Chip says | Tone |
|---|---|---|---|
| `open` | The agent is shaping it; nothing is asked of the owner | Draft | neutral |
| `waiting` | The agent says it is ready; the owner decides | Needs you | amber |
| `edited` | The owner changed it and the agent has not read the change | Edited | blue |
| `acting` | The owner pressed an action; the agent is doing it. Locked for both. | Working | blue, moving |
| `done` | The action ended well, or a tracked work was marked done | Done | green |
| `failed` | The action did not end well | Failed | red |
| `closed` | Ended without acting: discarded, withdrawn, or the agent is gone. For `tracked`: paused. | Discarded (tracked: Paused) | grey |

Transitions. Anything not in this table is refused with 409 and the list of allowed moves.

| From | To | Who | Trigger | The agent is told |
|---|---|---|---|---|
| (new) | `open` | agent | `work_draft open` | n/a |
| (new) | `waiting` | agent | `work_draft open` with `ready: true` | n/a |
| (new) | `open` | owner | Yes on a suggestion (`tracked`) | n/a |
| `open`, `edited` | `waiting` | agent | `update` with `ready: true` | n/a |
| `waiting` | `open` | agent | `update` without `ready` | n/a |
| `open`, `waiting`, `failed` | `edited` | owner | an edit in the panel | `[draft-edit]`, one line per 3 s burst |
| `edited` | `open` | agent | `get` or `update` | n/a |
| `failed` | `open` | agent | `update` | n/a |
| `open`, `waiting`, `edited`, `failed` | `acting` | owner | an action button, or Retry | `[draft-action]` as an owner prompt |
| `acting` | `done` | agent | `result` with `state: done` | n/a |
| `acting` | `failed` | agent | `result` with `state: failed` | n/a |
| `acting` | `failed` | service | the agent is gone, or its turn ended and 60 s passed with no `result` | n/a |
| `open`, `waiting`, `edited`, `failed` | `closed` | owner | Discard | `[draft-closed]` |
| `open`, `waiting`, `edited`, `failed` | `closed` | agent | `work_draft close` | n/a |
| `open`, `waiting`, `edited` | `closed` | service | the agent is gone | n/a |
| `closed` | `open` | owner | Undo or Reopen, only while the agent is alive | `[draft-reopened]` |
| `tracked` only: `open` | `closed` | owner | Pause | n/a |
| `tracked` only: `open`, `closed` | `done` | owner | Mark done | n/a |
| `tracked` only: `done`, `closed` | `open` | owner | Reopen | n/a |

For a draft kind `done` is final. For every kind `acting` refuses edits from both sides.

### 4.3 Storage

- `works` gains `kind TEXT NOT NULL DEFAULT 'tracked'`, `status TEXT NOT NULL DEFAULT 'open'`, `status_by TEXT`,
  `status_reason TEXT`, `status_at INTEGER`, `rev INTEGER NOT NULL DEFAULT 1`, `agent TEXT` (the agent that owns a draft).
- `work_drafts` keeps the content: `meta_json`, `items_json`, `actions_json`, `run_json` (the last action's label and
  note). Its `state` column and `run.state` stop being read.
- `works.state` stops being read. One migration fills `status`: `active` gives `open`, `paused` gives `closed`, `done`
  gives `done`; for a draft: `run.state = running` gives `acting`, `failed` gives `failed`, state `closed` after a done
  run gives `done`, any other `closed` gives `closed`, else `open`.
- `works.parent INTEGER`: a draft opened in a chat that belongs to exactly one tracked work gets that work as its parent.
  The tracked work's Status tab lists its drafts in a "Drafts" section with their live status, so the tracker shows what
  was drafted, sent or discarded without the owner asking an agent. A chat with no tracked work, or with several: no parent.
- No event log table. Rejected: no surface in this document reads history; the last move (`status_by`, `status_reason`,
  `status_at`) is enough for the chip's hover line.

## 5. Status emission

One writer, `src/net/works/status.ts`:

```ts
export type Status = "open" | "waiting" | "edited" | "acting" | "done" | "failed" | "closed";
export type By = "owner" | "agent" | "service";
/** The only function that writes works.status. Throws Refused (409) when TRANSITIONS has no row for the move. */
export function setStatus(workId: number, to: Status, by: By, reason?: string, now = Date.now()): WorkHead;
export const TRANSITIONS: { from: Status | null; to: Status; by: By; kinds?: string[] }[];
```

One shape every reader gets:

```ts
export interface WorkHead {
  id: number; kind: string; title: string; agent: string | null; chats: { agent: string }[];
  status: Status; statusBy: By | null; statusReason: string | null; statusAt: number; rev: number;
  /** true for waiting and failed, and for a tracked work with open questions */ needsOwner: boolean;
  chip: Chip; run: { action: string; label: string; note: string | null } | null;
}
```

One event. The `work` event (`src/net/works/api.ts:35`) gains the head; `work-draft` goes away.

```ts
export interface WorkEvent { type: "work"; id: number; rev: number; changed: string[]; head: WorkHead }
// changed: "created" | "status" | "content" | "meta" | "items" | "pictures" | "graph" | "chip"
```

Who reads it. All four read `WorkHead`; none keeps a second copy.

| Reader | Reads | Today's copy that is removed |
|---|---|---|
| Chat chip (`:ref`) | `works.byId[ref.workId]` in the page's works store. The ref answer already names the work (`web/src/refLookup.ts:70`). | The "read once per page" status for work refs |
| Header chip | the same store, filtered by chat | `headerChips` joining two stores (`web/src/works/draft.ts:23`) |
| Sidekick panel | the same store for the head; `GET /v1/panel/works/{id}/draft` for content when `changed` has `content` | `drafts.byId` as a second list; `DraftState.state` |
| Works page | the same store | n/a |
| Map | `needsOwner` of the works of an agent: the agent's card shows the amber "needs you" mark it already uses for open questions | nothing exists today |
| Agent | `work_draft get` answers the head and the content; owner moves arrive as the lines of section 8.3 | `DraftState.state` and `run.state` |

Page store, `web/src/works/store.ts`: `works.list` becomes heads of every kind (drafts included, so
`routes.ts:54` no longer filters them out); content sits in `works.content[id]`. The file `web/src/works/draft.ts`
keeps only the content reads and writes. `works.open` and `works.shown` go away (section 6.1).

Order and loss: `rev` rises per work on every write. The page drops an event whose `rev` is not above the one it has.
After a reconnect the page reads the list again, as today (`web/src/works/store.ts:40`).

## 6. Control surface

### 6.1 Where the panel's state lives

| State | Lives in | Why |
|---|---|---|
| Which work the panel shows, or none | The page address: `work=<id>` (exists: `web/src/pages/Agents.vue:73`, `web/src/pages/Works.vue:18`) | A reload keeps it, Back dismisses it, a link shares it |
| Width | localStorage `agentnet.panelWidth.sidekick` | Per device |
| The tab and the scroll place inside a work | Memory | Not worth keeping |

`openWork(id)` and `dismiss()` write the address. `works.shown` becomes a computed read of the address. The signal object
`works.open` with its counter is removed.

### 6.2 Actions

| Action | How | Result |
|---|---|---|
| Open | Click a chat chip, a header chip or a Works row. Enter on a focused chip. | The panel shows that work. Focus moves to the panel's title. |
| Open by the agent | A `work` event with `created` | The panel opens only when it is empty or shows a work of the same chat, and the owner is not typing in the panel. Else the header chip gets a "new" dot. Focus never moves. A list read after a reload never opens a panel. |
| Dismiss | A collapse button in Sidekick's top row, always drawn: the same round button as the chat header's, not a window close box, so the surface stays windowless. Esc. A click on the header chip of the shown work. `⌘⇧K`. On a phone: the scrim or a swipe down. | The panel goes. The work does not change. Focus returns to what opened it. |
| Resize | Drag the left edge. On the focused edge: Left and Right move it 16 px, Home and End go to the smallest and largest, Enter or a double click goes back to the default. | Width from 360 px to the dock's limit (`data-max`, `web/src/components/ChatDock.vue:70`). Default 560. Kept on pointer-up. The chat keeps its minimum. |
| Switch | The title in the header is a button. Its menu lists this chat's works: live first, then the last five ended, then "All works". Header chips do the same in one click. | The body swaps in place. The shell keeps its size (repeat correction: no resize or flash on a switch). |
| Act | A draft's own buttons at the bottom of the body | `acting`; buttons lock; the run line says what runs |
| Discard | The "…" menu in the header: "Discard draft" | `closed`; the panel dismisses; a toast says "Draft discarded" with Undo for 6 s |
| Mark done, Pause, Reopen | The same menu, for `tracked` | Status moves; the panel stays (the owner is still reading a tracked work) |
| Retry | A button in the failed banner | `acting` again with the same action |

The word "Close" appears only as the label of the collapse button ("Close Sidekick").

Esc order, one press each: an open menu or popover; a field being edited (the edit is dropped); the panel. Esc in the
composer does not dismiss the panel.

The edge is one element with `role="separator"`, `aria-orientation="vertical"`, `aria-controls` naming the panel,
`aria-valuenow`, `aria-valuemin`, `aria-valuemax` in px, and the label "Resize Sidekick" [11].

### 6.3 Surface and motion (kept as the owner chose them)

- Windowless: Sidekick stays flush with the chat (inventory row 50). No card, radius, shadow or gap is added back. The
  collapse button, the "…" menu and the switcher sit in one top row as tall as the chat's header row.
- Open and dismiss use the slot slide that exists (row 51): the container opens through its margin in step with the
  chat, `--an-dur-slide` and `--an-ease-slide`. This document changes nothing in `web/src/next/split/`. Dismiss is the
  same slide backwards. Under Reduce Motion: the 0.2 s opacity fade that exists.
- A drag on the edge follows the pointer with no transition. A switch of work cross-fades the body only (opacity,
  0.14 s); the shell's box does not move.
- Status changes animate the chip's and the banner's colour and label only (opacity cross-fade). No size change: every
  status label has a reserved width (the widest label).

### 6.4 Reload, other windows, narrow windows

- Reload: the address names the work, so the panel is back with the stored width, showing the server's content. A
  dismissed panel stays dismissed. An unsaved field edit is lost; edits save on blur and on Enter, so that is one field.
- Two windows: each has its own address and width. Status and content are the server's, so both show the same.
- A work that no longer exists, or an id that is not a number: the panel shows the error state "This work is gone" with
  one button, "Dismiss". Never an empty body.
- A window too narrow for chat and panel: the panel covers the chat's place (today's rule in `Agents.vue`); the X is the
  way back. On a phone: the bottom sheet (`web/src/ui/side-panel.css:13`), modal, no resize.

## 7. Rendering contract

1. Each kind has one renderer: `web/src/components/works/kinds/<Kind>.vue`, registered in
   `web/src/components/works/kinds/registry.ts` (the same pattern as `web/src/components/works/views/registry.ts:13`).
2. A renderer imports nothing from `web/src/components/chat/`, `web/src/components/ChatBlock.vue`, `web/src/chatBlocks.ts`
   or `web/src/chatTickets.ts`. Shared atoms (icon, chip, button, a text field) come from `web/src/ui/`. The chat's
   read-only `table`, `checklist` and `tickets` blocks stay the chat's own.
3. A renderer gets `{ head: WorkHead; content: Content; locked: boolean }` and emits `edit`, `remove`, `move`, `action`.
   It never fetches and never keeps status.
4. The server validates content with the kind's schema on `open` and on every `update` and owner edit. So a renderer
   only ever gets content that passed. `draftBlock` and the "does not draw" line are deleted.
5. A registry test fails the build when a server kind has no renderer, and when a kind's fixture renders an empty body.
6. The panel shell draws the header, the status banner (acting, done, failed, closed), the action row and the footer.
   Renderers draw rows only. So every kind shows status and buttons the same way.
7. Three states the shell owns, never a renderer: loading (grey rows in the final slots), error (the work is gone or the
   read failed, with Retry and Dismiss), and empty panel (no work chosen: on the Works page only).
8. Refer anything (row 48) is one shell service, not a renderer's own menu: a renderer marks what can be referred with
   `data-refer` and a payload; the shell draws the one popover ("Refer in chat") on right-click, on a text selection and
   from the keyboard (`⇧F10` or the menu key), and puts the `:ref` chip in the composer. The four menus of today become
   this one. Every kind renderer gets it for its rows and its selected words without writing code for it.

## 8. The agent tool: `work_draft` v2

### 8.1 Calls

| op | Fields | Allowed in | Answer |
|---|---|---|---|
| `open` | `kind`, `title`, content of the kind (4.1), `actions?: [{id, label, primary?}]`, `ready?: boolean` | n/a | `{id, chip, status, rev}` |
| `update` | `id`, `set?`, `remove?`, `order?`, `title?`, `meta?`, `body?`, `ready?` | `open`, `waiting`, `edited`, `failed` | `{id, status, rev}` |
| `get` | `id` | any | the head, the content, and `ownerEdits: [{key, fields}]` since the agent's last read |
| `result` | `id`, `action`, `state: done or failed`, `note?`, `set?` | `acting` | `{id, status, rev}` |
| `close` | `id`, `note?` | `open`, `waiting`, `edited`, `failed` | `{id, status, rev}` |

When an agent must open a work, and how it is told. The rule text is one constant (`DRAFT_RULE`,
`src/core/chatKinds.ts:54`), sent at session start and repeated in the tool's description:

1. Open a work, never a chat block, when the owner is to edit or approve something before you act on it: tickets to
   create, a message, commit, brief or post to send, a checklist or a table to agree on.
2. Open it in the same turn, before the reply that talks about it. Reply with one line and the chip.
3. Change it in place. Never post the list again.
4. Set `ready: true` when you want the owner's decision.

Enforced, not only asked: the reader that already parses every reply (inventory row 9) sees a `draft` block or a
draft-state `tickets` block in a new reply and sends the agent one line, once per reply: `[draft-needed] You posted a
draft in the chat. The chat does not draw drafts. Open it with work_draft.` The chat shows the flat card of section 9
meanwhile.

`chip` is the `:ref[<id> <title>]` text. The answer to `open` ends with the line: "Reply with one line and this chip.
Do not paste the list." No actions given: one default, `{id: "done", label: "Looks good"}`, as today
(`src/net/works/drafts.ts:107`).

The tool's input schema in `plugin/claude/hooks/register.ts` is built from `kinds.ts` by a script, with an equality test, since
the plugin bundle cannot import server files at run time (same pattern as the version constant).

### 8.2 Errors

Every refusal is a problem answer with a list the agent can fix from:

```json
{ "status": 400, "title": "Bad Request", "detail": "text: body is required",
  "errors": [{ "path": "body", "rule": "required", "message": "body: 1 to 16000 characters" }],
  "example": { "op": "open", "kind": "text", "title": "Release note", "body": "..." } }
```

- 400: content fails the kind's schema. `errors` has one entry per failing path; `example` is a minimal valid call.
- 403: another agent's work.
- 404: no such work.
- 409: the status does not allow the op. `detail` names the status and `allowed` lists the ops that would pass.

Nothing is stored on a refusal. No work row, no chip, no event.

### 8.3 How the agent learns what the owner did

| Owner did | Line the agent gets | Transport |
|---|---|---|
| Pressed an action, or Retry | `[draft-action] {"draft":12,"action":"create","label":"Create tickets","rev":7,"items":5}` then one sentence | An owner prompt (starts a turn), as today (`src/net/works/drafts.ts:165`) |
| Edited | `[draft-edit] {"draft":12,"rev":8,"edits":3}` then the changed keys | A message, no turn forced; edits within 3 s go out as one line; none while `acting` |
| Discarded | `[draft-closed] {"draft":12,"by":"owner"}` | A message |
| Reopened | `[draft-reopened] {"draft":12,"rev":9}` | A message |

The header is always one JSON object on the first line. `get` is the source of truth; a line only says "look again".
If the agent's turn ends while a work is `acting` and no `result` came within 60 s, the service moves it to `failed`
with the reason "no result reported". The owner sees Failed and Retry instead of a spinner that never ends.

## 9. Migration

Before and after, so nothing standing is lost:

| Today | After |
|---|---|
| `draft` block in the chat with Send and Edit | Removed from the guide (`src/core/chatKinds.ts:32`). Agents open a `text` work. The parser still reads the block. |
| `tickets` block in draft state with Create and Edit | Buttons removed. Agents open a `tickets` work. A `tickets` block with created tickets stays a read-only chat block. |
| `review` block | Unchanged in this build. Open question Q2. |
| `choices`, `table`, `checklist`, `result`, every marker | Unchanged |
| `:ref` chip | The same marker. A ref of a work now shows kind icon, title and live status. |
| Header chip | Stays. Shows the status dot. An ended draft keeps its chip until the chat's next turn, then leaves. |
| Suggestion row, Status, Design and Code tabs, refer in chat, cite line, Works page | Unchanged |
| "Close draft" | Becomes "Discard draft" in the "…" menu and dismisses the panel |
| Fixed 560 px | Default 560, drag to resize |
| No close control when docked | A collapse button in Sidekick's top row |
| Questions in the agent's side panel | Questions inside Sidekick, first in the switcher |
| Four "Refer in chat" menus, one per view | One popover from the shell, for every view and kind |

Old chats:

- A stored `draft` or draft-state `tickets` block draws as a flat, read-only card: its title and text, the caption
  "Draft from before Sidekick", no buttons, and no "Sent" flip (the `answer` rule of `DraftCard.vue:25` goes).
- A stored `:ref` chip of an old draft shows the migrated status (section 4.3).
- Old stream clients that still listen for `work-draft` get nothing; the web is served by the same build, so there is no
  mixed state. The Mac app's use of that event was not checked: the build job greps it first.

Removed files after the build: `web/src/components/chat/DraftCard.vue` (replaced by the flat legacy card),
`web/src/components/works/DraftView.vue` (replaced by the shell and the kind renderers).

## 10. Acceptance criteria for the build

Each row is one check a verifier can run. Test files named here are written by the build job.

| # | Must hold | Check |
|---|---|---|
| A1 | `work_draft open` with `{kind:"draft", title, meta:{body}}` and no items answers 200 and a `text` work | `bun test src/net/works/kinds.test.ts -t "draft alias"` |
| A2 | `open` with kind `text` and no body answers 400 with `errors[0].path = "body"`, and no row is written | `bun test src/net/works/kinds.test.ts -t "refused"` |
| A3 | Every kind in `kinds.ts` refuses its empty payload and accepts its fixture | `bun test src/net/works/kinds.test.ts -t "every kind"` |
| A4 | Every row of the transition table passes; every pair not in it throws | `bun test src/net/works/status.test.ts` |
| A5 | `works.status` is written in one file only | `grep -rnE "SET[^;]*\bstatus *=" src/net --include=*.ts -l` prints only `src/net/works/status.ts` |
| A6 | A status move emits exactly one `work` event whose `head.status` is the new status | `bun test src/net/works/status.test.ts -t "one event"` |
| A7 | `acting` with no result 60 s after the turn ended becomes `failed` | `bun test src/net/works/status.test.ts -t "no result"` |
| A8 | Owner edits inside 3 s reach the agent as one `[draft-edit]` line | `bun test src/net/works/drafts.test.ts -t "one line"` |
| A9 | Every server kind has a web renderer and its fixture draws rows | `bun test web/src/components/works/kinds/registry.test.ts` |
| A10 | No kind renderer imports a chat component | `grep -rn -e "components/chat" -e ChatBlock -e chatBlocks -e chatTickets web/src/components/works/kinds` prints nothing |
| A11 | The chat no longer mounts a live draft card | `grep -rn "DraftCard" web/src` prints nothing |
| A12 | The page has one works store | `grep -rn -e "drafts\.byId" -e "works\.shown *=" -e "works\.open *=" web/src` prints nothing |
| A13 | Live: discard a draft; within 1 s the chat chip, the header chip and the panel header say the same status, and the panel is gone | `node scripts/verify/sidekick-status.mjs` prints `PASS status-sync` |
| A14 | Live: with the panel docked, the collapse button is visible and a click dismisses; Esc dismisses; the work's `rev` did not move | `node scripts/verify/sidekick-controls.mjs` prints `PASS dismiss` |
| A15 | Live: drag the edge to 700 px, reload; the panel is 700 px wide and shows the same work | `node scripts/verify/sidekick-controls.mjs` prints `PASS resize-kept` |
| A16 | Live: the edge has role `separator`; Right, Left, Home, End, Enter change the width as in 6.2 | `node scripts/verify/sidekick-controls.mjs` prints `PASS splitter-keys` |
| A17 | Live: switching between two works keeps the panel's box identical over 5 frames at 50 ms | `node scripts/verify/sidekick-controls.mjs` prints `PASS no-jump` |
| A18 | Live: an old chat with a stored `draft` block draws the flat card, no buttons | `node scripts/verify/sidekick-status.mjs` prints `PASS legacy-card` |
| A19 | Live: the address `work=999999` shows "This work is gone" and Dismiss | `node scripts/verify/sidekick-controls.mjs` prints `PASS gone` |
| A21 | A reply with a `draft` block makes exactly one `[draft-needed]` line for that agent | `bun test src/net/works/drafts.test.ts -t "draft-needed"` |
| A22 | A draft opened in a chat of one tracked work shows in that work's Drafts section with its status | `bun test src/net/works/status.test.ts -t "parent"` |
| A23 | The four refer menus are one: no view draws its own | `grep -rn "Refer in chat" web/src/components/works/views web/src/components/works/kinds` prints nothing |
| A24 | Live: the Questions toggle opens Sidekick at Questions; no second panel is in the page | `node scripts/verify/sidekick-controls.mjs` prints `PASS questions-inside` |
| A25 | Live: open and dismiss move only `margin` of the slot and `opacity`; `web/src/next/split/` is unchanged by the build | `git diff --stat main -- web/src/next/split` prints nothing |
| A20 | The house gates | `bun test`, `bun run web:check`, `bun run web:build`, `claude plugin validate plugin/claude`, `node ~/scripts/lib/ui-check/ui-check.mjs <url>` at 390 and 1920 |

## 11. Build jobs, in order

| Job | Outcome | Size | Needs |
|---|---|---|---|
| B1 server | `kinds.ts`, `status.ts`, the migration, `work_draft` v2 with errors, the widened `work` event, the 60 s rule, the edit coalescing, `parent`, the `[draft-needed]` line. A1 to A8, A21, A22. | M | the owner's OK on this document |
| B2 web shell | One works store, address-held panel state, collapse button, resize through `data-resize`, switcher menu with Questions, the one refer popover, banners, the three shell states. A12, A14 to A17, A19, A23 to A25. | M | B1 |
| B3 web kinds and chat | Four kind renderers, the live chip, the flat legacy card, the guide text and `DRAFT_RULE`. A9 to A11, A13, A18. | M | B1; beside B2 |
| B4 map | The "needs you" mark on an agent's card from `needsOwner`. | S | B2 |
| Verify | A verifier on another model runs A13 to A20 on the deployed page with its own 1920 shots. | S | B2, B3 |

B1 extends one mechanism (the works row and its event) and adds the property that decides (`kind`, `status`), as rule 7
of `CLAUDE.md` asks. No kind name and no product name goes into a branch.

## 12. Open questions for the owner

| # | Question | Proposal |
|---|---|---|
| Q1 | When an agent opens a new draft while you look at another work, may the panel switch? | No. The header chip shows a "new" dot; the panel opens by itself only when it is empty or shows a work of the same chat. |
| Q2 | Does the `review` block (a PR review that waits for your verdict) move into Sidekick too? | Yes, as a fifth kind in a second build, after this one is verified. It needs its own renderer and is the largest block. |
| Q3 | After you discard a draft, should the panel go at once? | Yes, with "Draft discarded · Undo" for 6 s. After the agent finishes an action the panel stays, since you are reading the result. |
| Q4 | May an agent start a tracked work by itself, without the "Track X as a work?" row? | Yes, when your own prompt names the key or asks for the work ("build ABC-123"). A key that is only mentioned keeps the row. It needs one more op, `work_draft track`, in build B1. |

## 13. The owner's earlier asks, and where each is covered

| # | Ask | Covered by |
|---|---|---|
| 1 | Sidekick is the work tracker; no separate page or document; stop asking agents for status | The purpose paragraph at the top; one status per work read by every surface (section 5); drafts listed under their tracked work (4.3, `parent`); `needsOwner` on the chip and the map |
| 2 | Refer any word, sentence, frame, design or item through a popover, into the composer as a chip | Inventory rows 41 and 48 (exists in four menus); section 7 rule 8 makes it one shell service for every kind |
| 3 | The questions panel sits inside the side panel, not in a panel of its own | Section 3, the Questions row; section 6.2 Switch. Today it is separate (row 49). |
| 4 | Windowless: attached to the right of the chat, slides in as if the chat grows | Section 6.3 keeps row 50; the dismiss control is a toolbar button, not a window's close box |
| 5 | The container animates open in step with the chat; do not redesign the split | Section 6.3 keeps row 51 and changes nothing in `web/src/next/split/` |
| 6 | Why did the agent not open a Sidekick item by itself | Section 8.1: the four rules, where the agent reads them, and the `[draft-needed]` line. Q4 for tracked works. |
| 7 | Drafts showed in the chat, not in Sidekick | D3, section 3, section 9; checks A11 and A18 |
| 8 | Any later owner message flipped a draft card to "Sent" | Section 9: the `answer` rule goes; status comes only from `setStatus` (section 5) |
| 9 | No dismiss, no resize, close did not close and the chip had no status, empty draft | Section 1.3 (causes); 6.2 (dismiss, resize, discard); 5 (chip status); 4.1 and 8.2 (refusal). Checks A1, A2, A13 to A16. |


## 14. The owner's answers (3 Dec, agentnet chat)

| # | Answer |
|---|---|
| Q1 | Stay on the work being read; the header chip shows a "new" dot. As proposed. |
| Q2 | The `review` block moves into Sidekick **in this build**, not later: a fifth kind with its own renderer, added to B1 (kind, schema) and B3 (renderer); the chat keeps only its chip. |
| Q3 | Discard closes the panel at once, with "Draft discarded · Undo" for 6 s. As proposed. |
| Q4 | An agent starts a tracked work by itself when the owner's prompt asks for the work ("build ABC-123"); a key only mentioned keeps the "Track it?" row. `work_draft track` is in B1. |

## 15. Addendum: a tracked work's Status (3 Dec, after the owner's report on work 42)

The owner, on work 42 ("Benchmark: does a fresh install's director use agentnet fully"): "status design is bad, everything
mixed up, the titles are indistinguisable than sections, and also the contents inside are not related to the sidekick work".
Sections 1 to 14 designed drafts in depth. This section designs what a tracked work's Status tab holds and where each line
comes from. It changes nothing in the draft kinds.

### 15.1 Root cause (read at `691f7d2e`)

| What the owner saw | Cause | Where |
|---|---|---|
| 19 decisions, most not about the benchmark (release 0.8.7, an X reply, tmux, timer replies) | A tracked work is joined to a whole chat, never to the messages or jobs that belong to it. `work_draft track` attaches the tracker's chat with no first message, so the first read takes every message since the server started; after that every new message of that chat goes to every work the chat holds. The prompt never names the work, so the model files any decision it sees. Decision 593 (15:42:01) is older than work 42 (15:48:24). | `src/net/works/drafts.ts:182`, `src/net/works/tick.ts:31`, `src/net/works/tick.ts:37`, `src/net/works/tick.ts:71`, `src/net/works/extract.ts:23` |
| Now "No step running", Next "Nothing planned" while bench-lead, bench-harness and bench-scorer work on it | Now and Next read only the open job of the chats in `work_chats`. Work 42 has one: root, which has no job with steps. Nothing links the bench agents' jobs to the work: no field on a job, a spawn or a brief names a work. | `src/net/works/routes.ts:104`, `src/net/routes.ts:266` |
| Every decision twice, sans then mono | The extractor sets the citation's label to the line's own text; the list draws the text, then the label. | `src/net/works/extract.ts:89`, `web/src/components/works/views/ListView.vue:62` |
| The "Decisions" heading looks like its items | The heading is 13 px/700 in ink, the items 13.5 px in ink; no section surface, no divider. | `web/src/components/works/views/ListView.vue:81` |

One cause above the first two: a work knows chats, not jobs. A director's chat holds many works, so "the chat" is the wrong
unit; "the job" is the unit agentnet already has for "this agent works on this thing".

Proof query: `sqlite3 ~/.local/share/agentnet/data/agentnet.db "select id, datetime(at/1000,'unixepoch','localtime'), substr(text,1,60) from work_items where work_id = 42 and kind = 'decision' order by at"`.

### 15.2 Research: how three trackers show one project's status

| Tracker | What ties an item to the project | Who and what now | Sections | Source |
|---|---|---|---|---|
| Linear project | Explicit: an issue is assigned to the project and to a milestone. Nothing is inferred. | The lead posts an update with health (On track, At risk, Off track); milestones show a percent, the next open one is marked. "Update missing" shows when an update is late. | Overview: properties (lead, members, dates), latest update, description, milestones; history in the Updates tab. | https://linear.app/docs/projects, https://linear.app/docs/initiative-and-project-updates, https://linear.app/docs/project-milestones |
| GitHub issue and Projects | Explicit: a sub-issue is created or linked from its parent; `#` references link issues. | Assignees in the sidebar; the parent shows sub-issue progress as done of total. | Description, sub-issues, then the timeline of comments and events. Project status update: On track or At risk, dates, a message. | https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/adding-sub-issues, https://docs.github.com/en/issues/planning-and-tracking-with-projects/understanding-fields/about-parent-issue-and-sub-issue-progress-fields, https://docs.github.com/en/issues/planning-and-tracking-with-projects/learning-about-projects/about-projects |
| Asana project status | The project's own tasks. | A status update embeds the tasks in progress and the overdue ones, live. | Status (On track, At risk, Off track, On hold, Complete), then sections; history by date. | https://asana.com/features/project-management/status-updates |

What we take: (1) all three tie work to a project by an explicit link, never by "it was said in the same room"; (2) "who is
on it now" comes from the linked tasks' assignees and their in-progress items, never from a free-text field; (3) the
header carries a status and a done-of-total figure; sections have their own headings, and history is apart from "now".
What we do not take: a health value the lead types (Linear, Asana). Our agents already report every step; a second
"health" field is one more thing to forget. Health is derived (15.5).

### 15.3 What ties a thing to a work

New table, same pattern as owner goals (`owner_links`, `src/net/ownerAsks.ts:272`):

```sql
CREATE TABLE work_jobs (work_id INTEGER NOT NULL, agent_id TEXT NOT NULL, agent TEXT NOT NULL, job_id INTEGER NOT NULL,
  how TEXT NOT NULL,            -- 'cited' | 'inherited' | 'tracker'
  at INTEGER NOT NULL, PRIMARY KEY (work_id, agent_id, job_id));
```

A job joins a work in `startJob` (`src/net/routes.ts:266`), by the first rule that matches:

1. **cited**: the spawn or `job_open` call has `work: <id>`, or the brief has a line `Work: W<id>` (same parser shape as
   `Goal: G<n>`, `src/net/ownerAsks.ts:260`). The id must be a `tracked` work that is not done.
2. **inherited**: the caller (the boss opening the job) has an open job joined to a work: the new job joins the same work.
   bench-lead's job cites W42; bench-harness and bench-scorer, opened by bench-lead, inherit it.
3. **tracker**: `work_draft track` joins the caller's own open job, if it has one.

A job never joins by words matching. Rejected: matching brief words to work titles like `goalFor`'s auto mode: a wrong join
is the bug we are fixing.

What belongs to a work, and nothing else:

| Thing | Belongs when |
|---|---|
| A job and its steps | the job is in `work_jobs` |
| An agent (the team) | it has a job in `work_jobs`; shown while that job is open, then under "Was on it" |
| A decision | (a) a decision note on a step or report of a joined job (`decisions` of `step_done` and `report`, stored as trail notes with `agent_id`, `job_id`: `src/net/trails.ts:53`); or (b) a line the extractor finds in a message that is in the work's span (below) |
| A question | an open question item from the span; or an `ask_owner_check` an agent of a joined job sent |
| A draft | `works.parent` is the work (exists, 4.3) |
| A message (the span) | in the tracker's chat: from the `work_draft track` call onward, and only lines the extractor keeps as about this work; in a joined agent's chat: from its job's open to its close |

Extraction changes (`src/net/works/extract.ts`, `src/net/works/tick.ts`):

- `trackWork` stores the chat's current last item as `first_item` (no more null). `tick.ts:37` never falls back to
  "everything since boot" for a tracked work: no `first_item` means nothing is read before the attach time.
- `buildSystem` gets the work's title and the goals of its joined jobs, and one more rule: "Only list lines about this
  work. A message about another task gives no line." For the tracker's chat each line must also quote words of its
  message (the quote check exists, `extract.ts:88`); a line without a matching quote is dropped there.
- A joined agent's chat is read only inside its job's span; after the job closes its cursor stops.
- `ref.label` is the speaker and time (`root · 16:22`), never the line's text.

### 15.4 What the Status tab holds, top to bottom

| Part | Holds | Source | Empty state |
|---|---|---|---|
| Header | Title; status chip (Open, Paused, Done); "tracked by root · 15:48"; figure "4 of 11 steps done" over the open joined jobs; derived health dot | `works`, `work_jobs` + jobs | n/a: the header is always there |
| Now | One line per agent with an active step: agent chip, step text, `job.step`, time since it started | active steps of open joined jobs | "No agent is on this work yet. Name it in a brief with `Work: W42`, or spawn with `work: 42`." |
| Next | The first pending step of each joined open job, one per agent, at most 3, "+2 more" | same | "Nothing planned after the current steps." |
| Team | Agent chips with live state (working, idle, waiting), model, boss line (lead → members) | `work_jobs` + live status | folded into the Now empty state |
| Needs you | Open questions and owner checks, newest first, each with an Answer button that opens the chat at it | question items, `ask_owner_check` of joined agents | section hidden when empty (the header chip already says 0) |
| Decisions | Each decision once: the text, then a source chip (`bench-lead · 1.2` for a step note, `root · 16:22` for a message); newest first; at most 8, "Show all" | 15.3 | "No decisions yet." |
| Drafts | Existing (4.3) | `works.parent` | hidden when empty |
| Done | Steps closed with proof, newest first, 5 shown, each with its proof chip (commit, shot, check) | joined jobs' done steps | "No step done yet." |

Hierarchy, so headings never read as items:

- Work header: title 18/600, status chip, figure; a 1 px divider under it.
- Section: its own surface (`--panel-2`, 1 px `--line`, radius 12, padding 12), heading row 12/600 uppercase-free
  label in `--muted` with the count as a chip at the right; items 13.5/400 in ink. Inner radius = 12 − 1 − 12 → at least
  6, rows use 8 (concentric rule, half the outer at minimum).
- 16 px between sections, 2 px between rows.
- Now and Next share one surface (as today) but each line leads with the agent chip, so a running team reads as rows of people.

Health (derived, no typing): green "On track" when every open joined job had a step event in the last 30 min; amber
"Quiet" when one had none for 30 min; red "Stuck" when a joined agent is waiting on the owner or blocked. Text label
beside the dot, never colour alone.

### 15.5 Server answer

`GET /v1/panel/works/{id}/items` (`src/net/works/routes.ts:96`) answers, in place of `now` and `next`:

```ts
interface WorkStatus {
  header: { tracker: string | null; trackedAt: number; stepsDone: number; stepsTotal: number; health: "on-track" | "quiet" | "stuck" | null };
  now: StepLine[];               // one per agent with an active step (StepLine gains `since`)
  next: StepLine[];              // first pending step per open joined job
  team: { agent: string; state: string; model: string | null; boss: string | null; open: boolean }[];
  done: (StepLine & { proof: { kind: string; value: string } | null; at: number })[];
}
```

`now` and `next` stay as fields for one release (the first entry of each) so an older page still draws.

### 15.6 Acceptance

| # | Must hold | Check |
|---|---|---|
| T1 | `Work: W42` in a brief joins the job (`how = cited`); a job opened by that agent joins as `inherited` | `bun test src/net/works/workJobs.test.ts -t "cited and inherited"` |
| T2 | `work_draft track` stores the chat's last item as `first_item`; messages before it are never extracted | `bun test src/net/works/tick.test.ts -t "no backfill on track"` |
| T3 | The extract prompt names the work's title and the "only this work" rule | `bun test src/net/works/extract.test.ts -t "work scoped prompt"` |
| T4 | A stored item's `ref.label` never equals its text | `bun test src/net/works/extract.test.ts -t "label is speaker"` |
| T5 | Now lists one line per joined agent with an active step; root without a job adds none | `bun test src/net/works/routes.test.ts -t "now from joined jobs"` |
| T6 | Decision notes of joined jobs appear under Decisions with their step chip | `bun test src/net/works/routes.test.ts -t "decision notes"` |
| T7 | The list draws each item's text once | `bun test web/src/components/works/views/ListView.test.ts -t "text once"` |
| T8 | Live, work 42: Now shows bench-lead, bench-harness or bench-scorer; no decision older than 15:48:24; no decision about release 0.8.7, X or tmux | `curl -s localhost:3096/v1/panel/works/42/items \| jq '.now[].agent, ([.items[] \| select(.kind=="decision" and .at < 1796309304121)] \| length)'` prints bench agents and `0` |
| T9 | Live 1920x1080 shot of the Status tab on work 42; section headings differ from items; no body scroll | `node ~/scripts/lib/ui-check/ui-check.mjs <url>` PASS + shot |
| T10 | Every tracked work purged and re-read; no item older than its work | 15.7 check: `bun test src/net/works/schema.test.ts -t "purge and re-read tracked works"` and the sqlite count |

### 15.7 Migration: purge and re-read every tracked work (owner decision 15.9 row 2)

Every `extract` item of a tracked work was read with the unscoped prompt, so all of them go, not only those older than
the work. Measured on the live DB before the fix (`~/.local/share/agentnet/data/agentnet.db`, 3 Dec 16:52):

| Work | Status | Items (all `by = 'extract'`) | Older than the work |
|---|---|---|---|
| W2 VRFY-1 | done | 392 | 0 |
| W42 Benchmark | open | 56 | 10 |

One migration in `src/net/works/schema.ts` (`migrations`), run once, in one transaction:
1. Log `work_id, count` per tracked work, then `DELETE FROM work_items WHERE by = 'extract' AND work_id IN (SELECT id FROM
   works WHERE kind = 'tracked')`. Drafts' items are not touched.
2. For each `work_chats` row of a tracked work with `first_item IS NULL`, set `first_item` to the chat's first item at or
   after the work's `created_at` (W42's root#5 row). Rows that have one keep it (W2).
3. Reset the read position of those chats for these works to `first_item` (`work_cursors` key `extract:<work_id>`), so
   the next tick re-reads them with the scoped prompt (15.3). An ended work (status done or closed) is read once from
   `first_item` to `last_item`, then never again.
4. Join the bench jobs to W42: one root call `POST /agentnet/works/42/jobs {agent}` per bench agent (a cited join for a
   job that is already open; the same call a later "Add agent" button uses).

Check (T10): the migration test and a live count before and after.
- `bun test src/net/works/schema.test.ts -t "purge and re-read tracked works"`: a fixture with a tracked and a draft work;
  after the migration the tracked work has 0 `extract` items and a cursor at `first_item`, the draft keeps its items.
- Live, before the deploy and 2 minutes after it:
  `sqlite3 -readonly ~/.local/share/agentnet/data/agentnet.db "select w.id, count(i.id), sum(i.at < w.created_at) from works w left join work_items i on i.work_id = w.id where w.kind = 'tracked' group by w.id"`
  Before: `2|392|0` and `42|56|10`. After: the third column is `0` for every work, W42's count is the re-read count
  (logged), and T8 holds.

### 15.8 Rejected

- Keep chats as the join and only sharpen the prompt: the director's chat still holds every work; a prompt cannot see
  that bench-scorer works on W42.
- A lead-typed health field (Linear, Asana): one more thing agents forget; we have step events.
- Teams as the join (`team_members`): a team outlives a work and a work can span two teams; a job is exact.

### 15.9 Owner decisions

| # | Question | Decision (3 Dec) |
|---|---|---|
| 1 | Which of the owner's messages in the tracker's chat can give a work a decision? | Only messages sent at or after the track moment (`work_chats.first_item`), and only lines the extraction model ties to this work (prompt in 15.3 names the title and job goals and says "Only list lines about this work"). Messages carrying the work's chip are not required. Checks: T2, T3 and T8 in 15.6. |
| 2 | Purge items read wrongly, and re-read? | Yes: every tracked work whose items predate the fix, W42 included, is purged and re-read with the scoped prompt (15.7). Check: T10. |
| 3 | An "Add agent" button in the panel to join a running agent by hand? | Later. Briefs (`Work: W<id>`) and spawns (`work: <id>`) are enough now. The route `POST /agentnet/works/:id/jobs` exists for root and the migration (15.7 step 4); no button in this build. |

### 15.10 Navigation: one Sidekick button, a home, back and switch (owner ask, 3 Dec)

Owner ask: replace the row of work capsules in the chat header with one Sidekick button. A tap opens a Sidekick home for that
chat with its works as cards; a card opens the work; inside a work, a back button returns to the home and the title opens a
dropdown to switch. Frames: design artifact page 10, row "Sidekick navigation" (nav 01 home, nav 02 empty, nav 03 work with
the switcher open).

**What exists today and where it goes**

| Today | File | After |
|---|---|---|
| One `WorkChip` capsule per live work or open draft (title, dot, open count, new dot) | `web/src/next/chat/ChatHeader.vue:38`, `web/src/components/works/WorkChip.vue` | One round Sidekick button. Badge: count of `headerChips(agent, turnStart(agent))`. A new dot when any of them is in `works.fresh`. Each work becomes a home card. |
| `QuestionsToggle` ("? Questions n") | `web/src/next/chat/ChatHeader.vue:40` | A Questions card on the home, shown when the chat has open questions; the count is on the card. |
| Identity pill, model chip, `SessionMenu`, detach, close | `ChatHeader.vue:30-45` | Unchanged. |
| Title switch menu (Questions, live works, last 5 ended, All works) | `web/src/components/works/WorkPanel.vue:82` `switchItems` | Kept as the title dropdown, with "Sidekick home" as its first item. |
| More menu, close, facts, tabs, view switch, footer, resize edge | `WorkPanel.vue` | Unchanged, except a Back button before the title. |
| "Track it?" suggestion row | `web/src/components/works/SuggestRow.vue` (in the feed) | Unchanged. |

**Address.** `work=home` is a third panel value next to `work=<id>` and `work=questions` (`web/src/works/panel.ts:11`): add
`export const HOME = "home"` and `toggleHome()`: dismiss when the panel is open at any value, else `openWork(HOME)` (pushes
one history step, so browser Back dismisses as today). A card calls `openWork(id)` / `openWork(QUESTIONS)`, which replaces
the step. The in-panel Back button calls `openWork(HOME)`. `toggleWork` and `toggleQuestionsPanel` go when nothing calls them.

**Home view.** New `web/src/components/works/views/HomeView.vue`, rendered by `WorkPanel.vue` when `shownKey === HOME`. Data
from the store only (`ofChat(agent)`, `ended`, the questions count already read by `QuestionsToggle`); no new route.
- Bento grid, 2 columns. A tracked work is a wide card: key and kind, health, title, the steps bar, the first Now line with
  "+n more", agent globes, "n needs you", "n decisions". A draft is a half card: kind, status, title, one line.
  The Questions card is a half card.
- "Earlier": the last 5 ended works of the chat as rows (status and date), then "All works".
- Empty (no work, no draft, no question): onboarding card with 3 numbered lines (track a work, `Work: W<id>` in a brief,
  drafts wait for your OK) and two dashed placeholders.

**Acceptance (each runs as written)**

| # | Check | Command |
|---|---|---|
| N1 | Header has one Sidekick button, no `.wc` capsule, no Questions toggle; badge = live works + drafts | `bun test web/src/next/chat/SidekickButton.test.ts -t "one button"` |
| N2 | `toggleHome` opens `work=home` from closed and dismisses from any open value | `bun test web/src/works/panel.test.ts -t "home address"` |
| N3 | Home renders a wide card per tracked work, half cards per draft, a Questions card only when questions > 0, at most 5 Earlier rows | `bun test web/src/components/works/views/HomeView.test.ts -t "bento"` |
| N4 | A chat with nothing renders the onboarding card and no Earlier list | `bun test web/src/components/works/views/HomeView.test.ts -t "onboarding"` |
| N5 | In a work, Back is shown and sets `work=home`; the switch menu's first item is "Sidekick home" | `bun test web/src/components/works/WorkPanel.test.ts -t "back and switch"` |
| N6 | No body scroll, no cut text at 390 and 1920 | `node ~/scripts/lib/ui-check/ui-check.mjs "http://localhost:3096/#/agents?chat=root&work=home" "http://localhost:3096/#/agents?chat=root&work=42"` |

Rejected: a tab strip of works in the panel (the owner asked for a home and a dropdown); keeping the capsules beside the
button (the ask is to stop stacking them); a separate Sidekick page (standing ask: no separate page).

### 15.11 Restyle: the page 10 look, windowless (owner ask, 3 Dec)

The live panel takes the frames' type scale, surfaces and chips while staying flush to the chat. Gaps, live against
frame "Tracked work 02" and "Sidekick nav 01":

| # | Live | Where | Frame |
|---|---|---|---|
| G1 | Now/Next is one bordered box with mono "NOW"/"NEXT" keys and one line each | `web/src/components/works/views/ListView.vue:47-49`, `:74-79` | Now is a section: heading "Now" with a count chip, one row per agent led by the agent chip (globe, name, state dot), step and age at the right; "Next" sub-list under it |
| G2 | Section heading 13 px, bold, no rule, plain count | `ListView.vue:81-82` `.lv-h`, `.lv-n` | Heading 14/650 with a rule under it and a count chip (22x20, radius 6, track fill; amber for Needs you) |
| G3 | Sections are bare lists on the panel | `ListView.vue:80` `.lv-sec` | Each section is a surface: radius 8, 4 % ink fill, hairline border, 6 px padding |
| G4 | Each line twice: sans text, then the same text in mono | `ListView.vue:62-63` (label is the text, cause in 15.1) | Text once; source as a right-hand chip (`bench-lead · 1.2`, `you · 16:27`), radius 6, mono 11.5 |
| G5 | Rows 44 px tall, radius 10 | `ListView.vue:86` `.lv-line` | Rows 7/8 px padding, line 20 px, radius 6 (concentric inside the radius 8 surface) |
| G6 | Header: title 15 px one line cut, status pill, mono facts line repeating the title | `WorkPanel.vue:285`, `:288`, `:297` | Title 16/650 wraps to 2 lines; meta row: status pill, health dot, "Tracked by root · 15:48", agent count; steps bar with "4 of 11 steps done" |
| G7 | Tabs 13 px, padding 0 10px, full-width rule | `WorkPanel.vue:299-301` | Tabs 13.5 px, 20 px gap, text-width underline, inset 16 px |
| G8 | Footer: tokens and reads in mono | `WorkPanel.vue` footer | Footer says what it reads: "Reads the jobs of 3 agents and your messages since 15:48" |
| G9 | Header capsules and "? Questions" | `ChatHeader.vue:38-40` | One round button with badge (15.10) |

Not taken from the frames: their outer radius and gap (the frames on page 10 before row "Tracked work" were drawn as a
floating window; the live panel stays windowless).
Check: N6's ui-check, plus a 1920 shot of `#/agents?chat=root&work=42` next to the frame, read by the verifier.

### 15.12 Tool logos and fixed home sections (owner ask, 3 Dec)

**Logos.** Wherever a work or draft is drawn (home card, switcher row, the work's own header), it shows the logo of the tool
it goes to. There is one lookup, `toolOf(work)`, in `web/src/works/tool.ts`. It returns a provider id or null, read in this order:
1. `content.meta.tool`: a new optional field on the tickets, text and review kinds (`src/net/works/kinds.ts:46-66`). It
   holds a provider id from `plugin/shared/providers.ts`, for example `jira`, `x`, `github` or `linear`. `work_draft` lists
   the ids in the field's description and refuses an id it does not know.
2. A review's `meta.pr`, or any `meta` address, read with `parseLink(href).provider` (`plugin/shared/providers.ts:306`).
3. For a tracked work, the provider of its first anchor (`work_anchors.source`).
4. Otherwise null: the kind's own icon (`KINDS[].icon`) is drawn.

The mark is drawn by `web/src/next/chat/Logos/Logo.vue` (the brand colour comes from `brandOf`). That file and the
`logoKey` lookup are being fixed for claude-* names by another job; reuse them, do not copy them. X has no provider and no
file today. Add a provider `{ id: "x", label: "X", hosts: ["x.com", "twitter.com"] }` and add
`web/src/next/chat/Logos/connector-x.svg` (Simple Icons, CC0; add the credit line to `CREDITS.md`).

**Sections.** The home is not one mixed grid. It has fixed sections in a fixed order, each with its own surface (radius 12,
3 % ink fill, hairline border), a 14/650 heading with a count chip, and items at radius 8 inside it:
1. Tracked works: wide cards, at most 3.
2. Drafts: half cards, 2 per row, at most 4.
3. Questions: rows, at most 3.
4. Your asks: director's chat only (15.13), at most 5.
5. Earlier: rows, at most 5.

A section over its cap shows "Show all". On Earlier that link is "All works". "Show all" opens the switcher filtered to
that section. An empty section is not drawn. The title switcher groups its rows the same way and in the same order.
Frames: page 10, row "Sidekick navigation" (nav 01 home, nav 03 a Jira draft with the switcher open).

| # | Check | Command |
|---|---|---|
| L1 | `toolOf` reads meta.tool, then a meta address, then an anchor, else null | `bun test web/src/works/tool.test.ts -t "tool of a work"` |
| L2 | `work_draft` refuses an unknown `meta.tool` and lists the known ids | `bun test src/net/works/kinds.test.ts -t "meta tool"` |
| L3 | Home sections render in order, with caps and "Show all"; an empty section is not drawn | `bun test web/src/components/works/views/HomeView.test.ts -t "sections"` |
| L4 | A Jira draft shows the Jira mark on its card, its switcher row and its header | `bun test web/src/components/works/WorkPanel.test.ts -t "tool logo"` |

### 15.13 Retire the Asks page (owner ask, 3 Dec)

The Asks page (`web/src/pages/Asks.vue`, `web/src/next/pagekit/asks.ts`) goes. Each part moves:

| Part today | Where | After |
|---|---|---|
| 1. Agent questions (checks) waiting on the owner | `asks.ts` rows from `check` | The Questions section of each chat's Sidekick home (15.12). |
| 2. Agent reports root has not answered | `asks.ts` rows from `msg` | The director's chat, where they already arrive. No page. |
| 3. Pairing requests; `#/pair?code=X` lands on Asks | `Asks.vue:36-37`, `:133-137` | A pairing sheet (`web/src/next/pagekit/Sheet.vue`) opens over the current page for `?pair=<code>`, from the shell, on any page. It uses the same `decidePair` (`web/src/pairs.ts`). Settings > Devices lists pending requests next to the paired devices (`Settings.vue:77-96`). Frame: page 07 "Pairing code sheet". |
| 4. Owner-goals ledger (stuck, in work, not started, dropped, done) | `GET /agentnet-panel/goals` (`src/net/asksPanel.ts:15`) | The "Your asks" section of the director's chat home only. Goals come from telegram (408 rows) and voice (18 rows), never from a chat, so no other chat has them. That count is from `sqlite3 -readonly ~/.local/share/agentnet/data/agentnet.db "SELECT source, COUNT(*) FROM owner_goals GROUP BY source"`. Open, doing and stuck goals are listed; done goals go under Earlier. The server's nudges to root do not change. |
| 5. Nav badge count | `web/src/next/shell/nav.ts:27` (`Figures.asks`) | The director's Sidekick button badge adds open questions. The nav entry is removed. |
| Aliases `#/waiting`, `#/pair` | `web/src/router.ts:27` | `#/asks` and `#/waiting` redirect to `#/agents?chat=<director>&work=home`. `#/pair?code=X` redirects to the current page with `pair=X`. |

Remove `"asks"` from `PAGES` (`web/src/router.ts:3`), from the nav group (`nav.ts:6`) and from the labels and icons
(`nav.ts:12`, `:17`). The director is the row with `director` set (CLAUDE.md rule 1), never the name "root".

| # | Check | Command |
|---|---|---|
| A1 | `#/asks` and `#/waiting` resolve to the director's chat with `work=home`; `#/pair?code=AB12` keeps the page and adds `pair=AB12` | `bun test web/src/router.test.ts -t "asks retired"` |
| A2 | No nav entry and no page "asks" | `bun test web/src/next/shell/layout.test.ts -t "no asks page"` |
| A3 | The pairing sheet opens on any page for `pair=<code>` and Approve calls `decidePair` | `bun test web/src/next/pagekit/PairSheet.test.ts -t "pair sheet"` |
| A4 | Your asks is drawn on the director's home and on no other chat's home | `bun test web/src/components/works/views/HomeView.test.ts -t "your asks"` |
| A5 | Pairing still works end to end on a scratch service | `curl -s -X POST localhost:<scratch>/v1/pair/start` and then open `#/pair?code=<user_code>`, approve, and check that `GET v1/panel/devices` lists the device |

Before and after, as a feature list: questions (page, then the Sidekick home); reports (page, then the director's chat);
pairing (page, then a sheet on any page and Settings > Devices); goals ledger (page, then the director's Sidekick "Your
asks"); badge (nav, then the Sidekick button); `#/asks`, `#/waiting` and `#/pair` (page, then redirects). Nothing is dropped.
