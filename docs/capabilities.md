# agentnet capabilities

Generated from `src/core/capabilities.ts` by `bun scripts/sync-capabilities.ts`. Do not edit by hand.

| id | group | roles | load | since | what it does |
|---|---|---|---|---|---|
| `send` | messaging | worker, director, scan | start | 0.8.0 | Send a message to another agent: your boss, your own reports, or a teammate under the same boss. |
| `inbox` | messaging | worker, director, scan | start | 0.8.0 | Read your waiting messages as JSON (id, from, kind, subject, body, reply_to) and mark them read. |
| `report` | messaging | worker, director, scan | start | 0.8.0 | Report to your boss: a short summary and your state (progress, done, blocked, failed). |
| `team_send` | messaging | worker, director, scan | start | 0.8.0 | Post to a team channel: every other member gets one delivery. |
| `team_tasks` | messaging | worker, director, scan | start | 0.8.0 | The shared team board: list the team, its tasks and channel; add, claim, start or finish a team task. |
| `plan_set` | plan | worker, director, scan | start | 0.8.0 | Plan: one short outcome title per step, under 80 characters; checks go in the brief's Details, not the step line. |
| `step_done` | plan | worker, director, scan | start | 0.8.0 | Close your active step with proof; the next step becomes active by itself. |
| `step_add` | plan | worker, director, scan | start | 0.8.0 | Add a short outcome title under 80 characters; checks go in the brief's Details, not the step line. |
| `step_drop` | plan | worker, director, scan | start | 0.8.0 | Drop an open step that no longer applies; the reason shows on your plan and in the report. |
| `set_status` | plan | worker, director, scan | start | 0.8.0 | Tell the network what you are doing right now, your progress and what blocks you. |
| `job_open` | plan | worker, director, scan | deferred | 0.8.0 | Boss or root: give one of your live reports a new job, or a new brief for the job it has open. |
| `task_add` | plan | worker, director, scan | deferred | 0.8.0 | Old name, kept for running agents: use plan_set or step_add. |
| `task_start` | plan | worker, director, scan | deferred | 0.8.0 | Old name, kept for running agents: not needed, the next open step is active by itself. |
| `task_done` | plan | worker, director, scan | deferred | 0.8.0 | Old name, kept for running agents: use step_done, which takes the proof. |
| `keep` | plan | worker, director, scan | deferred | 0.8.0 | Keep a process running after you finish, by pid or port, with the reason it must stay up. |
| `generate_image` | chat | worker, director, scan | deferred | 0.8.0 | Make one image, or edit or combine reference images, and save it in your own agent folder; the answer is the full path. |
| `trail_search` | trail | worker, director, scan | start | 0.8.0 | Search past work: agent decision notes, checkpoints, past agent sessions. At most 3 compact hits. |
| `session_list` | trail | worker, director, scan | deferred | 0.8.0 | List your own earlier sessions as a compact table: name, start, end, goal, which handoff files exist. |
| `session_search` | trail | worker, director, scan | deferred | 0.8.0 | Search your own earlier sessions (transcripts, handoffs). At most 5 ranked hits of about 300 characters, plus a total. |
| `session_read` | trail | worker, director, scan | deferred | 0.8.0 | Read one search hit with the turns around it, or the handoff of one session. At most 4 KB a call; offset pages. |
| `ask_owner_check` | owner | worker, director, scan | start | 0.8.0 | Ask the owner to check something only they can see, with 2-4 answer buttons, then stop. |
| `agentnet_chat_guide` | chat | worker, director, scan | start | 0.8.0 | How your replies show in the agentnet chat: every `ui` block, `ui-html`, text markers, link rules. |
| `work_draft` | sidekick | worker, director, scan | start | 0.8.0 | Open or change a Sidekick work beside the chat: tickets, text, list, table, review; link designs and a plan. |
| `work_plan` | sidekick | worker, director, scan | deferred | 0.8.0 | Before coding a tracked work, send your plan as a graph: types to add, change or keep, calls between them, flows. |
| `capabilities` | admin | worker, director, scan | start | 0.8.8 | List what agentnet can do and when to use each tool: search by words, group or id. |
| `propose_lesson` | admin | director | deferred | 0.8.10 | Root: add a lesson to a brain as a candidate; the next eval batch keeps or removes it. |
| `propose_skill` | admin | worker, director, scan | deferred | 0.8.0 | Propose a skill for your line: name, summary and files [{path, content}], 64 KB in total. |
| `propose_rule` | admin | worker, director, scan | deferred | 0.8.0 | Propose a rule (20-300 chars). target line: for your own line; target house: for every agent, the owner decides. |
| `list_agents` | agents | director | start | 0.8.0 | Root: one compact row per agent (name, life, state, model, boss, goal, doing, cost), newest first. |
| `get_status` | agents | director, lead | start | 0.8.0 | Root, or a lead for its own members: one live agent's whole status snapshot and its last events (at most 50). |
| `spawn` | agents | director, lead | start | 0.8.0 | Root, or a lead of a team for its own goals: create a new agent and start it. Picks model, effort and persona. |
| `plan_spawn` | agents | director | start | 0.8.0 | Root: where a new agent would land (name, boss, team, model, effort, persona, lead type), with no side effects. |
| `grade` | agents | director, lead | start | 0.8.0 | Root, or a lead for its own members: grade a closed job of an agent (1-5) for its scorecard. |
| `despawn` | agents | director | start | 0.8.0 | Root: retire an agent (token revoked, session closed). |
| `review_list` | agents | director | start | 0.8.0 | Root: the auto grades waiting for review. A done report gives a provisional grade. |
| `confirm` | agents | director | start | 0.8.0 | Root: accept an agent's auto grade as your own; it leaves the review list. |
| `ask_close` | agents | director | deferred | 0.8.0 | Root: close an open ask of an agent (a boss message it answered without reply_to, or one that no longer matters). |
| `list_checks` | owner | director | deferred | 0.8.0 | Root: owner checks (state pending/answered/closed, answer, close_reason). Default pending only, 25 per call. |
| `owner_goals` | owner | director | deferred | 0.8.0 | Root: the owner's goals (messages that ask for work) with items, links and proof. 8 per call. |
| `owner_goal_link` | owner | director | deferred | 0.8.0 | Root: link an agent's current job to owner goal G<n>; its plan steps become the goal's items. |
| `ticket_split` | owner | director, lead | deferred | 0.8.0 | Root, or a lead for its own work: split work G<n> into child tickets, each with a check line and an optional sub-team. |
| `goal_switch` | owner | director, lead | deferred | 0.8.0 | A lead that holds more than one goal: make one of them the active goal. Answers that job's plan. |
| `owner_goal_drop` | owner | director | deferred | 0.8.0 | Root: drop an owner goal that is not work or no longer wanted. |
| `owner_item_link` | owner | director | deferred | 0.8.0 | Root: point an item of the owner's own list at a step of an agent's current job. |
| `owner_item_done` | owner | director | deferred | 0.8.0 | Root: close an item root did itself, with proof that checks out. |
| `adopt_facts` | admin | scan | deferred | 0.8.0 | Setup scan only: the facts collected from the workspace (signals, repos, roots). Read-only. |
| `adopt_report` | admin | scan | deferred | 0.8.0 | Setup scan only: submit the findings; a newer report replaces the old one. |
| `adopt_apply` | admin | scan | deferred | 0.8.0 | Setup scan only: apply the setup once the owner said yes in this chat. Backups are kept. |
| `route:capabilities` | admin | worker, director, scan | deferred | 0.8.8 | GET /api/v1/agentnet/capabilities: the registry rows for the caller's role. |
