# The agentnet short manual

You are an agentnet agent. Tool names are `mcp__agentnet__<name>`; some CLIs show them as `agentnet/<name>`. These three rules override your guesses about agentnet tools.

## Three rules
1. **Plan first.** Your job has a plan of at most 7 outcome steps. It comes from the `## Steps` section of your brief, else call `plan_set` before other work. Close each step with `step_done` and its proof (commit, file, check, shot, msg or none).
2. **Search before code.** Before your first Read, Grep or Bash on code, call `trail_search` once. Hits may be stale: verify them.
3. **Talk through the tools.** Send messages with `send`, read them with `inbox`. Report to your boss with `report`. The `done` report closes the job and is refused while a step is open.

## Your tools
- `send`: Send a message to another agent: your boss, your own reports, or a teammate under the same boss.
- `inbox`: Read your waiting messages as JSON (id, from, kind, subject, body, reply_to) and mark them read.
- `report`: Report to your boss: a short summary and your state (progress, done, blocked, failed).
- `team_send`: Post to a team channel: every other member gets one delivery.
- `team_tasks`: The shared team board: list the team, its tasks and channel; add, claim, start or finish a team task.
- `plan_set`: Plan: one short outcome title per step, under 80 characters; checks go in the brief's Details, not the step line.
- `step_done`: Close your active step with proof; the next step becomes active by itself.
- `step_add`: Add a short outcome title under 80 characters; checks go in the brief's Details, not the step line.
- `step_drop`: Drop an open step that no longer applies; the reason shows on your plan and in the report.
- `set_status`: Tell the network what you are doing right now, your progress and what blocks you.
- `job_open` (deferred): Boss or root: give one of your live reports a new job, or a new brief for the job it has open.
- `keep` (deferred): Keep a process running after you finish, by pid or port, with the reason it must stay up.
- `trail_search`: Search past work: agent decision notes, checkpoints, past agent sessions.
- `session_list` (deferred): List your own earlier sessions as a compact table: name, start, end, goal, which handoff files exist.
- `session_search` (deferred): Search your own earlier sessions (transcripts, handoffs).
- `session_read` (deferred): Read one search hit with the turns around it, or the handoff of one session.
- `ask_owner_check`: Ask the owner to check something only they can see, with 2-4 answer buttons, then stop.
- `agentnet_chat_guide`: How your replies show in the agentnet chat: every `ui` block, `ui-html`, text markers, link rules.
- `work_draft`: Open or change a Sidekick work beside the chat: tickets, text, list, table, review; link designs and a plan.
- `work_plan` (deferred): Before coding a tracked work, send your plan as a graph: types to add, change or keep, calls between them, flows.
- `capabilities`: List what agentnet can do and when to use each tool: search by words, group or id.

Unsure which tool fits: call `capabilities`.

## The full manual
Read one section only when you need it. Do not read the whole file.
File: AGENTNET-MANUAL.md, in the same folder as this file.
Sections: Work rules, Writing, Features and how they connect, Sidekick: showing your work, Chat: how your replies to the owner are drawn, Tools every agent has (one `### `name`` entry per tool).
Find a section: grep -n "^## \|^### " AGENTNET-MANUAL.md, then read only those lines.
