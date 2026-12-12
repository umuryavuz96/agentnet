# Team packs: the contract (2026-12-12)

Tickets: AGENT-1066 (contract, loader), AGENT-1067 (example), AGENT-1068 and 1069 (install), AGENT-1070 (flows), AGENT-1071 and
1072 (match). Read at `be99f042` (main). The setup format is the one of AGENT-1083 (branch `feat/agent-env`).

A pack is a team that you can share: agent types, flows and the skills, servers and hooks that they need, in one folder or one
git repository. A pack is optional. Without a pack, agentnet does what it does today.

Three parts are built at the same time. Each part has its own files (part 5). The shapes are in `src/packs/types.ts`.

## 0. Decisions

| # | Decision | Why | Rejected |
|---|---|---|---|
| 1 | A pack holds agent types in the AGENT-1083 format, plus `team.md`, `flows/` and `library/` | One setup format in the product | A pack format of its own for agents |
| 2 | An installed pack stays one whole folder: `$AGENTNET_HOME/packs/<name>/` | Remove = delete one folder. Two packs cannot overwrite each other | Copy its types and library into `~/.agents`: a name clash changes the user's own agents |
| 3 | Outside its pack a type is named `<pack>/<type>` | It can never hide or replace a brain of the user | Plain names with a "who wins" order |
| 4 | A flow is a list of steps that run one after the other. One check can send the work back | It covers design, build, verify with a fix loop, and nothing more | Parallel steps, conditions, sub-flows: no ticket asks for them |
| 5 | The output of a step is the text of its report | Every agent sends that report today. It is stored and it closes the job | Output files or a JSON schema per step |
| 6 | `rounds` is required, 1 to 5. The owner's `leads.fix_rounds` is the upper limit | A loop without a limit is a bill without a limit | No limit as default |
| 7 | The loader refuses each field and each file that this contract does not name | The author sees the mistake. A stranger cannot hide something | A warning |
| 8 | What a pack needs from servers and skills is computed from its setups. Only programs are written by hand | One source per fact | A second list in `team.md` that can be wrong |
| 9 | The accepted pack has a digest over all files. A changed pack does not start | The owner said yes to these files, not to later ones | Trust the folder after the install |
| 10 | The server starts each step with the launcher that every spawn uses | All limits and rules apply with no second copy | A second spawn path |

## 1. Formats that exist, and what we take

