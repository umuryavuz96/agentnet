# Live proof of the built-in browser set (AGENT-1193 job 4)

Run it after root merges the branch and the service restarts. A verifier agent runs it. The verifier is not the builder.
Do not read token files. Use only the tools of your own session.

## Setting
`builtin_toolsets` in `base/setup.json` (per set):
- absent: the `browser` set is on (the default).
- `["browser"]` or `["browser","echo"]`: those sets are on. `true`: all sets. `false` or `[]`: all off.
Back to off: set `"builtin_toolsets": false`. The next poll of each agent sends an empty list. Calls answer 404. The old `browser-<name>` servers are unchanged.

## A. Agent with a browser grant (the verifier needs `browser` in its own setup, with the browser `main` or one with a label)
Restart the session of the verifier first (or wait one poll after a setup change), so `mcp__agentnet__browser_*` shows in the tool list.

1. List tools: `ToolSearch` query `browser_navigate`. PASS: `mcp__agentnet__browser_navigate`, `browser_snapshot`, `browser_click`, `browser_type` exist. No `browser_evaluate`, no `browser_run_code_unsafe`.
2. Call `mcp__agentnet__browser_navigate` with `{"url":"https://www.amazon.nl/"}`.
   PASS: the answer holds `Page URL: https://www.amazon.nl/` and a `Page Title:` line that is not empty.
3. Call `mcp__agentnet__browser_snapshot` with `{}`. PASS: text with page content, no error.
4. Call `mcp__agentnet__browser_tabs` with `{"action":"list"}`. PASS: a list that shows the tab.
5. If the setup has two browsers: call `browser_navigate` without `account`. PASS: error text "Two or more accounts are set up: <list>". Then `browser_account` with `{}` lists the names, and `{"use":"<name>"}` selects.
6. Call `browser_navigate` with a site outside the grant. PASS: an error answer that names the site (the gate refused it).
7. Check no browser window opened on the screen and that `ps -ax -o args | grep playwright/mcp` shows no token (the token is in the env of the child, never in args).

## B. Agent with no browser grant (any other worker whose setup has an empty `browser` field)
1. Call `mcp__agentnet__browser_navigate` `{"url":"https://www.amazon.nl/"}`. The tool may be missing from its list: that is PASS too.
   If the tool is there (session started with a grant, grant removed later): PASS = answer `browser_navigate is no longer in your setup. Tell your boss if your task needs it.` (HTTP 403).
2. PASS = no page title is returned.

## C. Setup change without a restart
1. Take a worker W with no grant. Add `"browser": ["<name>"]` to its `types/<type>/setup.json`.
2. Wait one poll (a few seconds). PASS: W sees `mcp__agentnet__browser_navigate`.
3. Remove the grant. PASS: the next call answers "no longer in your setup", and `ps` shows no `@playwright/mcp` child for W.

## D. Switch off
Set `"builtin_toolsets": false` in `base/setup.json`. PASS: the call of step A2 answers "built-in tool sets are off on this service". Set it back after.

Report each step as PASS or FAIL with the tool answer pasted.
