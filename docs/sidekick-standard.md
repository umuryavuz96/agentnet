# Sidekick standard: how an agent shows its work

Every agent follows this. The short form is the manual section "Sidekick: showing your work" (`plugin/AGENTNET-MANUAL.md`).

## 1. The idea

A job belongs to one or more works G<n>. Everything you make binds to that work when you make it. The owner opens the work's
Sidekick panel and sees it by kind, live: no reload, no report needed. An artifact with no work stays in root's triage list.
Your job is to make each artifact bind, and to name it so the owner can read it.

How a bind happens (three channels):
- **A. An agentnet tool call.** `step_done` proof lines, `work_draft`, `report` decision fields. The server knows your job.
- **B. A plugin detector** after a tool call: a commit, a file, a test run, a picture.
- **C. Outside you:** owner messages, Plane comments, a `Work: G<n>` trailer read from git.

## 2. Per kind

### Shots (Screens tab)
- **Page id.** The id of what the picture shows. Sources, best first:
  1. `page:` on a `shot:` proof line: `shot: /abs/path.png page: works/G535#screens`.
  2. The url in the tool call that took it (a Playwright or Chrome call that names a url). The id is its path plus hash route, no query.
  3. The file name without extension and without a trailing version, size, date or theme token.
  4. Else `unknown`. The shot still shows.
- **Ids.** For a web app: the route and the view, `works/G535#screens`. For a native app: the screen name, `login`, `queue-sheet`. One id for one view, always spelled the same.
- **Versions.** Per page and work, shots are numbered v1, v2, v3 by time. The Screens tab has one card per page, newest on top, with a picker. A new shot of a page shows in its card at once.
- **Rules.** One shot for each changed view. A new shot after each change. A new path for each shot: a path binds once, so a re-used path gives no new version. Take shots at milestones, not for each tweak.
- **Where.** A picture your call writes outside temp folders binds by itself (at most 5 for a call). A picture in a temp or scratch folder binds only when you cite it in `step_done`. Cite the shots that matter in any case, with `page:`.
- **What the owner sees.** A card for the page with the newest shot, and a row of version buttons (v1, v2 ... with time and agent).

### Commits (Code tab)
- Run `git commit` in your job: it binds by itself with its subject and files.
- Outside a job (director, a hand fix): put the trailer `Work: G<n>` in the message. The trail indexer binds it.
- Cite a commit in `step_done` as `commit: <sha> <repo path>`.

### Files (Files tab)
- A Write or Edit outside temp folders binds by itself. A new file shows first. Edits to one file add up on one row.
- A file in a temp or scratch folder needs `file: <path>` in `step_done`.

### Tests (Tests tab)
- Run the real command so the parser can read counts: `bun test`, vitest, pytest, playwright, xcodebuild, `claude plugin validate plugin`. A command the parsers do not know makes no row.
- Cite the PASS line in `check:`. Never write "tests pass" with no counts. A failing run still shows: do not hide it.

### Designs and objects (Design and Objects tabs)
- Nothing binds by itself. Use `work_draft` op `link` with `design` (a picture path or a design node) and with `objects` (the element to backend field map). A new mapping of a frame replaces the old one.

### Reviews and drafts (Reviews and Drafts tabs)
- Anything the owner must edit or approve (tickets, a message, a commit text, a checklist, a table, a review) opens with `work_draft` in the same turn. It binds to the work of your job. Never write a draft in chat.

### Notes (Notes tab)
- The decision fields of `step_done` and `report` (goal, decisions with chosen/rejected/why, files, gotchas, result) become notes on the work. Fill them for real work. A note is how the next agent knows what you decided.

## 3. What binds by itself, what needs a cite

| Binds by itself | Needs a cite |
|---|---|
| a commit you run in a job | a commit outside a job (`Work: G<n>`) |
| a file you write outside temp | a file in temp (`file:`) |
| a picture outside temp | a picture in temp (`shot:`); the page id (`page:`) |
| a test run with counts | the PASS line (`check:`) |
| a draft or review you open | designs and objects (`work_draft link`) |
| decision fields | an owner goal for a director artifact |

## 4. Do and do not

Do:
- Name the page for every shot, and take one for each changed view.
- Give each shot a new path.
- Run tests with the real command; paste the PASS line.
- Fill the decision fields at each `step_done`.
- Put the `Work: G<n>` trailer in commits made outside a job.

Do not:
- Re-use a shot path or leave a known page as `unknown`.
- Put owner words, names or private text in a shot, a file name or a page id (the repo is public).
- Say "done" with no proof line.
- Write a draft, a ticket list or a review in chat.
- Bind by hand what binds by itself.

## 5. Example: a UI change

1. Change the Queue sheet. Take `queue-sheet-1.png`, then change it again and take `queue-sheet-2.png`.
2. `step_done` with `shot: ~/projects/app/shots/queue-sheet-1.png page: queue-sheet`, `shot: ~/projects/app/shots/queue-sheet-2.png page: queue-sheet`, `check: bun test 12 pass 0 fail`, `commit: 4a28b0e7 ~/projects/app`.
3. The owner opens G<n>: Screens shows one card `queue-sheet` with v1 and v2; Code shows the commit; Tests shows 12 pass.