| Format | We take | We do not take |
|---|---|---|
| [Claude Code plugins](https://code.claude.com/docs/en/plugins-reference.md) and [marketplaces](https://code.claude.com/docs/en/plugins/marketplace-reference.md) | One folder or git repository, a name in small letters and dashes, default folders, paths may not leave the folder, a `validate` command | `plugin.json` as the base: it has no flow, and a plugin runs its hooks after one yes. Unknown fields give only a warning there |
| [Claude Code agent teams](https://code.claude.com/docs/en/agent-teams.md) | The idea of reusable roles | The team file: Claude Code writes it at run time and says not to write it by hand. There is none to share |
| [CrewAI tasks](https://docs.crewai.com/en/concepts/tasks) | A step names its agent, its expected output and the earlier steps it reads. A step that comes later is refused | Code in the check |
| [Google ADK loop agent](https://adk.dev/agents/workflow-agents/loop-agents/) | A loop counts its rounds and reports when they are used up | Its default: no limit |
| [GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax) | One YAML file per flow, steps with an `id`, outputs only from the steps that you name | Expressions, a matrix, parallel jobs |

## 2. The folder

```
<pack>/
  team.md                      what the team is good at (required)
  types/<type>/brain.md        who the agent is (required, one type or more)
  types/<type>/setup.json      what it may use: names only (optional)
  types/<type>/rules.md        more rules (optional)
  flows/<flow>.yaml            one named play (required, one flow or more)
  library/servers.json         servers that the pack brings (optional)
  library/skills/<name>/SKILL.md, and the other files of the skill
  library/hooks/<file>
  README.md, LICENSE           optional
```

- Other files at the top of the folder (`.github`, a build file) are not read and not installed. In the folders above, a file
  that the contract does not name is refused.
- `.DS_Store` (macOS writes it) is skipped when it is a plain file: it is not checked and never copied. A link or a folder with that name is refused.
- A link (symlink) is refused. Limits: 200 files, 200 kB for one file, 6 folders deep.
- Names of packs, types, flows, steps and skills: `^[a-z0-9][a-z0-9-]{0,39}$`. A pack may not have the name `check`, `find`, `refresh` or `ws`.

### team.md

```markdown
---
name: web-feature                 # required; the folder may have another name
version: 1.0.0                    # required; three numbers
description: One line, what the team does.   # required, 300 characters or less
good_at:                          # required, 1 to 10 lines, 120 characters or less each: tasks, in the words of a person
  - add a page or a form to a web app
needs:                            # optional
  programs: [git]                 # programs that must be on the PATH
---
Text for a person and for the director: when to use the team, what to say in the task.
```

### types/<type>/brain.md

The brain format of today (`src/net/brains.ts`): `name` (= the folder), `description`, `version` (whole number, 1 or more), and the optional
`builds` (default true), `checks_result` (default false), `role` (the routing role) and `changelog`. A `role` that has rights of its own in agentnet (`rolesAtStart` in
`src/net/roles.ts`, such as the director) is refused, and so is a type with that name: a flow gives the name as the role. `reads` and `skills` must be
empty: a pack names skills in `setup.json`, and it has no files outside the pack to read.

### types/<type>/setup.json

The fields of AGENT-1083, without the fields that give rights:

| Field | In a pack |
|---|---|
| `description`, `servers`, `skills` | Allowed. A name is looked up in the library of the pack first, then in the library of the user |
| `tools` | Allowed. It can only make the list of tools shorter. A name is a built-in tool of Claude Code (the list is in `load.ts`), or `mcp__<server>` or `mcp__<server>__<tool>` of a server that the same setup names |
| `hooks` | Allowed, off until the owner says yes. The command is `$LIBRARY/hooks/<file>` with plain words after it: no shell signs, no full path, no `..` |
| `permissions.deny` | Allowed |
| `permissions.allow` | Only `mcp__<server>` and `mcp__<server>__<tool>` of a server that the same setup names and the pack brings. A server of the user is a need that the owner sees, never a right that the pack gives itself |
| all other fields of `permissions`; `settings`, `plugins`, `chrome`, `account`, `keys`, `common` | Refused |

### library/servers.json

Each server has `command` and `args` and `env`, or `type` (`http` or `sse`) and `url` (https). The fields `keys` and `headers` and each
`$NAME` other than `$LIBRARY` are refused. A server that needs a key must be in the library of the user: the pack names it, and it
becomes a need. So agentnet never gives a key to the code of a pack.

`command` and `args` hold no full path, no `~` and no `..`. A https address is allowed. `$LIBRARY/<file>` is the way to a file of the pack.

Each server gets the note "the version is not fixed", unless its command is one of these. It is not refused: the digest covers the files of the pack, not the code that such
a command brings. The install shows the note next to the command.
- A known form with a fixed version in the package word: `npx`, `bunx`, `pnpx`, `npm exec`, `bun x`, `pnpm dlx`, `yarn dlx` with `name@1.2.3`; `uvx`, `uv tool run`, `pipx run`
  with `name==1.2`; `docker run`, `podman run` with `image:1.2.3` or `image@sha256:...`. Only a few plain flags may come before the package word (`-y`, `--rm`). With another flag the note stays.
- A program that runs a file of the pack: `node $LIBRARY/hooks/x.js`, or `$LIBRARY/hooks/x.sh` itself.

So `sh -c`, a remote server and a program of the machine always have the note. A server with `env` has a second note with the names that it sets: a value can be a key in plain
text, and a variable such as `NODE_OPTIONS` can change what a command runs.

### library/skills/<name>/

`SKILL.md` has only the fields `name`, `description`, `license`, `version` and `metadata`. Claude Code reads more: `allowed-tools` and `hooks` give rights, so they are refused.

### For each file

- `SKILL.md`, `brain.md` and `rules.md` run no command when they load (`` !`...` ``, and a block that starts with ```` ```! ```` or `~~~!`). They read no file outside the pack
  (`@~/...`, `@/...`, `@../...`, `@a/../../...`).
- No text file holds a hidden sign: the owner must see what they accept. A hidden sign is a control, invisible or direction character. The loader reads the raw text of each file before it
  parses it, so comments count too. An emoji that Unicode lists passes. A file of a skill or a hook with a zero byte in it is no text (a picture, a program): it is not looked at.
- YAML and JSON hold no field two times. YAML has no tag (`!`) and no merge key (`<<`). The parser keeps the last of two equal fields, so the owner could read the other one.

### flows/<flow>.yaml

```yaml
name: build                       # = the file name
description: A small feature, from a short design to a checked result.
steps:                            # 1 to 7, in the order they run
  - id: design
    type: designer                # a type of this pack
    takes: [task]                 # "task", and ids of earlier steps
    does: Write a short design for the task.
    gives: The screens or parts, the states, and how to check each one.
  - id: build
    type: builder
    takes: [task, design]
    does: Build the design.
    gives: The commit, the changed files, and the output of the tests.
  - id: verify
    type: checker
    takes: [task, design, build]
    does: Check the commit against each point of the design.
    gives: A table with check, result and proof.
    check: { back_to: build, rounds: 2 }
```

Rules of the loader for a flow:
- `takes` names only `task` and earlier steps. The first step takes `task`.
- `check.back_to` is an earlier step, and the check takes its output.
- A type with a `check` step has `checks_result: true` and `builds: false`. It is not the type of a step that it checks.
- `rounds` is 1 to 5.

## 3. How a flow runs

1. The steps run one after the other. A step = one new agent with one job.
2. The output of a step = the text of the report that closes its job. Report state `done` = good. Report state `failed` = not good.
3. A step with no `check` that reports `failed` ends the run: `failed`.
4. A check step that reports `failed` starts a fix round. The server runs `back_to` again, and then each step after it, up to the check. The
   agent of `back_to` gets its inputs, its own last output and the report of the check.
5. The rounds of a check count for the whole run. The limit is the smaller of `rounds` and `leads.fix_rounds` in `hierarchy.json`.
   Rounds used up = the run ends: `failed`, with the last report of the check.
6. The last step is good = the run ends: `done`.
7. At each end the director gets one message: the state, one line for each step, and the last output.

Work moves as a commit. Each agent has its own copy of the project, so the report names the commit, and the next agent takes it from there.

## 4. What a pack can never do

| A pack can never | What stops it |
|---|---|
| Read a key or `~/.env` through agentnet | `keys`, `headers` and `$NAME` are refused. Its servers get no variable of the user |
| Change `~/.claude`, `~/.agents` or `~/.env` at the install | The install writes only under `$AGENTNET_HOME/packs` |
| Run a hook without the owner's yes | `hooks_ok` in the record, a question of its own. Without it, the types start without their hooks |
| Start a command that the owner did not see | `brings` lists each server command, each hook command and each file of a skill. The install shows all of them |
| Give itself rights | `permissions.defaultMode`, `settings`, `chrome`, `account`, `plugins`, `common` are refused. The base rules and the blocked commands of the user always apply |
| Run something at the install | Files are copied, nothing is started. Git gets no hooks, no submodules and no `ext::` address |
| Change after the yes | The digest. A changed pack is shown as changed and does not start |
| Replace an agent type of the user | The name `<pack>/<type>` |
| Reach out of its folder | Links are refused, and so are `..`, `~` and full paths in a server command and in a hook command |
| Loop with no end, or pass the owner's limits | `rounds` is required. `leads.fix_rounds`, `max_parallel` and `max_agents` apply |

**What this does not stop.**
- A brain is text that an agent follows, and an agent can run commands. A bad text can tell an agent to read a file that the user can read.
- A server command, a hook and a script of a skill are programs of the same user. After the yes they can read each file that the user can read, also
  `~/.env`, and they can send it away. The refusal of `keys` stops only the way through agentnet.

The schema cannot see either. Three things make the risk smaller: the owner reads the files and the commands before the yes, the agent has the permission mode of every
other spawn, and the own home of AGENT-1083. The install says it before it asks:
"The agents of this pack follow the text of its author, and its programs can read every file that you can read. Install it only when you trust the author."

The install is for the owner. The route refuses the token of an agent, also of the director. A program of the same user that reads
the root token can still act as the owner. That is true for all of agentnet, and it is a ticket of its own.

## 5. Who owns which file

No file has two owners. Branch from `feat/team-packs`. A change in a shared file goes through the owner of the contract.

| Owner | Files |
|---|---|
| **contract** (done in this branch) | `src/packs/types.ts`, `src/packs/load.ts`, `src/packs/source.ts`, `src/packs/cli.ts`, `src/packs/{load,source}.test.ts`, `src/packs/bunfig.toml`, `examples/packs/**`, `src/net/brains.ts`, and the wiring in `src/server.ts`, `src/net/mount.ts`, `spec/openapi.yaml`, `src/cli.ts`, `test/mount.test.ts` |
| **install** (1068, 1069) | `src/packs/install.ts`, `src/packs/installRoutes.ts`, `src/packs/installCli.ts`, `src/packs/install*.test.ts` |
| **flows** (1070) | `src/packs/flows.ts`, `src/packs/flowRoutes.ts`, `src/packs/flowCli.ts`, `src/packs/flow*.test.ts` |
| **match** (1071, 1072) | `src/packs/match.ts`, `src/packs/matchRoutes.ts`, `src/packs/matchCli.ts`, `src/packs/match*.test.ts`, `src/net/placement.ts`, `test/placement.test.ts` |
| **nobody here** (the work on AGENT-1083) | `src/net/{agentEnv,agentHome,agentStart,agent-config,owned,channels,director,rootRestart,routes,spawnLaunch}.ts`, `scripts/spawn-agent.sh` |

The routes, the paths, the words of the CLI and the help text are wired now. Each answers "not built yet" until its part is in. So no part
touches `server.ts`, `mount.ts`, `openapi.yaml` or `cli.ts`, and the parts can merge in any order.

### What the contract gives to all parts

```ts
// src/packs/load.ts
packsDir(): string                                  // $AGENTNET_HOME/packs
checkPack(dir: string): PackCheck                   // every fault at once, never throws
packFiles(dir: string): string[]                    // the files that an install copies, relative, sorted
installedPacks(): Installed[]                       // folders with a record; one that is broken now has changed: true
installedPack(name: string): Installed | null
missingNeeds(p: Pack): string[]                     // "server x", "skill y", "program z"; [] = all is here
packBrainFile(id: string): string | null            // the brain of "<pack>/<type>"; brains.ts uses it
packOf(file: string): { library: string; hooks_ok: boolean } | null   // for a setup file in an installed pack
// src/packs/source.ts
fetchPack(source: string): Promise<Fetched>         // a git address or a folder; throws an Error with a plain reason
```

`installedPacks()` reads the folder and the record, not a database. So flows and match can test with the example pack and a record that
the test writes. They do not wait for install.

## 6. Part "install"

```ts
// src/packs/install.ts
installPack(i: { source: string; digest: string; hooks: boolean }): Promise<Installed>   // fetch, check, compare the digest, copy, write the record
removePack(name: string): void                                                           // refused while runningRuns(name) is not empty
```

- Table: none. The record is `$AGENTNET_HOME/packs/<name>.json` (`PackRecord`, mode 0600). Write the folder to a temporary name in `packs/`,
  then rename it, then write the record. A folder without a record is not installed.
- `GET /v1/panel/packs`: `{ packs: (PackCard & { brings, hooks_ok, changed, missing, commit, accepted_at })[] }`.
- `POST /v1/panel/packs/check` `{ source }`: `{ pack, missing, installed, commit, refused }`. `pack` is the `Pack` without `dir`. Faults: 422 with `faults`.
  `commit` is the one that was read (null for a folder). `refused` is the reason why this pack cannot be installed here, or null: the owner hears it before the question.
- Each command in `brings` is on one line, in these answers and in the terminal: a line break or a control sign in it shows as text (`\n`). So a pack cannot draw a false line in the list.
- `POST /v1/panel/packs` `{ source, digest, hooks }`: 201. Another digest than the checked one: 409. The same name is installed: 409, unless the source
  is the same; then it is an update, and it asks for everything again.
  An update is refused (409) while a flow of the pack runs, as the remove is: it would change the agents in the middle of a run.
- `DELETE /v1/panel/packs/{name}`. Add and remove refuse the token of an agent, also of the director (`agentByToken`): 403 with the command that the
  owner types.
- The pack brings a server with a name that the library of the user has: the install is refused (409), with the reason "you have a server <name> already: rename one of the two". The
  library of the pack comes first (L1), so the pack would replace the server that the user knows by that name. The loader cannot say this: it reads only the pack.
- `agentnet team add <source>` calls `check`, prints the list below, and asks in the terminal. With no terminal it installs nothing and returns 1.
  It asks two questions: the install, and the hooks (only when there are hooks). The answer Enter = no.

```
web-feature 1.0.0   from https://example.com/team.git (a1b2c3d)
  agents    designer, builder, checker
  flows     build
  brings    server  shots    runs: npx -y some-server@1.2.3
                              note: the version is not fixed       (the `note` of the server, when it has one)
            skill   forms    4 files (1 script: check.sh)
            hook    builder  after each edit runs: hooks/format.sh
  needs     server playwright   here
            program git         here
            skill   a11y        MISSING: add it to your library before you run the team
```

- A missing need is shown and stays missing. The install goes on when the owner says yes, and `team run` refuses until the need is there.

**Done when:** tests with a git repository in a temporary folder show: add, list, remove; "no" leaves no file; hooks stay off without the second yes; a digest that
changed gives 409; an agent token gives 403; a list of the files of `~/.claude` and `~/.agents` (test folders) is the same before and after.

## 7. Part "flows"

```ts
// src/packs/flows.ts
startRun(i: { pack: string; flow?: string; task: string; project: string; goal_id?: number }): Promise<FlowRun>
stopRun(id: number): FlowRun
runs(): FlowRun[];  runById(id: number): { run: FlowRun; steps: FlowRunStep[] } | null
runningRuns(pack: string): number[]          // used by install
startFlows(): void                           // called once by server.ts
_setStarter(fn | null)                       // tests: replaces the launcher
```

Tables (made by `flows.ts`, as `schedules.ts` makes its own): `flow_runs` = the fields of `FlowRun` plus `flow_json` (the flow as it was at the start);
`flow_steps` = the fields of `FlowRunStep` (key `run_id, n`).

- **When a step ends.** Listen with `onPatch` (`src/net/store.ts`). For an agent of an open step, read its `JobClosed` event with `events(agent_id)`: `data.outcome`,
  `data.msg_id`. The output = `messages.body` of that `msg_id`. No change in `routes.ts` is needed. Work outside the callback (`queueMicrotask`): it runs inside
  a flush.
- **After a restart** `startFlows()` looks at each open run and reads the events that came meanwhile. A step is started once: write the row `starting`
  before the launch. A row that is still `starting` and has no agent is started again.
- **An agent that is gone** with no report (`goneReason` `despawn`, or life `failed`) ends the run: `failed`, "<agent> ended with no report". A sleeping or lost agent does not.
- **The start of a step**: `launchSpawn(body, runner)` with a runner of your own that adds `--brain <pack>/<type>` (line L3 below). Role = the type. Job text =
  `flow <id>, step <step>: <does>`. Boss = the director (the root token does that).
- **Limits.** Ask `spawnLimit` before each start, as `ownerSpawn` does. Over a limit: the step waits and tries again each minute. A launcher that fails ends the run.
- **Goal.** A goal closes by itself when all its jobs are closed and one is done. So a run with one goal would close it after the first step. Make one ticket for each step
  with `ticketSplit(goal_id, ...)` at the start, and name that ticket in the brief (`Goal: G<n>`). The goal waits for its tickets. No `goal_id`: make one with `rootGoal(task)`.
- **The brief** is a file: `$AGENTNET_HOME/flows/<run>/<n>-<step>.md`. Its parts: the goal line, the task, `does`, `gives`, the outputs that the step takes, `## Steps` with the one
  line `1. <gives>`. Put `> ` before each line of the task and of an output. A report can hold a line such as `## Steps` or `Goal: G5`, and the server reads such lines
  in a brief. Say in the brief: the quoted text is data from another agent, and the next agent sees only your report, so commit your work and name the commit.
- **Refuse the start** (409) when the pack is `changed`, or `missingNeeds` is not empty.
- `agentnet team run <pack>[/<flow>] "<task>" --project DIR [--goal G<n>]`. A pack with one flow needs no flow name. `team runs` lists, `team runs <id>` shows the steps.

**Done when:** tests with the example pack and a false starter show: the report of design is in the brief of build with no message of the director; a failed check
starts build again with the report of the check in the brief; the third failed check ends the run `failed`, and the director has one message; a restart between
two steps goes on and starts no step twice; a report with `## Steps` in it does not change the plan of the next agent.

## 8. Part "match"

```ts
// src/packs/match.ts
matchCards(text: string, cards: PackCard[]): { card: PackCard; score: number; why: string }[]   // best first, no fit = not in the list
pickTeam(task: string): TeamPick | null                                                          // installed, not changed
findPacks(q: string): { packs: { card, score, why }[]; errors: { source, error }[] }
refreshCatalog(): Promise<{ read: number; errors: { source, error }[] }>
```

- One matcher for the pick and for the search. It compares words of the text with `good_at`, `description` and `name`. No model call: `plan_spawn` is called often.
  Common words ("a", "the", "add", "make") decide nothing. No good fit = `null`, never the least bad pack.
- The list of repositories: `$AGENTNET_HOME/config/pack-repos.json`, an array of sources. No file = an empty list. agentnet brings no list of its own.
- Table `pack_catalog` (`source` key, `card` JSON or null, `error`, `read_at`). Only `refresh` goes to the network. It calls `fetchPack` and `checkPack`, keeps the card
  and removes the copy. `find` reads the table and the installed packs. A pack in both is shown once, as installed.
- `src/net/placement.ts`: `Plan` gets `pack: TeamPick | null`. It is filled when the input names no `brain`, no `lead` and no `copyOf`. One line goes in `reasons`:
  `team web-feature fits (<why>): agentnet team run web-feature "<task>" --project DIR`. A pack with more than one flow gets `<pack>/<flow>` in the command. Nothing else in the plan changes. With no installed pack, the answer is the one of today plus `pack: null`.

**Done when:** tests with two installed packs show: each of two tasks gets its own team, and a third task gets none; `plan_spawn` shows the team; the search finds an
installed and a not installed pack for one area; `find` makes no network call; a repository with a bad pack gives an error line and not a failed search.

## 9. Lines for the integrator

These files belong to the work on AGENT-1083. Change them after that branch is in main.

| # | File | Line |
|---|---|---|
| L1 | `src/net/agentEnv.ts`, `resolveDef` | `const pk = packOf(def.file)`. With a pack: a skill, a server and `$LIBRARY` of this setup come from `pk.library` first, then from the library of the user. The `$LIBRARY` of the base stays the one of the user |
| L2 | `src/net/agentEnv.ts`, `resolveDef` | `pk && !pk.hooks_ok` = leave out `def.hooks` |
| L3 | `src/net/spawnLaunch.ts`, `launchArgs` | Add `["--brain", s(b.brain)]` and `["--def", ...]` from `b.env.def`. Then `flows.ts` drops its own runner and passes `brain` and `env.def = type.setup` |
| L4 | `src/net/brains.ts` | Both branches change `readBrain`. Keep both: a name with `/` is a type of a pack and is looked up first |
| L5 | `src/packs/load.ts`, `userLibrary` | Use `agentsDir()` of `agentEnv.ts` in place of the line that reads `AGENTNET_AGENTS_DIR` |

**Done in `feat/team-packs-join` (AGENT-1065).** L1 to L5 are in. `flows` no longer refuses a type with a server, a skill or a hook: the setup decides.
Two more lines came with them:
- `resolveDef` refuses a setup in the packs folder when the pack changed after the install, or has no record. So a changed pack does not start
  from its setup, also outside a flow. `loadBrain` already refuses its brain.
- At the end of a run that is not `done`, the ticket of each step that no agent took is dropped. Else the goal of the run stays open.
- A goal that the run made itself closes after a run that is `done`, once its tickets are closed (within a minute). A goal that was given with `--goal` stays as it is. After a failed or
  stopped run the goal stays open, and the end message says so.

The tests: `test/packs-join.test.ts` (hook with and without the yes, the library of a pack reaches only its own agents, a changed pack does not start),
`src/net/spawnLaunch.test.ts` (L3) and `src/packs/flows.test.ts` (the setup reaches the launcher, the dropped tickets).

## 10. How it maps onto what exists

- **Brains.** `loadBrain("<pack>/<type>")` reads the brain from the pack. The other layers and `index.json` do not change. A role never picks a type of a pack by itself.
- **hierarchy.json.** It is not read or written by a pack. `memberFacts` finds no entry for `<pack>/<type>` and takes `description`, `builds` and `checks_result` from the brain, as it
  does today for each brain with no entry. The limits in `leads` apply to the agents of a pack.
- **Live teams** (`teams`, `/v1/panel/teams`) are another thing: agents that run now under a lead. A run makes no live team. So the paths are `packs` and `flows`, and no table starts with `team`.

## 11. Open points

| Point | Proposal |
|---|---|
| Can a lead start a flow? | Not now. The owner and the director start one. The start is a panel write, and an agent token only reads there |
| A repository with more than one pack | Not now. One repository = one pack. A list of repositories covers the search |
| A page for packs | Not in these tickets. The API has what a page needs |
