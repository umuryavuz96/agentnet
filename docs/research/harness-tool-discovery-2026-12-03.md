# How a harness on top of Claude Code gets agents to use ALL tools and find new ones by themselves

Date: 2026-12-03. Method: primary sources only (official docs, specs, vendor engineering posts, project docs), fetched this session. Anything not fetched is marked **unverified**. Our own reasoning is marked **inference**. Product and doc versions move fast; quotes are from the pages as fetched on this date.

## Short answers

1. **Is instructions-in-context enough?** No, not alone. Anthropic's own docs say instructions are advisory ("An output style gives Claude instructions to follow. It doesn't guarantee that something always happens") and that something that must happen every time belongs in a hook [S9]. Static instructions also go stale: a hand-written list of tools is exactly what rots when a release adds one. What works is a machine-readable registry that the tool descriptions, the server `instructions`, and a queryable capability tool all derive from.
2. **Is there a market standard for a queryable capability index?** There is no single one. There are four converging building blocks, none of which is "the" index: (a) tool-search over deferred definitions (Anthropic, OpenAI, both first-party) [S11][S14]; (b) Agent Skills: a name+description catalog loaded at startup, bodies on demand (open spec, adopted by Claude Code and OpenHands) [S12][S6][S23]; (c) MCP `tools/list` + `notifications/tools/list_changed` + server `instructions` + resources [S15][S16][S17]; (d) A2A Agent Card with a `skills` list at a well-known URI, for agent-to-agent discovery [S20]. `llms.txt` and `AGENTS.md` are conventions for documents, not capability registries [S21][S22].
3. **Recommended pattern** (section 4): one registry in code is the single source; everything the model sees is generated from it; a small always-loaded tool lists/searches the registry; a test fails the build when a registry entry is not reachable from each surface.

---

## 1. How Claude Code itself gets the model to use tools

### 1.1 System prompt and tool descriptions (API level)

- With the `tools` parameter, "the API constructs a special system prompt from the tool definitions, tool configuration, and any user-specified system prompt" [S10].
- Anthropic: "Provide extremely detailed descriptions. This is by far the most important factor in tool performance." It should say what the tool does, when it should be used "(and when it shouldn't)", what each parameter means, and caveats; "Aim for at least 3-4 sentences for each tool description" [S10].
- "Consolidate related operations into fewer tools" and "Use meaningful namespacing in tool names" (`github_list_prs`, `slack_send_message`) [S10].
- `input_examples` are an optional field of schema-validated example inputs; cost "about 100 [tokens] for an example with a few flat values and about 200 for one with nested objects" [S10].
- Forced tool use is not available on every model: for several current models, `tool_choice` `any`/`tool` "return a 400 error"; the doc says "Prompting still influences which tool `auto` picks" [S10]. So on those models the lever is the description and prompt, not forcing.
- Tool names (MCP spec): 1-128 chars, `A-Za-z0-9_-.`; "SHOULD be unique within a server" [S15].

### 1.2 Deferred tools and ToolSearch

API level [S11]:
- "Tool search lets Claude work with hundreds or thousands of tools by discovering and loading them on demand." Two variants: regex (`tool_search_tool_regex_20251119`, Python `re.search`, max 200-char pattern) and BM25 (`tool_search_tool_bm25_20251119`, natural language, max 500 chars).
- Mark tools with `defer_loading: true`; "Initially, Claude's context contains only the tool search tool and any non-deferred tools." Search matches "tool names, descriptions, argument names, and argument descriptions". Results come back as `tool_reference` blocks, "up to 5 by default"; max 10,000 deferred tools per request.
- "You still send every tool's full definition in the `tools` array on every request, including the deferred ones." Deferral changes what enters context, not what is sent.
- "Keep your 3-5 most frequently used tools non-deferred."
- When to use: 10+ tools, definitions over 10k tokens, selection accuracy dropping, multiple MCP servers (200+ tools), "Your tool library grows over time." Not worth it for "fewer than 10 tools ... or your tool definitions are small (less than 100 tokens total)".
- Tips from the same page: namespace prefixes "so one search matches the whole group"; "Use keywords in descriptions that match how users describe tasks"; "Add a system prompt section describing available tool categories: 'You can search for tools to interact with Slack, GitHub, and Jira.'"; "Monitor which tools Claude discovers to refine your descriptions."
- Custom search: you can return `tool_reference` blocks from your own tool (embeddings etc.) as long as each referenced tool is defined in `tools` [S11].

