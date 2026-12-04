# Sidekick: live against the design, every gap (3 Dec 2026)

Owner ask (3 Dec): "check the design of sidekick and implement that please design wise we are skipping many work for sidekick".

**Design:** claude.ai artifact "agentnet" (`2a2f34fa-d01a-4c19-8011-5c6ff81c3936`), page 10 Sidekick, the 1920x1080 frames
`SidekickNavHome` (nav 01), `SidekickNavEmpty` (nav 02), `SidekickNavWork` (nav 03), `SidekickTracked` (work 02),
`SidekickTrackedEmpty` (work 03). Rendered locally at 1920x1080, dark: `~/.agents/shots/sidekick-design-2026-12-03/design/`.
**Live:** `http://localhost:3096` on main `bbef125c` (web/dist as built), dark, 1920x1080, read only:
`~/.agents/shots/sidekick-design-2026-12-03/live/`.
**Rule kept:** windowless. The frames' outer chrome (the floating window) is not taken; only what is inside the pane.

Shot key: `D-home` = design/SidekickNavHome, `D-empty` = design/SidekickNavEmpty, `D-work` = design/SidekickNavWork,
`D-trk` = design/SidekickTracked, `D-tre` = design/SidekickTrackedEmpty. Live: `L00` header, `L01` home (root), `L02` work 42,
`L03` work 42 with the title menu open, `L04` home of devops-3 (empty), `L05` questions, `L06` done work.

"Data" column: **live** = the live data shows the state; **seed** = the live DB has no such state (no open draft, no open
question with agents, no agent on work 42), so the live shot cannot show it. Step 3 makes it in the scratch copy and shoots it
there. Those rows still name the frame and the fix now.

Tokens are those of `web/src/next/tokens.css`: `--ink --muted --line --track --panel --bg --on --sel --pend --bad --ok --body
--mono`. Components named are the existing ones; a new component is named only where none exists.

## A. Header button and panel chrome

| # | Frame | Live shot | What differs | Fix (token / component) | Data |
|---|---|---|---|---|---|
| 1 | D-home, D-empty | L00, L01 | Badge on the Sidekick button: design is a blue (`--sel`) 18 px pill, `min-width:18`, mono 700 11, at `top:-3 right:-4`, 2 px ring in the pane colour. Live is a small grey digit, no fill. | `HeaderRound` badge style, one rule for every round header button. | live |
| 2 | D-home | L00 | Button size and "on" state: design 36 px round, on = 18 % ink fill and no halo. Live 32 px with a double ring when the panel is open. | `HeaderRound` size and `current` state tokens. | live |
| 3 | D-home | L00 | Glyph: design draws a panel with text lines (a sidebar with rows). Live draws a plain two-pane layout icon, the same one as the collapse button on the right, so the two look alike. | New icon name `panel-lines` in `ui/Icon.vue`; the Sidekick button uses it. | live |
| 4 | D-home | L00 | New-work dot: design has a 9 px amber dot at top-right (`--pend`) when a work changed since the owner looked. Live has the data (`works.fresh`) but no dot at the button. | `HeaderRound` dot slot, fed by `works.fresh`. | seed |
| 5 | D-work | L02 | Panel header buttons ("…" and collapse): design 30x30, radius 8, 1 px `--line` border, transparent. Live round 32 with a grey fill. | `HeaderRound small` variant in the panel only, via a prop; no new component. | live |
| 6 | D-home | L01 | Panel title on home: design "Sidekick" 16/650, no chevron, no menu. Live "Sidekick" with a chevron that opens the switcher. The switcher belongs to a work (15.10), and the home already is the list. | `WorkPanel.vue` draws the chevron and the menu only when not `isHome`. | live |
| 7 | D-home | L01 | Home sub-line: design a sentence in sans 12.5 muted, "This chat's works, drafts and questions. Tap one to open it." Live is mono, "Home of root". | `.wp-facts` becomes sans 12.5 on home; the sentence is one constant next to `HOME`. | live |
| 8 | D-home | L01 | Footer: design left "Sidekick for root's chat", right "Today 2.9M tokens", 12 px muted sans, both on one line. Live shows only "Today 4.68M tokens · 1992 reads" in mono at the left. | `footerLine` in `works/view.ts` returns `{left,right}`; `.wp-ft` is a two-cell row. The reads count goes (it is not in the design). | live |

## B. Home

