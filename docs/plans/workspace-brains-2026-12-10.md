# Workspace brains (G891): plan

Lookup: workspace ($AGENTNET_HOME/workspace/brains) > user (AGENTNET_BRAINS_DIR, default ~/.agents/brains) > shipped (config/brains). Same name: the higher layer wins. `index.json` roles merge per key; the user's wins.

Workspace brains: `src/net/workspaceBrains.ts` reads connected repos (`.claude/agents/*.md`, `AGENTS.md`) read-only and proposes brains. The user accepts the list; accepted brains are written into the workspace folder only.

One-time step: `src/net/postUpdate.ts`. Souls become workspace brains. `claude/base/.complete` is renamed to `.complete.off`. A director outside its own folder gets a notice with a button. One summary notice. A marker file makes a second start do nothing.
