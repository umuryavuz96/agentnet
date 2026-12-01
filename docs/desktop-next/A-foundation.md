# A: foundation (done)

Goal: tokens, the `#/next` app frame and the shared parts exist, so B to G build screens without inventing measures.

## Files

| File | What it is |
|---|---|
| `web/src/main.ts` | picks the app by hash: `#/next…` loads `next/main.ts`, else `oldMain.ts`. A hash change that crosses reloads |
| `web/src/next/tokens.css` | every colour (dark, light), type style, space, radius, size and motion value of `Theme.swift` enum `AN`, as `--an-*`; `.an-glass`, `.an-glass-pill`; Reduce Motion sets the lengths to 0.01 ms |
| `web/src/next/router.ts` | `#/next/<page>?k=v`, `#/next/chat/<agent>`; `parseNext`, `nextHash`, `pageHash`, `go`, reactive `nextRoute` |
| `web/src/next/NextApp.vue` | root: theme, live data (`useShellData`), keys (⌃⌘S fold, ⌘K palette flag, Esc closes inspector), page / chat window route, split and inspector rules |
| `web/src/next/shell/Shell.vue` | frame: side slot, page, chat pane (width > 0), inspector (340, glass, under the 60 head) |
| `web/src/next/shell/Sidebar.vue`, `IconRail.vue` | grown panel w296 r20 and folded icons, with live counts |
| `web/src/next/shell/layout.ts` | compact (<= 1100), page start (320 grown, 80 folded, 92 compact), inspector room (916), split clamp (440 to 1200, page keeps 360) |
| `web/src/next/shell/nav.ts` | groups, titles, icons, `navCount` (Sidebar.swift navCount) |
| `web/src/next/shell/state.ts` | `shell`: collapsed, width, inspector, chat `{agent, beside}`, splitWidth, palette |
| `web/src/next/shell/figures.ts` | asks, usage %, failing hooks, routing mode, version, service up |
| `web/src/next/shell/fold.ts` | `withFold(change)`: the change inside a view transition (panel, rail and page box slide) |
| `web/src/next/pages/*Page.vue`, `registry.ts`, `PageFrame.vue`, `Placeholder.vue` | one file per page; stand-ins link the old screen |
| `web/src/next/chat/ChatPane.vue`, `windows.ts` | stand-in chat slot; `openChatWindow(agent)` |
| `web/src/next/inspectors/Inspector.vue` | stand-in inspector with live rows |
| `web/src/next/doing.ts`, `agentRow.ts` | an agent's current step as one readable line (pure part in `doing.ts`; `agentRow.ts` reads `net.ts`, which opens streams on import, so tests import only `doing.ts`) |

## Shared parts (`web/src/next/ui/`)

| Part | Swift | Use |
|---|---|---|
| `AnButton` | ANButtonStyle | `kind` plain/primary/danger, `small`, `icon` |
| `Caps` + `CapButton` | Caps, CapButton | header capsule groups; `kind` plain/current/primary, `dot`, `count`, `icon`, `label` |
| `Pill` | StatePill | `tone` ok/warn/bad/info/lock/neutral |
| `CountBadge` | CountBadge, NeedBadge | `hot` for what waits for the owner |
| `Seg` | ANSeg | `v-model`, `items: [value, title][]`, `fill`; arrow keys |
| `Switch` | ANSwitchStyle | `v-model`, `label` |
| `Bar` | ANBar | `value` 0..1, `color`, `height` |
| `Card` | GlassCard + CardHead | `title`, `icon`, slots `note`, `count`, `flush` for a table |
| `PageHead` | PageHead | slots `summary` (figures in `<b>`), `actions`; drops the summary when narrow |
| `PageFrame` (pages/) | PageScreen | head + body for a page |
| `DetailRow` | DetailRow | label / value, 36 high |
| `Empty`, `Loading` | - | empty state with action slot; skeleton rows or `inline` spinner |
| `Popover` | popovers (AccountPicker.swift:288-292) | `anchor` element or `at` point, `place` below/right; Esc, outside click, focus return |
| `Menu` + `menu.ts` | context menus | `MenuItem {label, icon, danger, disabled, keys, checked, sep, run}`; arrow keys |
| `Table` + `table.ts` | native Table (NativeKit.swift paneTable, fitColumns) | sort by head, drag column edges, head right-click shows/hides columns, droppable columns leave when narrow, row menu (right-click, Shift+F10), up/down/Home/End, Return or double-click opens; remembered per `id` |

## Acceptance

- `bun test web/src/next` passes (router, layout, nav, table, menu, windows, doing).
- `bun run web:check` and `bun run web:build` pass.
- On a test server (README), `/#/next/agents` at 1920 x 1080: page title left edge at x 320 grown and x 80 folded
  (`document.querySelector('h1').getBoundingClientRect().left`), `scrollHeight == innerHeight`, no console error;
  light and dark. Compare with the Mac shots `agentnet-mac/docs/shots/account-picker-r1/dark-folded.png` and
  `light-expanded-picker.png` (1440 wide: same x, the panel and icon measures).
- `/#/agents` still shows the old web app.
