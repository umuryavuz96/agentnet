# Spec: goals down the hierarchy (AGENT-1003) and Sidekick as its own split (AGENT-1004)

2026-12-08. Goals G856 and G858. Status: spec, no code. Read at `cdffd3d7`.
Extends `hierarchy-2026-12-06.md` and `lead-layer-spec-2026-12-06.md`. It does not replace them.
**(guess)** marks a choice that the owner did not state. Section 11 lists the questions.

## 0. Root cause

| Symptom | Cause in code |
|---|---|
| Lead `ios` cannot spawn | "Lead" is 2 facts. `createAgent` writes `agents.lead` (`routes.ts:308`). Placement, `createTeam`, `updateTeam` and the import write `teams.lead` only. `maySpawn` and the plugin read `agents.lead`. |
| Root links an epic job to a child goal | `maySpawn` takes only a child or a held goal. The refusal says "a member never spawns" and does not name the real fault. |
| "Who cares about what" is not clear | A job can link many goals. `linkOpenedJob` copies all goals of the boss to the child (`ownerAsks.ts:541`). |
| Sidekick follows one chat | Its home, its badge and agent opens read `chatAgent` (`works/panel.ts:26`). It shares one slot with the details panel (`pages/Agents.vue:151`). |

# Part A: goals

## 1. Model

| Who | Open jobs | Goals |
|---|---|---|
| Root (`director`) | not counted | none fixed |
| Lead (`isLead`) | 1 or more, exactly 1 **active** | one goal per job: the **held set** |
| Every other agent | at most 1 | exactly 1 |

- **One open job holds exactly one goal.** The link stays `owner_links (goal_id, agent_id, job_id)`.
- Held set = goals of the open jobs. Active goal = goal of the active job. No new goal table.
- Parent and child stay `owner_goals.parent_id`. Depth follows the team depth (epic, ticket, part).
- Store: the snapshot gets `activeJob?: number`. `openJob(s)` (`jobs.ts:58`) returns that job while it is open. Else it returns the newest open job.
- Replace each `jobsOf(s).at(-1)` that means "the current job" with `openJob(s) ?? jobsOf(s).at(-1)` (`routes.ts:344, 440, 636, 730`, `ownerAsks.ts:531`, `rootRestart.ts:115`). `linkOpenedJob` takes the job id as an argument.
- Plan, steps, artifacts, report and grade follow the job. They need no new goal logic.
- A `done` report closes the active job only. The newest paused job becomes active. Auto-finish already skips an agent with an open job (`finish.ts:283`).

Rejected: one job with many goal links and a goal stamp on each step (7-step cap is shared; report and grade mix goals). A new `agent_goals` table (a second source beside `owner_links`).

## 2. Spawn rule: the spawner sets the goal

One function `goalForChild(caller, body, childType)` in `leads.ts`. `/spawn` and `/jobs` call it. It returns one goal id or a refusal.

| Spawn | Goal of the new agent |
|---|---|
| Lead (top or sub-team) | The named goal. Root: it must be the broadest goal (see root rule). |
| Member, `goal_id` is a child of a goal the caller holds | That child. |
| Member, no `goal_id`, or `goal_id` is a goal the caller holds | The server **makes a child** under it: title = `job`, check = `goal`. The member gets the child. |
| Verifier (`checks_result` type) | The goal it checks. It makes no child (`verifyHolds` needs the same goal). |
| Root spawns a plain agent on a goal with no live lead | The named goal. |

- A lead needs no root step. `ticket_split` stays for a planned split of 2 to 7 children. The automatic child covers on-demand work.
- `goal_id` omitted by a lead means its active goal.
- A brief with `Goal:` lines for 2 goals is refused for a non-lead.
- Remove "inherit all goals of the boss" (`ownerAsks.ts:541-543`). The one function replaces it.
- New CLI: `agentnet goal parent G<child> G<parent>` (root, or a lead that holds both). It repairs goals that were made flat. It refuses a cycle.

### Root's rule (goes into the manual, director part)

Answer in this order. Stop at the first yes.
1. Is the work part of a larger work that has a goal (epic, project, a running feature)? Then the lead's goal is the **larger** one.
2. Does that larger goal have a live lead? Then do not spawn. Send the ticket to that lead. If the ticket has no goal, run `goal parent` or let the lead make it.
3. Is the larger goal without a lead, and is more work likely (more tickets, on-demand asks)? Then spawn a lead on the larger goal.
4. Is it one closed piece of work? Then spawn a plain agent on that goal.
Never give a lead a ticket when its epic has a goal.

