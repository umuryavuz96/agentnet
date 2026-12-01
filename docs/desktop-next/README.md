# New screens for web and Electron: specs

One renderer in `web/` serves the browser and the Electron window. The new screens follow the native Mac app's design
and live in `web/src/next/` beside the old ones. The old screens are the default: `#/<page>` and `#/old/<page>` open
them, in a browser, on a phone, in embed mode and in the Electron window. The new screens are under `#/next/<page>`.
Their chat is the one chat of both: the old screens mount it beside the Agents page ([the switch back](I-old-default.md); H below records the earlier switch).
Background, the full feature table and the Swift line references: `docs/desktop-parity.md`.

| Part | Spec | Builds | Needs |
|---|---|---|---|
| A | [A-foundation.md](A-foundation.md) | tokens, app frame, shared parts (done) | - |
| B | [B-shell.md](B-shell.md) | sidebar polish, fold motion, account header, command palette, connection states, theme, keys | A |
| C | [C-chat.md](C-chat.md) | the chat: header, feed, tool runs, composer, shelf, tabs, focus view, rich blocks | A |
| D | [D-split-windows.md](D-split-windows.md) | chat beside a page, divider, chat windows, restore | A, C's `Chat.vue` props |
| E | [E-agents.md](E-agents.md) | Agents page (map, cards), agent and team inspectors | A, B |
| F | [F-pages.md](F-pages.md) | the 11 other pages and Settings, table polish | A |
| G | [G-mac-integration.md](G-mac-integration.md) | menus, notifications, Dock badge, quit question, This Mac settings | B |
| H | [H-switch-over.md](H-switch-over.md) | new screens become the default, old pages removed | all |
| I | [I-old-default.md](I-old-default.md) | the old screens are the default again, with the new chat | H |

## Who owns which files (so builders can run at the same time)

A builder edits only the files its part owns. Everything else is read only. A change to a file another part owns is a
message to that builder (or to the architect), not an edit.

| Path | Owner |
|---|---|
| `web/src/next/tokens.css`, `web/src/next/ui/*` (existing files) | A (architect). New files in `ui/` may be added by any part; changes to an existing `ui/` file go through the architect, except `ui/Table.vue` and `ui/table.ts`, which F owns after A |
| `web/src/next/router.ts`, `main.ts`, `web/src/main.ts`, `web/src/oldMain.ts` | A; H at the switch over |
| `web/src/next/shell/*`, `web/src/next/palette/*`, `web/src/next/states/*` | B |
| `web/src/next/NextApp.vue` | shared: each part edits only its own block, marked `<!-- B -->`, `<!-- D -->`, `<!-- E -->` or `// B:` style comments. Keep each edit small |
| `web/src/next/chat/*` except `ChatPane.vue`, `windows.ts` | C |
| `web/src/next/chat/ChatPane.vue`, `chat/windows.ts`, `web/src/next/split/*`, the pane part of `shell/Shell.vue` | D |
| `web/src/next/pages/AgentsPage.vue`, `web/src/next/agents/*`, `web/src/next/inspectors/*` | E |
| `web/src/next/pages/*Page.vue` (all others), `pages/Placeholder.vue`, `web/src/next/pagekit/*` | F |
| `desktop/src/chat-windows.js` (new), the window-open hook in `desktop/src/main.js` | D |
| `desktop/src/*` otherwise (menus, notifications, quit, preload bridge), `web/src/next/desktop.ts`, `web/src/next/pages/settings/*` | G |
| old screens (`web/src/App.vue`, `pages/`, `components/`) | nobody until H. A new screen may import an old component as is; it may not change it |

Builders that can run together: **C, F and B** first (no shared files). Then **D** (after C has `Chat.vue`), **E**
(after B), **G** (after B). The suggested three builders: C then D; B then E; F then G. H runs alone at the end.

## Rules for every part

- Colour, type, space, radius and motion only from `tokens.css` (`var(--an-…)`). No hex, no px font sizes in
  components, except a measure the Mac app has no token for, with the Swift line in a comment. `tokens.test.ts` checks
  the colours and font sizes in every component.
- Desktop only. Design floor 1000 x 640. Check 1000 x 640, 1440 x 900 and 1920 x 1080. The window never scrolls; only
  inner lists do. Content spans the window (no max-width column on pages).
