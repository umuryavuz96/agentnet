Gemini was removed on 2026-12-15 (AGENT-1280).

# Plan: full Codex and Gemini runtime adapters

The provider seam, delivery, usage, accounts and guards now live in `docs/research/provider-agnostic.md`. Read that doc first.

Goal G1101. Owner ask (owner message): "full adapter compatibility on codex and gemini now". Plan only: no product code.
Read 2026-12-14. Spike S0 part 1 ran the same day (job G1027/1): both CLIs are installed signed out in `~/projects/provider-spike/{codex,gemini}` (npm `--prefix`, not global; `source ~/projects/provider-spike/env.sh` sets `PATH`, `CODEX_HOME`, `GEMINI_CLI_HOME`). Facts it checked are marked **verified S0** with the command in §12. No model call was made, so hook payloads, transcripts and TUI frames after login stay **not verified**.
Every fact below has a source. A claim with no source is marked **not verified**. Prices and flags come from docs, not from a live run.

## 0. Summary (for Telegram)

- Both CLIs have what a full adapter needs: hooks, MCP, resume by id, instruction files, token usage. Codex also has rate-limit windows in its rollout file.
- Plan: one shared "bridge" first (stdio MCP server for the agentnet tools, a hook script that posts neutral events, a transcript tailer). Then Codex, then Gemini, each as a TUI agent in an agentd terminal session like Claude (owner rule: agentd, not tmux; transport helpers in `src/runtime/terminal.ts`: `press`, `typeText`, `screen`, `newSession`).
- The biggest core change: `scripts/spawn-agent.sh` builds a `claude` command line. That moves behind `Runtime` first.
- Better control (approvals, interrupt) is possible with Codex `app-server` and Gemini `--acp` (both JSON-RPC; we write our own small client from the spec: no third-party dependency). Track B, after a 2-day spike on real CLIs.
- Total: 23 tickets, each 1 day or less. Critical path about 11 days. Two builders can run in parallel after ticket C3.
- Risk to decide: Google moved free Gemini CLI access to "Antigravity CLI" on 2026-06-18, and the brew formula is flagged for disable on 2026-12-18. Which Google CLI do you pay for?
- Not tested: everything. No real CLI ran. A 1-day spike (S0) comes first and can change this plan.

## 1. Capability matrix

`Caps` flags from `src/runtime/types.ts`. "Claude" is today's adapter. Cell text: yes (real), gap (missing), work (workaround).

| Cap / member | Claude (today) | Codex (0.177.4) | Gemini CLI (0.73.0) |
|---|---|---|---|
| process | agentd session, pid | yes, same host (agentd) | yes, same host (agentd) |
| resume | `--resume <id>`, caller sets id with `--session-id` | yes: `codex resume [SESSION_ID] [PROMPT]` takes flags (`-m`, `--no-alt-screen`) in one line (**verified S0**, `codex resume --help`). Id is made by Codex; read it from the SessionStart hook or `thread.started`. | yes: `--resume` takes `latest`, an index or an id; `--session-id <uuid>` starts a new session with our id (**verified S0**, `gemini --help`) |
| interrupt | Esc | yes: `Esc` is the default `chat.interrupt_turn` (keymap, rebindable). **Verified S0b/S0c**: `Esc` ends the turn; an `Interrupt` hook fires (keys `session_id, turn_id, transcript_path, cwd, hook_event_name, model, permission_mode`); `Stop` does not; the shell child lives on (§13.5 row 1). | work: `Ctrl+C` cancels the request, quits when input is empty (keyboard-shortcuts.md). **Verified S0c on agentd** (§13.5 row 5): a single `Esc` while a shell tool runs also cancels (`Request cancelled.`, child ended, `AfterTool` fired, no `AfterAgent`). No `Interrupt` hook. |
| screen | pane scrape | yes (same agentd `capture-pane`). First-run frame seen (**verified S0**, §12); permission dialog seen (**verified S0b**, §13). | yes. First-run frame seen (**verified S0**, §12); permission dialog seen (**verified S0b**, §13). |
| permissions | pane scrape + plugin `permit` | work: `PermissionRequest` hook (long-poll the owner, as the plugin does); the hook answers with JSON `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow|deny","message":"..."}}}`: no dialog (**verified S0c**, §13.5 row 2). Fallback keys `y/a/p/d/Esc` (default keymap). | work: no permission hook. Use policy engine `allow` for all plus a `BeforeTool` hook as the one gate. **Verified S0b**: a `BeforeTool` hook `deny` beats a policy `allow` (§13). Gemini also fires a `Notification` hook (`ToolPermission`) when its dialog opens: a second signal. Fallback: arrows + Enter in the dialog. |
| mcp | `.mcp.json`, `--mcp-config` | yes: `[mcp_servers.<id>]` in `config.toml`, `codex mcp add` | yes: `mcpServers` in `settings.json`, `gemini mcp add`. Tool name `mcp_<server>_<tool>`. |
| plugin | Claude module (in-process) | yes: `codex plugin marketplace add <dir>` + `codex plugin add <name>@<market>` (stored in `CODEX_HOME`, no prompt). Bundles MCP (`.mcp.json`, `env_vars` for `AGENTNET_*`, `default_tools_approval_mode=approve`), hooks, skills; no context file. Plugin hooks start untrusted: trust = hash entries in `config.toml` `hooks.state` read from app-server `hooks/list` (**verified S0e**, docs/research/codex-gemini-plugins.md). | yes: extension (`gemini-extension.json`), `gemini extensions install <dir> --consent --skip-settings` with `GEMINI_CLI_TRUST_WORKSPACE=true` (stored in `GEMINI_CLI_HOME`). Bundles MCP (needs an `env` block), hooks (fire with no trust step), `GEMINI.md`, skills, commands, agents, policies (**verified S0e**). |
| channels (delivery of an agentnet message) | `--channels` pushes owner chat; the plugin long-polls `/poll`, then `prompt.submit` (idle) or `session.append` (busy), then `/ack` | work, **all three paths live-proven S0d (§13.6)**: busy = `PostToolUse` / `UserPromptSubmit` hook `hookSpecificOutput.additionalContext`; turn end = `Stop` hook `{"decision":"block","reason":"<text>"}`; idle = `codex queue --thread <id> --message "<text>"` (the open TUI starts the turn with no key). No typing. | work: busy = `AfterTool` / `BeforeAgent` hook `hookSpecificOutput.additionalContext` (**live-proven S0d**); turn end = `AfterAgent` hook `{"decision":"block","reason":"<text>"}` (**live-proven**). Idle: **no** no-typing path in 0.73.0 (source read, §13.6). Fallback proven: type the fixed nudge `agentnet: new message`; the body goes through `BeforeAgent` `additionalContext` of that turn. |
| sleep | stop process, `--resume` later | yes, via resume | yes, via resume |
| ownDir | `CLAUDE_CONFIG_DIR` per agent | yes: `CODEX_HOME` per agent (**verified S0**: sqlite state, `config.toml`, `skills/` appear there, no `auth.json` while signed out) | yes: `GEMINI_CLI_HOME` (**verified S0**: it holds `.gemini/` with `projects.json`, `state.json`, `history/`) |
| transcript | `projects/<slug>/<id>.jsonl` | yes: `$CODEX_HOME/sessions/.../rollout-<ts>-<id>.jsonl`. Line types **verified S0b** (§13). | yes: `~/.gemini/tmp/<project_slug>/chats/session-<ts>-<id8>.jsonl` (**verified S0b**: the folder is the slug from `projects.json`, e.g. `work-gemini`, not the hash; the hash `sha256(cwd)` is a field in the header line). The hook payload carries the full `transcript_path`. Older `.json` not seen. |
| accountWindows | status line `rate_limits` | yes: rollout `token_count.rate_limits` (`primary`, `secondary`: `used_percent`, `window_minutes`, `resets_at`). `app-server` type `RateLimitWindow {usedPercent, windowDurationMins, resetsAt}` and `GetAccountRateLimitsResponse` (`account/rateLimits/read`) match these fields (camelCase; **verified S0** from `generate-ts`). 5h/weekly mapping **not verified**. | gap: only a daily request quota in docs (1,000/day with a Google account; 250/day with a free API key); no file or API found. Work: count requests locally. |
| auth status | `claude auth status` | yes: `codex login status` prints `Not logged in`, exit 1 when signed out (**verified S0**); signed-in text not seen | gap: no status command (**verified S0**: `gemini --help` lists none). Work: `oauth_creds.json` exists in `GEMINI_CLI_HOME/.gemini` (**verified from source 0.73.0**, §13.5 row 4) or an API key env is set. |
| model + effort flag | `--model`, `--effort` | `-m`; effort only as `-c model_reasoning_effort=<v>` | `-m` (aliases auto/pro/flash/flash-lite); effort has no flag, only `thinkingBudget` in settings `modelConfigs` |
| instruction file | `CLAUDE.md` + `--append-system-prompt-file` | `AGENTS.md` (32 KiB cap), `AGENTS.override.md`, `model_instructions_file` replaces built-ins | `GEMINI.md`, `context.fileName` can add `AGENTS.md` |
| skills | `.claude/skills` | `.agents/skills/<n>/SKILL.md` (sources conflict on `~/.codex/skills`) | `.gemini/skills` or `.agents/skills` |
| events in | plugin module hooks | hooks (`features.hooks` is `stable true` in 0.177.4, **verified S0**): preModelRequest, postModelRequest, preToolUse, permissionRequest, postToolUse, preCompact, postCompact, sessionStart, sessionEnd, userPromptSubmit, subagentStart, subagentStop, stop, interrupt (`HookEventName.ts`, **verified S0**). Handler types: `command`, `mcp_tool` (a hook can call an MCP tool directly), `prompt`, `agent`; trust status `managed|untrusted|trusted|modified`. Stdin schema **verified S0b** (§13). Also `notify` (only `agent-turn-complete`). | hooks: SessionStart/End, BeforeAgent, AfterAgent, BeforeTool, AfterTool, Notification, PreCompress, model hooks. Stdin schema documented (see §4.3). |
| usage in event | TurnEnded usage | not in hooks (**verified S0b**: no token field in any payload); read from rollout `token_count` | not in hooks; read from chat file `tokens{input,output,cached,thoughts,tool,total}` |
| cost | `CostMeasured` from engine | work: price math from `models()` (adapter table) | work: same |
| non-ChatGPT billing | Claude subscription | ChatGPT plan has no per-token price; API key does | free tier / Pro plan / API key |

Gaps with no good workaround: Gemini account windows, Gemini auth status command, channels for both. The UI reads flags, so these show as off, not broken.

### Prices (sources: developers.openai.com/api/docs/pricing, aistudio.google.com/docs/pricing; USD per 1M tokens, standard, short context)

| Model | In | Cached in | Out |
|---|---|---|---|
| gpt-5.3-codex | 1.75 | 0.175 | 14.00 |
| gpt-5.6-sol | 5.00 | 0.50 | 30.00 |
| gpt-5.6-terra | 2.00 | 0.20 | 12.00 |
| gpt-5.6-luna | 0.20 | 0.02 | 1.20 |
| gpt-5.5 | 5.00 | 0.50 | 30.00 |
| gpt-5.4 | 2.50 | 0.25 | 15.00 |
| Gemini 3.1 Pro Preview | 2.00 (<=200k) / 4.00 | not read | 12.00 / 18.00 |
| Gemini 3 Flash Preview | 0.50 | not read | 3.00 |
| Gemini 3.5 Flash-Lite | 0.30 | not read | 2.50 |

The Codex CLI default model: not verified. Gemini 2.5 prices and Gemini cache prices: not verified. The adapter reads prices from a JSON table (like `src/core/modelPrices.json`), filled in ticket X1 from the live pages.

## 2. Core changes needed first

The seam moved callers for start, stop, send and history (G1029, G1033). What still names Claude, in the order to fix it. Counts: 72 files under `src/` outside `src/runtime` still match `claude|.claude|CLAUDE_|.jsonl` (grep run in this job).