Claude Code level [S1][S24]:
- "Tool search is enabled by default: MCP tools are deferred and discovered on demand." "Only tool names and server instructions load at session start, so adding more MCP servers has minimal impact on your context window." The built-in `ToolSearch` tool "Searches for and loads deferred tools when tool search is enabled" [S24].
- `ENABLE_TOOL_SEARCH`: unset/`true` = all MCP tools deferred; `auto` = "Tools that would otherwise be deferred load upfront while their definitions total under 10% of the context window. At 10% or more, tool search turns on"; `auto:N` custom percentage; `false` = off [S1].
- Per-server `alwaysLoad: true` in config loads that server's tools upfront; a tool author can set `"anthropic/alwaysLoad"` in the tool's `_meta`, and the user's config can override it [S1].
- If `ToolSearch` is denied or left out of `--tools`, "MCP tools load upfront instead" [S1].
- With tool search on, when a server finishes connecting mid-turn, "Claude Code lists the server's tool names to Claude on its next request in the same turn" [S1].
- Length limits: "Server instructions, and the description of a tool that loads upfront: 4,096 characters"; "The description of a tool that Claude loads through tool search: 16,384 characters"; "put critical details near the start. When tool search matches Claude's query against a tool's description, it reads only the part within the shorter limit, so put the words Claude would search for near the start too." Env override: `CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH` [S1].
- Models: tool search is used on Opus 4 / Sonnet 4 / Haiku 4.5 and later; earlier models load everything upfront [S1].

What the model sees when deferred (synthesis of [S1][S11][S24]): the names (and server instructions) up front, plus a ToolSearch tool; full schemas appear only after a search returns them. Exact wire format of Claude Code's deferred-name list is **unverified** (docs say names are listed, not how).

### 1.3 MCP server `instructions`

- Protocol: `InitializeResult.instructions`: "Instructions describing how to use the server and its features. This can be used by clients to improve the LLM's understanding of available tools, resources, etc. It can be thought of like a 'hint' to the model. For example, this information MAY be added to the system prompt." [S16]
- Claude Code: "the server instructions field becomes more useful with tool search enabled. Server instructions help Claude understand when to search for your tools, similar to how skills work." Write: what category of tasks the tools handle, when Claude should search for them, key capabilities [S1]. Capped at 4,096 chars [S1].

### 1.4 Skills (progressive disclosure)

- Open spec: three tiers. "Metadata (~100 tokens): The `name` and `description` fields are loaded at startup for all skills"; "Instructions (< 5000 tokens recommended)" loaded on activation; resources "as needed". `description` max 1024 chars "Should describe both what the skill does and when to use it"; keep SKILL.md under 500 lines [S12].
- Claude Code: "In a regular session, skill descriptions are loaded into context so Claude knows what's available, but full skill content only loads when invoked." "Every skill in the skill listing adds to your context on every turn." Combined `description`+`when_to_use` "is truncated at 1,536 characters in the skill listing" [S3]. (The 1% / fixed-char listing budget some people cite was **not found** in the docs fetched: unverified.)
- `disable-model-invocation: true` removes the description from context; only the user can invoke [S3][S7].
- Live reload: Claude Code "picks up the change within the current session" when a skill is added/edited/removed under watched skill dirs; "If a new skill doesn't appear, run `/reload-skills`" [S3]. Skills in nested `.claude/skills/` load "the first time Claude reads or edits a file in that subdirectory" [S3].
- Anthropic engineering: "At startup, the agent pre-loads the name and description of every installed skill into its system prompt"; progressive disclosure is "the core design principle" [S13]. Skills are a catalog of procedures, not tools: they run through the existing `Skill` tool [S24].
- After compaction, "Skill descriptions: Rebuilt from your current skills and re-injected" (v2.1.304+); invoked skill bodies re-injected capped at 5,000 tokens each, 25,000 total [S5].
- Claude's own guidance: "If descriptions are vague or overlap, Claude may load the wrong skill or miss one that would help." [S7]

