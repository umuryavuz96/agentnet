# Built-in tool sets: one browser tool set, chosen by agent id (AGENT-1193, goal G1001)

Status: design only, no code. Written 2026-12-13. Nothing here is tested on a live agent. Each claim says if it is read from code, read from a doc, or a guess.

**Goal in one line:** an agent calls `browser_*` tools in agentnet's own MCP. The server reads the agent's token, finds its setup, and picks the browser, the account and the grants. The agent never sees a browser name. The same way serves other tool sets (history first).

## 1. What exists today (read from code)

| Part | Where | Fact |
|---|---|---|
| Token to agent | `src/net/routes.ts:118` `agentByToken(t)` | One bearer token is one agent row (`name#gen`). The gate, the connections gateway and every `/v1/agentnet` route use it. |
| Setup of an agent | `agentEnv.ts` `readDef`, `agent-config.ts` `buildEnv` | `agents.env_def` holds the path of the setup. Fields: `servers`, `connections`, `browser` (items `"<service>"` or `"<browser>/<service>"`). Read again at each call by `browser/join.ts` (`sites`, `reach`) and `connections/grants.ts`. |
| Browser tools now | `agentEnv.ts` `browserEntry`, `browserServer` | Each browser name in `browser` becomes one MCP server `browser-<name>` in the agent's `.claude.json`. It is `@playwright/mcp` (stdio, started by Claude Code) with `--cdp-endpoint ws://HOST:PORT/browsers/<name>/cdp`. The token goes in env `PLAYWRIGHT_MCP_CDP_HEADERS`, read from `$AGENTNET_TOKEN_FILE`. Tools: `mcp__browser-<name>__*`. |
| The gate | `src/net/browser/gate.ts` | A WebSocket CDP gate. It checks the token, filters CDP methods by name (`TAB`), strips cookies, and holds each new tab. Playwright is only a client of it. |
| Account text | `agentEnv.ts` `browserText` | The start text names each `browser-<name>` and says "ask your boss" when two exist and the task names none. |
| Connections | `connections/gateway.ts` | `/connections/<name>/mcp` is an MCP address hosted by agentnet. It checks token and grant, cuts `tools/list`, proxies the rest to the service. This is the model to copy. |
| agentnet's own tools | `plugin/claude/hooks/register.ts` | The plugin (a Claude Code mod) calls `$.tool.register` for `WORKER_TOOLS`, `ROOT_TOOLS`, ... after `hello`. Each tool maps to a server route (`ROUTES`). A lead gets `LEAD_TOOLS` later in the same session (`register.ts` poll loop, "Made lead after hello"). So Claude Code accepts new tools during a session through this path. |
| Tool list source | `src/core/capabilities.ts`, `docs/capabilities.md`, `plugin/shared/capabilities.gen.ts` | One list of tools with roles, `isDeferred`, descriptions. The manual is generated from it. |

## 2. Two other products (docs, not run)

