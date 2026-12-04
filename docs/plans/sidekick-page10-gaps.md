# Sidekick: page 10 (three current boards) against live, every gap (4 Dec 2026)

Owner ask (agentnet chat, 4 Dec): "Also check the [design] the page 10 Sidekick, implement everything exactly matching the design".
Owner decisions that win over the design: "Your asks" stays removed (4 Dec); the Sidekick button icon is `clipboard-list`;
Needs-you questions never go stale (bb038516, 75ceee8f); grip, 880 px cap and the whitish grab highlight stay (88adeaf9).

**Design:** claude.ai artifact "agentnet" (`2a2f34fa-d01a-4c19-8011-5c6ff81c3936`, version `1796376944-427b`), page 10
"10 Sidekick": `Sidekick.dc.html` "how it works" (rules), `SidekickNavHome.dc.html` "home, beside the chat",
`SidekickStates.dc.html` "every state" (21 panels). Rendered locally (Playwright, dark) to
`~/.agents/shots/sidekick-page10-2026-12-04/design/`: `Sidekick.png`, `SidekickNavHome.png`, `SidekickStates.png`, and one
shot per panel `S01-Home.png` .. `S21-Refer-anything.png`.
**Live:** `http://localhost:3096` on main `6c98d024`, root chat, 1920x1080 dark, read only:
`~/.agents/shots/sidekick-page10-2026-12-04/live/` (`L01-home`, `L-work42` Status, `L-work42-tab1` Design, `L-work42-switch`,
`L-work41` a sent draft, `L-work41-switch`; each also as `-panel.png`).

The rules board says what changed: the "ledger layout" (bordered sections, boxed rows, the text chip in the header,
callouts) is **removed**. Everything is now a **tile**: one tile per section, the label small and quiet inside it, nothing
boxed inside a tile, rows split by an edge-to-edge line, size by importance (anchor full width, secondary tiles share a row,
history a folded strip), one colour wash per tile (green anchor, amber needs you, red stuck or wrong). So most rows below
are one change seen in many places; the fix is one shared set of parts (`components/works/tile/`), used by every state.

Data column: **live** = root's chat on 3096 shows it; **made** = made real with the normal tools for the after-shot (a draft
through `work_draft`); **test** = no live data can show it today (no agent joined to a work, no design compare, no plan): the
state is drawn from a component test fixture and the row says so.

## T. Tile parts (one source, every state uses them)

| # | Design | Live | What differs | Fix | Data |
|---|---|---|---|---|---|
| T1 | all | L01, L-work42 | Section = bordered box (radius 12, 1 px line, 3 % fill) with a 14/650 heading over a rule and a count chip. Design: tile radius 16, padding 14, `--panel` fill, no border; label 12.5/600 muted inside, count mono 12 at .75 opacity, no chip, no rule. | `Tile.vue`: label, count, sum, tone, half, fold. | live |
| T2 | S01, S08 | L01 | Colour wash: none live. Design: `linear-gradient(165deg, hsl(h 70% 48% / .2), hsl(h 70% 48% / .07))` over `--panel`, label in `hsl(h 85% 78%)`; h = 150 green, 38 amber, 2 red. | `Tile` `tone` prop; hues in one map. | live |
| T3 | S01, S08 | L01 | Rows inside a section are boxed (radius 6, border, 3 % fill, 44 px). Design: rows are peers split by a 1 px edge-to-edge line (ink 11-12 %), 11-13 px above and below, no box. | `.tl-rs` rows in `Tile`. | live |
| T4 | S01 | L01 | Grid: live stacks sections at gap 10. Design: 2-column grid, gap 8, padding `8 16 16`; anchor full width, half tiles share a row. | `HomeView`, `ListView`: `.tl-grid`. | live |
| T5 | S01, S05 | L01 | Folded strip: live has none. Design: a shut tile (padding 12) with label, count, a one-line summary at the right and a chevron turned -90°; tap opens in place; the chevron shows on hover when open. | `Tile` `fold`. | live |
| T6 | S01, S06 | L01 | "+N more" / "Show less" (12/500 muted, bottom-left) opens the tile to full width in place. Live: "Show all" in the heading opens the switcher menu. | `Tile` `more` slot; home and Status use it. | made |
| T7 | S08, S12 | L-work41 | Answer buttons: design 32 px pills, `ink 11 %`, the suggested one `ink 26 %` with a muted `↩`; hover lights. Live: 28 px bordered squares at the footer right, primary filled white. | `AnswerButtons.vue` (`.tl-bn`), used by Needs you, Your call, first use, behind, pick-up, Code. | made |
| T8 | S01, S08 | L01 | Status word: design a 7 px dot + 12/600 word (green on, amber wait, grey none, red bad). Live: a filled pill ("Open") and `.hv-hl` dots in 3 copies. | `StatusDot.vue`, one tone map. | live |
| T9 | S01, S08 | L01 | Progress: design bar 6 px on `ink 14 %` + mono 12/600 "4 / 11" (min 44, right). Live: "4 of 11 steps done" in words. | `Tile` bar part `.tl-pg`. | live |