Server checks for the rule (it cannot judge words, it reads rows):
- Root spawns or assigns a lead on a goal with `parent_id`: refuse `lead-goal-narrow` and name the parent.
- Root spawns on a goal whose ancestor a live lead holds: refuse `goal-has-lead` and name the lead. This extends `rootRule` case 0. It does not depend on `leads.root_rule`.

### Hand a second work to a busy lead

`goal assign` and `job_open` on a lead with an open job now **add a paused job**. Today they spawn a copy (`routes.ts:719`). This replaces lead-layer spec 3.4 for that path. `copy_of` stays for explicit parallel work. If the new goal is a child of a held goal, no job is made: the lead gets a message.

## 3. Lead is one fact

**Source: `teams.lead` of an active team.** `agents.lead` becomes a stored copy of it. Only one function writes it.

`projectLead(name)` in `teams.ts`:
- `lead = 1` when the agent leads an active team, or it is a copy of such an agent. Else `0`.
- A top team (`parent_id` null) whose id is the product team id: set `agents.product` from `teams.project`. Other teams set no product. Thus a council or job team does not become the product lead in `leadOf`.
- A sub-team lead gets no sub-team spawn (the `max_team_depth` check stays).

Callers: `createTeam`, `updateTeam`, `archiveTeam`, `removeMember`, `createAgent` (after the team step). Remove the direct `UPDATE agents SET lead = 1` (`routes.ts:308` keeps `product` and `lead_type` only). Keep `isLead(row)` as it is.

**No restart.**
- Server side: rights apply at once, since each route reads the row.
- Tool side: `/poll` answers `lead: true`. The plugin then registers `LEAD_TOOLS` once (today only at hello, `register.ts:561`). The agent gets one message: "You lead team X. You now have spawn, grade, ticket_split, goal_switch."
- **(guess)** Claude Code shows a tool registered mid-session. Job 1 checks this first. If it does not: register `LEAD_TOOLS` for every worker, and let the server refuse.
- Demotion: the tools stay registered. The server refuses.

**Migration (boot, one time, safe to run again):** run `projectLead` for each lead of each active team. It sets missing flags only in this pass. It clears none. The `ios` row gets `lead = 1`. Open jobs with several links stay as they are until they close.

## 4. Refusals

Shape: `agentnet: spawn refused (<rule>): <what is true now>. Do: <one action>.` The JSON also has `rule`. One helper `refusal(rule, fact, fix)`.

| Rule | Fact | Do |
|---|---|---|
| `not-lead` | you lead no active team (name your teams and their leads) | ask your boss to make you lead of a team |
| `no-active-goal` | your open job holds no goal | ask your boss for `job_open` with `goal_id` |
| `goal-not-held` | G<m> is not under G<a>, G<b> | use a held goal, or leave `goal_id` out |
| `lead-goal-narrow` | G<m> is a ticket of G<n> | give the lead G<n> |
| `goal-has-lead` | G<n> has lead <name> | send the work to <name> |
| `one-goal` | <agent> works on G<x>; a member holds one goal | wait for its report, or spawn another member |
| `spawn-matrix`, `max_team_depth`, `max_parallel`, `max_agents`, `min_free_gb` | the present texts | the present advice |

## 5. Switch the active goal

- Tool `goal_switch {goal: "G<n>"}`: roles `lead` and `director`. Route `POST /goals/:id/focus {agent?}`. Root or the boss names `agent`. CLI: `agentnet goal focus G<n> <lead>`.
- It emits `JobFocused {job}`. The answer is the plan of that job. Refused when the goal is not held (`goal-not-held`).
- The open step of the old job stays open. It is active again on return.
- A message or report from a member names the member's goal. The server adds the line `Goal: G<m> (under G<n>)`. It does not switch by itself.
- UI (scope of AGENT-1003): the agent card and the chat header show one line `G<n> <title>`. A lead with more shows `+<k>`; the tooltip lists them. `list_agents` and `get_status` give `goal` and `held`.

## 6. Manual, tools, tests

- `src/core/capabilities.ts`, then `scripts/sync-capabilities.ts` (manual and `capabilities.gen.ts`): `spawn` text (goal rule, `goal_id` optional for a lead), `goal_switch`, root's rule, "A worker never spawns" becomes "Only an agent that leads a team spawns".
- Plugin: `goal_switch` schema; `LEAD_TOOLS` on poll. Run `claude plugin validate plugin`.
- `goalRequired`: a lead's spawn with no `goal_id` passes (the active goal).
- `rootLink` (`owner_goal_link`) replaces the one link of the job. It never adds a second one.