- **Claude Code** ([MCP docs](https://code.claude.com/docs/en/mcp), summary in `docs/research/harness-tool-discovery-2026-12-03.md` S1, S15): the built-in tool set is fixed. More tools come from MCP servers set per config or per session. MCP tools are deferred (names only, found by ToolSearch). A server that declares `tools.listChanged` and sends `notifications/tools/list_changed` gets its list refreshed in the session. Sub-agents get a `tools` allow list.
- **OpenAI Agents SDK** ([tools](https://openai.github.io/openai-agents-python/tools/), same file S13c/S14): hosted tools and MCP are two kinds of one tool list. The list is built per run from the agent object, with `defer_loading` and namespaces. "Instructions" can be a function of the run context (S13b).
- **Cursor:** not read. Its docs address redirected to another domain, and I did not follow it. Not used as a source.

What we take: the harness does not care who hosts a tool. The list is per session, built by the owner's code (the agent object, or the MCP server). So agentnet hosts the list and builds it from the agent id.

## 3. Decision 1: tool names, and proxy or own

### Names (all under `mcp__agentnet__`, same as `send`, `report`)

Same names as Playwright MCP, with `browser_` already in them. No account in the name.

| Tool | Parameters | Note |
|---|---|---|
| `browser_account` | `use?: string` (a label) | No `use`: lists the labels this agent may use, with the label now selected. With `use`: selects it for this agent. Only exists when the setup has 2 or more browsers. |
| `browser_navigate` | `url`, `account?` | Gate refuses a host that is not in the grant. The refusal text says so in plain words. |
| `browser_snapshot` | `account?` | Accessibility tree with refs. |
| `browser_click`, `browser_type`, `browser_fill_form`, `browser_select_option`, `browser_hover`, `browser_press_key`, `browser_wait_for`, `browser_navigate_back`, `browser_handle_dialog`, `browser_tabs`, `browser_take_screenshot`, `browser_console_messages`, `browser_network_requests` | Playwright's own parameters, plus `account?` | Same as the Playwright MCP of today's setups. |
| not offered | `browser_evaluate`, `browser_run_code_unsafe`, `browser_file_upload`, `browser_drag` and `browser_drop` | Reason: they reach past the gate's method list (`gate.ts` `TAB` leaves out uploads and cookies). First version: leave out what the gate leaves out. Add one at a time with a gate test. |

`account?` is on every tool so an agent can name the account in one call, without a second call. If it is omitted, the selected account is used (see 4).

### Proxy or own?

| | A. Proxy Playwright MCP (recommended) | B. Own implementation over the CDP gate |
|---|---|---|
| What | The server starts one `@playwright/mcp` child per agent and browser, with the same flags and env as `browserEntry` today. It forwards `tools/call` and returns the answer. The tool list is Playwright's list filtered by an allow list. | agentnet writes each tool: snapshot, refs, click by ref, screenshots. |
| Cost to build | Small. The child, the gate path and the token-in-env are already built and tested (`browser-join.test.ts`, `gate.test.ts`). New code: a child pool, a filter, a router. About 1 job. | Large. The hard part is the snapshot with stable refs and the actions on them. Playwright is the code that does it. Many jobs, and a new bug source. |
| Cost to run | One Node child per active agent and browser. Memory per child: not measured. Idle child closes after N minutes. | One in-process client per agent. Lower. |
| Risk | A Playwright version changes names or schemas. Fix: pin the version (the library entry has `npx @playwright/mcp@latest`; pin it) and keep a snapshot test of the name list. | Tool quality is below Playwright. |
| Gate | Unchanged. The child connects with the agent's own token. | Unchanged. |

**Decision: A.** Reason: the gate is the security boundary and it is the same in both. A buys the tool quality for one job. B buys only a smaller process count. The tools stay "Playwright's own, proxied": the filter and the rename of nothing (names stay `browser_*`) mean the model's habits and the current docs still fit.

## 4. Decision 2: account choice for an agent with 2 browsers

Rule, in order:
1. The server lists the agent's browsers from its setup (`namedIn(readDef(setup))`, as `join.ts` does).
2. Each browser has an owner **label** (`getBrowser(b).label`, set by the owner on the Connections page). The agent sees the label as a short **slug**: lower case, `[a-z0-9-]`, at most 20 characters ("work", "personal"). A clash in one agent's list gets `-2`. The browser id never leaves the server.
3. One browser: it is used. No `account` parameter has any effect, `browser_account` is not offered.
4. Two or more browsers and no account selected, and a call without `account`: the call **fails** with the text "Two accounts are set up: work, personal. Call `browser_account` with one of them, or pass `account`." No guess. This keeps today's rule ("ask your boss"), now in the tool and not only in the start text.
5. `account` or `use` with a name not in the list: fail, with the same list. The check is against the setup at the moment of the call.
6. The selection is kept by the server for the agent id until the agent restarts or its setup changes the list. It is not a file the agent can write.

## 5. Decision 3: a setup change without a restart

Facts:
- Grants (sites, browsers) are already read at each call (`join.ts`: "Everything is read at each call: a change counts at once"). So a **removal** or a narrower grant works at once with no tool change: the next call is refused with a plain text.
- A tool **added** in a session works through `$.tool.register` (the lead path in `register.ts`).
- A tool **removed**: no unregister was found in the plugin code or `plugin/claude/types/index.d.ts`. Not tested.
- MCP `list_changed` works for Claude Code per its docs (S1), but needs a stream from the server to the client. The connections gateway answers `GET` with 405 today, so it sends none.

Design:
1. `hello` and the `/poll` answer carry `toolsets: [{ name, tools: [{ name, description, inputSchema, readOnly, deferred }] }]`, computed by the server from the agent id. The plugin registers each tool it does not have yet (generic loop, no browser code in the plugin).
2. When a setup changes (the existing file watch that already rebuilds needs), the server marks the agent. The next poll carries the new `toolsets`. The plugin registers what is new. This is the same step as "made lead after hello".
3. A tool that the setup no longer gives stays in the list but every call answers "this browser is no longer in your setup". The start text for the next session is right again. This is acceptable: no model reads a tool it was told is gone as a trap, and the answer is plain.
4. Fallback if the registration path cannot do images (see risks): host the set as an MCP address `/toolsets/mcp` like the gateway, and add the `GET` stream with `listChanged`. More work, same server side.

## 6. Decision 4: which tool sets become built-in

**Rule.** A tool set is built-in when all three hold:
1. Its data or its authority lives in agentnet (the gate, the history, the plan, the grants), not in an owner service.
2. Who may use it follows from the agent id and its setup, and the server can check it at each call.
3. It needs no secret of the owner inside the agent's process.

A tool set stays an owner MCP server (`servers`) or a connection (`connections`, through the gateway) when the owner's service holds the data (Jira, Plane, Gmail, Home Assistant, Cronitor, `house`). Reason: the tools and their names are the service's. agentnet only guards the key and the grant, and the gateway already does that.

One registry, one entry per set (CLAUDE.md rules 2, 3, 4): `{ name, tools, offered(agent) }`. No branch on a set name in other code. `offered(agent)` reads the setup: `browser` set when `browser` is not empty; `history` for every agent by the base unless `off`.

| Set | Built-in? | Reason |
|---|---|---|
| `browser` | yes (this spec) | rule 1, 2, 3. |
| `history` | yes, first after the browser | `trail_search` is already built in. Add `history_search` (a query, the agent's own sessions or its project) and `history_read` (a session id, a page). The server reads transcripts by agent id. Rule 1 and 2 hold. |
| work tools (`send`, `report`, ...) | already | they are the first built-in set. |
| `connections` | no | the gateway stays. It is the right shape for services. |
| Playwright for a plain local page (`playwright` in a type's `servers`, no browser grant) | stays an owner server | no agent data, no gate. |

The setup gets no new field for `browser`: the `browser` field already says it. A new optional field `toolsets` (names) is added only when `history` needs an `off`. Not before.

## 7. Migration: at most 5 build jobs, each reversible

Switch for all of it: `"builtin_toolsets": true` in `base/setup.json` (a base field, one source). Default off until job 4. With it off, everything works as today.

**Job 1: probe and registry (no browser).**
Build: a toolset registry in `src/net/toolsets/` (one entry type), `hello` and `/poll` carry `toolsets`, and the plugin registers any tool it does not have. Add a probe set `echo` for tests only. Probe on a scratch server (not :3096): does a tool registered by the plugin return an image? Can a tool be removed or changed? Does a mid-session register show to the model?
Check: `bun test` passes; `claude plugin validate plugin/claude` says "Validation passed"; a test shows an agent with `echo` in its setup sees `mcp__agentnet__echo` and one without does not; the probe answers are written in the job's report. Undo: the switch off.

**Job 2: browser set, proxy.**
Build: the `browser` set. A child pool: one `@playwright/mcp` per (agent, browser), started on the first call with the agent's token in env (same as `browserEntry`), closed when idle, closed when the grant goes. The filter and the account rule of section 4. The version of `@playwright/mcp` is pinned.
Check: a test with two fake browsers (the fixtures in `src/net/browser/`): an agent with one browser navigates a granted fake site; a refused site fails; an agent with two accounts and no `use` fails with the list; `use` then works; an agent with no browser has no `browser_*` tool; the name list equals a stored snapshot. Undo: the switch off, the old `browser-<name>` servers still exist in this job.

**Job 3: live setup change.**
Build: the mark and the new `toolsets` in the next poll (section 5), and the per-call recheck.
Check: a test starts an agent with no browser, adds one to its setup, and in under one poll interval the tool is there; removes it and the next call answers "no longer in your setup"; the child is closed. Undo: the switch off.

**Job 4: turn it on for `browser`.**
Build: with the switch on, `resolveDef` stops adding `browser-<name>` servers, `browserText` is rewritten to describe `browser_account` and the labels, and the `allow` entries `mcp__playwright` and `mcp__browser-*` in setups get the new names. A verifier agent (not the builder) runs a real agent through a sign-in-free fake site, with `ui-check` not needed (no UI) and the smoke of the browser test.
Check: `bun test`; the verifier reports PASS with its own run, and the `browser` tools of a real agent show only `mcp__agentnet__browser_*`. Undo: the switch off; the old servers come back at the next start.

**Job 5: history set, docs, remove the old path.**
Build: `history_search` and `history_read`, the entry in `docs/capabilities.md` (the generated manual), and after one week with the switch on and no regression, delete `browserEntry` and the old server code.
Check: `bun test`, `claude plugin validate plugin/claude`, `bun run scripts/sync-capabilities.ts` leaves no diff, and a test that an agent cannot read another agent's history. Undo: the delete is the last commit; revert it.

## 8. Risks

1. **Images and big answers through `$.tool.register`.** `ANSWER_MAX` is 60 000 bytes of text today. A screenshot is an image block. Not known if the registration path returns one. Job 1 probes it. If not: use the MCP address (section 5, point 4). This is the biggest unknown.
2. **No unregister.** A removed tool stays in the list until the session ends. Accepted (section 5, point 3).
3. **A session without the plugin** (an old Claude Code, below 2.1.293, or a start without the mod) has no built-in tools at all. The old `browser-<name>` servers are the fallback for an agent whose `hello` does not report the capability. Keep both paths until job 5.
4. **Child process count.** A Node child per active agent and browser. Not measured. Close when idle, and cap the pool.
5. **Playwright version drift.** Pin; a snapshot test of names.
6. **Token in the child.** The token goes in the child's env, never on a command line (same rule as `backend-dev-15`'s 2026-12-12 fix). The child runs as the server's user: a program of that user can read it. Same limit as today and as the browser design says ("an agent on the same Mac user can read the sign-in folder"). Unchanged by this spec.
7. **Permission names.** Setups that allow `mcp__playwright` or `mcp__browser-google` must change in job 4, or the agent gets permission questions.
8. **`$.tool.register` is a Claude Code host feature.** A host change can break it. Mitigation: the capability check (`capsOf`, no version numbers) and the fallback in risk 3.

## 9. Open questions, answered

1. Should the tools be `mcp__agentnet__browser_*` or a second server `agentnet-browser`? **Same server `agentnet`.** One name to allow, one place for the manual.
2. May the agent see the owner's label? **Yes, as a slug.** It is the owner's own name for the account. The browser id and the folder stay hidden.
3. What if two setups name the same browser with different services? The agent sees the union of its own setup's services only. The grant is per agent, as today (`join.ts` `servicesOf`).
4. Do sub-agents of an agent get the tools? They are another Claude Code process without the plugin session. They get none. Not in scope.
5. Does the `browser` field get renamed? **No.** It already says what is needed. A rename costs a migration for nothing.
6. Should the proxy child be shared across agents? **No.** The token and the tab ownership are per agent. A shared child would break the gate's "own tab" rule.
7. Order of jobs 2 and 3? Job 2 first: the set must exist before it can change live. Job 3 can start once job 1 has the registry.