### 1.5 Hooks

- `SessionStart` and `UserPromptSubmit` can return `additionalContext`: "passes a string from your hook into Claude's context window. Claude Code wraps the string in a system reminder and inserts it into the conversation". SessionStart: "at the start of the conversation, before the first prompt"; UserPromptSubmit: "alongside the submitted prompt" [S4].
- Cap: strings and plain stdout "are capped at 10,000 characters"; over the cap the output goes to a file and Claude sees a path and "a preview of up to the first 2,000 characters"; "no setting or environment variable to raise it" [S4].
- Format: `{"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": "..."}}` [S4].
- Matchers: SessionStart filters on `startup`, `resume`, `clear`, `compact`, `fork`; UserPromptSubmit has no matcher and fires every time [S4]. SessionStart re-runs on resume and after compaction (compact source), so it can re-inject a capability digest [S4][S5]. Mid-session injected context is "Summarized with the rest of the conversation" at compaction [S5].
- Wording: "Write the text as factual statements rather than imperative system instructions ... Text framed as out-of-band system commands can trigger Claude's prompt-injection defenses" [S4].
- Hooks can also be `mcp_tool` or `prompt` type in the SDK doc [S19]. Hooks are for determinism: "Put guardrails in hooks ... 'never edit .env' in CLAUDE.md or a skill is a request, not a guarantee" [S7].

### 1.6 Plugins

- Standard layout: `.claude-plugin/plugin.json` (optional), `skills/`, `commands/`, `agents/`, `hooks/hooks.json`, `.mcp.json`, `.lsp.json`, `output-styles/`, `monitors/`, `bin/` [S8]. Components are namespaced `plugin:name`. "Without it [the manifest], Claude Code loads the components it finds in the standard layout." `claude plugin validate` is "the authoritative check" [S8].
- Plugin MCP servers load from `.mcp.json` plus manifest `mcpServers`; a plugin-provided server's tools can opt out of deferral via `alwaysLoad` [S1][S8].
- "A `CLAUDE.md` at the plugin root isn't loaded as context ... To include instructions that load into Claude's context, put them in a skill." [S8]
- Inference: auto-discovery of the standard layout means a new skill/agent/hook file shipped in the plugin is picked up with no manifest edit; but nothing tells the model the new thing exists except its description/catalog entry.

### 1.7 Output styles, `--append-system-prompt`, CLAUDE.md

- Output style: "a set of instructions that sets Claude's role, tone, and response format"; custom styles drop Claude Code's software-engineering instructions unless `keep-coding-instructions: true`; sent "with every request"; plugins can ship them and `force-for-plugin: true` applies automatically [S9]. It is for voice/format, not a tool index.
- `--append-system-prompt` / `--append-system-prompt-file`: "Append custom text to the end of the default system prompt" / "Load additional system prompt text from a file and append" [S25]. `--system-prompt(-file)` replaces the default prompt. Docs recommend append for "an addition to Claude's instructions that you pass when you start Claude Code" [S9][S25]. Appended text is part of the cached prefix; per-user variation hurts cache reuse (`--exclude-dynamic-system-prompt-sections` exists for that) [S25].
- CLAUDE.md: loaded every session, full content, "Keep CLAUDE.md under 200 lines" [S7]. A subagent's initial context includes CLAUDE.md except built-in Explore/Plan/web-fetch [S2].

### 1.8 Subagents

- "Claude uses each subagent's description to decide when to delegate"; "To encourage proactive delegation, include phrases like 'use proactively' in your subagent's description field"; "Those descriptions take up context, so keep them short" [S2].
- `tools` omitted = "Inherits every tool available to subagents"; MCP tools are inherited; MCP entries use `mcp__server__*` patterns [S2].
- Subagents "receive this system prompt plus basic environment details ... not the Claude Code system prompt" and start fresh; `skills:` field preloads full skill bodies at startup (up to 32 names) but "controls which skills are preloaded, not which skills the subagent can access" [S2].
- Consequence (inference, important for a harness): a subagent does not see what the parent's system prompt told the parent. A capability digest must come from something the subagent itself loads: CLAUDE.md, its own prompt, preloaded skills, MCP server instructions, or a SessionStart/SubagentStart hook ([S4] lists SubagentStart for `additionalContext`).

