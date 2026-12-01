# C: chat

Goal: one chat component that draws an agent's chat like the Mac app (header, feed, tool runs, composer, shelf, tabs,
focus view, rich blocks) and works in three places: the main window, beside a page (D) and in its own window (D).

Mac source: `agentnet-mac/Sources/Chat/` (ChatScreen.swift, Header/, Feed/, Composer/, Shelf/, Blocks/, Markdown/,
Support/FocusView.swift). Rows and measures: `docs/desktop-parity.md` section 1 "Chat" (every row has the Swift lines and
the shot). Boards: `agentnet-mac/docs/shots/design-v2/02-chat-sheet.png`, `03-tool-calls-sheet.png`, `04-shelf-sheet.png`.

## Reuse first

When this part was written, the old web chat (removed in part I) already did most of the behaviour: `web/src/components/AgentnetChat.vue`, `AgentnetChatBody.vue`,
`ChatWork.vue`, `ChatBlock.vue`, `ChatSandbox.vue`, `components/chat/*` and the pure modules `web/src/chatFeed.ts`,
`chatBlocks.ts`, `chatMarkers.ts`, `chatPrefs.ts`, `md.ts`, `plan.ts`. Import the pure modules as they are. Build new
Vue views in `web/src/next/chat/` that use them; do not edit the old files (H removes them). Where an old component
already matches the Mac (rich blocks, sandbox, ref chips, focus view), wrap it rather than copy it, and list each
wrapped one in the report.

## Files (owned by C)

| File | What |
|---|---|
| `web/src/next/chat/Chat.vue` | the chat. Props `{ agent: string; place: "main" \| "pane" \| "window" }`; emits `close`, `detach` (D wires both). Holds header, feed, shelf, composer |
| `chat/ChatHeader.vue` | h60; glass capsules h36 gap 8 (pane: h32, ChatHeader.swift:21-64); filter All / Messages / Terminal (ViewSwitcher.swift:5-23) with `ui/Seg` look on glass |
| `chat/ChatTabs.vue` + `tabs.ts` | tabs in the main window (MainChats.swift, ChatTabsHeader.swift:45-176): tab h28, dot 7, context bar 28 x 3, "+" adds, per-tab close and detach, 3 kept alive, ask count; names shrink with a fade before the strip scrolls, and a header under 760 puts the dot on the mark and the bar under the name; state in `tabs.ts` (pure, tested), kept in `shell` only through `shell.chat` |
| `chat/Feed.vue`, `chat/FeedRow.vue` | lane 780 centred, row gap 18, time gutter 46, text `--an-font-chat`; owner bubble max 680 r14 (one corner 4), fold 12 lines + 44 fade, open on `--an-ease-row` .28 s; edge fades; history paging; "Latest / N new" pill h24 + ⌘↓ |
| `chat/ToolRun.vue`, `chat/ToolRow.vue` | folded capsule h36, open head 38 glass, rows min 36 r12, 12.5 text, output max 220; copy of tool input and output |
| `chat/Composer.vue` | r22, pad 10/16/10/10, card + white 6 % top sheen, 0.75 border ink 12 %, shadow black 30 % r14 y6; text max 200; buttons 30; red stop circle; send as You / Message, Queue / Interrupt, ⌘Return send now (ComposerView.swift:113-161); images paste / drop / pick, thumbs 64; drafts and history from `chatPrefs.ts` |
| `chat/Shelf.vue` + `shelf.ts` | pins over the composer (ShelfView.swift:24-170): asks with answer buttons (`answerCheck` in `net.ts`), progress, running; stacked sheets top r18, inset 5 per depth, tuck 20, darken 14 % per depth; spring .45 s |
| `chat/WorkingLine.vue` | the net mark loop 3.2 s (NetMark.swift:42,73) |
| `chat/Logos/` | the connector marks (`agentnet-mac/Sources/Chat/Logos/*.svg` with CREDITS.md; copy both) on tool rows, 18-26 |

## Data

Messages, turns and tool events: the same routes and topics the old chat uses (`AgentnetChat.vue`: `watchTopic`,
`api(...)` calls). Asks: `net.checks`, `answerCheck`. Plan and progress: `net.agents[id].jobs`. Read the old component
first and list the routes in the report.

## Acceptance

1. `bun test web/src/next/chat` passes: `tabs.ts` (add, close, keep 3 alive, detach), `shelf.ts` (order, depth), plus
   any pure helper added.
2. Test server with a real-data copy: `/#/next/agents`, open root's chat in the main window (`shell.chat = {agent:"root", beside:false}`):
   1440 x 900 dark shot beside `design-v2/02-chat-sheet.png`; lane width 780 (measure), bubble max 680, composer r22.
3. Tool run folded and open: shot beside `design-v2/03-tool-calls-sheet.png`.
4. Shelf with one pending ask (create one with the agentnet CLI or the `ask_owner_check` route on the test server):
   shot beside `design-v2/04-shelf-sheet.png`; answering it removes the pin and the check is answered (`curl` the
   checks route).
5. Send a message to an agent on the test server: it appears as an owner bubble; with Queue on, ⌘Return sends now.
6. `place="window"` at 660 x 800 and 520 x 420: nothing cut, no body scroll; `place="pane"` at 440 wide: header
   capsules h32.
7. Light and dark for 2, 3, 4; Reduce Motion: fold and shelf change with no travel (frame strip).
