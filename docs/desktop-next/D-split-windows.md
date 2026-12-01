# D: split and chat windows

Goal: a chat opens beside the Agents page with a draggable divider, or in its own window (a browser tab or window; in
Electron a 660 x 800 window that remembers its place per agent), and the floating chat of the old app is not needed.

Mac source: `agentnet-mac/Sources/Chat/Header/ChatSplit.swift` (SplitLayout: pane 640, 440-1200, page min 360,
divider 1, `minWidth` 801, paneLead, slide .45 s `(.2,.8,.2,1)`, Reduce Motion fade .2 s), `Shell/AccountScreen.swift:19-92`
(split modes page / both / pane, inspector closes when the pane opens, details panel widens the pane by 336),
`Shell/AccountScreen.swift:170-253` (chat window: 660 x 800, min 520 x 420, autosave name `agentnet.chat.<agent>`,
cascade off the last one), `Shell/ChatWindowSets.swift:13-74` (windows restored on launch).
Shot: `agentnet-mac/docs/shots/split-polish/divider-sheet.png`, `canvas-build/chat/window-dark.png`.

## Decided (do not reopen)

A chat window is `window.open` on `#/next/chat/<agent>` with the window name `chatWindowName(agent)`
(`web/src/next/chat/windows.ts`), so a second open of the same agent focuses the same window. No function is exposed
to the page for this.

## Files (owned by D)

| File | What |
|---|---|
| `web/src/next/split/split.ts` (new) + test | modes: `page` (no chat), `both` (beside), `pane` (chat covers the page: content < 801). Uses `shell/layout.ts` `splitWidth`, `canSplit`. Double-click resets to 640 |
| `web/src/next/split/Divider.vue` (new) | 1 px line ink 8 %, 9 px hit area, `col-resize`, pointer capture, keyboard: focusable, left/right moves 16 px, Home resets; writes `shell.splitWidth` |
| `web/src/next/shell/Shell.vue` (pane part only) | the pane slides in and out on `--an-ease-slide` / `--an-dur-slide` with `transform: translateX`, the page box follows in the same frame (FLIP or a view transition like `fold.ts`); Reduce Motion: .2 s opacity. Keep the page built under a covering chat (opacity 0, `inert`), so Back is instant (AccountScreen.swift:43-58) |
| `web/src/next/chat/ChatPane.vue` | swaps the stand-in for C's `Chat.vue` (`place="pane"` beside, `place="window"` in the window route); `close` clears `shell.chat`, `detach` calls `openChatWindow` and clears `shell.chat` |
| `web/src/next/chat/windows.ts` | unchanged API; may add `focusChatWindow` |
| `web/src/next/NextApp.vue` (D block only) | the chat slot wiring; the window route gets `document.title = agent` |
| `desktop/src/chat-windows.js` (new) + `desktop/test/chat-windows.test.js` | for a same-origin URL whose hash starts `#/next/chat/`: options `{width:660,height:800,minWidth:520,minHeight:420,titleBarStyle:"hiddenInset"}`, saved bounds per agent in `<userData>/chat-windows.json` (reuse `onScreen` from `window-state.js`), cascade 22 px off the last open chat window, list of open chat windows saved on quit and reopened on launch |
| `desktop/src/main.js` | only the call: in `setWindowOpenHandler`, `return chatWindows.options(url) ?? <current return>`; and `chatWindows.track(win)` on `did-create-window` |
| `desktop/src/preload.js` | none, unless the hidden title bar needs a drag region class: then add it for `#/next/chat/` only |

## Data

`shell.chat`, `shell.splitWidth`, `shell.inspector` (`web/src/next/shell/state.ts`). No server route.

## Acceptance

1. `bun test web/src/next/split desktop/` passes: split modes at content 800 / 801 / 1600, clamp, reset;
   chat-windows options only for the chat route, bounds restore off-screen falls back to centred, cascade offset.
2. Test server, 1920 x 1080: right-click an agent row, "Open Chat Beside": pane 640 wide (measure), divider at
   x = window - 20 - 640 - 1 ± 1, the page keeps >= 360; shot beside `split-polish/divider-sheet.png`.
3. Drag the divider to the far right and left: the width stops at 440 and at min(1200, content - 360). Reload: the width
   is kept. Double-click: 640.
4. 10 frames at 50 ms while the pane opens: the pane moves by transform only (its width is the same in every frame);
   with Reduce Motion no frame shows travel.
5. 1000 x 640: "Open Chat Beside" covers the page (mode `pane`), Back (⌘[ or the header button) shows the page at once.
6. Browser: "Open in New Window" twice for the same agent opens one window (Playwright `context.pages().length`).
7. Electron on the test server (`docs/desktop.md` test run): the chat window opens 660 x 800, resizes no smaller than
   520 x 420, comes back at its last place after quit and launch; shot of the window beside
   `canvas-build/chat/window-dark.png`.
