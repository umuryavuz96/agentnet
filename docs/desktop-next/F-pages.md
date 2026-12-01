# F: pages

Goal: the eleven other pages (Asks, Activity, Search, Usage, Scores, Trails, Lines, Hooks, Routing, Brains, Evals) and
Settings show the same data as the old web pages, drawn like the Mac app: page head h60, glass cards, native-style tables
with sort, column show/hide, row menu and keys, and a reading pane where the Mac has one.

Mac source: `agentnet-mac/Sources/Screens/` (Asks/, Feed/, Stats/, Lines/, Admin/, Brains/, PageScreen.swift,
Support/NativeKit.swift). Rows with Swift lines and layout numbers: `docs/desktop-parity.md` section 1 "Pages" and
"Settings". Shots: `agentnet-mac/docs/shots/canvas-build/pages/<page>-1440-{dark,light}.png` (Usage and Settings also
at 1000 and 1920).

## Reuse first

Each old page `web/src/pages/<Page>.vue` already loads its data. For each page: move its pure logic (fetch shapes,
sorting, filters, figure maths) into `web/src/next/pagekit/<page>.ts` with a test, import that from the new page, and
leave the old page as it is (H removes it). Where an old child component is pure display that matches the Mac
(`components/StopLines.vue`, charts), import it.

## Files (owned by F)

| File | What |
|---|---|
| `web/src/next/pages/<Page>Page.vue` x 11 + `SettingsPage.vue` | replace the stand-in; `PageFrame` + `ui/` parts only |
| `web/src/next/pagekit/*.ts` + tests | data shapes and pure logic per page |
| `web/src/next/pagekit/ReadingPane.vue` | the list + pane split: pane width `min(a, max(b, k*w))` per page (Asks 560/300/.36, Activity 520/340/.32, Search 560/360/.36, Lines 560/380/.38, Brains 340-420) |
| `web/src/next/ui/Table.vue`, `ui/table.ts` | F owns these after A: fixes and features the pages need (row min 28, multi-select if a page needs it) |
| `web/src/next/pages/Placeholder.vue` | remove once no page uses it |

Per page (layout from the parity table): Usage cards spans 3/4/3/2 at >= 1150 else 5/7 + 6/6, bar h10 with marks,
stop lines; Scores 8:18 with the ranking; Trails 11:13; Hooks three cards + table, 10 s undo capsule, detail sheet
720 x 560, add sheet min 520 x 540; Routing picks 9:20 + rules form, ⌘S saves; Lines table + pane with retire, fork,
activate (`v1/panel/lines/{line}/{op}`); Evals strip + brain list + charts, ⌘R reloads; Search field h30, 3-line rows,
copy repo / paths / snippet in the row menu; Asks segments, "nothing waiting" bar h36 r10, Copy Text; Settings head with
scope segments (agentnet / This Mac; This Mac only in Electron, from part G) and two grouped forms r14 gap 16, theme
System / Light / Dark via `themePref`.

Kept on the old screens (decided): pairing approval and paired devices. Asks and Settings show a row "Pairing and
devices" that opens `#/asks` / `#/settings` (the old app).

## Data

The routes the old pages call (`v1/panel/usage`, `scores`, `trails/search`, `trails/stats`, `lines...`, `hooks...`,
`routing`, `stop-lines`, `brains`, `evals`, `checks`, `summary`, `update...`); all listed in `src/net/mount.ts`.
Live figures from `net` (`web/src/net.ts`). No new server route.

## Builders

The pages share no files except `pagekit/ReadingPane.vue` and `ui/Table.vue`: one builder does those two first, then
pages can be split between two builders (Asks, Activity, Search, Lines, Brains, Hooks / Usage, Scores, Trails, Routing,
Evals, Settings).

## Acceptance

1. `bun test web/src/next/pagekit` passes: one test file per page for its pure logic.
2. Test server with a real-data copy, each page at 1440 x 900 dark and light: shot beside the Mac shot of that page;
   each shot shows real rows, not an empty state, where the old page shows rows (compare the row count with the old
   page in the same run).
3. Each table: click a head sorts (first row changes), right-click a head hides a column and "Reset Columns" brings it
   back after a reload, Shift+F10 on a row opens its menu, up/down moves the selection. A dragged head divider follows
   the pointer, stops only where a column reaches its least width, and never changes which columns show (also at
   1000 x 640).
4. Usage and Settings at 1000 x 640 and 1920 x 1080 beside `usage-1000-dark.png`, `usage-1920-dark.png`,
   `settings-1000-dark.png`, `settings-1920-dark.png`.
5. One write per page that writes, on the test server: Hooks enable switch, Routing ⌘S, Lines activate, stop line
   change, theme switch; `curl` the route after each and see the change.
6. No body scroll on any page at 1000 x 640, 1440 x 900, 1920 x 1080 (`scrollHeight == innerHeight`), no console error.