---

## 2. Other harnesses and standards

### 2.1 MCP specification (2025-11-25)

- **tools/list** with cursor pagination; tools are "model-controlled" [S15]. `listChanged` capability + `notifications/tools/list_changed`: "servers that declared the `listChanged` capability SHOULD send a notification" [S15]. Same pattern for `resources` and `prompts` (`notifications/resources/list_changed`, `notifications/prompts/list_changed`) [S17][S18].
- Claude Code honors it: "Claude Code fetches the updated list from that server, so you don't need to reconnect it" (interactive); in `-p` and the Agent SDK it "refreshes only the tool list" [S1]. This is the one first-party mechanism for "a tool appears at runtime and the client learns by itself".
- **Resources**: "application-driven" (the host decides how to use them); `resources/list`, `resources/read`, templates, `annotations` with `audience` and `priority` (0.0-1.0) [S17]. In Claude Code, resources are reachable by `@` mention and "are automatically fetched and included as attachments when referenced"; with `claude -p` "a resource mention stays plain text" [S1]. So a resource is a good place for an index document a human or host can pull, but it is not model-driven by default (inference: unless you also expose a read-resource tool or a tool that returns it).
- **Prompts**: "user-controlled" (e.g., slash commands) [S18]. Not a discovery channel for the model.
- **`instructions`**: see 1.3 [S16].
- There is no spec-defined "capability manifest" beyond these; the `tools/list` result itself is the manifest of tools [S15]. Whether the MCP registry or SEPs add a richer index is **unverified** (not fetched).

### 2.2 Claude Agent SDK

- Same engine as Claude Code: "A library that runs the Claude Code binary". Omitting `settingSources` loads user, project, local settings, CLAUDE.md, and `.claude/` skills, agents, commands [S19][S20b].
- "Skills must be created as filesystem artifacts ... The SDK does not have a programmatic API for registering skills." The agent "receives skill descriptions at startup and loads the full content when relevant" [S19].
- `systemPrompt` can inject context without CLAUDE.md; `skills` option accepts `"all"`, names, or `[]` (and `"Skill"` must be in a `tools` list if used) [S19]. Hooks run both from filesystem and as programmatic callbacks [S19]. Plugins load by local path [S20b].

### 2.3 OpenAI Agents SDK / Responses API

- `tool_choice`: `auto`, `required`, `none`, or a named tool; `reset_tool_choice` default `True` "to avoid tool-use loops" [S13b].
- Tool search exists (Responses API, `gpt-5.4` and later): add `tool_search`, mark functions `defer_loading: true`, or MCP servers; "For namespaces, `defer_loading` applies to the functions inside the namespace"; "Keep each namespace under 10 functions" [S14]. Hosted search for known inventory; "client-executed tool search" when "discovery depends on project state": model emits `tool_search_call`, your app returns `tool_search_output` [S14].
- Agents SDK: `@function_tool(defer_loading=True)`, `tool_namespace(...)`, `HostedMCPTool(... defer_loading ...)`, exactly one `ToolSearchTool()`; "Prefer namespaces or hosted MCP servers over many individually deferred functions"; "Named `tool_choice` cannot target ... deferred-only tools" [S13c].
- Dynamic instructions: `instructions` can be a function of agent and context [S13b]. Whether the SDK re-lists MCP tools on `list_changed`: **unverified**.
- Takeaway: two independent vendors converged on "defer + namespace + search tool + keep namespaces small".

### 2.4 AGENTS.md, llms.txt, A2A Agent Card