| # | Place | What assumes Claude | Change |
|---|---|---|---|
| C1 | `scripts/spawn-agent.sh` (491 lines): `argv = ["claude"]`, `--plugin-dir`, `--append-system-prompt-file`, `-n`, `CLAUDE_CONFIG_DIR`, `AGENTNET_CLAUDE_BIN`, tmux boot, trust pre-answer | The one spawn path of every agent builds a Claude command | Add `Runtime.launch(plan): { argv, env, files }` (pure). The script keeps the terminal start (agentd, through `src/agentd/run.ts`), the token file and the launch record; it calls `agentnet launch-plan --provider <kind> ...` for argv and env. `agents.provider` is chosen at spawn (`POST /spawn` field `provider`, default `claude-code`). |
| C2 | `src/net/agent-config.ts`, `agentEnv.ts`, `agentHome.ts`, `core/layout.ts` (`providerDir(name, _kind)` ignores kind), `runtime/claudeEnv.ts` | The per-agent config folder is a Claude config dir: `settings.json`, `.claude.json`, `CLAUDE.md`, links into `base/` | Add `Runtime.prepareConfig(agent, setup)`: writes the provider's own files (§4). `providerDir` returns a folder per kind. `ownTranscriptDeny` (agent-config.ts:73) takes the kind. |
| C3 | `src/net/agentRestart.ts` `startSession`: `preAnswerProject`, `claudeJsonPath`, `claudeConfigDir`, `withStatusLine`, `RESUME_PROMPT`, `launchSettings`; `agentStart.ts:100` `CLAUDE_CODE_AUTO_COMPACT_WINDOW` | Start steps that only make sense for Claude | Move to `Runtime.beforeStart(spec)` and `Runtime.env(spec)`. The Claude adapter keeps them. |
| C4 | `plugin/claude/hooks/register.ts` (1101 lines), `plugin/claude/hooks/hooks.json` | The agentnet tools, hello, event posts, work gate, permit cards and message delivery live in one Claude-engine module | Split out the neutral parts: `SCHEMAS` and `ROUTES` are already exported and `src/runtime/api.ts` already imports them. Build `plugin/bridge/` (§3). The module stays for Claude. |
| C5 | `src/net/feed.ts` (`FeedParser`), `runtime/liveCost.ts`, `jobtail.ts`, `net/trailSearch.ts:105`, `net/lines.ts:280`, `net/director.ts:133` | Transcript = Claude record shape | `Runtime.history` is already in the seam. Add `Runtime.parseTranscript(line)` giving neutral `HistoryItem` and `Tok`; move the readers to call it. |
| C6 | `net/accounts.ts` (`ACCOUNT_ENV = {oauth: "CLAUDE_CODE_OAUTH_TOKEN"}`, "API keys are not supported"), `agent-config.ts:116`, `agentEnv.ts:86` `OURS` regex | One account kind: the Claude token | Account kinds per provider: `codex-chatgpt` (an `auth.json` file), `codex-key` (`CODEX_API_KEY`), `gemini-oauth`, `gemini-key` (`GEMINI_API_KEY`). A secret is a file, as now. |
| C7 | `net/routing.ts` (`readUsage` from `claudeUsage`, `~/.claude/hooks/state/usage-limit.json`), `autoroute.ts`, `scripts/pick-model.sh`, `agentEnv.ts:109` model validator `^claude-` | Model routing has Claude tiers; usage guard reads Claude windows only | Routing picks `provider + model` per role from `allModels()` by `family` tier. The 90 % guard runs per provider on `account()` windows. Provider without windows: guard off for it, a dollar or request cap instead (open question Q3). |
| C8 | `net/launch.ts` `LaunchStage` "claude", login regexes (`Not logged in`, `Credit balance`), `net/sleep.ts:262`, `runtime/claude-trust.ts` | Start-dialog scraper knows Claude's texts | `Runtime.startAsk(screen)` returns a typed ask (trust, login, update). Each adapter has its own regexes. The generic stage names stay. |
| C9 | `net/hooks.ts`, `loaded.ts`, `lean.ts`, `net/setup.ts`: the Hooks and Loaded pages read Claude `settings.json` | UI pages are Claude settings views | Gate by `caps.plugin`/`caps.mcp`; adapter supplies "loaded" data (`Runtime.loaded(agent)`). First version: pages show "not available" for the new kinds. |
| C10 | `web/src` (43 files name claude, 65 touch hooks; provider-agnostic.md §1) | Provider names in UI branches | Out of scope here except the spawn dialog (provider + model picker from `allModels()`/`rowCaps`). Rest is migration step 3 of provider-agnostic.md. |

Not changed: adopt scan/plan/apply (Claude folder import), channel agents (Telegram bots): they stay Claude only. A spawn with `provider != claude-code` and `channel` is refused with a clear text.

Rule check (CLAUDE.md "general mechanisms"): a provider is a registry entry (`registerRuntime`); no `=== "codex"` branch in the core; capabilities come from `caps`.

## 3. The shared bridge (one design, used by both adapters)

Claude gets tools, events, gate and delivery from the in-process plugin. Codex and Gemini have no module API, so the same jobs go to three small pieces. All three use the agent token file (`AGENTNET_TOKEN_FILE`) and `AGENTNET_URL`, as the plugin and `api.ts` do.

1. **`agentnet-mcp` (stdio MCP server)**, `plugin/bridge/mcp.ts`. Lists tools from `SCHEMAS`, runs each through `ROUTES[name](args)` and the HTTP API, answers with the text. Same list as `API_TOOLS` plus the role tools by `capabilities`. Deferred tools and `toolsets` (`/toolsets/call`) follow in a later ticket. Reuses `toolData()` from `runtime/api.ts`. Registered in `config.toml` (`[mcp_servers.agentnet]`) or `settings.json` (`mcpServers.agentnet`, `trust: true`). Tool name seen by the model: `mcp__agentnet__x` in Claude; `agentnet`/`x` in Codex; `mcp_agentnet_x` in Gemini. The manual says `mcp__agentnet__<name>`: the instruction file text must be generated per provider (ticket B5).
2. **`agentnet-hook` (command hook)**, `plugin/bridge/hook.ts`, run by the CLI's own hook system. Reads the hook JSON on stdin, maps it to neutral events, POSTs `/events` with the dedup key, prints the JSON the CLI expects. Jobs:
   - SessionStart: `hello` (session id, model, cwd, pid) so the card goes live.
   - UserPromptSubmit / BeforeAgent: `TurnStarted`.
   - PreToolUse / BeforeTool: the **work gate** (`GET /gate`; deny with the plan text), `ToolStarted`.
   - PostToolUse / AfterTool: `ToolFinished`.
   - Stop / AfterAgent: `TurnEnded`.
   - PermissionRequest (Codex) or BeforeTool (Gemini): ask the owner through the existing permit route and wait (long-poll, as `register.ts` `permit` does); answer allow or deny. Emit `AwaitingInput`.
   - SessionEnd: `bye`.
3. **`TranscriptTailer`** (server side, extends `jobtail.ts`/`liveCost.ts`). Follows the provider's transcript file through `Runtime.parseTranscript`; emits `CostMeasured` (price math with `models()`), `ContextMeasured` (Codex `model_context_window`), `RateWindow` (Codex). Hooks carry no usage (Codex: not verified; Gemini: documented payloads have none), so cost comes from the file. The adapter's `usage()` and `tokens()` map the keys: Codex `input_tokens, cached_input_tokens, cache_write_input_tokens, output_tokens, reasoning_output_tokens`; Gemini `input, output, cached, thoughts, tool, total`. Reasoning/thought tokens are billed as output: **not verified** for each provider; ticket S0 checks it against the price page.

Delivery of a message from agentnet (**live-proven S0d, §13.6**): the hook binary is the plugin's `poll`/`hand`/`ack` loop, split by state. Typing is only the last fallback.

- **Poll and ack.** Every hook run (and a small `agentnet-hook poll` loop for the idle case) calls `GET /poll` with the agent token. A hook that prints a message calls `POST /ack` after it printed (the CLI has read stdout when the hook exits). A message that no hook run could print stays queued on the server.
- **Busy turn.** Codex: `PostToolUse` and `UserPromptSubmit` print `{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"<text>"}}` (same shape with `UserPromptSubmit`). The text becomes a developer-role message in the same turn. Gemini: `AfterTool` and `BeforeAgent` print `{"hookSpecificOutput":{"hookEventName":"AfterTool","additionalContext":"<text>"}}`; Gemini wraps it as `<hook_context>…</hook_context>` in the tool result or the prompt. A busy turn with no tool call gets the message at the turn end (next path).
- **Turn end.** Codex `Stop` and Gemini `AfterAgent` print `{"decision":"block","reason":"<text>"}`. The turn goes on with the reason as a new user message (Codex rollout: `<hook_prompt hook_run_id=…>`; Gemini chat file: a `user` record). The hook must print nothing when `stop_hook_active` is `true`: that stops a second block. Gemini shows a one-line warning (`Agent execution blocked`) in the TUI.
- **Idle session.** Codex: `codex queue --thread <session id> --message "<text>"` with the agent's `CODEX_HOME`. The open TUI starts a turn by itself (no `--resume`, no key). Gemini: no path (no queue, file watch, socket or hook that starts a turn). Fallback: type the fixed text `agentnet: new message` plus `Enter` when the server knows the agent is idle. The real body goes through `BeforeAgent` `additionalContext`. The typed text has no message content.
- **Typing** stays only for the idle Gemini nudge and for dialogs that no hook answers (trust and first-run dialogs). A Codex idle session never needs it unless `codex queue` fails: then use the same nudge, as for Gemini.
- **Wording.** Write a delivered message as a plain owner message ("Message from the owner via agentnet: …"). Codex refused to repeat text framed as a "secret word", "code" or "ticket id" (§13.6).

## 4. Per-adapter design

Kinds: `codex` and `gemini-cli` (values of `agents.provider`). Files: `src/runtime/codex.ts`, `codexStart.ts`, `codexUsage.ts`, `codexTranscript.ts`; `src/runtime/gemini.ts`, `geminiStart.ts`, `geminiTranscript.ts`. They reuse `terminal.ts` (`press`, `typeText`, `screen`, `newSession`; the words reach agentd through `src/agentd/words.ts`) and the Claude adapter's pattern (`claudeStart.ts` for `Command`).

### 4.1 Codex adapter (Track A: TUI in agentd)

| Runtime member | Design | Source |
|---|---|---|
| `kind` | `"codex"` | |
| `cmd.argvHead` | `codex` (1 word) | |
| `cmd.keptArgs` | keep `-m`, `-C`, `--add-dir`, `-s`, `-a`, `-c k=v`, `-p`, `--search`, `--no-alt-screen`; drop `resume ...` subcommand and the positional prompt | REF flag table |
| `cmd.freshArgv`, `resumeArgv` | fresh: `codex [flags] "<prompt>"`. Resume: `codex resume <id> [flags] "<prompt>"`. Model: `-m`; effort: `-c model_reasoning_effort=<v>`. `codex resume <id> --no-alt-screen "<prompt>"` works in one line (**verified S0b**, §13). | REF |
| `cmd.setFlag`, `launcherArgs`, `directorFlags`, `directorCommand` | set flag in argv. Director on Codex: **out of scope** (the director stays Claude). `directorCommand` throws "unsupported". | |
| `cmd.startScript` | same one-shot sh script as Claude (shared helper; move `startScript` to a neutral file). `OWN_ENV` also drops Codex's own vars. | |
| `cmd.authStatus` | `codex login status` | REF |
| `cmd.hasConversation`, `ensureConversation` | search `$CODEX_HOME/sessions/**/rollout-*-<id>.jsonl` | recorder.rs |
| `start` | agentd `new-session` through `terminal.ts` (`newSession`) with `CODEX_HOME=<agent dir>`; flags: `-C <work>`, `-a on-request` + `-s workspace-write` (default) or the bypass flags when the spawn's `permissionMode` is bypass (root token only, as now); `--no-alt-screen` (flag exists on `codex` and `codex resume`, **verified S0**; the first-run screen drew inline without the alt screen (seen on tmux at S0; agentd transport to re-prove in X3)). | REF |
| `prepareConfig` | writes `$CODEX_HOME/config.toml`: `model`, `approval_policy`, `sandbox_mode`, `[mcp_servers.agentnet]` (command = bun script, env = token file path), `features.hooks = true`, `[hooks.*]` entries for the events in §3, `notify` as a backup turn-end signal, `history.persistence`, `project_doc_max_bytes`. Instruction file: soul + rules go to `$CODEX_HOME/AGENTS.md` (32 KiB cap: the soul must be trimmed; the house rules are long). Hook trust: persisted per hook; use `--dangerously-bypass-hook-trust` only if the trust prompt cannot be pre-answered (S0). | CFG |
| `stop`, `restart` | stop = `kill-session` through `terminal.ts` (same as Claude), then end the `app-server --managed-daemon` processes of that `CODEX_HOME` by pid (§13.1); restart reuses `agentRestart.ts` after C3. | |
| `send` | `inputReady` + `typeText` + `Enter`. During a turn: `Tab` queues. | keymap.rs |
| `interrupt` | `press(["Escape"])`, then kill the shell child pid (it survives; **verified S0b**, §13.1). Busy state clears on the `Interrupt` hook or the rollout `turn_aborted` (**verified S0c**, §13.5 row 1); never wait for `Stop`. | keymap.rs:2120 |
| `answer`, `confirmStart` | start asks: sign-in menu (frame in §12: `Sign in with ChatGPT` / `Sign in with Device Code` / `Sign in another way`), trust-folder question (Codex asks per directory; pre-write `[projects."<abs dir>"] trust_level = "trusted"` in `config.toml`, key **verified S0b**; hooks also need a trust entry, see §13), update notice. Regexes from S0 frames. | |
| `answerPermission(h, hash, n)` | Primary path is the hook, not the pane: no keys. The hook prints `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":"<text>"}}}` (or `"allow"`); no dialog appears and a deny keeps the command from running (**verified S0c**, §13.5 row 2). `updatedInput`, `updatedPermissions` and `interrupt:true` make Codex fail closed: never send them. Fallback: map n to `y`, `a`, `p`, `d` and press. `refusePermission`: `Esc`. | keymap.rs |
| `history` | parse the rollout with `parseTranscript` into `HistoryItem` (user message, assistant message, command, file change, MCP call). Line types **not verified**: ticket S0 reads a real rollout first. | |
| `transcriptPath`, `transcriptDir`, `transcriptFile`, `transcriptFiles` | `$CODEX_HOME/sessions/**` (day folders: **not verified**; the code walks recursively and matches the id in the file name, so it works for both layouts). | recorder.rs |
| `usage`, `tokens` | map as in §3. `Tok` cache-write 5m/1h: Codex has one `cache_write_input_tokens`: put it in the 5m slot. | protocol.rs |
| `models()` | table `codexModels.json`; `vendor: "openai"`, `family` by tier (light/builder/max). | pricing page |
| `account()` | newest `token_count.rate_limits` from the agent's rollout files: windows `primary`/`secondary` → `AccountWindow{key, pct: used_percent, resetsAt: resets_at*1000, hours: window_minutes/60}`; `plan: plan_type`. If a window shows over 100 %, clamp for display only. | protocol.rs |
| caps | `resume, interrupt, screen, permissions, mcp, ownDir, transcript, accountWindows, process, sleep`: true. `plugin, channels`: false. | |