## H. Panel chrome

| # | Design | Live | What differs | Fix | Data |
|---|---|---|---|---|---|
| H1 | S01 | L01 | Home header: design `14 16 4`, "Sidekick" 16/650, a 32 px round ghost hide button (16 px panel icon, muted, hover 12 % ink). Live: 56 px toolbar row, a 30 px bordered square hide button. | `WorkPanel` header. | live |
| H2 | S01 | L01 | Home sub-line "This chat's works, drafts and questions. Tap one to open it." Design: none (`.home-sub{display:none}`, rule "Words: no helper sentences where data can sit"). | remove the facts line on home. | live |
| H3 | S01 | L01 | Header bottom rule on home: live 1 px line; design none. | drop the rule. | live |
| H4 | S08 | L-work42 | Work header: design a 32 px round back button (chevron-left only), then the title switcher, then the hide button, `12 12 0`. Live: "‹ Home" bordered text button, title, "…" button, square hide. | back = `ib` round; "…" goes (see H8). | live |
| H5 | S08, S14 | L-work42 | Title switcher: design pill 36 px, radius 999, transparent, hover/open 10 % ink, mark 18 px (no tile), title 15/650, chevron 14 muted. Live: 32 px grey-filled radius 8 with a 22 px tile. | `.wp-sw-btn` restyle. | live |
| H6 | S08 | L-work42 | Meta row: design one line `10 20 0`: status dot word, a bar, mono "4 / 11". Live: a status pill "Open", "Tracked by root · 15:48", "No agents", then a separate bar row with words. | `.wm` row from the summary. | live |
| H7 | S08 | L-work42 | Tabs: design pill segment 38 px (`--panel`, padding 3, radius 999), current tab `--card` fill; a count in the tab (Design 64 %, Code 2 in red). Live: underline tabs over a rule. | `.seg` tabs; counts from the tab reads (open, see D-rows). | live |
| H8 | S08..S19 | L-work42 | "…" menu (Mark done, Pause, Reopen; Discard draft): design draws no "…". Draft Discard moves into "Your call" (S12). Tracked Mark done / Pause / Reopen: kept in the title switcher menu under the work, so no feature is lost. | move. | live |
| H9 | S01..S19 | L01, L-work42 | Footer: design one quiet line, `0 20 14`, 12 px, muted 75 %, no rule, left only. Live: 44 px row with a top rule, two cells, actions at the right. | `.wp-ft`. | live |
| H10 | S01 | L01 | Home footer words: design "2.9M tokens today". Live "Sidekick for root's chat" left, "Today 271.9k tokens" right. | `footerLine` → "{n} tokens today", one decimal for M. | live |
| H11 | S08 | L-work42 | Work footer: design "Reads 3 agents since 15:48" / "Tracked by root at 16:50" (no agents) / "Nothing is asked of you" (quiet) / "First read, filling in" (loading). Live "Reads the jobs of its agents and your messages since 15:48" + time right. | `footLeft` words. | live |
| H12 | S12, S13 | L-work41 | Draft footer: design "Nothing is created before your OK" / "Nothing is posted before your OK". Live "Posts to X after your OK" + the action button. | `draftFoot`. | made |
| H13 | S12 | L-work41 | Draft header: design has no status pill row and no kind tab ("Text"). Live: "Sent" pill, a one-tab row "Text". | drop both for drafts; the status sits in Your call. | made |