- AGENTS.md: "A simple, open format for guiding coding agents"; nearest file in the tree wins; chat prompt overrides it [S22]. It is always-loaded prose for conventions (OpenHands puts its "full content into the initial system prompt" [S23]). Not a queryable index.
- llms.txt: "a proposal to standardise on using an `/llms.txt` file to provide information to help agents use a website": an H1, blockquote summary, H2 sections of links with descriptions; "used on demand, when an agent needs information about a topic" [S21]. The pattern (concise index of links, details on demand) is a good model for a capability index; Claude Code's own docs publish one at `code.claude.com/docs/llms.txt` [S9 header].
- A2A Agent Card: "a JSON document that serves as a digital 'business card'", at `/.well-known/agent-card.json`, with a `skills` field of `AgentSkill` objects (`id`, `name`, `examples`...). Discovery: well-known URI, curated registries (no standard registry API defined), or direct configuration [S20]. This is the closest thing to a standardized "what can this agent do" manifest, but it is for agent-to-agent, not tool-to-model.

### 2.5 Open-source harnesses

- **OpenHands**: three loading modes. Always-on `AGENTS.md` (full content in system prompt); Agent Skills following the open standard ("OpenHands loads each skill's name and description into the available-skills catalog. When a task matches the description, the agent invokes the skill by name and receives the full SKILL.md"); keyword `triggers` that inject a skill when a word appears [S23]. This is the same catalog+on-demand idea as Claude Code.
- **LangGraph `langgraph-bigtool`**: "equips an agent with a tool that is used to retrieve tools in the registry"; the registry is "a dict mapping identifiers to tool instances"; default retrieval is semantic search over the store, replaceable by "custom logic, such as category lookup"; aims at "hundreds or thousands of tools" [S26]. A literal registry + retrieve-tool pattern.
- **Cline**: rules are markdown "persistent instructions"; unconditional rules "load for every request"; conditional rules use `paths` frontmatter; "Rules consume context tokens" [S27]. No capability index on that page (the page mentions none for skills or MCP: unverified elsewhere).
- **CrewAI, Microsoft Agent Framework/AutoGen, Roo Code**: not fetched. **Unverified**; no claims made.

Observed convergence (inference from S1, S11, S12, S14, S23, S26): every harness that scales past a few dozen tools uses (1) a registry, (2) a small always-loaded stub (names/descriptions or a search tool), (3) on-demand full definitions. Differences are only in who runs the search (model-side server tool, client tool, or embeddings).

---

## 3. Evidence

### 3.1 Is in-context instruction enough?

- Instructions are followed by judgment, not guaranteed: output-styles and features docs say so explicitly [S9][S7]. For determinism use hooks [S7].
- Context cost is real: "Every feature you add consumes some of Claude's context ... it can also add noise that makes Claude less effective; skills may not trigger correctly, or Claude may lose track of your conventions" [S7].
- Anthropic's context-engineering post: aim for "the minimal set of information that fully outlines your expected behavior"; prefer "just in time" retrieval with "lightweight identifiers"; and the tool-bloat test: "a human engineer can't definitively say which tool should be used in a given situation" means the agent can't either [S28].
- Static prose lists also conflict with the facts: a skill listing is rebuilt from current skills after compaction [S5], hook-injected text is summarized away [S5]. Prose you wrote once can be lost or stale; a generated list is rebuilt.
- Verdict: instructions-in-context are necessary (to tell the model THAT a catalog exists and WHEN to consult it) but not sufficient as the catalog itself.

### 3.2 Deferred vs always-loaded, numbers

From Anthropic's engineering post "Advanced tool use" [S29]:
- Definitions: "about 77K tokens" up front vs "about 8.7K" with Tool Search; "Token usage drops 85%".
- MCP evals accuracy: Opus 4 "49% to 74%"; Opus 4.5 "79.5% to 88.1%" with tool search enabled.
- Guidance: use when definitions exceed 10K tokens or 10+ tools; less useful under 10 tools.
- Platform docs: "Claude's ability to pick the right tool degrades once you exceed 30-50 available tools"; a typical multi-server setup "can consume ~55k tokens in definitions"; tool search "typically reduces this by over 85 percent, loading only the 3-5 tools Claude needs" [S11]. Note the 30-50 threshold is stated in the docs without a cited experiment: treat as vendor guidance, not a measured curve (flag: no methodology fetched).
- Caveat: these accuracy numbers were measured on Anthropic's MCP eval for the models named (older models); current-model numbers are **unverified**.
- OpenAI: keep namespaces "fewer than 10 functions" [S13c][S14] (guidance, no accuracy figure fetched).

