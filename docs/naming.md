# Naming teams and agents

- **Team name** is the title of the epic or project the team works on. Use plain words, at most 40 characters, cut at a word.
  The server sets it when a lead starts: `Task-time estimator`, not `agentnet-product-lead-1`.
- **Agent name** is the role and a counter (`backend-dev-3`), or a fixed identity name the owner chose. It stays on the agent and is never the team name.
- **The id never changes.** A team id and an agent name are stable keys for routes, members and goals. A rename changes the shown name only.
- **Set a name yourself.** Spawn with `name` for an agent. Spawn a lead with `team_name` for its team (it replaces the epic title).
- **Where each shows.** The map, the teams list and the chat show the team name. The id shows in links, API paths and `team` fields.
- **Old teams.** On boot, a lead team that still shows its id takes the title of the epic its lead holds (`src/net/teamNames.ts`). The migration is safe to run again.

The same rules are in the agent manual (`plugin/AGENTNET-MANUAL.md`, section "Naming: teams and agents"), which every agent reads.
