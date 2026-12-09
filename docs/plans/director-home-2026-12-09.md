# G901 director home: plan

Goes: Adopt choice in first run; director modes adopt and scan (adopt code is hidden, not deleted).
Changes: server and service cwd = AGENTNET_HOME with no .env autoload; director always in $AGENTNET_HOME/director with its own .claude/settings.json hooks; repo registry and map repo teams; worktree job agents; login gate; RAM wording and scaling; handoff permission.
Stays: plugin install through the Claude CLI; agent-import code (not reachable from first run).