### 3.3 Tool count, descriptions, examples, naming

- Count: "More tools don't always lead to better outcomes. Too many tools or overlapping tools can also distract agents" [S30]. Consolidate (`schedule_event` rather than three tools) [S30][S10].
- Descriptions: "Even small refinements to tool descriptions can yield dramatic improvements" [S30]; think "how you would describe your tool to a new hire" [S30]; "by far the most important factor" [S10]. Unambiguous param names (`user_id` not `user`) [S30].
- Examples: tool use examples raised complex-parameter accuracy "from 72% to 90%" in Anthropic's internal testing; "1-5 examples per tool"; most useful for nested structures [S29]. Internal number, vendor-reported.
- Naming: namespace by service/resource prefix [S30][S10][S11]; MCP tool names unique per server [S15]. In Claude Code, MCP tools surface as `mcp__<server>__<tool>` (pattern used in permission/subagent rules [S2]); a single tool-search query can match a group by prefix [S11].
- Search-ability: with deferred loading, the searchable text is name + description + arg names + arg descriptions [S11], and Claude Code searches only the first 4,096 (upfront) / 16,384 (deferred) chars of descriptions [S1]. So the keywords a user would say must be IN the description, early.
- Response shaping: "return only high signal information"; responses capped at 25,000 tokens by default in Anthropic's own tools [S30].

---

## 4. Recommended standard: registry-first, everything generated

Goal: a feature added in release N+1 is discoverable in release N+1 with no prompt edits. Sources support each element; the combination is **inference**.

### 4.1 Single source of truth

One typed registry in code (one entry per capability). Suggested fields (inference, modeled on MCP Tool + Agent Skill + A2A AgentSkill fields [S15][S12][S20]):

```
id, title, kind (tool | skill | agent | hook | page | command),
summary (one line), when_to_use (keywords users say), when_not_to_use,
group/namespace, owner surface (MCP tool name / skill path / URL),
input_examples (1-3, schema-validated), since (release), status, always_load (bool)
```

Everything below is generated from it; nothing is hand-copied. (This matches the repo rule "One source per list or constant".)

### 4.2 Generated surfaces