| # | Frame | Live shot | What differs | Fix | Data |
|---|---|---|---|---|---|
| 9 | D-home | L01 | Section surface: design padding 6, gap 6, heading `4 8 8`. Live padding `3 3 6`, heading `8 9 8`: sections look tighter, headings 3 px taller. Radii already match (12 / 8). | `HomeView.vue` `.hv-sec`, `.hv-h`, `.hv-grid` use the design numbers; radius list in the report. | live |
| 10 | D-home | L01 | Gap between sections: design 10, pane padding `4 16 16`. Live 12 and 16. | `.hv` gap 10, `.wp-bd` home padding. | live |
| 11 | D-home | L01 | Count chip tone: design is grey for Tracked works and Your asks and Earlier, amber for Drafts and Questions (they wait on the owner), red when a work is stuck. Live is grey everywhere. | `.hv-n[data-tone]` with `--pend` and `--bad` at 18 %; tone comes from `homeSections` (a `needs` flag per section). | seed |
| 12 | D-home | L01 | Tracked work card, top line: design shows the key and kind in mono ("W42 · tracked") at the left with the target icon, and the health word with a dot at the right ("● On track"). Live shows "Work" and a filled pill "Active". | `HomeView.vue` card top; health word from `HEALTH_WORDS` (already in `works/view.ts`), the same dot as `.lv-hl`. | live |
| 13 | D-home | L01 | Tracked card title: design 17/23 650 on the wide card. Live 14/20. | `.hv-card.wide .hv-tt` 16/22 (the design's `.hs .card.wide .ct`). | live |
| 14 | D-home | L01 | Tracked card steps: design has a 6 px green bar and "**4** of **11** steps done" at the right (mono bold numbers). Live draws the bar only when `chip.percent` is set and never the words. | `HomeView.vue` uses the chip's percent and a new `steps` text in the chip (`stepsDone/stepsTotal`, already in the status header). | seed |
| 15 | D-home | L01 | Tracked card "Now" line: design "**Now** bench-harness: clean room built and proven · +2 more", muted 13 with the key word in ink. Live has no such line. | The head carries `now` (first Now line and the count); `HomeView.vue` draws it. Server change: `Chip` gets `now: {text, more}` (one read already exists for `st.now`). | seed |
| 16 | D-home | L01 | Tracked card foot: design shows up to 3 overlapping agent globes, "3 agents", then at the right an amber dot "1 needs you" and "5 decisions". Live shows "Needs you" as a plain sub-line or nothing. | Reuse the agent globe component of the chat chips (`Logo`/`AgentGlobe`, rule 4); `Chip` gets `agents[]`, `needs`, `decisions`. | seed |
| 17 | D-home | L01 | Second and later tracked works: design draws them as one compact row (tool logo tile, title, "web-dev-9 · 2 of 5 steps", health). Only the first is a wide card. Live draws every tracked work as a wide card. | `HomeView.vue`: first tracked = wide card, rest = `.hv-mini` row at radius 8. | seed |
| 18 | D-home | L01 | Draft half card, top line: design logo (X, Jira) and mono "X · reply" / "Jira · 4 tickets" at the left, a dot and "Waiting" / "Open" at the right. Live shows the kind label and a filled pill. | `HomeView.vue` card top shared with row 12; the kind line is `tool label · what it holds` from `kinds/registry`. | seed |
| 19 | D-home | L01 | Draft half card, body: design title 15/20 650 and a muted line "Post on X after your OK. 3 lines." / "Project ABC. Create after your OK." Live draws the title and the word "Needs you". | `.hv-sub` carries the kind's `summary(head)` from `kinds/registry` (one function per kind). | seed |
| 20 | D-home | L01 | Questions row: design a 28 px tile (radius 8, `--track`) with the question icon, the text on one line with ellipsis, and the right cell "root · +1 more". Live: an amber dot, the text wraps, a grey chip with the agent name. | `.hv-row` gets the shared tile (`.hv-ic`); text `white-space:nowrap`; right cell is plain muted text. | seed |
| 21 | D-home | L01 | Your asks row: design a tile with the target icon, one line, ellipsis, and at the right a coloured dot with the word ("● In work · W42", "● Not started"). Live: no icon, the full goal text over up to 6 lines (the live ledger has 400-character goals), a grey chip with the word. This is the row that pushes everything else out of view. | `.hv-row` one line with `text-overflow:ellipsis`; `title` holds the full text; status is dot + word, `Stuck` in `--bad`. | live |
| 22 | D-home | L01 | Earlier row: design a tile with the logo of the tool (GitHub, X), the title, and at the right "Approved · 2 Dec" or "Posted · 3 Dec 11:20" as plain muted text. Live: bare icon, a grey chip "Done · Dec 3". | Same `.hv-ic` tile; right cell is text, not chip; the verb comes from the status word (`statusWord`), date plus time for today and yesterday. | live |
| 23 | D-home | L01 | "Show all" and "All works" links: design 12.5 muted, no box, same as live; the design draws "Show all" only on Drafts and "All works" on Earlier, because only those pass the cap. Live matches the rule. | None (matches). Kept in the list so the verifier does not look for it. | live |

## C. Empty home (onboarding)

| # | Frame | Live shot | What differs | Fix | Data |
|---|---|---|---|---|---|
| 24 | D-empty | L04 | Sub-line: design "Nothing tracked in this chat yet." Live "Home of devops-3" (and the chevron, row 6). | Row 7's `.wp-facts`, with a second constant for the empty home. | live |
| 25 | D-empty | L04 | Onboarding title: design "Sidekick keeps track of this chat's work", 17/650, and an intro paragraph in muted 13.5 ("Works and drafts of root's chat show here as cards: what runs now, what needs you, what was decided. You stop asking for status."). Live "Sidekick for devops-3" 14/650 and no intro. | `HomeView.vue` `.hv-onb`: title 17/650, one `<p>`. | live |
| 26 | D-empty | L04 | Numbered steps: design 24 px round number badges (mono 12 on `--track`), 10 px gap, and different copy: ask the agent to track something ("track the benchmark"); agents join by their brief line `Work: W43`; when an agent wants your OK it opens a draft card you edit and approve here. Live uses the browser's list numbers and other copy. | `.hv-steps` becomes a counter list with the design's badge; copy taken word for word from the frame, with the chat's own name. | live |
| 27 | D-empty | L04 | Placeholders: design two dashed half cards, 96 px tall, labelled "Works show here" and "Drafts show here". Live has one wide blank (88 px) and two half blanks (64 px), no words. | `.hv-ph` becomes two labelled half cards; the wide blank goes. | live |
| 28 | D-empty | L04 | Onboarding card sits in the pane without a section frame; design card is 12 radius, 18 px padding, 5 % ink fill. Live puts it inside `.hv-sec` (3 % ink, 3 px padding). | `.hv-onb` is its own surface, not `.hv-sec`. | live |

## D. Inside a tracked work

| # | Frame | Live shot | What differs | Fix | Data |
|---|---|---|---|---|---|
| 29 | D-work | L02 | Back button: design a labelled button "‹ Home", 30 px, radius 8, 1 px border. Live an icon-only 32 px square with no border and no word. | `.wp-back` gets the word "Home" and the border; `aria-label` stays. | live |
| 30 | D-work | L02, L03 | Title switcher: design a grey (10 % ink) fill 32 px tall, radius 8, filling the row, with the tool logo in a 22 px tile at the left, 15/650, one line with ellipsis, and the chevron at the right. Live: transparent, 44 px, 16/650 two lines, no fill. | `.wp-sw-btn` design values; the tile is `.hv-ic` shared with the home rows (rule 4). | live |
| 31 | D-trk | L02 | Meta row under the title: design a green "Open" pill, the health word with its dot ("● On track"), "Tracked by root · 15:48" and "3 agents", all on one line. Live puts "Active" far right of the top row and draws a mono line that repeats the title and the project path. | `WorkPanel.vue` header: pill, `.lv-hl`, tracked-by text, agent count; the mono `facts` line goes for tracked works. The word is "Open" (row 32). | live |
| 32 | D-trk | L02 | Status word of a tracked work: design "Open"; live "Active". | `TRACKED` map in `works/view.ts`: `open` shows "Open". Check `STATUS_LABELS` width (pill reserves the widest). | live |
| 33 | D-trk | L02 | Steps bar: design places it under the meta row inside the header: full width bar, "**4** of **11** steps done" at the right. Live draws it as the first line of the body (and only when steps exist). | Move `.lv-prog` from `ListView.vue` to the panel header via the same `st.header`; one component, two views read it. | seed |
| 34 | D-trk | L02 | Tab bar: design 36 px tall, 12 px above, inset 16. Live 40 px tall. | `.wp-tabs button` 36 px. | live |
| 35 | D-trk | L02 | Now rows: design one block per agent: the agent chip (16 px globe, name, state dot) at the left and "1.1 · 14 min" at the right (amber when late), the step text on the line under it. Live: text first, then a plain name chip and the step, no globe, no dot, no age. | `ListView.vue` `.lv-nw` order and the shared agent chip; age from `now.since`. | seed |
| 36 | D-trk | L02 | Team: design its own section "Team 3" with chips "bench-lead Opus · lead" and a state dot. Live draws "Team" as a small label inside the Now section, chips with name only. | `ListView.vue` new `.lv-sec[data-kind=team]`; chip shows model and "lead". | seed |
| 37 | D-trk, D-tre | L02 | Needs you: design a section with an amber count chip (red when stuck), an amber/red dot, the line, and an "Answer" button (28 px, radius 6). It appears only when the work needs the owner. Live has no such section; the owner question shows under "Questions" with no button. | `ListView.vue` `needs` section reads the open owner questions of the work; "Answer" calls `openQ` of the home. | seed |
| 38 | D-trk | L02 | Empty sections: design draws only the sections that have something ("Needs you, Team and Drafts show when they have something"), keeps Now, Decisions, Done always. Live draws Questions 0 and "Copy changes 0" with "None yet". | `ListView.vue` hides a section with 0 items except Now, Decisions, Done. | live |
| 39 | D-trk | L02 | Decisions cap: design shows 3 and "Show all" in the heading. Live shows all 6. | `ListView.vue` cap 3 and a `more` toggle that opens the rest in place. | live |
| 40 | D-trk | L02 | Footer: design left "Reads the jobs of 3 agents and your messages since 15:48", right the time "16:41". Live puts the reads sentence in the body under the last section and the tokens in the footer. | Footer slot (row 8) takes the sentence for a tracked work; `.lv-reads` goes. | live |
| 41 | D-tre | L06 | Empty and quiet states: design text for a new work, "Just tracked: no agent joined yet" over the title, and decisions copy "No decisions yet. Your messages to root from 16:50 on are read for this work only." Quiet shows an amber "Quiet" word and the late step in amber, stuck shows a red "Stuck" and a red Needs you chip. Live's copy differs and the health word shows only inside the body. | Copy from the frame; the note line is `.wp-facts` for a work with 0 agents; health tone through row 31. | seed |
| 42 | D-tre | L02 | First read: design grey lines hold the slots and the real lines replace them in place. Live does this already for Now and sections (`Skel`), but the grey line shape is a text block, design is two bars 12 px tall, radius 6, 14 % ink. | `Skel` shape token only if it differs when measured at step 3; otherwise marked done. | live |

## E. A draft inside the panel

| # | Frame | Live shot | What differs | Fix | Data |
|---|---|---|---|---|---|
| 43 | D-work | none (no open draft) | Draft header: Jira logo in the switcher tile, the green "Open" pill on its own line under the title, the tab "Tickets" underlined. Live has the logo in the title button (row 30 fixes the tile), the pill beside it. | Row 31's meta row for drafts: pill, then kind. | seed |
| 44 | D-work | none | Tickets section: design "To create in Jira" with a count chip, rows "new" (mono tag), title, and a right chip for the type ("story", "task", "bug"). | `kinds/` tickets renderer rows use the shared row and chip. | seed |
| 45 | D-work | none | Approve placement: design puts the action in the footer: left "Creates 4 tickets in Jira after your OK", right a "Approve" button, 28 px, radius 6, primary fill. Live draws a separate action row of 44 px buttons above the footer with its own border. | `WorkPanel.vue`: `.wp-acts` merges into `.wp-ft` for a draft: text left, actions right; 44 px touch target kept by padding. | seed |

## F. The title menu

| # | Frame | Live shot | What differs | Fix | Data |
|---|---|---|---|---|---|
| 46 | D-work | L03 | Menu box: design 400 px wide, radius 12, padding 6, 18/50 shadow at 55 %. Live ~460 px, radius per `Menu.vue`. | `Menu.vue` gets a `width` prop used by the switcher; one component. | live |
| 47 | D-work | L03 | Group labels: design "Tracked works", "Drafts", "Questions" (11.5/600 muted). Live is one flat list. | `MenuItem` gets a `group` label; `switchItems` fills it from `homeSections` order (15.12). | live |
| 48 | D-work | L03 | Row layout: design logo 15 px, title with ellipsis, and the status word in its own right column ("On track", "Waiting for you", "Open", "2 open"). Live runs "title · Status" into one string and wraps. | `MenuItem` gets `hint` (right cell); the title no longer carries the word. | live |
| 49 | D-work | L03 | Current row and first row: design the current row has a grey fill (10 % ink) and no check. Live shows a check mark on the current row and a **blue** fill on the first row (keyboard focus on open). | `Menu.vue` focus style for a mouse open; current row fill, no check in this menu. | live |
| 50 | D-work | L03 | "Sidekick home" row: design home icon; live a grid icon, and it uses the same grid icon as "All works", so the two read the same. | Icon `home` for the first row, `layout-grid` stays for All works. | live |
| 51 | D-work | L03 | Ended works: design lists none. Live lists the last 5 ended ("Discarded" test drafts). Spec 15.10 says keep the last 5. | **Decision, not a fix:** keep (spec 15.10, section Earlier on the home shows the same five). Marked skipped-with-reason. | live |

## Count

51 rows. Rows 1-8 chrome, 9-23 home, 24-28 empty home, 29-42 inside a tracked work, 43-45 inside a draft, 46-51 title menu.
Rows that need seeded data to show in a shot: 4, 11, 14, 15, 16, 17, 18, 19, 20, 33, 35, 36, 37, 41, 43, 44, 45.
Rows that already match: 23 (links), 42 if the measure agrees. Row 51 is a decision to keep.

## Server and data work that rows ask for

Rows 14, 15, 16, 17 need three more fields on the work head's chip (`now`, `agents`, `needs`, `decisions`); the status read
already computes each of them (`st.now`, `st.team`, `st.header`), so this is one more read in the chip builder, not new
state. Row 19 needs a `summary` per kind. Rows 33 and 40 read the same status object the list view reads.

## Not taken from the frames

Outer radius, gap and drop shadow of the floating window; the callout notes drawn on the frames; the map stubs and fake
chat messages.

## Row states, 4 Dec 2026 (branch feat/sidekick-no-asks)

Shots: 1920x1080 dark, the branch build on live data (a proxy serves the branch `web/dist` and forwards the API to :3096).
Sheets (design frame, live main before, branch after): `~/.agents/shots/sidekick-no-asks-2026-12-04/<Frame>-pair.png`.
"built, no data" = the code draws it (earlier builds 622c541a, 21bd5672, 39d12a22), but no live work has agents or steps now,
so no live shot shows it.

| Rows | State | Proof |
|---|---|---|
| 1, 2, 3, 5, 6, 7, 9, 10, 12, 13, 23, 24-28, 29, 31, 32, 34, 38, 46, 47, 49, 50 | done | NavHome, NavEmpty, Tracked, NavWork sheets |
| 8 | done this round: right cell in sans 12 (was mono) | NavHome sheet, footer |
| 6 (size) | done this round: home title 16/650 (was 18) | NavHome sheet |
| 7 (size) | done this round: sub-line 12.5 (was 13) | NavHome sheet |
| 9 | done this round: "Show all" no longer makes its heading 8 px taller (33 px both) | measure: .hv-h 513x33 for both |
| 21 | dropped with the section (owner, 4 Dec) | NavHome sheet: no Your asks |
| 22 | done this round: the done word comes from the kind (`labels` in src/net/works/kinds.ts): Sent, Created | NavHome sheet: "Sent · Dec 3" |
| 30 | done this round: switcher 32 px, fills the row, 22 px tile | NavWork sheet |
| 39 | done this round: "Show all" in the Decisions and Done headings | Tracked sheet |
| 43 | done this round: draft pill says "Open", green | NavWork sheet |
| 44 | done this round: "To create in Jira" heading with count chip, regular titles, empty descriptions fold | NavWork sheet |
| 45 | done this round: Approve 28 px, radius 6, in the footer, 44 px hit area | NavWork sheet |
| 48 | done; this round every row has a mark (kind icon when no tool logo) | Tracked menu shot after-work42-menu.png |
| 4, 11, 14, 15, 16, 17, 18, 19, 20, 33, 35, 36, 37, 41 | built, no data | W42 has no agents now; draft rows need an open draft in root's chat |
| 40 | done (footer sentence and time) | Tracked sheet |
| 42 | open: skeleton bars not measured (first read is too fast on live) | none |
| 51 | kept by decision (spec 15.10) | Tracked menu shot |
