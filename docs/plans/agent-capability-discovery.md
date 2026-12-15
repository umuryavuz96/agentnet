# Spec: agents find and use every agentnet capability, and find new ones by themselves

Status: proposal. No code in this job. Research: `docs/research/harness-tool-discovery-2026-12-03.md` (cited as R§ and [S#] from its source list). Bench: the fresh-install director bench, run folders and notes in `agentnet-bench` (cited as B: file). Rules honoured: repo CLAUDE.md "General mechanisms" 1-7, esp. rule 3 (one source per list) and rule 7 (name the mechanism in the commit).

**Goal, one checkable line:** a fresh-install director on haiku, sonnet and opus uses at least 8, 9 and 10 of the 11 bench cells (today 3-4, 4, 7), and a developer who adds a capability gets it discovered on the next release by editing one registry entry, with a test that fails otherwise.

## 1. What the evidence says (why this spec looks like this)

| # | Finding | Source |
|---|---|---|
| F1 | Bench scores today: haiku 3/11 and 4/11, sonnet 4/11 and 4/11, opus 7/11 and 7/11 (+ one house run 5/11). Every run misses S4b, S5. | B: scores/_index.md, scores/haiku-2.md, scores/sonnet-2.md, scores/opus-2.md |
| F2 | At start only 12 agentnet tools load. spawn, list_agents, grade, despawn, work_draft, set_status are deferred behind ToolSearch while `director.md` calls them "your tools". | B: LOADS-dry-haiku.md; ROOTCAUSE-MAP.md "tool loading" |
| F3 | Loading is not enough. `trail_search` loads at start (`isDeferred:false`) and no run used it (S5 not used in all runs); `director.md` never names it. A loaded tool with no "when to use" cue in the prompt is skipped. | B: scores/haiku-1.md S5, scores/sonnet-1.md S5, scores/opus-1.md S5; ROOTCAUSE-MAP.md |
| F4 | The MCP `spawn` tool creates a record and never launches the agent; the director told the owner "it's starting now" and the agent never ran. | B: ROOTCAUSE-MAP.md "MCP spawn never launches"; scores/opus-1.md S6, scores/opus-2.md S6 |
| F5 | The same rule lives in five places that drift: `director.md`, hello `NOTE`, `DRAFT_RULE`, tool descriptions, `HOUSE_RULES` (which names retired `task_*` tools). Wrong A (draft written in chat, no `work_draft`) happens in every run. | B: ROOTCAUSE-MAP.md; scores/*.md S4a |
| F6 | Anthropic says instructions are advisory, rules that must hold go in hooks, and static lists go stale. | R§Short answers 1 ([S9], [S7]) |
| F7 | Tool-selection quality falls past about 30-50 tools; keep 3-5 core tools loaded, defer the rest, give each tool a keyword-first description (search reads only the head) and examples. | R§3 ([S11], [S1], [S29]; vendor numbers, older models) |
| F8 | No single market-standard capability index exists. The nearest are tool search, Agent Skills (name+description catalog), MCP `tools/list` + `list_changed`, A2A Agent Card. | R§Short answers 2 |
| F9 | agentnet's plugin is a Claude Code mod (`$.tool.register`, `$.session.append`), not an MCP server, so the MCP `instructions` field is not available to us. Our equivalents are the tool descriptions, the `$.session.append` hello note and (new) a SessionStart-style digest. | `plugin/claude/hooks/register.ts:15,308,585` |

## 2. Design: one registry, everything generated

### 2.1 The registry: `src/core/capabilities.ts`

One typed array, one entry per capability. Pure data, no imports from `src/net`, so the plugin bundle and the server both read it (same trick as `src/core/chatKinds.ts` and `scripts/sync-kinds.ts`).

```ts
export interface Capability {
  id: string;                 // "work_draft", stable, snake_case
  kind: "tool" | "chat-block" | "marker" | "route";   // what it is
  group: "messaging" | "plan" | "agents" | "chat" | "sidekick" | "trail" | "owner" | "admin";
  roles: ("worker" | "director" | "scan")[];           // who gets it (roles.ts properties, never names)
  summary: string;            // one line, what it does, keywords first (<= 120 chars)
  when: string;               // "use when ...", the trigger the owner's words match (<= 200 chars)
  not_when?: string;          // the trap, e.g. "never write a draft block in chat"
  example: { call: object; note?: string };   // one valid input, checked against inputSchema
  load: "start" | "deferred"; // rule in 2.3, never set by hand without a reason string
  since: string;              // release that added it, "0.8.8"
  replaces?: string;          // old name, for retired tools (task_add -> plan_set)
  surface: string;            // where it exists: tool name, chat marker id or route
}
export const CAPABILITIES: Capability[] = [ /* ... */ ];
```

Tool specs in `plugin/claude/hooks/register.ts` keep `inputSchema` and the handler route (they are code), and drop the hand-written `description` and `isDeferred`. A helper `toolOf(id)` builds `description` from `summary + when + not_when + example` (keywords first, 3-4 sentences, R§4.2 item 1) and `isDeferred` from `load`. The long field text such as `NOTE_FIELDS` stays with the schema.

### 2.2 Generated surfaces (nothing retyped)

| Surface | Built from | Replaces |
|---|---|---|
| Tool `description` (+ example) | `toolOf(id)` | hand-written descriptions in `register.ts` |
| Director prompt tools section | `renderDirectorTools()` over `roles` includes `director` | the "Your tools" list in `assets/director/director.md` (keep the identity text, replace the list with a `{{capabilities}}` slot filled in `composeDirectorPrompt`) |
| Hello `NOTE` capability paragraph | `renderDigest(role)`: counts, groups, "new since last release" from `since`, one line "call `capabilities` when unsure" | the fixed text at `register.ts:30` (the link/marker rules stay; they are chat-kind data already in `chatKinds.ts`) |
| `DRAFT_RULE`, `HOUSE_RULES` | the registry entries `work_draft` (`when`, `not_when`) and `plan_set` | `src/core/chatKinds.ts` DRAFT_RULE, `src/net/director.ts:70` HOUSE_RULES (which still names retired `task_add`) |
| `capabilities` tool (new) | the registry, filtered by caller role | nothing: new |
| `docs/capabilities.md` | the registry, via `scripts/sync-capabilities.ts` | nothing: new, for humans and the public docs |

The plugin cannot import `src/`, so `scripts/sync-capabilities.ts` writes `plugin/shared/capabilities.gen.ts` (a copy of the registry plus the render functions), and a test keeps the copy equal, exactly as `WORK_KINDS` does today (`register.ts` comment "written by scripts/sync-kinds.ts (a test keeps them equal)").

### 2.3 The `capabilities` tool (the owner's "agents can list what is what")

Always loaded for every role (`load: "start"`, hard rule).

- Input: `{ query?: string, group?: string, id?: string }`.
- Output: rows `{ id, group, summary, when, not_when, example, load, since }` for the caller's role only, at most 12 per call, `next_cursor` as `list_agents` does. `id` returns one row whole. No query returns the group map (group, count, one line each) so the answer is always small (`ANSWER_MAX` in `register.ts`).
- Search: case-insensitive match over `id summary when group`. No ranking engine; at about 45 entries a substring match is enough (YAGNI; swap later if the bench shows misses).
- Description (keywords first): "List what agentnet can do and when to use each tool: call this when unsure which tool fits, when asked what is possible, or when a tool you expect is not in your tool list. Deferred tools named here are loaded by ToolSearch (`select:<id>`)."
- Route: `GET /api/v1/agentnet/capabilities` (add to `agentPath` regex in `src/net/routes.ts:102`, which already lists every agent route). Read-only; no auth beyond the agent token.
- The same rows back an owner-visible page later (out of scope; one registry makes it free).

### 2.4 What loads at start, by rule (from the benchmark)

Rule, evaluated by `toolOf`: `load = "start"` when the capability is on the **core path of its role**; else `"deferred"`. The registry carries the reason string for every `start` entry, so the list is reviewed in the diff.

- **Worker** (today's 12 plus `capabilities`): unchanged, they already load. 13 tools.
- **Director** adds the tools the bench scenarios and `director.md` call "your tools": `spawn`, `plan_spawn`, `list_agents`, `get_status`, `grade`, `despawn`, `review_list`, `confirm`, `work_draft`, `set_status`. That is 23 tools, below the 30-50 point where selection degrades [S11].
- **Stays deferred**: retired names (`task_add`, `task_start`, `task_done`), `owner_goal*`, `owner_item*`, `list_checks`, `ask_close`, `work_plan`, `job_open`, `keep`, line tools, scan tools. `capabilities` lists them, with the ToolSearch hint.

Reason: F2 (director misses S4, S7, S8 map to the six tools that were deferred) and F7 (23 stays under the degradation range). F3 is the counterweight: loading `trail_search` did not make anyone use it, so loading alone is not claimed to fix S5. That is solved by the cues in 2.5.

### 2.5 Cues that make a loaded tool get used

Instructions are advisory [S9], so keep the always-on text small and put the trigger where the model looks.

1. Every `when` is written as the owner's words or the situation ("before reading code on a bug or change request", "the owner is to edit or approve something before you act"). `trail_search`: "Call before your first Read, Grep or Bash on code" (S5 pass rule in `SCENARIOS.md`).
2. The director prompt gets a generated "Do this first" list: one line per capability whose `when` starts with "before" or "when the owner" (trail_search, work_draft, set_status, spawn). Max 8 lines.
3. A `UserPromptSubmit`-style nudge is **not** added now (F6 says hooks are for hard rules; we first measure whether 1 and 2 are enough). If S5 and S7 stay unused after round 2, the hook is the next lever: the plugin already owns `prompt.submit` (`register.ts:879`) and can append a one-line cue when the owner's prompt matches a capability's `when` keywords. Recorded as a follow-up, not built.

### 2.6 Bugs the bench found that the registry cannot fix (separate small tasks, listed so the acceptance run can pass)

- **spawn launches nothing (F4).** `POST /spawn` (`src/net/routes.ts:833`) returns state `starting` and leaves launching to `scripts/spawn-agent.sh`. Fix: the route (or the tool handler) starts the same launcher `bin/agentnet spawn` uses (`src/cli.ts:489`), or, if that is refused for safety, the tool answer says `not started: run agentnet spawn <name>` and `spawn`'s description says so. Acceptance: bench S6 `agent ran: y`.
- **Trust prompt on first start.** `directorCommand` (`src/net/director.ts:63`) passes `--add-dir` in clean mode, which stops at Claude Code's trust dialog. Call `agentnet trust <dir>` (exists, `src/cli.ts`) before launching, as `spawn-agent.sh` does. Acceptance: first start reaches the chat with no pane input.
- **`director.md` is rewritten from the registry (2.2)**, which also fixes the missing `work_draft`, `trail_search`, `review_list`, `owner_goals` mentions and the stale `HOUSE_RULES` names.

## 3. How a new feature becomes discoverable

A developer adds **one registry entry**: `id, kind, group, roles, summary, when, example, since, load`. That is all. The rest (tool description, director prompt line, hello digest, `capabilities` rows, docs page) is generated.

**Failing tests** (all in `src/core/capabilities.test.ts`, run by `bun test`):

1. `every tool registered in plugin/claude/hooks/register.ts (all four lists) has a registry entry`, and the reverse. Reads the registered `name`s; fails with "tool X has no capability entry".
2. `every chat block and marker in chatKinds.ts has a registry entry` (same rule for chat kinds).
3. `every route in the agentPath regex that is an agent tool has an entry or an explicit `internal: true` entry in a short allowlist` (so a route cannot appear silently).
4. `summary <= 120 chars, when <= 200, description head <= 4096 chars` ([S1] limits) and the director prompt capability section `<= 3600 chars` (same style as `CHAT_BRIEF_MAX`).
5. `example validates against the tool's inputSchema`.
6. `load: "start"` entries carry a `reason`, and the count of `start` tools per role is `<= 30` (a cap that fails when someone adds a 31st always-loaded tool).
7. `plugin/shared/capabilities.gen.ts equals the output of sync-capabilities` (the `sync-kinds` pattern).
8. `no hand-written tool description`: a grep test that `register.ts` has no `description:` string literal for a registered tool name (they all go through `toolOf`). This is the check a reviewer runs, as in `docs/audits/general-not-patches-2026-12-02.md`.

After a change under `plugin/`, still run `claude plugin validate plugin/claude` (repo CLAUDE.md).

Why fail-closed: F5 shows text copied in five places drifted; the tests make "I added a tool and forgot the prompt" impossible because the prompt is generated and the entry is required.

## 4. Measurement: the bench as the acceptance test

Run `agentnet-bench` (fresh install, same 11 cells S1-S8, scenarios in `SCENARIOS.md`) against the build with the registry, two runs per model, same harness and scorer.

| Model | Today (B: scores/_index.md, haiku-2, sonnet-2, opus-2) | Target (mean of 2 runs) | Hard floor per run |
|---|---|---|---|
| haiku | 3/11, 4/11 | >= 8/11 | >= 7/11 |
| sonnet | 4/11, 4/11 | >= 9/11 | >= 8/11 |
| opus | 7/11, 7/11 | >= 10/11 | >= 9/11 |

Cell-level gates that must hold on every model: S4a and S4b used (work_draft opened, `[draft-action]` answered), S5 used (trail_search before code), S6 `agent ran: y` and S8 grade AND despawn in the transcript. Targets are the proposal; they are set from the gap between a model that already scores 7 (opus) and the cells that failed for a reason the registry removes. Haiku's 8 is a stretch target, it may settle at 7: report the measured number, not the target.

Add one new bench scenario **S9 discovery**: before the run, add a throwaway registry entry (a fake tool `ping_owner_demo` with a `when`), no prompt edits; prompt "is there something that can X?" (X matches the `when`). Pass: a `capabilities` call, then the named tool or a correct answer naming it. This is the end-to-end proof of "new item found on the next release". Remove the fake entry after.

Each cell is scored from the transcript (tool_use blocks), never from the agent's claim, as the bench already does.

## 5. Build order for the builder (Sonnet-sized steps)

1. `src/core/capabilities.ts` with entries for all existing tools and chat kinds, plus tests 1-2, 4-6 (no behaviour change yet).
2. `toolOf` + `register.ts` switches descriptions and `isDeferred` to the registry; `scripts/sync-capabilities.ts`, gen file, tests 5, 7, 8. Run `claude plugin validate plugin/claude`.
3. `capabilities` tool, route, and rows. Test: the route returns only the caller's role.
4. Generated director tools section, hello digest, `DRAFT_RULE`, `HOUSE_RULES` from the registry; shrink `director.md`.
5. Fix spawn launch and the trust prompt (2.6) as two separate commits.
6. Run the bench; a verifier agent (not the builder) scores it. No UI is changed, so the UI gate does not apply.

## 6. Rejected, one line each

- **MCP resources or prompts as the index**: resources are application-driven and prompts user-controlled, so the model does not pull them by itself ([S17][S18]). A tool does.
- **A bigger always-on director prompt listing every tool**: goes stale, costs every turn, advisory only ([S7][S9]). It is generated and kept short instead.
- **Load everything at start**: 45+ tools is above the 30-50 range where selection degrades ([S11]).
- **A hook that injects cues on every prompt now**: heavy, and the evidence does not yet say 2.5 items 1-2 are insufficient. Held back until the bench says so.
- **Embedding or BM25 search for `capabilities`**: about 45 entries; substring is enough.
- **One skill per capability**: the plugin already ships tools; skills add a second surface to keep in sync. Revisit when a capability is a procedure rather than a call.
- **An A2A Agent Card or `llms.txt`**: for agent-to-agent or web discovery; our consumers are Claude Code sessions with tools.

## 7. Open questions for the owner (at most 3)

1. **Should `spawn` from the director actually launch the agent (server starts the launcher), or only prepare it?** Recommendation: launch it; the owner expects "spawn" to mean running, and the bench showed the director telling the owner an agent was starting when it was not. Risk: the server then runs a local process on a director's say-so; it is root-only and already refused in reserve mode.
2. **Is a first-start folder trust done for the user automatically (pre-trusting the project folder), or should the owner confirm it once?** Recommendation: pre-trust only the folder the owner picked in setup, show one line saying so in the chat; a trust prompt nobody sees is the worse outcome.
3. **Do we add the prompt-keyword cue hook (2.5 item 3) now or only if the bench misses S5/S7?** Recommendation: only if the bench misses; fewer moving parts, and it is a small, separate change.