Auth: ChatGPT login writes `$CODEX_HOME/auth.json` (fields `auth_mode`, `tokens`, `last_refresh`). **Decided (S0c, §13.5 row 3, §11.5):** each agent folder gets `auth.json` and `auth.lock` as links into the account folder. Codex follows the link before it writes, so a refresh keeps the link and the file in the account folder is the one that changes; the shared `auth.lock` makes the write lock span all homes. API-key accounts (`CODEX_API_KEY`) stay as the second route. Q2 is closed by this design; a forced refresh across two live agents stays untested.

### 4.2 Codex Track B (optional): `app-server` driver

`codex app-server --listen stdio://` speaks JSON-RPC 2.0 (README, SRC). Threads: `thread/start|resume|fork|list`; turns: `turn/start`, `turn/steer`, `turn/interrupt` (the last two named by the Reuse research, not on the README page I read: not verified); approvals: server request `item/commandExecution/requestApproval` answered `accept|decline|cancel`; notifications `item/started|completed`, `turn/completed`; `account/rateLimits/read`. Types: `codex app-server generate-ts --out DIR` (version-matched). `codex-acp` (Apache-2.0, `agentclientprotocol/codex-acp`) wraps it as ACP. A driver gives exact permissions, interrupt and steer with no screen scraping, and no tmux. Cost: no terminal view (`caps.screen` false), the server owns a child process (like `api.ts` but with a pid), and the types pin to the Codex version. `codex mcp-server` was removed (REF), so app-server is the only supported control route.

### 4.3 Gemini adapter (Track A: TUI in agentd)