1. **Tool descriptions** (MCP tool `description` + `inputSchema` + `input_examples`): built from `summary` + `when_to_use` + `when_not_to_use`, keywords first (search reads only the head [S1]), 3-4 sentences [S10], namespaced name [S10][S11]. Keep each namespace small (< ~10 tools, [S14]); consolidate related verbs into one tool with an `action` param [S10].
2. **MCP server `instructions`**: a generated, short category map ("this server handles X, Y, Z; search for tools when the user wants ...; call `capabilities` first if unsure") under 4,096 chars [S1][S16]. Categories and one-line summaries only; no per-tool prose (that is the description's job).
3. **A `capabilities` tool** (always loaded: `alwaysLoad` via `_meta["anthropic/alwaysLoad"]` [S1]): input `{query?, group?, kind?}`, output the registry slice: id, summary, when_to_use, how to invoke (tool name / skill name / URL), `since`. Description says "call this when you are unsure which tool, skill or page fits, or when asked what is possible". This is the queryable index. Rationale: it works on every client and model, including `-p` mode where `@`-resource mentions stay plain text [S1], and when ToolSearch is denied or off [S1]. Same data can additionally be exposed as an MCP resource (`capabilities://index`, `annotations.audience`/`priority` [S17]) for hosts that want to pull it, and as an `llms.txt`-style markdown file for humans/agents [S21].
4. **Skill catalog**: generate one `SKILL.md` per registry entry that is a procedure (name, `description` = what + when, < 1,024 chars [S12], key use case first [S3]). Auto-discovered from the plugin `skills/` dir [S8]; live-reloaded [S3]. Use `disable-model-invocation: true` for anything with side effects [S7].
5. **Session digest via hook**: a `SessionStart` hook (matchers `startup`, `resume`, `compact`) emits `additionalContext` of at most ~1-2k chars: "N capabilities in M groups; call `capabilities` to list; new since the previous release: ..." as factual statements, not commands [S4]. The `since` field gives "new this release" for free. Re-fires after compaction [S4][S5]. Also use `SubagentStart` so subagents (which do not inherit the parent prompt [S2]) get it [S4].
6. **Subagent definitions**: description per agent generated from the registry with "use proactively when ..." phrasing where wanted [S2]; omit `tools` to inherit everything including MCP [S2], or list `mcp__server__*` patterns [S2].
7. **Optional**: `--append-system-prompt-file` pointing at a generated 5-10 line "how to find things" paragraph ([S25]). Keep it constant text (no per-release lists) to preserve prompt-cache reuse; it should only say THAT the catalog and `capabilities` tool exist.

### 4.3 Dynamic and deferred tuning

- Keep 3-5 core tools non-deferred plus `capabilities` [S11]; defer the rest (default in Claude Code [S1]).
- If tools can appear at runtime, emit `notifications/tools/list_changed` and declare `tools.listChanged` [S15]; Claude Code refreshes the list (interactive and, for tools, in `-p`/SDK) [S1].
- Do not pass custom `ENABLE_TOOL_SEARCH=false` without a reason: it removes the 85% saving and the accuracy gain at scale [S1][S29].

### 4.4 The test that makes "found on next release" a guarantee

Add a CI test (inference; the repo already has plugin validation as a model [S8]) that, for every registry entry:
- has a generated tool/skill/page that resolves (name exists in `tools/list`, SKILL.md exists, URL exists);
- has `summary`, `when_to_use` within length limits, description head contains its keywords and fits 4,096 chars [S1], skill description < 1,024 [S12] and combined < 1,536 [S3];
- appears in the output of the `capabilities` tool and in the generated MCP `instructions` group map;
- has at least one `input_example` that validates against its schema [S10];
- and the reverse: every tool/skill/page that exists on a surface has a registry entry (no orphans). Fail the build on either direction.

Then add an eval (inference, following "evaluation-driven iteration" [S30]): a small prompt set per registry group ("do X" -> expected capability id), run weekly on the current model; log which tools were discovered via search ([S11] tip "Monitor which tools Claude discovers"). New entries get a prompt automatically from `when_to_use`.

Plugin check after any change under the plugin directory: `claude plugin validate` [S8].

### 4.5 What not to do (supported by the sources)

- Do not rely on a hand-written tool list in CLAUDE.md or a system prompt: always-loaded cost, stale after the next release, summarized or dropped in places [S5][S7].
- Do not put the index only in an MCP resource or prompt: resources are application-driven and prompts are user-controlled [S17][S18].
- Do not put critical routing text beyond the first 4,096 chars of any description or instructions [S1].
- Do not use forced `tool_choice` as the mechanism on current models that reject it [S10].
- Do not overload hook injection: 10,000-char cap, and imperative wording may be surfaced as suspected injection [S4].

### 4.6 Open questions (unverified)

- Exact text Claude Code puts in the system prompt for deferred tool names and how it orders them.
- Whether any harness other than Claude Code and the OpenAI SDK re-lists tools on `list_changed` automatically.
- Current-model accuracy with 100+ tools under tool search (published numbers are for Opus 4/4.5 era).
- CrewAI, Microsoft Agent Framework/AutoGen, Roo Code behavior.
- Any standard registry API for A2A cards (the A2A page says none is defined [S20]).

---

## Sources

- [S1] https://code.claude.com/docs/en/mcp : MCP in Claude Code: tool search, `ENABLE_TOOL_SEARCH`, `alwaysLoad`, instructions and description limits, `list_changed`, resources via `@`.
- [S2] https://code.claude.com/docs/en/sub-agents : subagent tools inheritance, description-driven delegation, `skills` preload, `mcpServers`, no parent system prompt.
- [S3] https://code.claude.com/docs/en/skills : skill loading, 1,536-char listing cap, `disable-model-invocation`, live reload.
- [S4] https://code.claude.com/docs/en/hooks : `additionalContext`, 10,000-char cap, SessionStart/UserPromptSubmit behavior, wording guidance.
- [S5] https://code.claude.com/docs/en/context-window : what loads at start and what survives compaction.
- [S6] https://code.claude.com/docs/en/agent-sdk/claude-code-features : what the SDK loads, skills, hooks (same as [S19]).
- [S7] https://code.claude.com/docs/en/features-overview : context cost per feature, skill vs hook vs MCP vs CLAUDE.md.
- [S8] https://code.claude.com/docs/en/plugins-reference : plugin manifest, standard layout, `claude plugin validate`.
- [S9] https://code.claude.com/docs/en/output-styles : output styles, what they are for, when to use other features.
- [S10] https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools : tool definition best practices, `input_examples`, `tool_choice`, tool-use system prompt.
- [S11] https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool : API tool search, `defer_loading`, limits, when to use, optimization tips.
- [S12] https://agentskills.io/specification : Agent Skills open spec, progressive disclosure tiers, field limits.
- [S13] https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills : skills design, metadata preloaded in system prompt.
- [S13b] https://openai.github.io/openai-agents-python/agents/ : OpenAI Agents SDK `tool_choice`, `tool_use_behavior`, dynamic instructions.
- [S13c] https://openai.github.io/openai-agents-python/tools/ : OpenAI Agents SDK tool types, `ToolSearchTool`, `defer_loading`, namespaces.
- [S14] https://developers.openai.com/api/docs/guides/tools-tool-search : OpenAI Responses API tool search (hosted and client-executed), namespaces under 10 functions.
- [S15] https://modelcontextprotocol.io/specification/2025-11-25/server/tools : MCP tools: `tools/list`, pagination, `listChanged`, names, annotations.
- [S16] https://modelcontextprotocol.io/specification/2025-11-25/schema : MCP schema: `InitializeResult.instructions`, ServerCapabilities.
- [S17] https://modelcontextprotocol.io/specification/2025-11-25/server/resources : MCP resources: application-driven, list/read/templates, annotations.
- [S18] https://modelcontextprotocol.io/specification/2025-11-25/server/prompts : MCP prompts: user-controlled, `prompts/list`, `list_changed`.
- [S19] https://code.claude.com/docs/en/agent-sdk/overview : Agent SDK overview: library over the Claude Code binary, capabilities.
- [S20] https://a2a-protocol.org/latest/topics/agent-discovery/ : A2A Agent Card, well-known URI, `skills`, discovery strategies.
- [S20b] https://code.claude.com/docs/en/agent-sdk/claude-code-features : (alias of S6) SDK skills discovery, no programmatic skill registration.
- [S21] https://llmstxt.org : `/llms.txt` proposal: concise index of links for on-demand agent use.
- [S22] https://agents.md : AGENTS.md open format; nearest file wins.
- [S23] https://docs.openhands.dev/overview/skills : OpenHands always-on AGENTS.md, Agent Skills catalog, keyword triggers.
- [S24] https://code.claude.com/docs/en/tools-reference : built-in tools incl. `ToolSearch`, `WaitForMcpServers`; skills run through the `Skill` tool.
- [S25] https://code.claude.com/docs/en/cli-reference : `--append-system-prompt(-file)`, `--system-prompt(-file)`, cache-related flags.
- [S26] https://github.com/langchain-ai/langgraph-bigtool : LangGraph tool registry + `retrieve_tools` for hundreds or thousands of tools.
- [S27] https://docs.cline.bot/customization/cline-rules : Cline rules loading, conditional `paths`, context cost.
- [S28] https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents : just-in-time context, minimal tool set, tool-bloat test.
- [S29] https://www.anthropic.com/engineering/advanced-tool-use : tool search token and accuracy numbers, tool use examples 72% to 90%, programmatic tool calling.
- [S30] https://www.anthropic.com/engineering/writing-tools-for-agents : tool design: descriptions, namespacing, consolidation, token efficiency, eval-driven iteration.