## A. Home (S01, NavHome, S02-S07)

| # | Design | Live | What differs | Fix | Data |
|---|---|---|---|---|---|
| A1 | S01 | L01 | Tracked works = green-washed anchor tile; each work a peer block: mark 18, title 16/650 (wraps), status column right (dot word, "1 needs you" amber), own bar + "4 / 11"; works split by an edge-to-edge line. Live: first work a bordered wide card with "W42 · tracked" mono kicker, Now line, agents, decisions; later ones rows. | rewrite `HomeView` tracked tile. | live |
| A2 | S01 | L01 | Live shows "65 decisions" on the card; design shows no decisions on home. | drop. | live |
| A3 | S01 | L01 | Drafts = half tile; each row: tool logo, title 14/600 one line, status dot word under it (500, 72 % ink); "+N more" past 2. Live: half cards with a mono kind line and a sentence. | Drafts tile. | made |
| A4 | S01 | L01 | Questions = half tile, amber wash; the newest question in full (15.5/600), "+N more". Live: rows with icon, Waiting word and agent · day. | Questions tile. | test |
| A5 | S01 | L01 | Earlier = shut strip: label, count, summary of the first two titles ("Review of PR 14, Release note 0.8.7"), chevron. Live: open section with 5 boxed rows and "All works". | Earlier fold. | live |
| A6 | S05 | L01 | Earlier opened: rows logo + title 14/600 + "Approved · 3 Dec" right (12.5 muted); "All 23" bottom-left. | Earlier rows. | live |
| A7 | S07 | none | "All 23" tapped: the panel becomes "Earlier" (back + title + hide), month tiles ("December 2", "November 21") with the same rows, "12 more below". Live: "All works" goes to the Works page. | new home view `earlier` (address `work=earlier`). | live |
| A8 | S06 | none | "+1 more" tapped: the tile opens to full width in place, all rows, "Show less". | `Tile` more. | made |
| A9 | S02 | none (root has works) | First use: green tile "Nothing tracked yet" / "Ask root to track something and it shows here." 17/650 / button "Track this chat's work ↩"; Drafts 0 "Replies, tickets and reviews wait here for your OK."; Questions 0 "What agents ask you.". Live: onboarding card with 3 numbered steps and 2 dashed placeholders. | empty home = the three tiles; the button tells the chat's agent "Track this chat's work". | live (chat of an agent with no works) |
| A10 | S01 | L01 | Drafts and Questions tiles show with 0 and a "nil" line when empty (S02). Live leaves an empty section out. | always draw both. | live |
| A11 | S03 | none | Loading: skeleton tiles (Tracked works 2 rows, Drafts, Questions) with 10 px bars. Live: none on home (the list read is fast; works.enabled null shows nothing). | home skeleton while the first list read runs. | test |
| A12 | S04 | none | Could not load: red tile "Sidekick is behind" / "Last read 16:41. The chat still works." / "Try again ↩"; then the last tracked works dimmed (opacity .6) "as of 16:41" with "4 / 11"; footer "Not reading since 16:41". Live: no such state on home. | `works.readAt`, `works.failed`; home draws it. | test |

## W. Inside a tracked work, Status (S08-S11)

