# B: shell

Goal: the new screens' sidebar, icon rail, command palette, connection states, theme and in-page shortcuts match the Mac
app at 1000 x 640, 1440 x 900 and 1920 x 1080, light and dark.

Mac source (N = `agentnet-mac/Sources/`): `Shell/Sidebar.swift`, `Shell/Views.swift` (ShellLayout, connection states),
`Shell/AccountPicker.swift`, `Screens/Inspectors/CommandPalette.swift`, `UI/Theme.swift`. Rows in
`docs/desktop-parity.md` section 1 "Window and shell", section 2 "Menus and keys".

## Files (owned by B)

| File | Change |
|---|---|
| `web/src/next/shell/Sidebar.vue` | account header as the Mac (tile 28 r8, name, "Max · N live" line, hot count, chevron) opening `AccountHeader` popover; "Read only" foot when the API answers 401 on a write (`ui/api.ts`) |
| `web/src/next/shell/AccountMenu.vue` (new) | popover w340 (AccountPicker.swift:152): one row for this server (rows h46), "Add Account…" row h40 disabled with the tip "Several servers come later" |
| `web/src/next/shell/IconRail.vue` | hover capsule grow (.55 s `--an-ease-grow`, label in .15 s, out .07 s; Sidebar.swift:260-272), usage ring on the Usage icon (reuse `capsulePath`, `ringColor` from `web/src/sidebar.ts`), low-window metrics (Sidebar.swift `fullHeight` 712: gaps 2 / 4 under it), the account circle opens the same AccountMenu beside it (`place="right"`) |
| `web/src/next/shell/fold.ts` | the icons slide in 35 ms apart from x -30 (`--an-stagger`), out together 12 ms apart (Sidebar.swift:250-257); the panel slides `-(296+8+24)`; Reduce Motion: .2 s cross-fade, no travel |
| `web/src/next/palette/CommandPalette.vue` + `palette.ts` (new) | sheet 520 x 380, title3 field, rows icon 18 + title + sub; agents, teams and pages; up/down, Return, Esc (CommandPalette.swift:7-74). Reuse the ranking of `web/src/components/CommandPalette.vue` by moving its pure part to `palette.ts` with tests (do not edit the old file: copy) |
| `web/src/next/states/Connection.vue` + `connection.ts` (new) | connecting, unreachable, stopped, failed (Views.swift:145-246): centred column gap 14, symbol 34, text max 520, large buttons (Retry; "Open Settings"). Driven by `net.connected`, `staleSince` and `v1/health` |
| `web/src/next/NextApp.vue` (B block only) | mount the palette (`shell.palette`), the connection state over the page area, ⌘1-⌘9 to the first nine pages in sidebar order (in Electron only, `navigator.userAgent` has "Electron"; a browser keeps them), ⌘, to Settings in Electron, ⌥⌘I toggles the inspector |

Theme: Settings (part F) sets `themePref` (`web/src/theme.ts`); NextApp already follows it. B adds nothing for theme
except checking both.

## Data

`figures` and `serviceUp` from `shell/figures.ts`; agents and teams from `net.agents`, `teams` (`useTeams` in
`web/src/net.ts`); live count = agents not gone or failed. The host name from `location.hostname` ("This Mac" on
127.0.0.1 or localhost).

## Acceptance

1. `bun test web/src/next` passes, with new tests for `palette.ts` (ranking, empty query, key moves) and
   `connection.ts` (state from connected, stale, health).
2. Test server, `/#/next/agents` at 1440 x 900 dark: shot beside `agentnet-mac/docs/shots/account-picker-r1/dark-expanded-picker.png`;
   panel x 8, width 296, radius 20; Find field h36; rows h36; group heads 12/600 (measure with
   `getBoundingClientRect` and `getComputedStyle` in one Playwright evaluate, print the numbers).
3. Folded at 1440 x 900: beside `account-picker-r1/dark-folded.png`; first icon top 52, circles 34, left 13.
   Hover "Usage": the capsule shows "Usage 55%" style text within 600 ms (5 frames at 100 ms).
4. 1000 x 640: rail forced, no expand icon, circles 32 centred in 76, the dot at the foot; ⌃⌘S does nothing.
5. Fold strip: 10 frames at 50 ms around ⌃⌘S: the page box only moves (its width changes once), icons arrive top
   first; with `prefers-reduced-motion: reduce` no frame shows travel.
6. ⌘K opens the palette; typing an agent name and Return opens its inspector (`shell.inspector`); Esc closes.
7. Stop the test server: within 35 s the connection state shows "agentnet is not answering" with Retry; start it again:
   the page comes back without a reload.
8. Light and dark shots of 2, 3 and 4. `scrollHeight == innerHeight` on all.