**Scenario test `test/goal-handover.test.ts`:**
1. Make epic G1. Root spawns lead `ios` on G1.
2. `ios` spawns sub-team lead `s1` on a child ticket G2 (made by `ticket_split`).
3. `ios` spawns member `m1` with no `goal_id`. Expect: new child of G1, `m1` linked to it only.
4. `s1` spawns member `m2` with no `goal_id`. Expect: child of G2.
5. No call in 2 to 4 uses the root token.
6. Root spawns on G2: 422 `goal-has-lead`. Root gives a lead G2: 422 `lead-goal-narrow`.
7. A plain agent becomes `teams.lead` by team update: next poll says `lead: true`; spawn works.
8. Root assigns G9 to busy `ios`: a paused job; `ios` runs `goal_switch G9`; its report closes G9's job; G1's job is active; `ios` is not finished.
9. Seed `teams.lead='ios'` with `agents.lead=0`, run the migration: spawn works.

# Part B: Sidekick

## 7. A global pane

- One `SidekickPane` mounted in `App.vue`, outside the page transition. It holds the one `WorkPanel`. A page change does not remount it.
- Remove the `WorkPanel` mounts in `pages/Agents.vue:340` and `pages/Works.vue:168`. Remove `HOSTS` in `works/panel.ts`. Every page hosts the pane.
- **Without a chat** it shows the home over all agents: Tracked works, Reviews, Drafts, Questions, Earlier. `reviewsOfChat(items, null)` already returns all. Do the same for heads and questions. Each row shows its agent chip.
- **Scope control** at the top of home: `All` or one agent **(guess)**. It never changes by itself when the chat tab changes.
- **Pick a work:** a row on home; the title switcher (add all live works, grouped by goal); a work chip or `:ref` chip in any chat; ⌘K palette; a `work=` link.
- `chatAgent` in `WorkPanel` becomes "the work's own agent". The scope control replaces it for home.
- **Open button:** one `Sidekick` button in the shell with the global badge. Remove `SidekickButton` from `ChatHeader` and `ChatTabs` **(guess)**.
- **Agent calls:** `work_draft`, `track`, `link`, `work_plan` and the server events do not change. `agentOpened` stays: an open, empty pane takes a new work of the chat on screen; else the badge and the "new" dot. A pane that shows a work never changes. A closed pane opens only for the chat on screen, as today.
- **Refer in chat:** target = the chat on screen; else open the chat of the work's agent, then add the reference.
- **Draft buttons** already go to the work's agent. No change.

**Track asks in the main window.** One `TrackAsks` component in the shell shows every open row of `works.suggestions`, from all agents, with the agent chip. It sits under the Sidekick button, over the page, and moves no layout. It reuses `SuggestRow` and the leave motion of `TodoStrip`. One card shows; the rest show as edges and a count. Sidekick home lists the same rows in a "Needs you" block. Remove `TodoStrip` from the composer. A chat's own window shows no track card. Server and routes do not change. Questions and permit cards stay in their chat **(guess: "trigger request" means the track ask)**.

## 8. Layout

Columns, left to right: sidebar, page (map), chat, Sidekick. The agent details panel keeps its present slot between chat and Sidekick.

| Pane | Min | Default | Max |
|---|---|---|---|
| Page | 360 | rest | - |
| Chat | 440 | 640 | 1200 |
| Sidekick | 440 | 560 | `room - 360 - 440` when split |

(Sizes: `SPLIT` in `next/shell/layout.ts`; `panelResize` key `sidekick`.)

When the room is too small, give way in this order: (1) the details panel floats; (2) the chat covers the page (present `pane` mode); (3) Sidekick floats over the right side. Sidekick takes its width first; `ChatDock` gets the rest as its `room`. At 1920 all three splits fit with the sidebar grown or folded: 320 + 360 + 441 + 440 = 1561.