| # | Design | Live | What differs | Fix | Data |
|---|---|---|---|---|---|
| W1 | S08 | L-work42 | Needs you: amber tile (red when stuck, S11), the question in full 15.5/600, its answers as buttons (the suggested first, ↩) and "Reply…". Live: boxed rows with an "Answer" button. | Needs-you tile; buttons from the chat's open choices, else "Answer". | test |
| W2 | S08 | L-work42 | Now: full tile; each row title 14/600, then agent chip (globe + name) and age 12.5 muted; "no step for 41 min" amber when late. Live: agent chip and mono "1.3 · 14 min" chip above the text. | Now tile rows `.nr`. | test |
| W3 | S10 | none | Quiet: the Now tile is amber-washed. | tone from health. | test |
| W4 | S09 | L-work42 | No agent: green tile "Now" / "No agent is on this yet." 17/650 / "An agent joins when its brief says `Work: W43`. Agents it spawns join too." Live: one muted paragraph naming the spawn field too. | words. | live |
| W5 | S08 | L-work42 | Next and Decisions: half tiles side by side; rows 14/600, decision source at the right (12.5 muted, "you", "scorer"); "+3 more". Live: Next inside Now; Decisions a full boxed list with mono chips, "Show all" in the heading. | two half tiles. | live |
| W6 | S09 | L-work42 | Decisions 0: "Your messages to root from 16:50 count." Live: "No decisions yet. Your messages to root from 15:48 on are read for this work only." | words. | live |
| W7 | S08 | L-work42 | Done: a shut strip with count and the first titles ("Pass rules written, clean room spec…"). Live: an open section; 0 shows "No step done yet." (design S09: half tile "Done 0 / Nothing yet."). | Done fold; 0 = half tile. | live |
| W8 | S08 | L-work42 | Team section: design has none (the agents show in Now rows). Live draws a Team section. | remove Team (listed in the report as removed by the design). | test |
| W9 | S11 | none | First read: tiles with skeleton bars in place ("Decisions" 2 bars); footer "First read, filling in". Live: Skel lines in boxed sections. | skeleton tiles. | live |
| W10 | S08 | L-work42 | Status/health word in the meta row: "On track", "Quiet" (amber), "Stuck" (red), "No agents yet" (grey) + "0 steps". Live: "Open" pill. | `.wm` from summary health; none → "No agents yet". | live |

## D. Drafts (S12, S13)

| # | Design | Live | What differs | Fix | Data |
|---|---|---|---|---|---|
| D1 | S12 | none open | Tickets: a tile "To create in Jira 4", rows = title 14/600 + type at the right (12.5 muted). Live: a bordered list, "new" mono, tag chips, description under. | Tickets in a tile; fields keep editing in place (look like text until hover). | made |
| D2 | S12 | L-work41 | "Your call" amber tile: the draft's actions as answer buttons (primary first, ↩), then Discard. Live: actions in the footer, Discard in "…". | `WorkPanel` Your call tile. | made |
| D3 | S13 | L-work41 | Reply: "Replying to" tile with a quote (2 px left rule, 14/21, 78 % ink); "Draft" tile with the body 15/22 500 and "142 of 280 characters". Live: "Post to @aak… 3 words" line and a bordered textarea. | Text kind tiles; quote from `meta.to`/`meta.reply` when set; count characters for a post. | made |
| D4 | S12 | L-work41 | Banner (acting, done, failed, discarded): design has no banner; the state shows as the footer line and the Your call tile. | banner becomes a tile at the top (red failed, green done). | made |

## S. Switcher (S14)

| # | Design | Live | What differs | Fix | Data |
|---|---|---|---|---|---|
| S1 | S14 | L-work41-switch | Menu: 440 wide, radius 16, padding 6, `--card`, shadow `0 18px 50px rgba(0,0,0,.6)`; rows 36, radius 10, 13.5 500; group labels 12/600 muted `10 10 4`; current row 11 % ink. Live: 400 wide, radius ~10, a ring on "Sidekick home", "Earlier" group with 5 rows and "All works" under a rule. | `Menu` soft look numbers; `width 440`. | live |
| S2 | S14 | L-work41-switch | Design lists Home, Tracked works, Drafts, Questions only. Live adds "Earlier" (5) and "All works". | Earlier goes to the Earlier page entry "Earlier" (one row with its count); "All works" stays last (Works page is how the rules board says "All N reach everything"). | live |
| S3 | S14 | L-work41-switch | The panel body dims to .35 while the menu is open. | dim `.wp-bd` while switching. | live |

## G. Design and Code tabs (S15-S19)

