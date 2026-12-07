# G727: tickets and gone-agent jobs close

Goal: G727
Check line: split G->T, spawn under G, report done -> T and G are both done. A goal whose only job holder is gone does not stay `doing`.

The worktree exists: `agentnet-wt/G727`, branch `work/G727`. Work only there.
Do not edit the main checkout. Do not merge main. Do not restart port 3096. Root deploys.

## Root cause (measured 7 Dec on the live database, read-only)
1. The leads spawned members with `goal_id` = the parent and no brief file. The ticket got no link. `setGoal` (src/net/ownerAsks.ts:309) then keeps the parent open while the ticket is open.
2. `jobs.ts:151` ends a job only on a `despawn`. `lead-agentnet-c6#3` and `lead-agentnet-c10#2` sent `/bye` (reason `other`). Their jobs stay open and G677 and G685 stayed `doing`.
3. `retireAgent` with a reason other than `despawn` (`exit`, `replaced`, `aged_out`) also leaves the job open for ever.

## Fix 1: the brief names the ticket (src/net/ownerAsks.ts, `linkOpenedJob`)
- Take `g = goalFor(brief, explicit)` as today.
- Read every brief line `Goal: G<m>` (same pattern as `goalFor`, all matches).
- Keep each `m` whose `parent_id` is `g.id` and whose status is not `done` or `dropped`.
- If one or more stay, link those tickets and not `g`. Else link `g` as today.
- Do not change `goalFor`, `goalRequired` or `maySpawn`.

## Fix 2: a done report closes tickets with no job (ownerAsks.ts, called from the report route, routes.ts:599)
- Only on a `done` report, after `JobClosed`, before `syncLinked`.
- For each goal `p` linked to this job: if no job linked to `p` is still open, set each `openTickets(p)` that has no link (`linksOf(t).length === 0`) to `done`, with `done_at` and `drop_reason` = `with G<p>: no job of its own`.
- A ticket with any job stays as it is. A `failed` report closes no ticket. A job closed by fix 3 closes no ticket.

## Fix 3: a job of a gone agent closes
- One helper closes the open job: emit `JobClosed` `{ outcome: "dropped", reason: "agent gone" }`, `flush`, then `jobClosed(...)` and `syncLinked(...)`. Write the job score the way the report path does only if it needs no new code.
- Caller A, `src/net/ageout.ts`: the same row filter as `ageOutGone` (not director, protected, singleton, standing or scan). The agent `life` is `gone` or `failed` for 10 minutes or more and it has an open job. Name the constant. Run it on the existing timer.
- Caller B, `retireAgent`: a retire with a reason other than `despawn` closes the open job. The row never comes back. Despawn behaviour does not change.
- The 10 minute wait is on purpose: a restart or a resume reconnects the same id (measured: 10 s and 106 s for a spawned agent).
- Do not change the fold rule at `jobs.ts:151`.

## Tests (write them first, show them fail, then pass)
Put them next to the existing ones (`test/owner-asks.test.ts`, `src/net/ageout.test.ts`).
1. Split G into T. Spawn under G with a brief line `Goal: G<T>`: the link is on T, not on G.
2. Split G into T. Spawn under G with no brief. Report done: T is `done`, G is `done`.
3. Same, but a second job on G is still open: T stays open.
4. Same, report `failed`: T stays open.
5. G has one job holder. The holder is gone for 10 minutes: the job is `dropped`, G is not `doing`, an open ticket of G stays open.
6. Gone for less than 10 minutes: the job stays open. A standing agent: the job stays open.

## Checks before the commit
- `bun test` full and the typecheck. Compare each failure with a run on `main`. Quote both counts. Run the full suite as a background Bash call.
- The commit message names the general mechanism (CLAUDE.md rule 7) and has the trailer `Work: G727`.
- This file is part of the commit. This repository is public: no owner name or private text.

## Steps
1. The six tests exist and fail on main for the right reason
2. The three fixes make the six tests pass
3. Full bun test and typecheck run, each failure compared with main
4. One commit on work/G727, hash reported to the lead

Report to your boss with `report` every 10 minutes of work (state progress), and `done` with the commit hash at the end.