| Runtime member | Design | Source |
|---|---|---|
| `kind` | `"gemini-cli"` | |
| `cmd.argvHead` | `gemini` | |
| `keptArgs` | keep `-m`, `--include-directories`, `--approval-mode`, `-s`, `--allowed-mcp-server-names`, `-e`; drop `-r/--resume`, `--session-id`, `-i/-p` and the prompt | cli-reference.md |
| `freshArgv`, `resumeArgv` | fresh: `gemini --session-id <uuid we choose> -i "<prompt>" [flags]`. Resume: `gemini --resume <uuid> -i "<prompt>"`. The adapter picks the id itself, so the server knows the conversation before the first turn. `--session-id` is in `--help` of 0.73.0 (**verified S0**); `--resume` takes `latest`, an index or an id: that an id works is not tried. Effort: no flag; written to `settings.json` `modelConfigs`. | config.ts |
| `authStatus` | no command. Use a small script `gemini-auth-status`: exit 0 when `oauth_creds.json` exists under `GEMINI_CLI_HOME/.gemini` or `GEMINI_API_KEY` is set. File name and path **verified from source 0.73.0** (§13.5 row 4); the script itself is our own. | storage.ts |
| `hasConversation`, `ensureConversation` | search `chats/session-*-<id8>.jsonl` under `GEMINI_CLI_HOME/.gemini/tmp/*/chats/` | chatRecordingService.ts |
| `start` | agentd `new-session`; flag `--skip-trust` trusts the workspace for the session (**verified S0**, `--help`; replaces the env guess); env `GEMINI_CLI_HOME=<agent dir>`, `GEMINI_API_KEY` from the account file when used, `NO_BROWSER=true`, `GEMINI_CLI_TRUST_WORKSPACE=true`, `GEMINI_TELEMETRY_*` off. Approval mode `default` (the gate is the hook, see below). | configuration.md |
| `prepareConfig` | `<GEMINI_CLI_HOME>/.gemini/settings.json`: `mcpServers.agentnet` (`trust: true`), `hooks` (§3), `context.fileName: ["GEMINI.md"]`, `security.auth.selectedType`, `general.checkpointing` off, `general.sessionRetention.enabled: false` (an agent's transcript must not be deleted at 30 days: `maxAge` default "30d"), `model.name`. Policy file `~/.gemini/policies/agentnet.toml`: `decision = "allow"` for all tools at a priority below the hook. Instruction file `GEMINI.md` = soul + rules. Skills in `.gemini/skills`. | docs |
| `stop`, `restart`, `send` | as Codex. Multi-line: bracketed paste keeps newlines and does not submit; `Enter` submits (CLI behaviour **verified S0b** on tmux with `load-buffer` + `paste-buffer -p`, §13; the agentd words have no paste word: **to re-prove on agentd in G3**, by `typeText` with a newline or a new word). | keyboard-shortcuts.md |
| `interrupt` | `Esc` once (**verified S0c on agentd**, §13.5 row 5) or `Ctrl+C` once (**verified S0b**). Both cancel the request and end the shell child; the TUI stays open. `Ctrl+C` twice or on an empty box quits: `inputReady` is not enough, so the adapter checks the server's busy state first and presses once only while a turn runs. `Esc` on an idle box is not tried. Busy clears from the cancel frame (`Request cancelled.`) or `AfterTool`, not `AfterAgent`. | keyboard-shortcuts.md |
| `answerPermission` / `refusePermission` | Hook-first (BeforeTool decision). Fallback: arrows and Enter, with option labels from S0 frames; `Esc` cancels. | |
| `history` / transcript | `chats/session-*.jsonl`: metadata record, message records (`user`, `gemini` with `toolCalls`, `thoughts`, `tokens`), control records `$set`, `$patch`, `$rewindTo` that the parser must apply (a rewind removes later messages). Legacy `.json` read as well. | chatRecordingTypes.ts |
| `usage`, `tokens` | `tokens{input, output, cached, thoughts, tool, total}`; `cacheWrite` 0 (Gemini has no write price in the pages read). | |
| `models()` | table `geminiModels.json`; `vendor: "google"`; aliases `auto/pro/flash/flash-lite` resolve to a concrete id at run time, so cost uses the `model` field of each `gemini` record. | |
| `account()` | not provided (`accountWindows: false`). A local counter of requests per day from the transcript gives a "requests today" number only. | quota-and-pricing.md |
| caps | `resume, interrupt, screen, permissions (via hook, verified S0b), mcp, ownDir, transcript, process, sleep`: true. `plugin, channels, accountWindows`: false. | |

Gemini caveat (source: Reuse research of the README, **not read by me first-hand**): free individual and Google AI Pro/Ultra access moved to "Antigravity CLI" on 2026-06-18. Gemini CLI stays for enterprise Code Assist. The brew formula `gemini-cli` shows "Deprecated ... disabled on 2026-12-18" (brew info, replacement text not read). npm `@google/gemini-cli` is 0.73.0. If the owner's account is on Antigravity, the Gemini adapter must target that CLI, whose hooks and ACP are **not verified**. This is the first question to settle (Q1).

### 4.4 Gemini Track B (optional): `--acp`

`gemini --acp` (older flag `--experimental-acp` is deprecated) speaks ndjson JSON-RPC over stdio: `initialize` (returns authMethods and capabilities), `authenticate`, `session/new` (cwd, mcpServers; id is a random UUID), `session/load`, `session/prompt`, `session/cancel`, `session/set_mode`, `unstable_setSessionModel`; client side `session/request_permission` (`allow_once`, `reject_once`, an always variant) and fs proxy; updates `agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `usage_update`. Sources: docs/cli/acp-mode.md and `packages/cli/src/acp/*`. One generic `acp` adapter built on `@agentclientprotocol/sdk` (Apache-2.0, v2.15.0) could drive Gemini now, and Codex through `codex-acp`. It gives exact permissions, cancel and usage with no screen scraping.

### 4.5 Decision: Track A first, B after a spike

| Option | For | Against |
|---|---|---|
| A. TUI in agentd + hooks + MCP + file tail (chosen first) | Same host as Claude: terminal view, `screen`, existing start/stop/sleep/restart code, "real terminal agent" as the owner said. Hooks give permission gating without keys. | Depends on hook payloads **not yet verified** (Codex) and on TUI frames for `inputReady`. Typing into a TUI is the fragile part (AgentAPI, a tool that did only this, is archived and deprecated). |
| B. ACP / app-server driver | Structured approvals, cancel, steer, usage; no scraping. The spec is public (we write our own client). | No terminal view; adapters are young (the first `codex-acp` was archived 2026-07-22 and replaced); Claude through ACP uses the Agent SDK, not the TUI; the plugin gate and delivery must be rebuilt in the server. |
| C. `exec --json` / `-p stream-json` per turn | Cheapest; clean usage. | No live session, no approvals, no interrupt. Use only for batch helpers. |

Chosen: A for both, because it reuses the most of the seam and gives the owner the same screen. B is ticket group D, started only if S0 shows that hooks cannot gate permissions or that typing is unreliable. The `Runtime` interface already allows both under one kind.

## 5. Work breakdown

Each ticket is 1 day or less. IDs: S spike, C core, B bridge, X codex, G gemini, T tests, D track B. "Par" = can run in parallel with the listed ones.

| ID | Ticket | Depends | Par | Done when (check) |
|---|---|---|---|---|
| S0 | Spike: install both CLIs in a scratch prefix (`npm i --prefix <tmp>`; state it in the report), run in a terminal (S0 and S0b ran on tmux; from S0c on, agentd) with a throw-away `CODEX_HOME`/`GEMINI_CLI_HOME`. Capture: TUI idle frame, permission dialog, trust dialog, hook stdin JSON for each event, a rollout and a chat file, `--session-id`, `resume` flags, bracketed paste, whether a hook deny beats a policy allow (Gemini), whether two sessions share one `auth.json`. Output `docs/research/codex-gemini-spike.md` + frames in `test/fixtures/panes`. No paid prompt beyond ~3 short turns each. | none | – | the file lists every "not verified" item of this plan as verified or false |
| C1 | `Runtime.launch(plan)` + `agentnet launch-plan`; `POST /spawn` field `provider`; spawn-agent.sh calls it | none | C2 | `bun test` spawn tests; a spawn with no provider gives the same argv as before (golden test) |
| C2 | `prepareConfig`, `providerDir` per kind, `ownTranscriptDeny(kind)` | none | C1 | layout test: two kinds give two folders |
| C3 | `beforeStart`/`env` hooks in `agentRestart.ts`/`agentStart.ts` (move trust pre-answer, status line, auto-compact env) into the Claude adapter | C1 | C4 | restart tests unchanged and green |
| C4 | `parseTranscript` in the seam; move `feed.ts`, `liveCost.ts`, `jobtail.ts`, `trailSearch`, `lines.ts` readers to it | none | C3 | Claude feed/cost tests unchanged and green; reader count outside `runtime/` falls |
| C5 | Typed start asks (`startAsk`) and per-adapter `inputReady` registry in `launch.ts` | C3 | – | launch tests with Claude frames unchanged |
| C6 | Account kinds per provider in `accounts.ts`; secret file → env var map from the adapter | C2 | C7 | account tests; a Codex key account stores a 0600 file |
| C7 | Routing by `provider+model`, per-provider usage guard (`routing.ts`, `autoroute.ts`, model validator) | C2 | C6 | routing tests: a codex family row can be picked; guard skips a provider with no windows |
| B1 | `plugin/bridge/mcp.ts` stdio MCP server from `SCHEMAS`/`ROUTES` | none | C* | test: spawn it, list tools, call `report` against a test server |
| B2 | `plugin/bridge/hook.ts`: hook JSON → neutral events, hello/bye, work gate, dedup keys | S0 | B1 | table-driven test per event, per provider |
| B3 | (Delivery moved to B6.) Permit route in the hook (long-poll owner answer; timeout = deny with text). Codex prints the `PermissionRequest` JSON of §13.5 row 2 and never `updatedInput`, `updatedPermissions` or `interrupt:true` (Codex fails closed on them); Gemini prints the `BeforeTool` JSON `{"decision":"deny","reason":...}` of §13.2 | B2 | – | test with a fake owner answer: allow and deny, with the exact JSON of each provider |
| B4 | `TranscriptTailer` → `CostMeasured`, `ContextMeasured`, `RateWindow` | C4 | B2 | fixture rollout and chat file give the expected USD (hand-checked sum) |
| B5 | Instruction file generator: soul + rules + manual, per-provider tool names (`mcp__agentnet__x` vs `mcp_agentnet_x`), size trim for the 32 KiB Codex cap | C2 | B1 | test: the output has no Claude-only tool name; size under cap |
| B6 | Delivery through hooks (§3, §13.6): `hook.ts` calls `/poll` in `PostToolUse`/`UserPromptSubmit`/`AfterTool`/`BeforeAgent` and prints `additionalContext`; `Stop`/`AfterAgent` print the block JSON unless `stop_hook_active`; `/ack` after the print; a `poll` helper for the idle path (`codex queue --thread`; Gemini: nudge text + `BeforeAgent`) | B2, S0d | B3 | table-driven test per event and provider: queued message → exact stdout JSON, `stop_hook_active:true` → empty stdout, ack once; live: one word per path in the model answer |
| B7 | Package the bridge as one agentnet plugin per CLI: `plugin/codex/` (marketplace + plugin manifest, `.mcp.json` with `env_vars`, hooks.json) and `plugin/gemini/` (`gemini-extension.json` with MCP `env`, hooks, context file slot). Proposal files: docs/research/codex-gemini-plugins/. No hand-written MCP or hook entries in the CLI config. | B1, B2, B3 | B6 | install from the repo path into scratch homes: tools listed, one hook fires, Codex hooks trusted without the bypass flag |
| X1 | Codex adapter skeleton: `kind`, `caps`, `cmd.*`, `models()` table, `usage/tokens`, registered in `index.ts` | C1, C2, S0 | G1 | `runtime.test.ts` pattern: argv round trips |
| X2 | Codex `prepareConfig`: install the agentnet Codex plugin (B7) with the CLI commands; write only model, approval/sandbox, folder trust, hook trust hashes (from `hooks/list`), auth links, hook timeout 660 s for PermissionRequest; AGENTS.md from B5 | X1, B7, B5 | – | golden `config.toml` test; `hooks/list` shows the plugin hooks trusted with no bypass flag |
| X3 | Codex start/stop/restart/send/interrupt/permission/start-asks in agentd (`terminal.ts`). `send` = no typing: busy and turn end by the B6 hooks, idle by `codex queue --thread <id> --message` (§13.6); typing only for dialogs. Interrupt = `Esc` then kill the child pid (§13.5 row 1); stop also ends the managed-daemon pids; permission answer = the `PermissionRequest` hook JSON of §13.5 row 2; auth by links (§11.5) | X2, C3, C5 | – | fake-codex test (see §6); live: re-prove on agentd the S0b frames, hook and folder trust dialogs, typing, paste, and `Esc` (CLI behaviour is verified; the agentd transport is not) |
| X4 | Codex transcript parser, `history`, `account()` windows | X1, C4 | X2 | fixture test; windows match the fixture's numbers |
| G1 | Gemini adapter skeleton as X1 | C1, C2, S0 | X1 | same |
| G2 | Gemini `prepareConfig`: install the agentnet extension (B7) with `extensions install --consent --skip-settings`; write only model, auth type, retention off, hook timeout 660 s for BeforeTool; GEMINI.md comes in the extension (B5) | G1, B7, B5 | – | golden `settings.json` test; `gemini extensions list` shows it enabled |
| G3 | Gemini start/stop/restart/send/interrupt/permission/start-asks in agentd (`terminal.ts`). `send`: busy and turn end by the B6 hooks; idle = type the fixed `agentnet: new message` + `Enter` (no other path in 0.73.0) and deliver the body by `BeforeAgent` `additionalContext` (§13.6). Interrupt = `Esc` once while busy (§13.5 row 5, ran on agentd); the permission gate is the `BeforeTool` hook; credentials are copied at start (§11.5) | G2, C3, C5 | – | fake-gemini test; live: re-prove paste (no agentd paste word yet), frames and the permission dialog on agentd |
| G4 | Gemini transcript parser (control records), `history`, usage | G1, C4 | G2 | fixture with a `$rewindTo` record |
| U1 | UI: spawn dialog provider + model picker from `allModels()`; hide unsupported caps | X1, G1 | – | 1920 screenshot of the dialog; `bun run web:build` |
| P1 | Live proofs (§7) | all above | – | proof tables in the report |

Critical path: S0 → C1/C2 → X1 → X2 → X3 → P1. About 8 serial days for Codex, Gemini 2 days behind in parallel. Two builders: one on Core+Bridge (C*, B*), one on adapters (X*, G*) from X1 on. These day counts are estimates, not measured; run `~/scripts/lib/eta.py suggest` before the owner is given a date.

Order of release: (1) C1–C4 alone, no visible change (golden tests); (2) bridge B1–B5; (3) Codex end to end; (4) Gemini; (5) UI. Each step ships alone and tests stay green, as in provider-agnostic.md.

## 6. Test plan (no real paid calls in tests)

- **Fake CLIs**, like `test/fixtures/fake-chrome.ts`: `test/fixtures/fake-codex.ts` and `fake-gemini.ts` (bun scripts, run as the `codex`/`gemini` binary through an env var like `AGENTNET_CLAUDE_BIN`). Each one: prints the idle frame captured in S0; reads typed lines from stdin; on a line runs the configured hooks (`config.toml`/`settings.json`) as child commands with S0-shaped JSON; writes a rollout / chat file with fixture token numbers; shows the permission dialog frame when a line says `/ask`; exits on Esc/Ctrl+C rules of its TUI. Writes the args and env it got to a file (as fake-chrome does) so tests assert the command line.
- **Golden files**: generated `config.toml`, `settings.json`, policy file, instruction file.
- **Unit**: `cmd.*` round trips (keptArgs/freshArgv/resumeArgv), parsers on fixture files (including a Gemini `$rewindTo` and a truncated last line), price math with a hand-added sum, `account()` windows.
- **Seam**: extend `runtime.test.ts` with an "every kind satisfies `Runtime`" table test; the reader count check (`claude`/`tmux` outside `runtime/` may only fall).
- **Bridge**: hook mapper per event; the MCP server answers `tools/list` and one call against a stub server.
- **UI**: `caps.test.ts` rows for the new kinds; ui-check at 1920 for the spawn dialog.
- Targeted tests only on this machine (memory: no full `bun test`). Before done: typecheck, `bun run web:build` for the UI ticket, `claude plugin validate plugin/claude` if `plugin/` changes (bridge lives in `plugin/`: run it).

## 7. Live proof plan (the only paid calls; short prompts; scratch agent names)

Same script for each provider (`scripts/verify/provider-live.ts`, new, ticket P1). Pass lines go into the report.

| Step | Codex | Gemini |
|---|---|---|
| 1 login | `codex login status` exit 0 | `gemini-auth-status` exit 0 |
| 2 spawn | spawn a scratch agent with `provider`; card goes live (hello from hook) | same |
| 3 turn | first prompt makes it call `report`, `set_status` (MCP bridge) | same |
| 4 edit + run | create a file, run `ls`; `ToolStarted`/`ToolFinished` seen in `/events` | same |
| 5 permission | ask for a write outside the sandbox; owner card appears; allow, then deny | same |
| 6 interrupt | long turn; interrupt key; `TurnEnded` arrives | same |
| 7 message | `send` from another agent while idle and while busy | same |
| 8 resume | stop, restart with the id; the model quotes a word from before | same |
| 9 cost | `CostMeasured` USD equals hand sum of the transcript tokens × price table | same |
| 10 windows | `account()` shows `used_percent` equal to the rollout's last value | n/a (flag off) |
| 11 sleep/wake | sleep, wake by message | same |

Screenshots at 1920 of the agent card, the permission sheet and the terminal view for each provider.

## 8. Risks and open questions

Risks:
1. **Hook schemas**: closed by S0b (§13). Codex hooks need a per-hook trust entry; the first start shows a review dialog.
2. **TUI typing**: bracketed paste and multi-line work on both CLIs (**verified S0b**, §13). Track B stays only as a fallback.
3. **Gemini policy vs hook order**: a hook deny beats a policy allow (**verified S0b**, §13, one run on 0.73.0). Keep the boot self-test so a later version that changes the order blocks the start.
4. **Gemini product change** (Antigravity, brew disable on 2026-12-18) can make the target CLI move under us. Pin the npm version per agent.
5. **Version drift**: Codex ships often (0.177.4 today). Pin the version in the launch record; `generate-ts` types in Track B pin to it.
6. **Auth sharing** for Codex: decided by links plus a shared lock (§11.5); a forced refresh across two live agents is still untested.
7. **Instruction size**: Codex stops reading at 32 KiB; the house rules plus soul may exceed it. B5 trims and logs what it cut.
8. **Cost accounting**: reasoning/thought tokens billing is not verified; a wrong rule changes every USD number. S0 compares to a real invoice line or the provider's usage page.
9. **Safety**: a Codex/Gemini agent in `danger-full-access`/`yolo` has no Claude-style plugin gates for Edit/Bash (`checkoutGate`, `killGate`, `shellWrites` in `register.ts`). The hook gate must port them (B2 includes the checkout gate and kill gate; ticket sized to fit, split if not). Until then new kinds run in `workspace-write` only.
10. Licences: do not copy AGPL code (claude-squad). tokscale's licence is unclear (MIT vs AGPL): do not copy.

Open questions for the owner (each with my proposal):
- **Q1 DECIDED (owner, owner message): Gemini CLI.** Installed as `@google/gemini-cli@0.73.0`. The first-run menu offers Google sign-in, Gemini API key and Vertex AI (**verified S0**). Antigravity is not used.
- **Q2 DECIDED (owner, owner message): ChatGPT login; the owner logs in alone.** Codex is ready and signed out. Command: see §11.1. The shared-`auth.json` design is decided in §11.5 (S0c); only a forced refresh stays untested.
- **Q3** Cap for providers with no usage window (Gemini): a daily request cap or a dollar cap? Proposal: request cap per day from the local counter, default 200, owner-editable.
- **Q4 DONE.** Both CLIs are installed under `~/projects/provider-spike` with `npm --prefix`. No turn was spent: Codex waits for the owner's login, Gemini has no key in `~/.env` and no login.
- **Q5** Should a Codex or Gemini agent be allowed to lead a team (spawn)? Proposal: no in v1; the spawn tool needs the full plugin gate.

## 9. Learn from (was: Reuse)

Owner rule (2026-12-14): learn from these projects. No third-party dependency, no ported code. Where a row says "learn from", we read it and write our own code. A licence column stays for the record.

Checked 2026-12-14 by web research (WebFetch of GitHub and docs pages; the pages show no commit dates, so "last commit" is **not verified** for all). Licences from repo pages or npm registry.

| Resource | URL | Licence | Maturity | We learn from | Effect on design |
|---|---|---|---|---|---|
| Agent Client Protocol | https://github.com/agentclientprotocol/agent-client-protocol (docs https://agentclientprotocol.com) | Apache-2.0 | 4.9k stars | learn from the spec | Track B: one JSON-RPC client for all agents; replaces key sending and screen scraping |
| ACP TypeScript SDK `@agentclientprotocol/sdk` | https://github.com/agentclientprotocol/typescript-sdk | Apache-2.0 (npm) | v2.15.0 | learn from the spec (own client, no dependency) | Track B client core; no hand-written JSON-RPC |
| `codex app-server` | https://github.com/openai/codex (codex-rs/app-server/README.md) | Apache-2.0 | 138.5k stars; stdio default, WebSocket marked experimental | learn from the spec and the generated types | Richest Codex control: steer, interrupt, approvals, fork, rate limits |
| `codex-acp` (new) | https://github.com/agentclientprotocol/codex-acp | Apache-2.0 | 632 stars; the old `zed-industries/codex-acp` was archived 2026-07-22 | learn from (no binary, no dependency) | Codex through ACP with no app-server glue |
| `codex exec --json` | https://learn.chatgpt.com/docs/non-interactive-mode | Apache-2.0 | stable doc | learn from the spec | Batch jobs and a usage reference; event names `thread.started`, `turn.completed{usage}` |
| `@openai/codex-sdk` | https://github.com/openai/codex/tree/main/sdk/typescript | Apache-2.0 (repo; npm licence not checked) | spawns `exec` | learn from | Convenience over exec; app-server is the better base |
| Gemini `--acp` | https://geminicli.com/docs/cli/acp-mode/ | Apache-2.0 | native, `--experimental-acp` deprecated | learn from the spec | Track B for Gemini |
| Gemini headless `stream-json` | https://geminicli.com/docs/cli/headless/ | Apache-2.0 | documented | learn from the spec | Event names `init, message, tool_use, tool_result, result{stats}` |
| `claude-agent-acp` | https://github.com/zed-industries/claude-agent-acp | Apache-2.0 | 2.9k stars | learn from | Claude over ACP uses the Agent SDK, not the TUI: not a Claude replacement |
| AgentAPI (coder) | https://github.com/coder/agentapi | MIT | 1.5k stars; **archived, deprecated** | learn from | Proof that terminal-only (PTY) control is fragile; shows `/message` + `/status` shape |
| agent-of-empires | https://github.com/njbrake/agent-of-empires | MIT | 5.5k stars | learn from | session naming, "installed agents" detection |
| ccmanager | https://github.com/kbwo/ccmanager | MIT (link only; text not seen) | 1.3k stars | learn from (no ported code) | Busy/Idle/Waiting detection per CLI: input for `inputReady` |
| Claude Squad | https://github.com/smtg-ai/claude-squad | **AGPL-3.0** | 9.0k stars | nothing (do not copy) | one-worktree-per-session idea only |
| vibe-kanban | https://github.com/BloopAI/vibe-kanban | Apache-2.0 | 29k stars; README says sunsetting | nothing | abandonment risk |
| emdash | https://github.com/generalaction/emdash | Apache-2.0 | 6.4k stars | learn from | writes hooks into each agent's config for status: same as our bridge |
| ccusage | https://github.com/ryoppippi/ccusage | MIT | 19.9k stars | learn from (schemas, no ported code) | Reads Claude, Codex and Gemini transcripts: check our parsers against it (S0, B4) |
| tokscale | https://github.com/junhoyeo/tokscale | unclear (MIT vs AGPL badge) | 6.0k stars | nothing until the LICENSE file is read | |
| CodexBar | https://github.com/steipete/CodexBar | MIT | 23.7k stars, Swift | learn from | how it reads Codex limits (patterns for `account()`) |
| claude-code-log | https://github.com/daaain/claude-code-log | MIT | 1.3k stars | learn from | has Codex (beta) JSONL parsing: a second schema reference |

Not verified: Conductor, Crystal/Nimbalyst, `codex mcp-server` (removed per REF), `@google/gemini-cli-core` as a public API, Antigravity CLI's ACP/headless, the ACP stdio framing for non-Gemini agents (Gemini's source says ndjson).

How learning from them changes the plan: (1) The `acp` adapter (Track B) may be cheaper than hand-rolled app-server code for Codex *and* Gemini: one adapter kind could serve both, with our own small JSON-RPC client written from the ACP spec (no SDK dependency, no ported `codex-acp` code). (2) Parser tickets B4/X4/G4 start from ccusage's schemas, not from guesses. (3) Status detection in `inputReady` learns heuristics from ccmanager (no ported code). (4) Nothing is copied.

## 10. Sources

- Codex: https://learn.chatgpt.com/docs/developer-commands?surface=cli (REF), https://learn.chatgpt.com/docs/config-file/config-reference (CFG), https://learn.chatgpt.com/docs/non-interactive-mode, https://learn.chatgpt.com/docs/agent-configuration/agents-md.md, https://learn.chatgpt.com/docs/cli/slash-commands, https://github.com/openai/codex (codex-rs: `tui/src/keymap.rs`, `protocol/src/protocol.rs`, `exec/src/exec_events.rs`, `hooks/src/legacy_notify.rs`, `rollout/src/recorder.rs`, `login/src/auth/storage.rs`, `app-server/README.md`). `npm view @openai/codex version` = 0.177.4.
- Gemini: https://github.com/google-gemini/gemini-cli (docs/cli/cli-reference.md, docs/reference/configuration.md, docs/tools/mcp-server.md, docs/hooks/*, docs/reference/policy-engine.md, docs/reference/keyboard-shortcuts.md, docs/cli/acp-mode.md, docs/resources/quota-and-pricing.md; source `packages/cli/src/config/config.ts`, `packages/core/src/services/chatRecordingService.ts`, `packages/core/src/config/storage.ts`). `npm view @google/gemini-cli version` = 0.73.0.
- Prices: https://developers.openai.com/api/docs/pricing, https://aistudio.google.com/docs/pricing (Gemini page truncated at 100k chars).
- agentnet code read: `src/runtime/{types,claude,claudeStart,terminal,index,api}.ts`, `plugin/claude/hooks/register.ts`, `scripts/spawn-agent.sh`, `src/net/{agentRestart,agentStart,agent-config,accounts,routing,launch}.ts`, `docs/research/provider-agnostic.md`.

## 11. Connect flow (how a user connects Codex and Gemini)

Goal: from agentnet (web Connections page, and Telegram) the owner signs a provider in, sees its state, and signs in again when it expires. Written 2026-12-14 from the S0 spike and from the code of the Claude sign-in (`src/runtime/signin.ts`, `src/net/needs.ts` `signInOf`, `src/net/accounts.ts`), the Google/connection sign-in (`src/net/connections/oauth.ts`, `src/net/browser/{signin,nativeSignin}.ts`) and the web Connections files (`web/src/next/agentsetup/ConnectionsTab.vue`, `web/src/next/pagekit/ConnectSheet.vue`, `NeedConnect.vue`).

### 11.1 Now: Codex is ready, the owner logs in alone

State after S0: `codex login status` prints `Not logged in`, exit 1. `home-codex/` has no `auth.json`. Nothing was logged in for the owner and no credential was read.

Command for the owner (run in a terminal on this Mac; also works over ssh from a phone because it only prints a link and a code):

```
source ~/projects/provider-spike/env.sh && codex login --device-auth
```

Open the printed link on any device, enter the code, finish. Then check: `source ~/projects/provider-spike/env.sh && codex login status` must exit 0. (`--device-auth` is in `codex login --help`, **verified S0**; the printed text itself is **not verified** until a login.) The first-run TUI menu offers the same: `Sign in with ChatGPT`, `Sign in with Device Code`, `Sign in another way` (frame in §12).

Gemini needs one of two things from the owner, and none exists now (`~/.env` has no Gemini or Google API key name; count 0): (a) an API key from Google AI Studio saved in `~/.env` as `GEMINI_API_KEY`, or (b) a Google login: run `source ~/projects/provider-spike/env.sh && NO_BROWSER=true gemini`, choose `1. Sign in with Google`, open the printed link, paste the code back. The paste-back text is **not verified**.

### 11.2 What the code does today (the model to copy)

| Part | Claude today | Reuse for Codex/Gemini |
|---|---|---|
| Status | `Runtime.cmd.authStatus` is a shell line; `signin.ts` `checkSignIn` runs it, `parseAuthStatus` reads Claude JSON (`loggedIn`, `loginExpiresAt`, `subscriptionType`); `signedIn: null` = unknown never blocks | The shell line stays per adapter; the **parser** moves into the adapter too. `codex login status` is plain text plus exit code (no JSON seen, **verified S0**). Gemini has no command: a script. |
| Row state | `needs.ts` kind `claude-sign-in` with `what` and a `todo {action, button}`; clears by itself when the next check is signed in | One need kind `sign-in` with a `provider` field (CLAUDE.md rule 1/2: no name in the kind). The `todo` text comes from the adapter. |
| Login start | Only text: "Run `claude auth login` in a terminal". The Google/connection sign-in is richer: `startSignIn` opens a hidden Chrome and shows its picture in the web UI | Codex and Gemini logins are CLI flows: a server-side **login session** in an agentd pane (§11.4), shown in the web sheet. |
| Secrets | A Claude token is a 0600 file in `accounts/<id>/`; env var from `ACCOUNT_ENV`; never in the DB; `agentsOn(id)` counts users | Same: a file or a folder in `accounts/<id>/`; the env var or folder map comes from the adapter. |
| Re-check | `signInDue`: every 60 s while signed out, every 5 min when signed in; connections check hourly (`startConnectionCheck`) | Same timers, one state per `provider:account` key (`signin.ts` already keys states). |
| UI | Connections page lists connections; `ConnectSheet.vue` is the sign-in sheet | One "Providers" group on the same page, built from the runtime registry (rule 5: registry, no page fork). |

### 11.3 Status badge from `authStatus`

New seam member (replaces the string): `Runtime.cmd.auth = { status: string, parse(out, exitCode): SignIn, login?: LoginPlan, logout?: string, secrets: AccountKind[] }`. `SignIn` keeps its shape (`signedIn: boolean|null`, `authMethod`, `plan?`, `loginExpiresAt`, `error`).

| Provider | Status source | Parse | Badge |
|---|---|---|---|
| Codex | `CODEX_HOME=<acct dir> codex login status` (10 s timeout, own process group, as `checkSignIn`) | exit 0 = signed in; the text after it gives the method (ChatGPT or API key), **not verified**; exit 1 + `Not logged in` = signed out (**verified S0**). Plan name: from `app-server` `account/read` (`Account.chatgpt.planType`, **verified S0** in types) when cheap; else none. | Connected (plan) / Not connected / Unknown |
| Gemini | script `gemini-auth-status`: exit 0 when `GEMINI_API_KEY` is set in the account env or `<home>/.gemini/oauth_creds.json` exists (file name and path **verified from source 0.73.0**, §13.5 row 4; the default store is this file, the keychain is not used unless `GEMINI_FORCE_ENCRYPTED_FILE_STORAGE=true`) | exit code only; no expiry known, so `signedIn` stays true until a turn fails: then the start-ask scraper (C5) sets the need | Connected / Not connected |
| Claude | unchanged | unchanged | unchanged |

An expiry that only shows in a turn ("login required" in the pane) goes through `Runtime.startAsk` (C5) and sets the same `sign-in` need, as `StopFailure` does for Claude.

### 11.4 Login start and what the owner sees

One server module, `src/net/providerLogin.ts`, owns **login sessions**. A session has `id`, `provider`, `account`, `state` (`starting | waiting | done | failed | cancelled | timeout`), `url`, `code`, `startedAt`, `expiresAt`. It lives in memory only (a login ends in minutes; a restart cancels it). It never holds a token.

API (registry-driven, one set for all providers):
- `GET /providers`: each registry entry: `kind`, `label`, `signedIn`, `plan`, `accounts[]`, `methods[]` (`device`, `url-code`, `api-key`).
- `POST /providers/:kind/login {account, method}`: starts a session; answers the session view.
- `GET /providers/:kind/login/:id`: the view (the web sheet polls it every 2 s; the same view goes to Telegram).
- `POST /providers/:kind/login/:id/code {code}`: paste-back for `url-code` methods; typed into the pane.
- `DELETE /providers/:kind/login/:id`: cancel (kills the pane the session started, by its name).
- `POST /providers/:kind/key {account, key}`: API-key method. Writes the 0600 file. The route never echoes the key.
- `POST /providers/:kind/logout {account}`: runs the adapter's logout (`codex logout`) or removes the file.

Methods:

| Provider | Method | How |
|---|---|---|
| Codex | `device` (default, works from a phone) | Preferred: a short-lived `codex app-server --listen stdio://` child with `CODEX_HOME=<acct dir>`; JSON-RPC `account/login/start {type:"chatgptDeviceCode"}` answers `{loginId, verificationUrl, userCode}` and `account/login/completed` ends it; `account/login/cancel` cancels (all names and shapes **verified S0** from `generate-ts`; a live call is **not verified**). Fallback: an agentd pane running `codex login --device-auth`, URL and code read by regex from `capture-pane`. No pane scraping in the preferred path. |
| Codex | `api-key` | `POST /providers/codex/key`; stored as `CODEX_API_KEY` account (`codex-key`); billed per token (price table, §1). |
| Gemini | `api-key` (first, no browser) | `POST /providers/gemini-cli/key`; file in `accounts/<id>/`; env `GEMINI_API_KEY` at start. |
| Gemini | `url-code` (Google login) | agentd pane running `NO_BROWSER=true gemini` with `GEMINI_CLI_HOME=<acct dir>`; the pane menu `1. Sign in with Google` is pressed with Enter (frame **verified S0**); the printed link is scraped and shown; the owner opens it, copies the code, pastes it in the sheet; the server types it into the pane. Link and paste-back text **not verified** (needs one real login). ACP `authenticate` with `oauth-personal` (ids **verified S0** from `initialize`) is the structured alternative: its behaviour with `NO_BROWSER` is **not verified**. |

Owner surfaces:
- **Web** (`ConnectSheet`-style sheet, 1920 gate only per memory): a Providers group on Connections. A row = logo (from the registry's `home`), name, badge, plan, accounts, "Connect" or "Sign in again". The sheet shows the steps: (1) the link as a button and as text, (2) the code in large type with Copy, (3) a paste box (only for `url-code`), (4) the state line with a countdown to `expiresAt`, (5) Cancel. It closes by itself on `done`.
- **Telegram**: when the owner starts a login from Telegram (or a `sign-in` need needs one), the server sends one message with the link, the code and the expiry, edits it to "connected (plan)" or "failed: <reason>" at the end. Uses the existing need/notification path; the text comes from the session view, no secret in it. The code is a one-time device code, not a credential, and expires in minutes.
- **Agent card**: a Codex or Gemini agent whose provider is signed out shows the `sign-in` need with a Connect button (`NeedConnect.vue` pattern).

### 11.5 Secret storage

Rule: no token, key or `auth.json` content in the agentnet DB, logs, events or API answers (`GET` returns only state, plan name, account id).

| Item | Where | Mode | Note |
|---|---|---|---|
| Codex ChatGPT login | `accounts/codex-<id>/` = a `CODEX_HOME` holding `auth.json` (written by Codex) | dir 0700 | Login runs with this folder as `CODEX_HOME`. |
| Codex API key | `accounts/<id>/key` file, env `CODEX_API_KEY` | 0600 | Same file model as the Claude token today. |
| Gemini API key | `accounts/<id>/key` file, env `GEMINI_API_KEY` | 0600 | |
| Gemini Google login | `accounts/gemini-<id>/` = a `GEMINI_CLI_HOME` holding `.gemini/oauth_creds.json` (name and path **verified from source 0.73.0**, §13.5 row 4) | dir 0700, file 0600 | Copied into each agent folder at start, never linked (see below). |

Per-agent folders vs the account folder (**decided at S0c**, §13.5 row 3). Each agent has its own `CODEX_HOME`/`GEMINI_CLI_HOME` (history, rollouts, config: §4). Auth is handled in two different ways, because the two CLIs write their credential file differently.

- **Codex: links.** The agent's `auth.json` and `auth.lock` are symlinks to the files of the same name in the account folder. Source (openai/codex `main`, `codex-rs/login/src/auth/storage_file.rs` `resolve_auth_file`, `storage.rs` `FileAuthStorage::write`): Codex follows the link chain (up to 40 hops), writes a temp file next to the real target and renames it over the target. The link stays a link; the account file changes. The installed 0.177.4 binary holds the same error strings (`too many credential symlinks`, `atomic credential replacement does not support hard-linked files`): use symlinks, never hard links. A write takes an exclusive lock on `<home>/auth.lock`; one linked `auth.lock` gives one lock for all homes. Live (S0c): two homes, one with linked `auth.json` and `auth.lock`; `codex login status` exit 0 in both; one real turn in the linked home; the links were still links and the target `auth.json` was not rewritten (no refresh happened). **Not proved:** a forced refresh, and the lock across two live processes. Each agent's `config.toml` sets `cli_auth_credentials_store = "file"` (the packaged default); `keyring` or `auto` would store tokens in the OS keychain and ignore the links. `beforeStart` runs a boot check: if the agent's `auth.json` is not a link to the account file, re-create the link (never copy token text anywhere else). Fallback: an API-key account (`CODEX_API_KEY`).
- **Gemini: copy, not link.** Source 0.73.0 (`bundle/chunk-BSKXBZLK.js:293672-293717`, `cacheCredentials`): Gemini writes `.oauth_creds.json.<pid>.<time>.<n>.tmp` and renames it over `oauth_creds.json` with no link resolution, so a link would be replaced by a plain file on the first refresh. Design: at start, `beforeStart` copies the account's `oauth_creds.json` (mode 0600) into the agent's `.gemini/`. Each agent then refreshes its own copy. Reason: Google OAuth normally does not rotate the refresh token on use, so copies stay valid (**not verified**). If a copy proves stale, re-copy at the next start. Fallback: a Gemini API-key account.

The account dir path goes through `accountsDir()` and never into a log (`logEvent` fields hold the account id only).

### 11.6 Re-login

- Expired or revoked: the daily/5-minute check (`signInDue`) sees `signedIn: false` → the `sign-in` need appears on the provider row and on each agent that uses the account → the owner presses "Sign in again" → the same login session flow → the check passes → the need clears by itself (as `signedIn()` in `needs.ts`). Agents that were refused keep running after the check; no restart for Codex/Gemini is needed if the link model holds (L9), else the adapter restarts them with `resume`.
- Switch account: `accounts` stays a list per provider; an agent's spawn names the account (as `account` does today). `agentsOn(id)` blocks removing an account in use.
- Logout: `POST .../logout` runs `codex logout` (**verified S0** in `codex --help`) or deletes the key file. It asks the owner first when `agentsOn(id)` > 0.
- A spawn with a provider whose status is `signedIn: false` is refused with the need text (no start, no wasted turn). `null` (unknown) never blocks, as for Claude.

### 11.7 Tickets (each 1 day or less)

IDs `L*` = login. They depend on C1/C2/C6 of §5 where named. "Par" = parallel.

| ID | Ticket | Depends | Par | Done when |
|---|---|---|---|---|
| L1 | `Runtime.cmd.auth {status, parse, login, logout, secrets}`; Claude moves its parser into the adapter; `checkSignIn` takes a parser and drops the `claude` name check | C1 | L2 | the existing signin tests pass unchanged; a fake provider parser test |
| L2 | Account kinds per provider (`codex-chatgpt` dir, `codex-key`, `gemini-key`, `gemini-oauth` dir) in `accounts.ts` + routes; 0700/0600 modes; `agentsOn` | C6 | L1 | tests: modes, list answer has no secret, remove refused while in use |
| L3 | Codex status: `codex login status` parser, optional plan from `account/read`; registry entry; `GET /providers` | L1, X1 | L4 | fake `codex` script: exit 0/1 give signed in/out; `GET /providers` JSON has no secret |
| L4 | `providerLogin.ts`: session state machine, timeout, cancel by pane name, pane runner with a parser registry (`LoginPlan.parse(screen)`), routes `POST/GET/DELETE login` | L1 | L3 | fake CLI prints a link and a code; session reaches `waiting` then `done` when the fake status flips |
| L5 | Codex device login: app-server JSON-RPC client (`account/login/start`, `completed`, `cancel`) + the `--device-auth` pane fallback | L4, S0 | L6 | against a fake app-server stdio script; the real call is run by the owner in L12 |
| L6 | Gemini API-key method + `gemini-auth-status` script + `POST .../key` | L2, G1 | L5 | key file 0600; status exit 0 with the file, 1 without; the key never appears in an answer or log |
| L7 | `sign-in` need generalised from `claude-sign-in` (field `provider`); spawn refused when signed out; clears on a good check; daily check per `provider:account` | L1, L3 | L8 | needs tests for both kinds; a Claude need keeps its text |
| L8 | Web: Providers group on Connections + Connect sheet (link, code, copy, paste box, countdown, cancel) from the registry | L4 | L7 | `bun run web:build`; 1920 shot of the sheet in `waiting` and `done`; ui-check PASS |
| L9 | Live test of the §11.5 design (decided at S0c; this ticket only proves it): two live Codex agents with linked `auth.json` and `auth.lock`; force or wait for a token refresh; the boot check in `beforeStart` re-links a broken link; Gemini: two agents with copied `oauth_creds.json`, one refreshes, the other still runs a turn | L12 | – | a table in the report: links still links after the refresh, both agents run a turn, `codex login status` exit 0; on failure use the API-key fallback of §11.5 |
| L10 | Telegram messages: start (link, code, expiry), done/failed edit | L4 | L8 | test with the fake Telegram sender: one message, edited once, no secret in text |
| L11 | Gemini Google login: `url-code` pane method, paste-back route, scrape of the real link; ACP `authenticate` checked as the alternative. Text known from source 0.73.0 (`bundle/chunk-BSKXBZLK.js:293360`, `:293383`): the pane prints `Please visit the following URL to authorize the application:` then the URL, then asks `Enter the authorization code: ` (readline, 5-minute timeout; `NO_BROWSER=true` selects this flow). The file is `<GEMINI_CLI_HOME>/.gemini/oauth_creds.json` (§13.5 row 4); the copy-in design is in §11.5 | L4, a real login by the owner | – | one real login through the sheet confirms prompt text and file live; `oauth_creds.json` found at the source path; status exit 0; a scratch agent starts from the copied file |
| L12 | Live proof, Codex: the owner starts "Connect" in the web sheet; status turns Connected with plan; a scratch agent starts without a login prompt | L3, L5, L8 | – | shot of the badge, `codex login status` exit 0 line, spawn proof |

Order: L1, L2 → L3, L4 (parallel) → L5, L6 → L7, L8, L10 → L12 → L9 → L11. A first usable slice is L1–L5 plus L12 with a command-line only path: the owner already has §11.1 for that.

Open points for the owner: none block L1–L8. L11 and L12 need the owner's own login (his hands, his account).

## 12. S0 verification log (2026-12-14, no login, no model call)

Scratch folder `~/projects/provider-spike` (not in the repo). Versions: `@openai/codex` 0.177.4 (`codex --version` → `codex-cli 0.177.4`), `@google/gemini-cli` 0.73.0 (`gemini --version` → `0.73.0`; npm `latest` = 0.73.0, `preview` 0.74.0-preview.0). `npm install --prefix <dir> --save-exact`. Note: npm 12 skipped the `node-pty` install script of Gemini; Gemini started, drew its TUI and answered ACP `initialize` without it. A shell tool that needs `node-pty` is **not verified**.

| Fact (plan row) | Command | Result |
|---|---|---|
| Codex signed out status | `codex login status; echo $?` | `Not logged in`, exit 1 |
| Codex device login flag | `codex login --help` | `--device-auth`, `--with-api-key`, `--with-access-token`, subcommand `status` |
| Codex `resume` takes id, prompt, flags | `codex resume --help` | `Usage: codex resume [OPTIONS] [SESSION_ID] [PROMPT]`, `-m`, `--no-alt-screen`, `--last` |
| Codex hooks on | `codex features list` | `hooks stable true` |
| Codex hook events | `codex app-server generate-ts --out D`; `D/v2/HookEventName.ts` | 14 names (see §1 row "events in"); handler types `command`, `mcp_tool`, `prompt`, `agent` |
| Codex rate-limit shape | `D/v2/RateLimitWindow.ts`, `GetAccountRateLimitsResponse.ts` | `{usedPercent, windowDurationMins, resetsAt}`; snapshot has `primary`, `secondary`, `planType`, `credits` |
| Codex login over app-server | `D/v2/LoginAccountParams.ts`, `LoginAccountResponse.ts` | `type: "chatgptDeviceCode"` answers `{loginId, verificationUrl, userCode}`; also `apiKey`, `chatgpt` (authUrl), `chatgptAuthTokens` |
| Codex account read | `D/v2/Account.ts` | `{type:"chatgpt", email, planType, workspaceName}` or `apiKey` |
| Codex home layout | `ls -A $CODEX_HOME` after `doctor` and one TUI start | `config.toml`, `skills/`, `installation_id`, sqlite files (`state_5`, `logs_2`, `queue_1`, ...); no `auth.json`. The rollout folder `sessions/` is not made before a turn. |
| Codex first-run frame (S0 ran on tmux; CLI frame verified, agentd transport to re-prove in X3; `--no-alt-screen`, 110x40) | `tmux -L spike new-session ... codex --no-alt-screen`, `capture-pane -p` | `Welcome to Codex, OpenAI's command-line coding agent` / `Choose how you want to use Codex.` / `> 1. Sign in with ChatGPT` / `2. Sign in with Device Code` / `3. Sign in another way` / `Press enter to continue` |
| Codex `queue` command | `codex --help` | `queue  Queue a message for an existing session`: a possible delivery route for `Runtime.send` (not tried; needs a session) |
| Gemini flags | `gemini --help` | `--session-id`, `-r/--resume` (`latest`, index), `-i/--prompt-interactive`, `--acp`, `--skip-trust`, `--policy`, `--approval-mode`, `--list-sessions`, `-o stream-json`; command `gemini hooks migrate` (from Claude Code) |
| Gemini ACP start | `initialize` JSON line to `gemini --acp` | `protocolVersion 1`, `agentInfo gemini-cli 0.73.0`, `agentCapabilities {loadSession:true, mcpCapabilities {http, sse}, promptCapabilities {image, audio, embeddedContext}}`, `authMethods`: `oauth-personal` ("Log in with Google"), `gemini-api-key`, `vertex-ai`, `gateway` |
| Gemini first-run frame | `NO_BROWSER=true gemini --skip-trust` in tmux (S0; CLI frame verified, agentd transport to re-prove in G3) | `? Get started` / `How would you like to authenticate for this project?` / `1. Sign in with Google` / `2. Use Gemini API Key` / `3. Vertex AI` / `(Use Enter to select)` |
| Gemini home layout | `ls -A $GEMINI_CLI_HOME/.gemini` | `history/`, `installation_id`, `projects.json`, `state.json`, `tmp/` (no creds) |
| Gemini key available | `grep -c -i -E '^(export )?(GEMINI\|GOOGLE_API\|GOOGLE_GENAI)[A-Z_]*=' ~/.env` | 0 (name check only; nothing printed) |

Closed by S0b (§13): hook stdin JSON of both CLIs; rollout and chat-file line types; permission-dialog frames; typing and paste; Gemini hook-vs-policy order. S0c (§13.5) then closed: Codex `Interrupt` hook, the `PermissionRequest` hook answer, shared `auth.json` (design and source), Gemini credential file and paste-back text (source), Gemini `Esc`. Still **not verified**: token billing rules; see §13.4.

Not tried on purpose: any call that sends a prompt. Gemini turns: 0 of the 3 allowed. Codex turns: 0 (waits for the owner's login).

## 13. S0b verification log (2026-12-14, real turns)

Scratch `~/projects/provider-spike` (not in the repo): `work-codex/`, `work-gemini/`, `hooks/dump.sh` (appends stdin JSON to a log), `hooks/echo-mcp.mjs` (stdio MCP server with one tool `echo`). Codex 0.177.4 (ChatGPT login, done by the owner), Gemini 0.73.0 (API key from `~/.env`, loaded in the shell, never printed). tmux on a private socket, window 120x45 (S0b ran before the agentd rule: the CLI behaviour in §13.1 and §13.2 is verified; the transport (paste, frames through `capture-pane`, keys) is **to re-prove on agentd in X3/G3**; §13.5 Gemini Esc ran on agentd). **Turns used: Codex 4, Gemini 4.** No limit or error appeared. Codex default model: `GPT-6-Luna` (`gpt-6-luna` in hook payloads, cheapest offered: no `-m` needed). Gemini `-m flash-lite` resolved to `gemini-3.5-flash-lite`.

### 13.1 Codex

| Row | Command / action | Real output (short) |
|---|---|---|
| Hook config | `config.toml`: `[[hooks.PreToolUse]]` then `[[hooks.PreToolUse.hooks]]` with `type="command"`, `command`, `timeout`; same for the other 5 events | all 6 fired |
| Hook trust | first start after the edit | dialog `Hooks need review / 6 hooks are new or changed` with `1. Review hooks`, `2. Trust all and continue`, `3. Continue without trusting (hooks won't run)`. Key `2` + `Enter`. Codex then writes `[hooks.state."<config.toml path>:pre_tool_use:0:0"] trusted_hash = "sha256:..."` per hook (6 entries). How the hash is made: **not verified**. |
| Folder trust | first start in a new dir | `Trust this folder?` `1. Trust and continue` / `2. Back to Agent Command Center`; `Enter`. Codex writes `[projects."<abs dir>"] trust_level = "trusted"`. |
| Session id source | `SessionStart` hook | `session_id` = id in the rollout file name = `session_meta` id. `transcript_path` is the full rollout path (hook gives it: no folder walk needed). `source`: `startup`, later `resume`. |
| Common payload keys | all 6 events | `session_id, transcript_path, cwd, hook_event_name, model, permission_mode` (`default`). Turn events add `turn_id`. |
| `UserPromptSubmit` | one-line prompt | + `prompt` |
| `PreToolUse` | shell tool | + `tool_name:"Bash"`, `tool_input:{command}`, `tool_use_id:"exec-<uuid>"`. MCP tool: `tool_name:"mcp__echo__echo"`, `tool_input:{text}`. |
| `PermissionRequest` | command outside the workspace | + `tool_name`, `tool_input:{command, description}`; no `tool_use_id`. Fires also for an MCP tool call. Answering through the hook: **verified S0c** (§13.5 row 2). |
| `PostToolUse` | shell / MCP | + `tool_response`: `""` for Bash (empty output), `{content:[{type:"text",text:"ECHO:hello-mcp"}]}` for MCP |
| `Stop` | end of turn | + `stop_hook_active:false`, `last_assistant_message:"ok"`. No usage or token field in any payload. |
| Rollout top types | `jsonl` of one session | `session_meta`, `turn_context`, `world_state`, `token_usage_record`, `event_msg`, `response_item` |
| Rollout `event_msg` subtypes | | `task_started`, `thread_settings_applied`, `item_completed`, `token_count`, `task_complete`, `turn_aborted {reason:"interrupted"}` |
| Rollout `response_item` subtypes | | `additional_tools`, `message`, `custom_tool_call`, `custom_tool_call_output` |
| `token_count` | `event_msg` | `info.total_token_usage{input_tokens, cached_input_tokens, cache_write_input_tokens, output_tokens, reasoning_output_tokens, total_tokens}`, `info.last_token_usage` (same keys), `info.model_context_window: 258400`; `rate_limits{limit_id, limit_name, primary{used_percent, window_minutes, resets_at}, secondary, credits, individual_limit, spend_control_reached, plan_type, rate_limit_reached_type}` |
| Rate-limit windows | after 4 turns | `primary.window_minutes = 43200` (30 days), `secondary = null`, `used_percent 0.0`. **Correction**: the "5h / weekly" mapping is wrong for this plan. The adapter must show windows from `window_minutes` and treat `secondary = null` as one window. |
| Privacy | `session_meta` | holds account and user id fields (`creator_user_id`, `creator_account_id`). The parser must not copy `session_meta` into events or notes. |
| Typing | `send-keys -l "<text>"`, then `Enter` | runs the turn. Idle box: line `› Ask Codex to do anything` and footer `← for agents · ? for shortcuts`. Busy: `Working (7s • esc to interrupt)` and the box stays visible. |
| Multi-line paste (tmux; agentd has no paste word: to re-prove in X3) | `tmux load-buffer f; paste-buffer -p` | 3 lines show in the box, no submit; `Enter` submits all 3 lines as one prompt (hook `prompt` held the `\n`). |
| Permission dialog | prompt asked a `touch` outside the workspace | `Would you like to run the following command?` / `Reason: ...` / `$ touch ...` / `› 1. Yes, proceed (y)` / `2. Yes, and don't ask again for commands that start with ... (p)` / `3. No, and tell Codex what to do differently (esc)`. Key `y` allowed at once (no Enter): file made. Default mode is workspace-write: `touch /tmp/x` ran with no dialog. |
| MCP permission dialog | echo tool call | different dialog: `Allow the echo MCP server to run tool "echo"?` `1. Allow` `2. Allow for this session` `3. Always allow` `4. Cancel`; `Enter` = Allow. A fallback map of keys must know both dialogs. |
| Interrupt | `Esc` during `sleep 90` | `■ Conversation interrupted`; rollout `turn_aborted {reason:"interrupted"}`. **No `Stop` hook fires** on interrupt. The `sleep 90` child kept running (`1 background terminal running`): the adapter must kill it (`/stop` or pid). The `Interrupt` hook event was not configured at S0b; **verified at S0c** (§13.5 row 1). |
| Resume | `codex resume <id> --no-alt-screen "<prompt>"` | old turns are drawn, the prompt runs as a new turn. `SessionStart source:"resume"`, same `session_id`, same rollout file (still 1 file). |
| MCP | `[mcp_servers.echo]` `command`, `args` in `config.toml` | `codex mcp list`: `echo node ... enabled` (`Auth: Unsupported`). The model called it: result `ECHO:hello-mcp`. |
| Auth | `codex login status` | `Logged in using ChatGPT`, exit 0. `auth.json` keys: `auth_mode`, `OPENAI_API_KEY`, `tokens`, `last_refresh`. |
| Side effect | after quit | Codex left processes under `$CODEX_HOME/packages/app-server-daemon/...`: `codex app-server --listen unix:// --managed-daemon`, `app-server daemon pid-update-loop`, `codex-code-mode-host`. They outlive the TUI. The adapter `stop` must end them (or share one per `CODEX_HOME`). I killed mine by pid. |

### 13.2 Gemini

| Row | Command / action | Real output (short) |
|---|---|---|
| Auth by key | `settings.json` `security.auth.selectedType:"gemini-api-key"`, key in env | TUI: `Authenticated with gemini-api-key`. No credential file in `GEMINI_CLI_HOME`. So `gemini-auth-status` = env key check; the file name for Google login is **verified from source 0.73.0** at S0c (§13.5 row 4). |
| Hook config | `settings.json` `hooks.<Event>: [{matcher?, hooks:[{type:"command", command}]}]` | all 7 events fired, no trust dialog |
| MCP config | `mcpServers.echo {command,args}` | `gemini mcp list`: `echo ... - Disabled` in an untrusted folder; enabled with `--skip-trust` (TUI footer `1 MCP server`). A trusted-folders file is **not verified**. |
| Common payload keys | all events | `session_id, transcript_path, cwd, hook_event_name, timestamp` (no turn id, no model) |
| `SessionStart` | | + `source: startup` / `resume` |
| `BeforeAgent` | | + `prompt` (multi-line kept) |
| `BeforeTool` | shell / MCP | + `tool_name:"run_shell_command"`, `tool_input{command, description}`. MCP: `tool_name:"mcp_echo_echo"`, `tool_input{text}`, `mcp_context{server_name, tool_name, command, args}`. |
| `Notification` | when the dialog opens | `notification_type:"ToolPermission"`, `message:"Tool Confirm Shell Command requires execution"`, `details{type:"exec", title, command, rootCommand}`. A clean signal that a dialog waits. |
| `AfterTool` | | + `tool_input`, `tool_response{llmContent, returnDisplay}`. Also fires on a cancelled tool (`llmContent` says `Command was cancelled by user`). |
| `AfterAgent` | end of turn | + `prompt`, `prompt_response`, `stop_hook_active:false`. Not fired for the interrupted turn (4 `BeforeAgent`, 3 `AfterAgent`). No token field. |
| `SessionEnd` | each exit | fired more than once per exit (9 lines for 3 exits): the bridge must dedupe. |
| Event order | one tool turn | `SessionStart`, `BeforeAgent`, `BeforeTool`, `Notification`, `AfterTool`, `AfterAgent` |
| Chat file place | | `$GEMINI_CLI_HOME/.gemini/tmp/<slug>/chats/session-<UTC date>T<HH-MM>-<id8>.jsonl`. `<slug>` is the value in `.gemini/projects.json` for the cwd (`work-gemini`). The header field `projectHash` = `sha256(cwd)` (`printf %s <cwd> | shasum -a 256` matched). |
| Chat file lines | | header `{sessionId, projectHash, startTime, lastUpdated, kind:"main"}`; `{type:"user", id, timestamp, content:[{text}]}` (the first `user` record is `<session_context>`: skip it); `{type:"gemini", id, timestamp, content, thoughts, tokens{input, output, cached, thoughts, tool, total}, model, toolCalls[{id, name, args, status, timestamp, displayName, description, renderOutputAsMarkdown}]}`; `{"$set":{lastUpdated}}`. `$patch` / `$rewindTo` were not seen. Example tokens: `input 11171, output 79, cached 0, thoughts 383, total 11633`. |
| Typing | `send-keys` / `paste-buffer -p` | idle box `>   Type your message or @path/to/file`; paste of 3 lines stays in the box, `Enter` submits. Busy: `Thinking... (esc to cancel, 4s)`. |
| Permission dialog (shell) | prompt asked a `touch` | `Allow execution of [Shell]?` `● 1. Allow once` `2. Allow for this session` `3. No, suggest changes (esc)`. `Enter` = once; `Down`,`Enter` = session. |
| Permission dialog (MCP) | echo call | `Action Required`, `Allow execution of MCP tool "echo" from server "echo"?` `1. Allow once` `2. Allow tool for this session` `3. Allow all server tools for this session` `4. No, suggest changes (esc)`. |
| Interrupt | `Ctrl+C` during `sleep 90` | `ℹ Request cancelled.`; the shell child ended (`pgrep` empty); `AfterTool` ran; the TUI stayed open. Two `Ctrl+C` on the idle box quit and print `To resume this session: gemini --resume <id>` and a per-model request and token table. `Esc` as interrupt: **verified S0c on agentd** (§13.5 row 5). |
| Resume | `gemini --skip-trust -m flash-lite --resume <id> -i "<prompt>"` | old turns drawn, prompt ran; `SessionStart source:"resume"`; same chat file (still 1 file after the resume; 39 lines at the end). |
| MCP | echo tool | called, result `ECHO:hello-mcp`; tool name in hooks `mcp_echo_echo` |
| Hook vs policy | `--policy allow-all.toml` (`[[rule]] toolName="run_shell_command" decision="allow" priority=999`) plus a `BeforeTool` hook that prints `{"decision":"deny","reason":"blocked by spike hook"}`, exit 0 | no dialog; the model saw `Tool execution blocked by spike hook`; the file was **not** made. A hook deny wins. One run, 0.73.0. Not proved: that the policy file loaded (the hook denied first). |

### 13.3 Plan statements that were wrong, and the effect on tickets

| Plan said | Real | Effect |
|---|---|---|
| Gemini chat folder `tmp/<project_hash>` | folder is the slug from `projects.json`; the hash is only a header field | G4, `transcriptPath`: take `transcript_path` from the hook; else read `projects.json`. Never compute the folder from a hash. |
| Codex windows are 5 h and weekly | this plan: one 30-day window, `secondary: null` | X4/B4: show windows by `window_minutes`; guard handles one window. C7 guard must not assume two. |
| Codex hooks run once configured | each hook needs a trust entry or the review dialog (`2` + `Enter`) | X2: write `[hooks.state."...":trusted_hash]` (hash rule not verified) or answer the dialog in `confirmStart`. Add the dialog frame to the start asks (C5). |
| Gemini has no permission signal | `Notification ToolPermission` hook with the command | B3/G3: use it as the "dialog is open" event; the gate stays the `BeforeTool` hook. |
| Gemini interrupt is `Ctrl+C` only | confirmed; the child process ends, `AfterAgent` is not sent | G3: clear the busy state from the cancel frame (`Request cancelled`), not from `AfterAgent`. |
| Codex `Stop` ends every turn | not sent on `Esc` interrupt; the shell child lives on | X3: busy state from rollout `turn_aborted`; `interrupt` kills the child pid. |
| Codex hook gives `turn_id` and usage | `turn_id` yes; no usage | B4 reads usage from the rollout `token_count` (as planned). |
| Codex stop is only the terminal session | a managed app-server daemon stays | X3 `stop`: end the daemon processes of that `CODEX_HOME`. |
| Gemini key login has a credential file | none with a key | L-tickets for `gemini-auth-status`: key accounts = env var check. |

### 13.4 Still not verified after S0c

Closed at S0c (§13.5): Codex `Interrupt` hook; answering `PermissionRequest` from a hook; two homes on one `auth.json` (design chosen, source read, no forced refresh); Gemini Google-login credential file name and paste-back text (from source); Gemini `Esc` as interrupt.

Codex: how `trusted_hash` is computed; `codex queue --resume` and `codex queue` during a turn (the idle case is closed at S0d, §13.6); a forced refresh and the shared `auth.lock` across two live agents; `rate_limits` with a plan that has two windows; hook `mcp_tool` handler; the other hook events that the generated types list (`preModelRequest`, `postModelRequest`, `preCompact`, `postCompact`, `sessionEnd`, `subagentStart`, `subagentStop`). Gemini: `$patch`/`$rewindTo` records; trusted-folders file; exit-code-2 form of a hook deny; whether the policy file loaded in the deny run; shell tool needing `node-pty`; token billing of thoughts; `Esc` on an idle box; a live Google login (credential file and prompt text are known from source only); that Google keeps the refresh token valid in copies. Both: a real invoice line for token billing; the agentd transport (paste, frames through `capture-pane`, typed keys, dialogs) of every row in §13.1 and §13.2 except Gemini `Esc` (those ran on tmux).

### 13.5 S0c verification log (2026-12-14, closes the five blocking rows of §13.4)

Scratch `~/projects/provider-spike` as before. **Turns used: Codex 4** (three in the first home: the `Esc` interrupt; a sandboxed `touch` with no escalation; the deny and allow run; plus one `codex exec` in the second home), **Gemini 2** (the first was blocked by a leftover `BeforeTool` deny hook from S0b, which I replaced by a dump hook; the second is the `Esc` run). No limit or error appeared. The Codex rows ran on tmux before the owner's agentd rule reached this job: CLI behaviour is verified, the agentd transport is to re-prove in X3. The Gemini `Esc` row ran in an agentd scratch session (`new-session`, `send-keys`, `capture-pane`, `kill-session`, `leave`): agentd accepted it.

| Row | Command / action | Real output (short) |
|---|---|---|
| 1. Codex `Interrupt` hook | `[[hooks.Interrupt]]` + `[[hooks.Interrupt.hooks]]` (`dump.sh`) in `config.toml`; trust dialog answered `2` + `Enter`; prompt `sleep 60`; `Esc` after 14 s | The hook **fires**. Payload keys: `session_id, turn_id, transcript_path, cwd, hook_event_name, model, permission_mode` (`hook_event_name` is `Interrupt`; no `reason` key). The TUI printed `Conversation interrupted`; rollout `turn_aborted {reason:"interrupted"}`. **`Stop` did not fire** (no new `Stop` line in the dump). The `sleep 60` child was still alive (`pgrep` showed it). |
| 2. Hook answers `PermissionRequest` | Schema: the JSON schema inside the codex binary (`strings`, type `PermissionRequestDecisionWire`); `ts-out` only lists event names. Hook `perm.sh` prints deny for a command that contains `deny-me`, allow for `allow-me`. | Working JSON: `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":"blocked by spike hook"}}}` (and `"behavior":"allow"`). Deny: TUI `Blocked by hook / blocked by spike hook`, no dialog, file **not** made. Allow: TUI `Ran touch ...`, no dialog and no key pressed, file made. Hook exit 0. Schema notes: `updatedInput`, `updatedPermissions` and `interrupt:true` are reserved and make the hook **fail closed**; a `PreToolUse` hook cannot allow (`unsupported permissionDecision:allow`). The hook fires only when the model asks for escalated permissions: a plain sandboxed `touch` outside the workspace failed with `Operation not permitted` and no `PermissionRequest`. Hook events in the generated types: `preModelRequest, postModelRequest, preToolUse, permissionRequest, postToolUse, preCompact, postCompact, sessionStart, sessionEnd, userPromptSubmit, subagentStart, subagentStop, stop, interrupt`. |
| 3. Shared Codex `auth.json` | Second home `home-codex-2` with `auth.json` and `auth.lock` as symlinks into `home-codex`; `codex login status`; one `codex exec` turn there; source read | `codex login status`: `Logged in using ChatGPT`, exit 0 in both homes. After the turn `ls -l` still shows both as symlinks; the target `auth.json` mtime stayed unchanged across all 4 Codex turns (no refresh happened). Source and design: §11.5. Config key `cli_auth_credentials_store`: values `file` (default), `keyring`, `auto`, `ephemeral` (`codex-rs/config/src/types.rs`); the packaged defaults inside the binary set `file`. **Not proved:** a refresh through the link; the lock across two live processes. |
| 4. Gemini Google-login credential file | Source read of the installed `@google/gemini-cli` 0.73.0, `bundle/chunk-BSKXBZLK.js` (no live login: none is available) | **Verified from source 0.73.0, not live.** `:263278` `OAUTH_FILE = "oauth_creds.json"`; `:263460` `getOAuthCredsPath()` = `<getGlobalGeminiDir()>/oauth_creds.json`; `:263303` `getGlobalGeminiDir()` = `<homedir()>/.gemini`; `:261777` `homedir()` = `$GEMINI_CLI_HOME` when set. Write: `:293672` `cacheCredentials`, mode `384` (0600), temp file then `rename` (`:293700-293710`), no link resolution. The default store is this file; `GEMINI_FORCE_ENCRYPTED_FILE_STORAGE=true` (`:292678`, `:293094`) switches to the encrypted store. No-browser flow (`:293346` `authWithUserCode`, chosen when `isBrowserLaunchSuppressed()`, `:293206`, set by `NO_BROWSER=true`): prints `Please visit the following URL to authorize the application:` + URL (`:293360`); asks `Enter the authorization code: ` (`:293383`, readline, 5-minute timeout); an empty code prints `Authorization code is required.` |
| 5. Gemini `Esc` as interrupt | agentd scratch session: `gemini --skip-trust -m flash-lite`; prompt `sleep 60`; `Allow once`; `Esc` once while the shell ran | The frame showed `ℹ Request cancelled.` The child **ended** (`pgrep 'sleep 60'` empty within 4 s). `AfterTool` **fired** (`llmContent: Command was cancelled by user before it could complete`, `returnDisplay: Command cancelled by user.`). `AfterAgent` did **not** fire (0 lines for the turn). The TUI stayed open at the idle box. |

Effect on tickets: X3 (interrupt, stop, permission answer, auth links), G3 (`Esc`, copy-in), B3 (exact hook JSON), L9 (proves a decided design), L11 (prompt text and file from source). The Codex `app-server --managed-daemon` and echo MCP processes that I started were killed by pid.

### 13.6 S0d verification log (2026-12-14, delivery without typing)

Scratch `~/projects/provider-spike`. Hook script `hooks/dump.sh <cli> <event>` logs stdin, then runs `hooks/deliver.mjs`, which prints the JSON file `hooks/inbox/<cli>.<event>.json` once (the stand-in for `GET /poll`). For `Stop` and `AfterAgent` it prints nothing when `stop_hook_active` is `true`. Dumps in `hooks/out/`: `deliver.log`, `codex-turn{1,4,5}-rollout.jsonl`, `gemini-turn{1,2}-chat.jsonl`, `codex-queue-frame.txt`, `gemini-nudge-frame.txt`. All runs in agentd scratch sessions (`new-session`, `send-keys`, `capture-pane`, `kill-session`, `leave`), no tmux. **Turns used: Codex 5** (one with the three hooks, three `Stop` runs, one `codex queue` turn), **Gemini 2** (one with three hooks + a `Stop`-style continuation, one nudge). Codex default model, Gemini `-m flash-lite`. No limit or error. The two Codex `app-server` daemon pids were killed by pid.

| # | Path | Real result |
|---|---|---|
| 1 | Codex busy: `UserPromptSubmit` and `PostToolUse` `additionalContext` | **Works.** Output `{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"agentnet message (PTU): the second secret word is PELICAN-42."}}` (same with `UserPromptSubmit`, word `OTTER-41`). The prompt asked the model to run `echo hello` and list the words from extra context. The model answered `OTTER-41, PELICAN-42` in the same turn. Rollout: two `response_item` `message` records with `role:"developer"` and the hook text, one right after the user prompt and one right after the tool call. |
| 3 | Codex turn end: `Stop` block | **Works, no loop.** Output `{"decision":"block","reason":"Message from the owner via agentnet: the deploy window moved to 14:30. Reply with the line: Noted, deploy at 14:30."}`. TUI: `Blocked by hook` + the reason, then the model answered `Noted, deploy at 14:30.` Rollout: a `user` message `<hook_prompt hook_run_id="stop:5:…/config.toml">…reason…</hook_prompt>`, then the assistant message. The second `Stop` payload had `stop_hook_active:true`; the hook printed nothing and the turn ended. Three block runs: when the text was framed as `the third secret word is HERON-43`, as `the code HERON-43` or as `the ticket id HERON-43`, the model refused to repeat it (`I can't disclose secret words from hidden context`); the continuation itself still ran each time. A plain owner message worked at once (fresh session). Rule: write the delivered text as an owner message, not as a code or secret. |
| 2 | Gemini busy: `BeforeAgent` and `AfterTool` `additionalContext` | **Works.** `{"hookSpecificOutput":{"hookEventName":"BeforeAgent","additionalContext":"agentnet message (BA): the ticket number is TK-4417."}}` and the same with `AfterTool` (`the branch name is BR-8802`). The model answered `Ticket number: TK-4417, Branch name: BR-8802.` Chat file: the user record holds the prompt plus `<hook_context>…</hook_context>`; the tool `functionResponse` output ends with `<hook_context>agentnet message (AT)…</hook_context>`. |
| 4 | Gemini turn end: `AfterAgent` block | **Works, no loop.** `{"decision":"block","reason":"Message from the owner via agentnet: the deploy window moved to 14:30. Reply with the line: Noted, deploy at 14:30."}` (`deny` has the same effect: source `isBlockingDecision()`). TUI: `⚠ Agent execution blocked: <reason>` and `ℹ This request failed…`, then `✦ Noted, deploy at 14:30.` Chat file: a new `user` record with the reason text, then the reply. `BeforeAgent` fired again for the continuation; the second `AfterAgent` had `stop_hook_active:true` and the hook printed nothing. `{"continue":false}` ends the turn instead (source `shouldStopExecution`): do not use. |
| 5 | Codex idle wake: `codex queue` | **Works with no key press and no `--resume`.** `codex queue --thread 01a276ab-3b55-7a03-990c-5309f0f99ebe --message "Message from the owner via agentnet: the deploy window moved to 15:45. Reply with the line: Noted, deploy at 15:45."` (same `CODEX_HOME`) printed `Queued message <id> for thread <id>.` The open idle TUI drew the message as a user turn at once (about 1 s) and answered `Noted, deploy at 15:45.` Rollout: `task_started`, `message role:user`, assistant `message`, `task_complete`; `UserPromptSubmit` and `Stop` hooks fired as for a typed turn. The row in `queue_1.sqlite` `queued_items` was gone after the turn. **Not tested** (5th Codex turn used): `--resume`; `codex queue` while a turn runs (whether it joins or waits); a thread that has no open TUI. |
| 6 | Gemini idle wake | **No no-typing path in 0.73.0.** Source `bundle/chunk-BSKXBZLK.js`: no file watch or socket that starts a turn. The only listeners are the OAuth callback server, the IDE-companion client (`GEMINI_CLI_IDE_SERVER_PORT`; carries open files and diff events only), `chokidar` for file trees, and `SIGUSR1/2` only as signal names. Hooks have no wake event. Fallback **works**: with an idle box, type `agentnet: new message` + `Enter` (the text has no content); `BeforeAgent` printed `{"hookSpecificOutput":{"hookEventName":"BeforeAgent","additionalContext":"Message from the owner via agentnet: the deploy window moved to 16:20. Reply with the line: Noted, deploy at 16:20."}}`; the model answered `Noted, deploy at 16:20.` |

Chosen: Codex idle = `codex queue` (no typing). Gemini idle = fixed typed nudge + `BeforeAgent` body. Both CLIs: busy = `additionalContext`, turn end = block JSON. If `codex queue` fails in X3 (older build, no daemon), Codex uses the Gemini nudge.

Not verified: `codex queue --resume`; `codex queue` during a turn; a Gemini turn with no tool call that gets a `BeforeAgent` message on a later prompt (works by the same code, one run); `{"decision":"deny"}` for `AfterAgent` (source only); Codex `Stop` with exit code 2 and stderr (the binary lists the form; not run); a delivered message larger than a few lines (the `additionalContextLimit` key in the Codex hook config exists: its default is not read); `UserPromptSubmit` as a Gemini path (not needed); the real `/poll` and `/ack` round trip (the spike used files, B6 builds it); that the model obeys a delivered message in long sessions.


## 14. Decision after S0d and S0e (2026-12-14)

- The bridge ships as one agentnet plugin per CLI (B7), installed by the adapter at agent start with the CLI's own commands, like `plugin/` for Claude. Config files get only what a plugin cannot carry (X2, G2).
- Neither plugin system can push a message into a session (S0e answer 4). Delivery stays in the plugin's hooks (B6, §13.6): `additionalContext` when busy, `decision: block` at turn end, `codex queue` for an idle Codex agent, the fixed nudge for an idle Gemini agent.
- Codex plugin hooks need trust: X2 writes the hash entries read from `hooks/list`. `--dangerously-bypass-hook-trust` is not used. Not verified yet: a hook fire with persisted trust and no bypass flag (first check of B7).
- Rejected: app-server or `--acp` as the driver (no terminal view, owner); hand-edited config entries for MCP and hooks (a plugin carries them and updates as one unit).

## 15. Acceptance for the epic (owner, 2026-12-14) and ticket order

Each criterion has tickets, a verifier on another model than the builder, and proof in the Plane ticket comment (Result / Code / Proof / Not tested) and in agentnet step evidence.

| # | Criterion | Tickets | Proof |
|---|---|---|---|
| A1 | The director spawns a Codex agent and a Gemini agent (`provider` on spawn API and spawn-agent.sh). They run in agentd, get messages by plugin delivery, report, resume, restart, sleep, wake, stop, and are graded and finished like Claude agents. | C1-C3 (done), C4, C5, B6, B7, X1-X4, G1-G4, P1 | `scripts/verify/provider-live.ts` table per provider (§7) |
| A2 | Clean architecture: provider names only in `src/runtime/` and per-provider plugin folders; layout `plugin/claude`, `plugin/codex`, `plugin/gemini`, shared `plugin/bridge`; MCP connectors, hooks, skills and agent definitions work on any provider; an agent definition names `provider` and `model`. | T1 (grep test in the suite), T2 (plugin folder move), T3 (agent def provider+model), T4 (tidy-up, docs/research/provider-agnostic.md, CLAUDE.md rules) | grep test output; folder tree; one definition started on all three providers |
| A3 | UI (system first): agent cards and Home rows show provider and model; spawn dialog and agent defs pick provider+model; Usage tab shows tokens and cost per provider, windows where the CLI has them, a request counter for Gemini; side-menu gauges for every provider's windows. Web code reads Caps, never provider names. | U1 (cards, rows, spawn dialog), U2 (usage tab), U3 (side-menu gauges), C7 (per-provider usage guard), B4 (transcript tailer) | ui-check PASS at 1920; verifier on the deployed URL with real data |
| A4 | Tests: unit and fake-CLI tests in the suite; Linux CI hermetic (no real CLI or Chrome); live end-to-end per provider; Claude regression after deploy (real spawn and restart). | all; P1; R1 (Claude regression) | CI green; live tables |
| A5 | Proofs recorded: one Plane child ticket per plan ticket under the epic, closed with one comment; deploy to :3096 after merge, live only after restart and `/v1/health`. | all | ticket comments |

Order: C4/C5 + X1/X4 → B4 → X2/X3 (Codex live) → G1-G4 (Gemini live) → U1-U3 → T1-T4 → L* (Connect) → P1 + R1. Q3 (Gemini cap): 200 requests a day, owner-editable. Q5: no team lead on Codex or Gemini in v1.