- Motion: transform and opacity only, from the `--an-ease-*` / `--an-dur-*` tokens; Reduce Motion turns them off.
- Data from the existing stores and routes (`web/src/net.ts`, `web/src/waiting.ts`, `web/src/ui/api.ts`, page routes
  under `v1/panel/...`). No new server route unless the spec names it.
- Tests: pure logic in a `.ts` file with a `*.test.ts` beside it (`bun test web/src/next`). Components stay thin.
- Each new user-visible text is plain and short, in the Mac app's words where it has them.
- The repository is public: no private names, home paths or private tools in code, docs or commits.

## Test server (never the live one)

```sh
T=$(mktemp -d); mkdir -p $T/data/data
# optional real-data copy: sqlite3 <live data dir>/data/agentnet.db ".backup '$T/data/data/agentnet.db'"
env -i PATH="$PATH" HOME=$T AGENTNET_HOME=$T/data AGENTNET_PORT=3397 TMUX_TMPDIR=$T AGENTNET_SWEEP=0 \
  AGENTNET_RESTART_STANDING=0 bun run src/server.ts
# a one-time sign-in link (one use, 60 s); a second browser context needs a new one or the first one's storage state
env -i PATH="$PATH" HOME=$T AGENTNET_HOME=$T/data AGENTNET_URL=http://127.0.0.1:3397 bun run src/cli.ts login
```

The server serves `web/dist` of the checkout it runs from: `bun run web:build` first. Open
`http://127.0.0.1:3397/#/next/agents`. Playwright needs a full load to pick up a stored setting: add a query
(`/?r=1#/next/agents`), a hash-only change does not reload.

### A pending ask, a thread with pictures, a send target

For the chat checks and the pages that write, add the repository's stand-in agent. All its data is invented. Start the
server with `AGENTNET_LINES=1` added (the Lines page needs it), then run this in a second shell with the same `T`:

```sh
env -i PATH="$PATH" HOME=$T AGENTNET_HOME=$T/data AGENTNET_URL=http://127.0.0.1:3397 bun run test/fixtures/next-chat.ts
```

It prints `ready: …` and keeps running; stop it when the checks are done. Open `/#/next/agents?chat=lighthouse`.

| To check | What the fixture gives |
|---|---|
| ask on the shelf | one pending ask above the composer, with a running job under it. Answering removes the pin; `GET /api/v1/agentnet/checks` with `Authorization: Bearer $(cat $T/data/run/root.token)` shows the answer |
| pictures in a thread | a pasted picture in the first message, a picture the agent read (open the tool steps), a picture block in its reply |
| folding | a numbered message of 24 lines ("Show more"), a group of tool steps |
| send and queue | the agent is working: Return queues, ⌘Return or "Send now" ends the turn and delivers. The fixture prints `queued:` and `delivered:`, and works again 20 s later |
| page writes | one hook (Hooks), a small routing config (Routing), the line `lighthouse` (Lines), the stop lines (Usage), the theme (Settings) |

Answers and messages stay, so use a new `T` for a clean run. Check Reduce Motion on the pin and the folds before you
answer the ask.

### The first open (a machine with nothing installed)

`test/fixtures/onboard-server.ts` is its own server, not a second shell: installers, `tmux` and `claude` are stand-ins,
so nothing is installed and no Terminal opens. The command is at the top of the file. Open `/#/agents` (or
`/#/next/agents`): the checklist opens by itself, each row turns green, and Start director ends with root on the map. Files in `$T/ctl` steer
it: `hold`, `hold-start`, `fail-<row>`, `fail-start`.

### Background shell jobs

For the shell cards, start the server and the second fixture with `CLAUDE_CODE_TMPDIR=$T/tmp` added to both:

```sh
env -i PATH="$PATH" HOME=$T AGENTNET_HOME=$T/data AGENTNET_URL=http://127.0.0.1:3397 CLAUDE_CODE_TMPDIR=$T/tmp bun run test/fixtures/next-shell.ts
```

Open `/#/next/agents?chat=tidewatch`: one job prints a line a second, one ended with exit 0, one is stopped (its session
was replaced). It keeps printing until it is stopped.

## Acceptance (every part)

`bun test`, `bunx tsc --noEmit`, `bun run web:check`, `bun run web:build` pass; the part's acceptance checks pass with
shots at the sizes above, light and dark, beside the Mac shot named in the spec; a verifier (another agent, another
model) checks the UI before root grades it.
