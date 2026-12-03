# Jira hover card stays empty: which cause is it?

Run on the laptop, in this order. Stop at the first line that explains it.

1. **Which server does the session have?** In Claude Code run `/mcp`. Look for an Atlassian server (`claude.ai Atlassian`, or `atlassian` / `jira` in the name).
   Not listed or not connected: no plugin can read the ticket. Connect it, then start a new session.
2. **Does the plugin know it?** In the agentnet web app open the agent's MCP list; the Atlassian server must show there. The service log line
   `[link-card] no card for <url>: no live agent has a jira server (servers reported: ...)` lists what each agent reported.
   Empty list for the agent: the session predates the upgrade to 0.8.4 or the server joined after 20 s. Restart the Claude Code session.
3. **Did the read run and fail?** Service log (`grep "\[link-card\]"` in the agentnet service log), after hovering the chip once:
   - `Forbidden` / `scope` / `401`: sign-in of the Atlassian MCP lacks `read:jira:agent-interface`. Reconnect it.
   - `Invalid cloudId` on all tries including the id from `getAccessibleAtlassianResources`: the site is not in the signed-in account.
   - `no card in answer (keys ...)`: the answer shape changed. Send that line to us.
   - `gave up after 3000 ms`: the server is slow; hover again after a minute.
4. **No `[link-card]` line at all** after a hover: the chip's chat has no live agent with the server and the link was never met by a plugin; ask the agent to write the ticket link again in a new reply.