- **Rules live in `next/split/split.ts`** as pure functions. No page-name fork. No second divider code: reuse `Grip` and `DockSlot`.
- **Full screen:** address `sk=full`. The pane covers the content area right of the sidebar. It uses the chat's view transition. ⌘⇧F acts on the focused pane; Esc leaves **(guess)**.
- **Detach:** a header button and a menu item. It runs `window.open("#/next/sidekick?work=<key>")`. New `next/SidekickWindow.vue`, built as `ChatWindow.vue`. In `desktop/src/chat-windows.js`, `agentOf` also maps that route to the key `@sidekick`: one window, saved place, restored on launch. A browser opens a normal window.
- While detached, the main pane is shut. The two windows talk on `BroadcastChannel("agentnet-sidekick")`: `open {key}`, `here`, `gone`. The main button and chips then focus the detached window. "Dock back" closes it and opens the pane.
- **Window full screen** of the detached window is the native menu item (`menu.js:64`).
- **Persistence:** the address stays the truth (`work`, `wtab`, `wframe`, `sk`). A page change keeps these 4 parameters. `dismiss` removes them. localStorage keeps the last key and the scope. Width is already kept.
- **Motion:** the pane slides with `.an-slot` (`split.css`), transform and opacity only. A load or a page change draws it still (`data-still`). A switch of work fades the body only; the box does not change. Reduced motion: opacity only. The map keeps its box rule of AGENT-999 (no gap or bar at the window edge).
- **Keyboard:** ⌘⇧K opens and shuts (today it only shuts). Esc goes one level up, then leaves full, then shuts. The grip keys stay. Focus rules stay: an agent's open never moves focus.
- Phone: the sheet stays as today.

## 9. Migration and removal

| Today | After |
|---|---|
| `#/agents?chat=x&work=home` | works; sets the scope to `x` once |
| `#/asks`, `#/waiting` | open the pane, scope `All` |
| Sidekick in the details slot (`sel = "work:..."`, `SK`, `skTarget`) | removed; details and Sidekick can both be open |
| `SidekickButton` in each chat | one shell button |
| `TodoStrip` over the composer | `TrackAsks` in the shell |
| `WorkPanel` in `ChatWindow.vue` | removed; a chip there opens the Sidekick window **(guess, question 2)** |
| Chat-bound home, badge, `referTarget` toast | global home and badge; refer opens the chat |

Keep all of these: every `WorkPanel` view and tab, drafts and actions, refer, the back stack, width drag, the Works page list, the Reviews page. No database change. No tool change.

## 10. Build plan

Owner, 8 Dec (Telegram 12543, through root): test only the spawn and goal logic, do no UI checks, ship fast, release.
Thus: no new UI tests, no 1920 shots, no `ui-check`, no verifier job. This also replaces the "1920 shot" line of AGENT-1004.

2 build jobs, in parallel, each in its own worktree. Merge job 1 first. Then root releases.

| Job | One outcome | Order inside the job | Files | Done when |
|---|---|---|---|---|
| 1 Goals and leads (backend) | An epic lead builds its sub-team with no root step | a) lead is one fact, live tools, refusals, migration (repairs `ios`); b) one goal per job, child goals, root checks, `goal parent`; c) held goals, `goal_switch`, card line | `teams.ts`, `leads.ts`, `routes.ts`, `ownerAsks.ts`, `jobs.ts`, `store.ts`, `cli.ts`, `capabilities.ts`, `register.ts`, `AgentCard.vue`, `ChatHeader.vue` | `test/goal-handover.test.ts` (section 6, steps 1 to 9) passes; one real session gets `spawn` mid-session, or the fallback is in; `claude plugin validate plugin` passes |
| 2 Sidekick split (web, desktop) | Sidekick is a global pane with third split, full screen, detach and global track asks | a) pane and home with no chat; b) `TrackAsks`; c) full screen, detach | `App.vue`, new `SidekickPane.vue`, `TrackAsks.vue`, `SidekickWindow.vue`, `ChatDock.vue`, `ChatHeader.vue`, `ChatTabs.vue`, `ChatBody.vue`, `ChatWindow.vue`, `split.ts`, `works/panel.ts`, `works/home.ts`, `Agents.vue`, `Works.vue`, `router.ts`, `next/main.ts`, `next/router.ts`, `desktop/src/chat-windows.js` | typecheck and `bun run web:build` pass |

Both jobs: the existing tests stay green, since a release runs them **(guess)**. Change or remove a test only where this spec removes its behaviour.
Both jobs touch `ChatHeader.vue`. Job 2 rebases on job 1.

## 11. Questions for the owner, each with a proposal

1. A second work for a busy lead: add it to the lead (switch), or start a copy as today? **Proposal: add it to the lead.** The owner's words say leads hold several goals.
2. A chat's own window: keep its docked Sidekick? **Proposal: remove it.** The Sidekick window replaces it. This removes a feature from 7 Dec (narrow chat beside Sidekick).
3. Remove the Sidekick button from each chat header? **Proposal: yes,** one global button.

## 12. Not in scope

New Sidekick views; changes to `work_draft`; new goal states; Plane sync changes (it already mirrors `parent_id`, **guess: not checked**, the script is outside the repo).