| # | Design | Live | What differs | Fix | Data |
|---|---|---|---|---|---|
| G1 | S15 | L-work42-tab1 | Design all frames: green tile "Built and matching" + "5 of 6 frames compared", hero "52%" 34/700 + "26 of 50 elements", mix bar (match, differ, not built, not compared), legend; a tile per frame group with 124 px thumbnails, mini mix bar, name, percent. | PictureView in tiles. | test |
| G2 | S16 | none | One frame: hero tile for the frame "1 of 6"; picture with Design/App seg and boxes; Differs (amber) / Not built / Matches (shut) tiles at the right. | PictureFrame in tiles. | test |
| G3 | S17 | none | Out of date: amber tile "The design changed at 14:02. These marks are from 13:20." + "Compare again ↩", "What changed". | stale state tile. | test |
| G4 | S15 | L-work42-tab1 | Empty Design tab: live "No design in this work yet" centred with an icon; design shows no empty tab (a tab exists only with a design). | keep the empty state but as a tile. | live |
| G5 | S18 | none | Code against the plan: red tile "Differs from the plan 2" rows + "Ask to fix ↩", "Accept as built"; Structure tile with layer rows (Screens, Logic, Data) of mono chips (red dot differs, amber new); Flow shut strip. | GraphView summary tiles above the graph. | test |
| G6 | S19 | none | Plan before coding: "Planned structure" with outline chips, Steps tile "+2 more", Your call "Approve plan ↩", "Change…"; meta "Waiting for your OK"; footer "Coding starts after your OK". | plan state. | test |
| G7 | S08, S15 | L-work42 | Tab counts: "Design 64%" (mono 11.5 muted), "Code 2" (red). | from the Design and Code reads. | test |

## E. Edges (S20, S21)

| # | Design | Live | What differs | Fix | Data |
|---|---|---|---|---|---|
| E1 | S20 | L01 | Header button: 36 px round, `ink 8 %` fill, on `ink 22 %`; badge `--sel` 18 px pill mono 700 11 at `-3/-4`; amber 9 px dot when something needs you. Live: 32 px glass round, a badge. Icon stays `clipboard-list` (owner pick). | `SidekickButton`. | live |
| E2 | S20 | none | Pick-up: green tile "Pick-up, asked in the chat" / "Track `ABC-123` as a work?" / "Track ↩", "Not now". Live: dashed row with sparkles, "Yes"/"No". | `SuggestRow` as a tile. | test |
| E3 | S21 | none | Refer menu: 260 wide, radius 14, `--card`, rows 36 radius 10: "Refer in chat ⇧⌘R", "Copy link", "Open source". | `ReferPopover` look. | live |
| E4 | S21 | none | Refer chip in the composer: pill 28, `--sel 16 %`, kind em 11.5/600 on `--sel 30 %` ("Text", "Row", "Design", "Area", "Code"). | chip look. | live |

## Status after the fix (branch `feat/sidekick-page10-exact`, 4 Dec)

Build shots, local `web/dist` with live data: `~/.agents/shots/sidekick-page10-2026-12-04/build/` (root: `L01-home`,
`L-work42`, `L-work42-tab1`, `L-work42-switch`) and `build/mine/` (agent chat with a real tickets draft W44 and a reply W45).

| Rows | Status |
|---|---|
| T1-T9 | done: one shared tile (`components/works/Tile.vue`, `tile.css`, tokens `--tile`, `--tile-hi`) used by every view |
| H1-H6, H8-H13 | done: header, back, title pill, meta line, no "…" (actions sit in the switcher), one-line footers |
| H7 | done for the pill tabs; the tab count is open with G7 |
| A1-A12 | done (A11 loading and A12 behind: `works.readAt`, `works.behind` in `works/store.ts`) |
| W1-W10 | done; W8 removes the Team section (the agents show in the Now rows), as the design draws it |
| D1-D3 | done; D3 adds `reply` and `limit` to the text kind (`src/net/works/kinds.ts`, synced to the plugin) |
| D4 | kept on purpose: acting, done, failed and discarded show as a tile over the rows. The design draws no state for them, and without it the owner cannot see a failure or retry |
| S1-S3 | done; S2 keeps Earlier and All works under a line (the owner reaches them nowhere else in the panel) |
| G4 | done: the empty Design tab is a tile. When the tab shows stays the server's choice (`views.ts` `needs`) |
| G1-G3, G5-G7 | open: the Design and Code views (`PictureView`, `PictureFrame`, `GraphView`) need a full rewrite into tiles, and live root has no Design or Code data to check them against. A job of its own |
| E1 | done: 36 px round at 8 % / 22 % ink, badge 18 px. Icon stays `clipboard-list` (owner) |
| E2-E4 | done: pick-up tile, refer menu (260, radius 14, ⇧⌘R opens it), composer refer chip with its kind tag |
