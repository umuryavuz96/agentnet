# Sidekick: build plan

Plan only. No code in this branch. Written by the plan team (architecture and design) from the product brief
"Sidekick, a per-work panel that keeps track for the owner" and the seven Sidekick design boards.

Sidekick is a panel next to the chat. It shows, for one unit of work, what was decided, what is open, how much of the
design is built and what shape the code has. Every line links to its source. The owner can point at any line, picture
region or diagram box and send it to the chat as a reference.

How to read this: section 1 is where it lives in the code. Sections 2 and 3 are how a design is shown and how the
selectable overlay works. Section 4 is the build jobs with their checks. Section 5 is risks and the questions only the
owner can answer. A path marked (new) does not exist yet; every other path was checked against the tree at `4fff22e`.

## 0. Decisions at a glance

| Question | Decision | Rejected, and why |
|---|---|---|
| One registry or two for link providers and Sidekick sources | One identity registry (`shared/providers.ts` (new, from refactor R3)), plus a server-side source registry that points at a provider by id and adds only what a work needs | Folding sources into the provider entry: it would pull server-only code into the web and plugin bundles. Two separate registries: a fourth copy of the host list, which is what audit rows C1 to C3 remove |
| Who extracts items from the chat | A server worker that calls the light model, one batched call per chat, with a daily cap | A standing agent: it holds a growing context, costs tokens while idle, and its output cannot be schema-checked before it lands |
| Who makes the overlay boxes | Code, from the design's node tree, when there is a tree (exact). One vision call per picture when there is only a screenshot (approximate, marked as such) | An agent drawing boxes by hand: slower, costlier, and not repeatable |
| Who captures the built app | The agent that works on the work, with one tool call after its build. A service agent run only when no such agent is live | A standing capture agent: nothing to do most of the day |
| Is there a "sidekick service agent" | Yes, but on demand: a normal agent row started by the server with the property `origin: "service"` (refactors R1 and R2), one run per capture, then finished | A name check (`=== "sidekick"`), or a second kind of process outside the agent model |
| Where the panel mounts | The shell's one inspector slot, as a third inspector kind | A second right-hand surface owned by the chat |
| How a design with many frames is shown | Two levels: Frames (Pages grid or Flow graph) and Frame (the inspection sheet) | One strip of named buttons: it stops working past about four frames |
| How boxes stay correct when the design changes | Every picture and box belongs to a version id (a hash of the node tree). A Ref keeps its own version, so an old reference still resolves | Overwriting boxes in place: old chips in the chat would point at the wrong thing |
| How the app crop is matched | The app's element tree first (accessibility tree or DOM, exact rectangles), vision only when there is no tree | Vision first: approximate where an exact answer exists |
| Reference chips | The existing chip system gets five more kinds through a ref kind registry | A second chip system |

## 1. Architecture fit

### 1.1 What is reused

Nothing below is rebuilt. Each row names the existing part and the one change it needs.

| Need | Existing part | Change |
|---|---|---|
| Chat messages with stable ids | `src/net/feed.ts` (`FeedParser`, `FeedItem.id` is the transcript's own id) | None. An item's source is `{agent, feed item id}` |
| Reference chips and hover cards | `src/net/chatRefs.ts`, `web/src/refLookup.ts`, `web/src/chatMarkers.ts`, `docs/CHAT-TEXT-MARKERS.md` | The kind list becomes a registry (1.6); five kinds are added |
| A light model call with a daily cap | `src/net/ownerAsks.ts` (`claudeModel`, `tokensToday`, `usageByDay`) and `src/net/bgsum.ts` (`askClaude`) | Both spawn lines move into one module, `src/net/lightModel.ts` (new); Sidekick is its third user, not a third copy (audit row D2) |
| Reading an issue or a design through a session's MCP servers, without a model | `plugin/shared/links.ts` (`TOOLS`, `itemOf`), `src/net/linkCards.ts` (the ask rides on an agent's long-poll) | The same path carries a larger answer: a "source read" (1.5) |
| Fetching a picture from a known asset host, fenced | `src/net/toolImages.ts`, `src/net/linkMeta.ts` (`netGet`) | The host list comes from the provider entry (`assetHosts`, R3) |
| Keeping and serving pictures | `src/net/chatImages.ts` (`storeDir`, `sniff`) | A second folder under the data folder for work pictures; same byte check |
| Now and Next lines | Job plans and steps (`src/net/jobs.ts`) | None. Read live, never extracted by a model |
| Questions the owner must answer | `src/net/chatAnswers.ts` (`chat_answers`), the checks table, `web/src/next/chat/QuestionsPanel.vue` | None. The Status tab lists them and opens the Questions panel to answer |
| Owner goals | `src/net/ownerAsks.ts` (`owner_goals`, `owner_links`) | None. A work shows the goals linked to its agents' jobs |
| Panel surface | `web/src/next/shell/Shell.vue` (inspector slot), `web/src/next/shell/state.ts` (`InspectorTarget`), `web/src/next/inspectors/Inspector.vue` | A third inspector kind; width becomes a property of the kind (1.8) |
| A new page | `web/src/router.ts` (`PAGES`), `web/src/next/pages/registry.ts`, `web/src/next/shell/nav.ts` | One entry each for `works` |
| Live updates | `src/net/stream.ts`, `src/net/store.ts` (`onPatch`) | Two new events (1.4) |
| Server-started agent | The setup scan agent (`src/net/windows.ts` `SCAN_AGENT`, `src/net/director.ts`) | It becomes the first `origin: "service"` row in R1/R2; the capture run is the second |

### 1.2 Core model: Work, Item, Ref, View

The core knows four things and no product.

```ts
interface Work   { id: number; title: string; state: "active" | "paused" | "done"; project: string | null;
                   pinned: boolean; createdAt: number; updatedAt: number; doneAt: number | null; mergedInto: number | null }
interface Anchor { workId: number; source: string; kind: string; key: string; ref: Ref; at: number }   // unique (source, kind, key)
interface Item   { id: number; workId: number; kind: string; text: string; data: Record<string, unknown>;
                   state: string | null; ref: Ref;            // never null: no line without a source
                   replaces: number | null;                   // append-only: a correction is a new item
                   by: "extract" | "source" | "owner" | "agent"; at: number }
interface Ref    { id?: string;                               // set once stored; what a chip carries
                   kind: string;                              // an entry of the ref kind registry
                   source: string;                            // a source id: "chat", "repo", or a registered source
                   target: Record<string, string>;            // ids at the source: agent+item, file+node, path, commit
                   selector?: Selector; version?: { id: string; at: number }; label: string }
type Selector = { type: "quote"; exact: string; prefix?: string; suffix?: string }
              | { type: "rect"; x: number; y: number; w: number; h: number; of: { w: number; h: number } }
              | { type: "node"; nodeId: string }
              | { type: "lines"; from: number; to: number };
```

The Ref shape follows the W3C Web Annotation model: a target is a source, a selector inside it and a state that pins
the version. We take the three ideas and not the JSON-LD.

Views are four renderers and nothing else: `list` (items), `picture` (a picture with boxes), `graph` (boxes and
arrows) and `sequence` (one action through the code). A tab exists when an enabled source offers what its view needs:
a source with `boxes` gives the Design tab, a source with `graph` gives the Code tab. No source, no tab.

Module layout:

```
src/net/works/ (new)        core; the generic check greps this folder and web/src/next/works/
  model.ts                  types above, DDL
  store.ts                  reads and writes
  anchors.ts                signals in feed items (no model)
  extract.ts                queue, prompt built from the enabled kinds, schema check of the answer
  refs.ts                   ref kind registry: make, resolve, grant
  pictures.ts               picture versions, boxes, matches, counts
  graph.ts                  plan and actual graph, diff
  tick.ts                   triggers and backfill
  routes.ts                 panel and agent routes
src/net/sources/ (new)      one file per source: the only server folder that may name a product
  types.ts, index.ts        the Source interface, SOURCES, sourcesFor(project)
web/src/next/works/ (new)   panel, four views, chip, suggestion row, Works page parts
```

### 1.3 Store tables

All in `src/net/works/model.ts` (new) as one DDL list, registered the way `OWNER_DDL` is in `src/net/ownerAsks.ts`.

| Table | Columns | Note |
|---|---|---|
| `works` | id, title, state, project, pinned, created_at, updated_at, done_at, merged_into | Never deleted. Merge sets `merged_into` |
| `work_anchors` | work_id, source, kind, key, ref_json, at; unique (source, kind, key) | "A known key attaches by itself" is a lookup here |
| `work_chats` | work_id, agent_id, agent, first_item, last_item, at | Which chats belong to a work; lets an old work open its chat at a message |
| `work_suggestions` | id, agent, source, kind, key, item, state (open, yes, no), work_id, at | The "Track as a work?" row. `no` is the mute for that chat; Undo flips it |
| `work_items` | id, work_id, kind, text, data_json, state, ref_json NOT NULL, replaces, by, at | Append-only |
| `refs` | id (12 characters, random), work_id, kind, source, target_json, selector_json, version_id, label, crop_path, by, at | What a chip in a message points at |
| `ref_grants` | ref_id, agent_id, at | Written when the owner sends a reference to an agent |
| `work_pictures` | id, work_id, source, source_id, role (design, app), name, group_json, ord, version_id, version_at, source_version, w, h, file, tree_file, box_origin, links_json, at | One row per picture per version |
| `work_boxes` | id, picture_id, version_id, key, node_id, parent_key, x, y, w, h, kind, name, text, origin (tree, vision, owner), confidence, ignored | `key` is stable across versions (3.2) |
| `work_matches` | work_id, design_key, app_key, by (auto, owner), how, state, diffs_json, design_version, app_version, at | The owner's pairing is never overwritten |
| `work_graphs` | id, work_id, role (plan, actual), version (commit or plan revision), json, approved_at, at | |
| `project_sources` | project, source, on | A missing row means: on when the source's `detect()` says so |
| `light_usage` | day, feature, calls, tokens | One ledger for every light model call; owned by `src/net/lightModel.ts` (new) |

### 1.4 API routes and stream events

Every route is written into `spec/openapi.yaml` first, in the job that adds it, and mapped in `src/net/mount.ts`
beside the existing panel routes. Panel writes go through `isPanelWrite`, so a read-only device cannot change a work.

| Route | For |
|---|---|
| `GET /v1/panel/works`, `GET /v1/panel/works/{id}` | Works page and panel head: state, chip figures, enabled tabs, footer |
| `PATCH /v1/panel/works/{id}`, `POST /v1/panel/works/{id}/{op}` (merge, split) | Pin, rename, pause, merge, split |
| `POST /v1/panel/works/suggestions/{id}/{op}` (yes, no, undo) | The suggestion row |
| `GET /v1/panel/works/{id}/items` | Status tab |
| `GET /v1/panel/works/{id}/pictures`, `GET .../pictures/{pid}` | Frames overview (no boxes), one frame with its boxes |
| `GET .../pictures/{pid}/image` (version, width, crop) | The picture, a thumbnail or a crop, always of a named version. Two widths are made once and kept per version: 168 (grid thumbnail) and 528 (strip and flow node); the overview never loads a full picture |
| `POST .../pictures/{pid}/compare`, `PUT .../boxes/{key}/match`, `POST .../boxes`, `PATCH .../boxes/{key}` | Compare again, fix a match, add or change a box |
| `GET /v1/panel/works/{id}/graph`, `POST .../graph/approve` | Code tab, plan approval |
| `POST /v1/panel/refs`, `GET /v1/panel/refs/{id}` | Make a reference from a selection; resolve a chip |
| `GET /v1/panel/works/usage`, `POST /v1/panel/works/backfill` | Footer spend, backfill start and progress |
| `GET /v1/panel/projects/sources`, `PUT` the same | Which sources are on for a project |
| `GET /v1/agent/refs/{id}` | Agent tool `ref_get`: one call resolves a reference |
| `POST /v1/agent/works/capture` | Agent tool `work_capture`: an app picture and its element tree for a frame |
| `POST /v1/agent/works/graph` | Agent tool `work_plan`: the plan graph before coding |
| `POST /v1/agent/source-read` | The plugin's answer to a source read (no model) |

Stream (`/v1/panel/stream`): `work` `{id, rev, changed: [...], chip: {label, questions, percent}}` (`percent` is null,
not 0, while no frame
has a compare: `match + differ + missing = 0`) and `work-suggest`
`{id, agent, item, label, state}`. The page fetches the changed part; events stay small. `/v1/panel/snapshot` carries
the list of works with their chips and chats, so a chat header draws its chip on first paint.

### 1.5 Sources, and who runs what

**One registry or two.** One for identity. `shared/providers.ts` (new, R3) stays the only place that knows a
product's hosts, how to parse its links, its logo, its card fields and its read-only MCP tools. A Sidekick source is a
server module that names a provider by id for all of that and adds only what a work needs:

```ts
interface Source {
  id: string;                    // never read by core logic
  provider?: string;             // id in the provider registry; absent for chat, plan, git, code and screen sources
  anchors: AnchorRule[];         // what starts or joins a work: { kind, find(item, agent) => { key, label }[] }
  kinds: KindDef[];              // { id, meaning (one line for the extractor), schema (JSON Schema), states?, extract }
  detect?(project: string | null, env: Env): boolean;          // on by default when true
  resolve?(ref: Ref, io: SourceIO): Promise<Resolved>;         // title, status, link, picture
  pictures?(scope: Ref, io: SourceIO): Promise<PictureInfo[]>; // the frames under a link, with groups, order, links
  boxes?(picture: PictureVersion, io: SourceIO): Promise<Box[]>;
  elements?(capture: Capture): Box[];                          // an app screen's element tree as boxes
  graph?(scope: GraphScope, io: SourceIO): Promise<Graph>;
}
interface SourceIO {             // the only doors a source has; it never spawns or fetches by itself
  read(tool: string, args: object): Promise<unknown>;   // a read-only MCP tool of its provider, through a live session
  fetch(url: string): Promise<Bytes>;                   // fenced, only the provider's asset hosts
  run(argv: string[], cwd: string): Promise<RunResult>; // fixed arguments, as src/net/chatRefs.ts does for git
}
```

What a source can do is read from which functions it has, never from its id (rule 6). Built-in sources: `chat`
(decisions, questions, now/next from text), `plan` (job plan and steps), `repo` (branch, commit, pull request, through
the existing resolver in `src/net/chatRefs.ts`). Product sources ship one per job in section 4.

A source is on for a project when `project_sources` says so, else when its `detect()` is true (a design connector is
connected in some live session, the folder has a `tsconfig.json`, and so on). None is required.

If R3 has not merged when job 1 starts, `src/net/sources/index.ts` (new) is the single place that imports `itemOf`
from `plugin/shared/links.ts`, and it switches to the registry when R3 lands. No job adds a host list.

**Who runs what.** Three runners, cheapest first. A step moves to the next runner only when the cheaper one cannot do
it.

| Runner | Does | Model | Fails how | What the panel shows |
|---|---|---|---|---|
| Source read through a session's plugin | Issue title and status, design node tree, frame picture address, page list | None | No live session has that connector; the connector needs sign-in; the answer is over the size limit | Footer: "Design source not reachable: no running agent has the connector". Lines already found stay, with their time |
| Server worker | Anchor detection (regex, no model). Extraction from chat text. Boxes from a tree, matching, picture diff, graph from source code (all code, no model). Vision marking of one picture when there is no tree | Light model for extraction; a vision-capable model for marking, one call per picture | Daily cap reached; model call fails or returns JSON that fails the schema | Footer: "Daily cap reached, new messages are read tomorrow" or "Last read failed 14:02, retry". A bad answer is dropped, never half-stored |
| Agent | Capturing the built app at the right screen (needs hands: the simulator or a browser). Writing the plan graph | The work's own agent, as part of its normal build check (`work_capture`, `work_plan`). When that agent is gone: a service agent run | Agent not live; capture tool missing on the machine; run stops | Frame says "No app picture yet" with a "Capture" button; a run shows as a normal agent job with its steps |

Why not a standing agent for extraction. Measured on this install: the owner-goals classifier, which makes the same
kind of call, used 1,479,170 tokens in 1,080 calls, 1,370 per call
(`sqlite3 agentnet.db "SELECT count(*), sum(tokens), round(avg(tokens)) FROM owner_msgs WHERE tokens > 0"`). A worker
call is stateless, its input is capped, its output is checked against the kinds' JSON Schema before anything is stored,
and tests swap the model for a function. A standing agent re-reads its whole context on every task, cannot be capped
per call, and fails silently when its session dies. Job 1 measures the real tokens per extraction call on the fixture
chat and prints it; the plan does not promise a number before that.

The service agent is a normal agent row, started by the server through the existing spawn path, with
`origin: "service"`. That property decides three things, for it and for the setup scan agent alike: its done report
closes the server's run instead of landing in the director's inbox (a failed run does reach the director), it gets no
line and no upgrades, and the map groups it under service work. The run row stores the agent id; the capture route
accepts a result only from that id or from an agent whose chat is attached to the work. No name is checked anywhere.

### 1.6 From a message to a line in the panel

1. **Trigger.** `src/net/works/tick.ts` (new) listens to `onPatch` in `src/net/store.ts` (an agent's status changed:
   a turn started or ended), and to the owner prompt route in `src/net/ownerChat.ts`. It reads that agent's new
   transcript lines from a
   stored offset with `FeedParser`. A 60 second tick catches what the events missed.
2. **Signals, no model.** `anchors.ts` runs every enabled source's anchor rules over the new owner, assistant and step
   items (a branch checkout is a step; the project folder is on the agent row). A known anchor attaches the chat to its
   work. A new one writes a `work_suggestions` row and sends `work-suggest`; nothing else happens until the owner taps
   Yes. This is what makes "within 10 seconds" hold: no model is on this path.
3. **Extraction, light model.** Only chats attached to a work are read. New owner and assistant items are batched per
   chat (at most 8 items or 8,000 characters, sent 5 seconds after the turn ends), redacted with `redactText`, and sent
   with a system prompt built at run time from the enabled sources' `kinds` (id, meaning, schema) plus the work's open
   items, so the model can mark a question answered or a decision replaced. The answer is JSON; each item must pass its
   kind's schema and name the feed item id it came from, and that id must be in the batch. Anything else is dropped
   and counted.
4. **Store and tell.** Items are appended; `work` goes out on the stream; the chip updates.

**Backfill.** One run, started by the owner from the Works page. Step 2 runs over every kept transcript first (free),
and shows the works it would create as suggestions in a list ("12 works found in past chats: Track all / Pick").
Extraction then runs only for the picked works, oldest first, inside the same daily cap, with messages read, tokens
spent and works done shown live. It can be stopped and resumed; offsets are per chat.

**Cost cap.** One ledger (`light_usage`), one cap per feature, checked before each call in
`src/net/lightModel.ts` (new). Default for Sidekick: 250,000 tokens a day, the same default the owner-goals reader has
(`DEFAULT_CAP` in
`src/net/ownerAsks.ts`). At the measured 1,370 tokens per call that is 182 calls a day (250,000 / 1,370). Over the cap,
messages stay queued and are read the next day. The footer shows today's tokens against the cap. The model comes from
the routing config's light model (R4), never from a literal in this code.

### 1.7 Refer anything

One chip system. `src/net/works/refs.ts` (new) holds a ref kind registry; the four kinds the chat has today (`msg`,
`sha`, `pr`, `branch`) become its first entries and keep their route, and five are added: `text`, `item`,
`design-node`, `crop`, `code-node`. An entry has an id pattern, a server `resolve`, and on the web a label, an icon and
what a click opens. `web/src/refLookup.ts` reads the web half; no `if (kind === ...)` chain grows.

- **Making one.** A selection, a right-click on a line, box or diagram node, or a dragged rectangle posts to
  `POST /v1/panel/refs` and gets back an id and a label. The chip lands above the text field in
  `web/src/next/chat/Composer.vue`.
- **Sending.** The prompt route in `src/net/ownerChat.ts` takes `refs: [id]` next to `text`. The server writes one
  marker per reference into the text, `:ref[<id> <label>]`, a new row in `docs/CHAT-TEXT-MARKERS.md` in the family of
  `:tag[..]`, and appends one structured block the agent reads: kind, work id, source ids, the quoted text, and for a
  picture the path of the crop file, the way a pasted picture already reaches an agent as a path. It also writes
  `ref_grants`.
- **In the chat.** The marker renders as a chip in the owner's bubble. The chip's label comes from the stored
  reference through the resolver; the label inside the marker is only the fallback when the reference cannot be
  resolved, so a renamed frame does not leave old names in old bubbles. A click opens the panel at that item, box or
  node.
  An agent may write the same marker back, so "I changed :ref[...]" is a chip too.
- **For the agent.** The block in the prompt is enough for most cases; `ref_get {id}` returns the same data fresh,
  with the current state of the thing (item replaced, design changed since, file moved).

### 1.8 Panel, chip, page (one shell surface)

- **Panel.** `InspectorTarget` in `web/src/next/shell/state.ts` gets `{kind: "work", id}`. `Inspector.vue` picks the
  component from a small map by kind instead of its `v-if` chain, and the map carries the width: 340 for agent and
  team; for work, the chat split pane's own width (`SPLIT.pane` in `web/src/next/shell/layout.ts`, 640, which the owner
  can drag), with a minimum of 560. No new width constant. `inspectorFits` and `inspectorBesideSplit` in
  `web/src/next/shell/layout.ts` and `web/src/next/split/split.ts` take the width as an argument. The panel pushes
  the chat, never covers it. Under 560 the Frame level stacks: picture on top, list below. When the window cannot
  keep the chat's minimum beside the panel (also at 390), the panel takes the chat's lane: the chat is hidden, the
  chip is lit, one click brings the chat back. The work kind has no floating variant.
- **Chip.** One `WorkChip.vue` (new) in `web/src/next/chat/ChatHeader.vue`, built from the shared chip component. Two
  works, two chips.
- **Suggestion row.** `web/src/next/chat/Feed.vue` places one row after the feed item a `work-suggest` event names.
- **Works page.** `works` joins `PAGES`, the Network group in `nav.ts` after Agents, and `registry.ts`. Opening a work
  sets the same inspector target, so the page and the chat show one and the same panel component. The list keeps its
  place; a click on another work swaps the panel's content in place, with no close, open or resize.
- **Notices.** Sidekick states (cap reached, read failed, source not reachable) change the panel's footer line only.
  Anything app-wide goes through the shell's one notice stack (R5). Sidekick mounts no toast or banner of its own.

### 1.9 Permissions and safety

- Panel routes use panel auth; writes are panel writes. Agent routes use the agent token.
- An agent can resolve a reference only when a `ref_grants` row names it (the owner sent it that reference) or its chat
  is attached to the reference's work. An agent can write a capture or a plan only for a work its chat is attached to,
  or as the agent a capture run names.
- Sources are read-only by construction: `SourceIO.read` accepts only tools listed in the provider entry, and that
  list holds read tools only. No Sidekick code path writes to an issue tracker, a design file or a copy service.
- All text is redacted (`redactText`) before it is stored or sent to a model. Pictures are stored under the data
  folder, served only by the works routes, and only when their bytes are a PNG, JPEG, GIF or WebP.
- The repo is public: fixtures use invented keys (`ABC-123`), invented hosts and a sample login screen.

### 1.10 What this needs from the running refactors

| Refactor | Sidekick needs | If it is late |
|---|---|---|
| R1 roles as properties, R2 one way to find a process | `origin: "service"` for the capture run (job 4 only) | Job 4 waits for R1 and R2; jobs 1 to 3 do not |
| R3 provider registry | `parse`, `card`, `logo`, `assetHosts`, read tools per provider | One import point in `src/net/sources/index.ts` (new) uses today's `itemOf`; swapped when R3 lands |
| R4 one source for lists | The light model name from the routing config | `src/net/lightModel.ts` (new) reads it from one function that R4 then fills |
| R5 one notice surface, one web app | The inspector map, the notice stack | Sidekick is built only in `web/src/next/`; nothing goes into the old app |
| R6 capabilities | The plugin says `source-read` when its host can call an MCP tool; the server asks only those | None; it is a new capability, detected, not a version check |

## 2. Showing a design: one frame, many pages, a flow

Boards, in the design canvas project next to the seven Sidekick boards (each holds two panels at the panel's real
size, with sample data):

| Board | Left panel | Right panel |
|---|---|---|
| `SidekickFlowPages.dc.html` | Frames level, Pages layout: six frames in two page groups, one suggested frame | Frame level: the strip, link tags on the picture, the "Goes to" list |
| `SidekickFlowMap.dc.html` | Frames level, Flow layout (job 3b) | "Add frames": which frames belong to the work, and why each is offered |
| `SidekickFlowOverlay.dc.html` | A wide picture with no design file, boxes marked from the picture, not compared yet (the state job 3 ships) | A frame whose design changed after the compare. Below both: the key of every box state and mark |

One idea carries all three: a contact sheet. Every frame of the work is one small print with its marks on it, a
two-digit number and a tally beside it. The same print is used in the grid, in the strip, in the flow and in the
frame picker, so a frame is recognised by its picture everywhere and never only by its name.

### 2.1 Two levels

- **Frames** (overview). One total line, then every frame of the work as a print. Each print shows the frame's
  picture with its boxes drawn at one pixel, in the same three styles as the large boxes. Beside it: the per cent and
  the counts. Under it: the number, the name, and one line when something needs the owner ("design changed", "no app
  screen yet"). A click opens the frame.
- The prints have one layout in job 3: **Pages**, a grid grouped by the design file's page or section, four columns
  at the panel's default width. Each group head has the page name, its frame count and its own "matching of all".
  The grid scrolls inside the panel; the total line stays.
- **Flow** is the second layout (job 3b, only when owner question 1 gives link data). Frames are nodes, the source's
  links between frames are arrows, laid out by the same layered layout as the Code tab. The Pages / Flow switch is
  drawn only when the source returned at least one link, decided by the data and not by which source it is. The
  choice is remembered per work. Pointing at a frame lights its links. A frame outside the work is a dashed
  placeholder with a name and no number.
- **Frame** (the inspection sheet from the Design board). A strip on top replaces the three named buttons: a
  "Frames" back button, every frame as a small print, the open one spelled out with name, per cent and meter, then
  "1 of 6" with previous and next. Previous and next follow page order, and flow order when there are links.
- With link data (job 3b), an element that leads to another frame carries a small tag with that frame's number, and
  the list ends with "Goes to": element, target frame, the target's per cent. A link to a frame outside the work
  says "not in this work". One toggle in the picture's toolbar hides the tags. With no links none of this renders.
- A work with one frame opens straight on the Frame level, with no strip.

Both layouts reuse the core renderers: the grid is `picture` at thumbnail size, the flow is `graph` with a picture
node type. The core has no design-only component.

### 2.2 Per cent, per frame and in total

- A frame's per cent is `match / (match + differ + missing + unchecked)`. The server sends the six counts (match,
  differ, missing, unchecked, extra, ignored); the page never recounts from boxes.
- The total is the sum of `match` over the sum of the same four counts across tracked frames: weighted by elements,
  never an average of per cents. On the board: 26 of 50 elements match across six frames, so 52 %, although the five
  compared frames alone would average higher. A frame that was never compared counts as unchecked and has its own
  hollow meter segment, so the total cannot look better than it is. The line under the total says how many frames
  were compared ("5 of 6 frames compared").
- **No compare, no per cent.** While `match + differ + missing` is 0 the per cent is null, not 0. The chip shows no
  number, the Design tab shows no count, a print shows a dash, the frame shows its element count instead ("12
  elements") with one line that says why and one button ("Capture the app screen"). Boxes are drawn neutral and the
  list groups them by kind (text, button, field, image, group) instead of by state. This is the whole Design tab of
  job 3, so it has its own panel on the Overlay board. 0 % is kept for a frame that was compared and has no match.
- The chip, the Status tab and the Design tab show the same number from the same field.

### 2.3 Which frames belong to a work

Membership is an Item of kind `design-frame`, append-only, with the message or owner action it came from. States:
tracked, suggested, removed.

- A link to one frame, in a chat attached to a work, tracks that frame by itself.
- A link to a page or a file with many frames makes one suggestion row: "14 frames on this page: Track all / Pick".
- Frames reached by links from a tracked frame are suggested, never added silently. A suggested frame shows in the
  grid as a dimmed, dashed print with a plus button and its reason ("linked from 05").
- The owner can remove a frame; it leaves the total and stays in the history.
- "Add frames" opens the picker in place of the overview: three groups, "In this work", "Linked from these frames"
  and "Same page in the design file". Every row has a tick box, the print, and the reason it is listed: the time of
  the message that linked it (a click goes to that message), "ticked by you", "from 05 Wrong code" or the page name.
  One button states the change ("Track 1 more frame").

### 2.4 What the overview call returns per frame

`id, sourceId, name, page {id, name, order}, order, size {w, h}, thumbUrl, imageUrl, version {id, at},
compared {at, versionId, appBuild} | null, stale, changedCount, counts, percent | null, membership {state, ref, by},
appScreen {id, name, shotUrl, pairedBy} | null, boxOrigin (tree | vision), links [{boxKey | rect, toFrameId, toInWork,
label}]`.
Work level: summed counts, percent or null, frames compared n of m, pages, hasLinks, lastCompareAt, and the compare
state (idle, running k of n, failed with a reason, capped).

### 2.5 Layout and states

- **Shape of the frame decides the layout.** A tall frame (a phone screen) keeps the picture on the left at 264 wide
  and the list on the right. A wide frame (a web page) puts the picture on top at the panel's full width and the
  count and the list under it. The same stacked layout is used when the panel is narrower than 560.
- **Only inner parts scroll.** The header, the tabs, the total line and the footer stay; the grid, the list and the
  picker scroll inside the panel. The page body never scrolls.
- **States of the Frames level**

| State | What the owner sees |
|---|---|
| First read | The group heads and grey prints at their real size, then pictures as they arrive. No layout jump |
| No frames yet | The Empty board's Design state: what will be tracked and how a frame joins |
| Compare running | The total line says "Comparing 3 of 6"; finished prints already show their result |
| Frame without app screen | A dash for the per cent, "no app screen yet" under the name; inside the frame, "Capture the app screen" |
| Design changed | An amber mark on the print and "design changed" under the name; the old result stays until the next compare |
| Source not reachable | Prints and results stay, with their time; the footer line says why they are not fresh |
| Compare failed, cap reached | The footer line only (1.8); nothing on screen is removed |

### 2.6 What the boards are built on, and what was not checked

- Compared before building: A, the contact sheet grid (built). B, the flow map as the only overview (kept as the
  second layout: it needs link data that most sources do not give). C, a table with one row per frame (rejected:
  frames with similar names can only be told apart by their picture).
- Looked at, from search summaries of the public help pages; the pages themselves were not opened, and Mobbin was
  not used: Figma prototype flows and flow starting points (a flow is a named start frame plus links); Zeplin Flows
  and Overflow (screens as nodes with connectors, grouped into boards); Appium Inspector and Maestro Studio (point at
  the screenshot, the element under the pointer lights up together with its row in the tree, and a notice when a
  screen cannot be inspected); Set-of-Mark and OmniParser (marks over a screenshot, and their weak point: repeated
  elements). Taken: the two-layout overview, hover that lights box and row together, the plain notice when boxes are
  a guess, and "uncertain" as a thing the owner settles once.
- The three boards were rendered in a local browser at 1920 by 1080 and each screenshot was looked at. A script
  checked: tags balanced, every class defined, no emoji, no sideways scroll, both panels at 620 by 820, no text cut
  off and nothing outside its panel. The canvas runtime itself was not loaded, so the boards were seen as plain pages,
  not on the canvas.
- Dark only, like the seven boards before them. All data is sample data. The flow is placed by hand; the app
  computes it.
- Not drawn: the 390 layout (the panel takes the chat's lane, 1.8), the first-read and compare-running states of
  the Frames level, and a work with thirty or more frames. Each is described above and is an acceptance check of job 3.

## 3. The selectable overlay

The owner's idea, as built: take the real design export (the frame's picture and its node tree), or a plain screenshot
when there is no design source, and lay selectable boxes over it. Each box can be referred to in the chat and compared
with the same region of the built app.

### 3.1 Where boxes come from

| Input | Boxes | Exactness |
|---|---|---|
| A design source with a node tree | `boxes()` walks the tree: one box per text, button, component instance and image, nested by parent, rectangles from the tree, scaled to the exported picture | Exact |
| A screenshot only (pasted, or a source with no tree) | One vision call marks regions. The model answers rectangles on a 0 to 1000 grid with a kind and a short name; code snaps each to the nearest strong edges in the picture and drops boxes that overlap by more than half | Approximate. The frame header says so, boxes are drawn as corner brackets, and each has a confidence |
| The owner | Draw, move, resize or delete a box ("Add as element", in the same menu as "Refer in chat") | Exact and pinned; code never changes it |

Method behind the vision path: models are weak at emitting coordinates and stronger at naming regions that are
already marked (Set-of-Mark prompting, arXiv 2310.11441; OmniParser, arXiv 2408.00203, which first detects interface
regions and then describes them). Version one uses the simple form above and lets the owner correct it. If its boxes
are too loose on real screenshots (the verifier of job 3 measures this on five real pictures), the upgrade is to
propose regions with
code first and have the model only name and keep them. That is a change inside one function.

### 3.2 How a box is stored

- A box row: picture, version id, a stable `key`, node id when there is one, parent, rectangle in picture pixels,
  kind, name, text, origin, confidence, ignored.
- The `key` is `<picture>:<node id>` for a tree box, so it is the same box in every version. A vision or owner box
  gets a new key, and keeps it across versions when a box in the next version overlaps it by more than half.
- A reference to a box is a Ref: `kind: "design-node"`, `target: {work, picture, node}`,
  `selector: {type: "rect", x, y, w, h, of: {w, h}}`, `version: {id, at}`, and a label such as
  `Login frame › Continue button`. A dragged rectangle is `kind: "crop"` with the same selector and no node.
- The crop picture of a reference is cut from the stored picture of its own version when the reference is made, and
  kept. An agent gets the path; the chip shows the same crop on hover.

### 3.3 Staying correct when the design changes

- **Version id.** The design connector gives no version and no change feed (checked against its tool list). So the
  version id is a hash of the normalised node tree: ids, types, names, rectangles and text, in tree order. A source
  that does give a version (a REST file version) stores it beside the hash for display. The hash decides.
- **When it is checked.** On "Compare again" and when a new message links the frame. The check is one source read, no
  model. Opening a frame draws the stored picture and reads no source; only a frame with no stored picture is read at
  open, until it has one (AGENT-996).
- **What a new version does.** A new picture row and new box rows are written; the old ones stay. Boxes are compared
  by key: changed (rectangle, text or name differs), gone, new. A hash tells when the change was noticed, not when
  it was made, so the frame's line says so: "The design changed. Noticed 14:02: 2 elements changed, 1 removed. Marks
  are from the read of 13:20." Changed boxes get a corner tick; the old compare result stays visible, marked
  old, until the new compare lands.
- **Old references.** A Ref resolves against its own version, always: the picture file and the box row are still
  there. The resolver also answers how the thing looks now (`current: {versionId, rect | null, changed}`), so a chip
  can say "from an older version" or "removed from the design" instead of pointing at the wrong pixels.
- **Owner pairings.** A match with `by: owner` survives every recompare while both keys exist.

### 3.4 Matching the app crop

The app side is a picture plus an element tree, from an app-screen source: the accessibility tree of a simulator
(labels and frames), or the DOM of a web page (an aria snapshot with boxes, or bounding boxes per element). Each
element becomes a box with origin `tree`, through the source's `elements()`. A capture also names its screen with a
stable id (a route, a screen name or a URL path), so a frame stays paired with its screen across builds; the first
pairing comes from the `frame` argument of `work_capture`, or from the owner.

Matching is code, in passes, and each pass only takes boxes the earlier ones left:

1. Copy key: a design text that equals the old or new text of a copy-key item of this work, and an app label that
   equals the new text.
2. Exact text. 3. Text after normalising case, spaces and the ellipsis.
4. Name and place: the component name is similar and the two rectangles overlap by more than half once the design
   frame is scaled to the app screen, in the same order under the same parent.
5. What is left on the design side is "not built". What is left on the app side is "extra" (drawn only when the app
   picture is under the boxes, and outside the per cent).

Each matched pair is then diffed, again by code: text, size and position beyond a tolerance, average colour of the
crop, and a pixel diff of the two crops at the same size. No difference above the thresholds is "match", else
"differs", and the diffs table (property, design value, app value) is the "why". No model writes the reason.

When the app side has no element tree (a bare screenshot), the vision path of 3.1 marks the app picture once, passes 4
and the pixel diff run on those boxes, and every result on that frame is marked approximate.

States on a box: match, differs, not built, plus unchecked (no app screen paired, or the region is unreadable), extra
and ignored (the owner said it is not part of this work: a status bar, the system keyboard). Flags, not states:
changed, gone, paired by the owner, approximate, uncertain, link hotspot.

The data names and the words on screen (3.5) are one list: `unchecked` is "Not checked", `ignored` is "Left out",
`gone` is "Removed", `approximate` is "Marked from a picture". `uncertain` is a vision box whose confidence is under
the threshold; "Box is right" sets its origin to owner, "Not an element" sets it ignored, both through
`PATCH .../boxes/{key}`.

### 3.5 How the overlay looks and behaves

The key of every style is on the Overlay board. A box has exactly one state, and any number of marks.

| State | Drawn as | In the per cent |
|---|---|---|
| Match | Solid green outline, light green fill | Yes |
| Differs | Solid amber outline with a "not equal" dot on its corner | Yes |
| Not built | Dashed grey outline, hatched | Yes |
| Not checked | Thin hollow outline, no fill | Yes |
| Extra | Dotted outline with a plus, only on the App picture | No |
| Left out | Hidden; faint when "show left out" is on | No |

| Mark | Drawn as | Means |
|---|---|---|
| Changed | Amber dot with a refresh sign, top left | The design changed after the compare; this result is old |
| Removed | Dotted outline with a diagonal line | The element left the design; it goes after the next compare |
| Paired by you | Pin, bottom right | The owner corrected this match; a new compare keeps it |
| Marked from a picture | Corner brackets instead of a closed outline | There is no node tree; the edges are a guess |
| Uncertain | A question mark on the corner | The marking is not sure this is one element; the owner settles it once |
| Leads to a frame | A tag with the target frame's number | A link in the design (job 3b) |

States differ by more than colour (solid, dot, dashed and hatched, hollow), so they hold in greyscale and for
colour-blind readers. Marks sit on corners and never change the outline's colour.

Behaviour:

- **Point.** The box under the pointer and its list row light together, in both directions. With nested boxes the
  smallest box under the pointer wins; holding the modifier key steps out to its parent.
- **Click.** The box opens in the list, never over the picture: the design crop, the app crop and the table of what
  differs (job 4). Before a compare the row shows the crop, the kind, the text and the size.
- **Right-click, or the menu key.** One menu at the pointer: "Refer in chat" (with its shortcut), "Copy link", and
  for a marked box "Box is right" and "Not an element". A matched box also has "Wrong match".
- **Drag on empty picture.** A rectangle; on release the same menu offers "Refer in chat" (a `crop` reference) and
  "Add as element".
- **A selected box that was marked from a picture** shows four handles. Dragging a handle resizes it, dragging the
  box moves it. An edited box becomes the owner's and is never changed by code again (3.1).
- **Keyboard.** Tab moves through the boxes in reading order, top to bottom and left to right inside a parent. Enter
  opens the box in the list. Each box has a name a screen reader says: name, kind, state ("Main button, button:
  built, differs").
- **A notice, not a silent change.** When boxes were marked from a picture, one line above the picture says so and
  counts the uncertain ones, with "Review 2" that steps through them. When the design changed, one block above the
  count says what was noticed and offers "Compare again"; nothing is redrawn before the owner asks or the compare runs.

## 4. Milestones

Five build jobs, and one small optional one (3b). Each ships alone (the `AGENTNET_WORKS=1` switch is gone: Sidekick has been
on by default since 3 Dec 2026) and each closes only after a verifier job, on another model than the
builder, passes the acceptance list
on the live page with a copy of real data. Builders run on Sonnet; design changes go back to the design owner. The
verifier gets the acceptance list, the address and the data copy, never the builder's proof.

Order: 1, then 2, then 3 and 5 side by side, then 4 (needs 3). Jobs 3 and 5 touch different folders and each adds one
file to the view and ref kind registries, so they do not edit the same file.

```
1 Works + Status ──▶ 2 Refer + Works page + backfill ──┬──▶ 3 Design overlay ──▶ 4 App compare
                                                       │        └──▶ 3b Flow + hotspots (only if question 1 is yes)
                                                       └──▶ 5 Code tab
```

Every job, before its report: `bun test`, typecheck, `bun run web:build`, `claude plugin validate plugin/claude` when
`plugin/` changed, `ui-check` at 390 and 1920 on every page it touched, screenshots in the dark and the light theme
(the boards are dark only; light follows from the same tokens and is checked here), and the generic check
(`grep -rniwE "jira|figma|lokalise|swift|ios" src/net/works web/src/next/works` prints nothing; whole words, so
"scenarios" does not count).

### Job 1: Works and the Status tab

Builds: the tables of 1.3 that Status needs, the source registry with the built-in sources, one issue-tracker
source and one copy-key source (its kind "old text to new text" for the extractor; `resolve` when its connector is
there), anchors, the suggestion row, `src/net/lightModel.ts` (new), extraction, the two stream events, the panel as an
inspector kind
with the `list` view, the chip, the footer with spend.

Acceptance:
1. A message with a new ticket key shows "Track ABC-123 as a work?" under that message within 10 seconds. No makes no
   work and no second row for that key in that chat. Yes makes exactly one work, opens the panel once, shows the chip.
2. A second message with the same key, in the same or another chat, adds to the same work with no row.
3. On the fixture chat (20 messages, 3 decisions, 2 questions, 1 answered), the Status tab lists exactly 3 decisions
   and 2 questions, one shown as answered. Run three times; the same result each time.
4. Every Status line has a source; `SELECT count(*) FROM work_items WHERE ref_json IS NULL` is 0; a click on a line
   scrolls the chat to that message and lights it.
5. Now and Next equal the agent's current and next plan step, with no model call (the usage ledger does not move).
6. The footer shows today's tokens and the cap. With the cap set to 1, a new message makes no model call and the
   footer says the cap is reached.
7. A toy source added only inside a test (one anchor, one kind) appears in the extractor's prompt and as a line in the
   panel, with no change to a core file.
8. At 1920 by 1080 the page body does not scroll with the panel open; only the panel's lists scroll; no cut-off text.
9. A work with nothing found yet shows the Status headings with "none yet" (the Empty board); the first read shows
   grey lines that are replaced in place, with no jump in the panel's size.
10. In a narrow chat header the chip keeps the key and the numbers and drops the words; two works show two chips.

Tests: `anchors.test.ts` (each anchor kind, mute, known key), `extract.test.ts` (recorded fixture, bad JSON dropped,
unknown message id dropped, cap), `works.routes.test.ts`, `generic.test.ts` (the grep, the toy source), web tests for
the inspector map and widths. Each new test fails before the code and passes after.

Verifier, on real data: a real chat of the owner's kind, with a real ticket key and a live agent. Checks 1, 2, 4, 5,
6 and 8 on the live page, plus: 20 random Status lines each open the right message; the measured tokens per extraction
call are in the report.

### Job 2: Refer anything, the Works page, backfill

Builds: the ref kind registry with `text` and `item`, the menu and shortcut, composer chips, `refs` on the prompt
route, the `:ref[..]` marker, `ref_get`, the Works page, backfill, and a second issue-tracker source as the proof that
a source is one file.

Acceptance:
1. Selecting a sentence in a Status line and choosing "Refer in chat" puts a chip above the text field; so does a
   right-click on a whole line. Several chips can be held; each can be removed.
2. After sending, the owner's bubble shows the chip; a click opens the panel at that line; the agent's received turn
   holds the structured block (kind, work, source message id, quote); `ref_get` returns the same.
3. An agent that was not sent the reference and is not in the work gets a refusal from `ref_get`.
4. The Works page lists active, paused and done works with last activity and open questions; search finds a work by
   name, key and branch; opening one shows the same panel; a line of an old work opens its chat at that message, also
   when the agent is closed.
5. Backfill on a copy of real transcripts: the suggestion list appears with no model call; extraction for picked
   works stays under the cap, shows messages read and tokens spent, and can be stopped and resumed without reading a
   message twice.
6. The existing chips (commit, pull request, branch, message, step, job) look and behave as before: the chip tests
   that exist today pass unchanged.
7. With no works the Works page says how a work starts and offers the backfill; a running backfill shows messages
   read, tokens spent and works found (the Empty board).

Tests: `refs.test.ts` (make, resolve, grant, refusal), marker parsing, composer chip rules, backfill offsets.

Verifier: sends a text reference and an item reference to a live agent and reads what the agent received from its
transcript; opens three old works from the Works page; runs the backfill on the data copy and reports its spend.

### Job 3: The design overlay

Builds: the `picture` view, pictures and boxes with versions, one design source (`pictures`, `boxes`, `resolve`),
source reads through the plugin, the Frames level as the Pages grid, the Frame level with its strip, membership as
items, the kinds `design-node` and `crop`, vision marking for a pasted screenshot, the owner's
box edits. No app compare yet: every box is "unchecked", no per cent is shown anywhere, and the list groups by kind
(text, button, field, image) instead of by state. The Flow layout and link hotspots are not in this job: without link
data they cannot be shown on real data. `links` and `hasLinks` stay in the data shape; they become job 3b, which exists
only if owner question 1 is answered yes.

Acceptance:
1. A link to one real design frame in a work's chat adds the frame; its picture shows with a box over every text
   layer of the node tree (count of text boxes equals count of text nodes in the tree).
2. A link to a page with several frames shows "n frames on this page: Track all / Pick"; nothing is tracked before
   the owner answers.
3. Each box is selectable; hover lights the box and its list row together; "Refer in chat" on a box, and on a dragged
   rectangle, puts a chip in the composer; the agent receives the node id, the rectangle, the version id and a crop
   file that shows that element.
4. Change the design (move one element, change one text), open the frame again: the line "Design changed" shows with
   the right count, the two boxes have the tick, and the chip sent in check 3 still shows its old crop and says it is
   from an older version.
5. A pasted screenshot with no design source gets boxes from the vision call, drawn as approximate; the owner can
   move, delete and add a box, and an edited box survives "Mark again".
6. With no live session that has the design connector, the frame keeps its last picture and boxes and the footer says
   the source is not reachable.
7. A work with one frame opens on the Frame level; a work with six frames opens on the Pages grid; there is no Flow
   switch and no hotspot.
8. A frame with no compare shows no per cent on the chip, the tab or the frame (the field is null, not 0).
9. With 30 frames the Pages grid scrolls inside the panel and the page body does not; the grid loads thumbnails of
   168 wide, never a full picture (checked in the network log).
10. Layout at 390 and 1920 as in job 1; at 390 the panel takes the chat's lane and one click brings the chat back.
11. Keyboard: Tab moves through the boxes in reading order, Enter opens the box in the list, and each box has a
    spoken name with its kind and state. With nested boxes the smallest box under the pointer is the one selected.
12. A tall frame keeps the picture on the left and the list on the right; a wide frame, and any frame in a panel
    under 560 wide, stacks the picture over the list. On first read the prints are grey at their real size and the
    pictures arrive with no layout jump (five screenshots 50 ms apart show the same boxes for every print).
13. A box marked from a picture with low confidence shows as uncertain; "Review" steps through them; "Box is right"
    and "Not an element" each settle one, and the choice survives "Mark again".

Tests: tree to boxes on a recorded tree, version hash (same tree, same hash; one moved node, one changed box), key
stability, crop bytes, membership rules, the vision answer parser and the edge snap on a fixture picture.

Verifier: one real frame of the owner's current work and one real page with several frames; checks 1 to 4 and 6 on
the live page; five pasted real screenshots for check 5, with how many boxes had to be corrected. It also looks at
the not-compared frame on a real picture (check 8), since that panel is everything job 3 shows: no per cent, neutral
boxes, the list grouped by kind, and it reads as "not compared yet", not as a failure.

### Job 4: App compare

Needs job 3, and R1 and R2 for the capture run. Builds: `work_capture`, two app-screen sources (a simulator's
accessibility tree, a web page's DOM), matching and diff of 3.4, the three compare states and the counts, the design
and app switch under the same boxes, "Wrong match", the capture run as a service agent, the per cent on the chip.

Acceptance:
1. For one real frame and its built screen, after the agent's `work_capture`: every design text layer has a state;
   the per cent equals match boxes over the four counts; the chip, the Status tab and the frame show the same number.
2. A click on a box opens it in the list with the design crop, the app crop and the diffs table; a text that differs
   shows both strings.
3. "Wrong match" lets the owner pick the right app element; after "Compare again" that pairing is unchanged and shows
   "paired by you".
4. A frame that was never captured counts as unchecked in the total; the total equals the summed counts, not the
   average of per cents (a fixture with a 2-box frame at 100 and a 20-box frame at 0 shows 9, not 50).
5. With the work's agent closed, "Capture" starts a capture run that shows as a service agent job, delivers the
   picture, and is finished afterwards; nothing lands in the director's inbox when it succeeds.
6. A web page with no design tree on the app side and a simulator screen both pass check 1 with their own source, and
   the core files are the same for both.
7. While a compare runs the total line says "Comparing k of n" and finished frames already show their result; a
   failed compare changes only the footer line and removes nothing from the screen.

Tests: each matching pass, the diff thresholds, counts and per cent, owner pairing kept, capture route permissions.

Verifier: the owner's real scenario: a ticket with a design frame and the built screen in the simulator. It makes one
visible change in the app (a wrong label) and checks that exactly that box turns to "differs" with the right strings.

### Job 5: The Code tab

Side by side with job 3. Builds: the `graph` and `sequence` views with a layered layout library (elkjs), the plan
graph format and `work_plan`, plan approval, the actual graph from source (a TypeScript source through the compiler
API first, because it runs in-process and proves the core; then a Swift source through the language server), the diff
of plan against actual, the kind `code-node`.

Acceptance:
1. For a real branch, the actual graph lists every type the diff changes (0 missing), plus one level of untouched
   neighbours in grey.
2. A type in the approved plan that the code lacks is dashed red; a type in the code that the plan lacks is solid red;
   each difference has one number that is the same in the list, on the diagram and in the detail.
3. After a new commit the graph is rebuilt from the code; the agent's text is not an input (a test feeds a wrong
   agent claim and the graph does not change).
4. A click on a box shows its files, the diff summary and the decisions linked to it; "Refer in chat" on a box sends
   a `code-node` reference with the file and line.
5. The flow view shows one user action as a numbered sequence through the same types.
6. The same core passes on the TypeScript fixture and the Swift fixture.

Tests: graph build on two small fixture projects, plan against actual diff, layout input (no hand-placed
coordinates), `code-node` references.

Verifier: one real branch of the owner's current work; counts the changed types in `git diff --stat` by hand against
the diagram.

### After the five jobs

One verifier pass over the product brief's ten acceptance criteria on both setups (an app ticket with issue tracker,
design, copy keys, simulator and Swift; a web feature with a second issue tracker, no design, a web page and
TypeScript), then the release run on the owner's real setup before any release note is written.

## 5. Risks, and questions for the owner

### Risks

| Risk | What we do about it |
|---|---|
| Extraction is wrong or changes between runs | Schema-checked output, a source required for every line, the fixture run three times in job 1, and the owner can fix a line (a correction is a new item) |
| Source reads depend on a live session that has the connector | The panel keeps the last result with its time and says why it is not fresh. Question 1 below removes the dependence for the design source |
| The design connector gives no version, no change feed and no links between frames | Version by tree hash (3.3). Flow view only when a source returns links. Question 1 |
| Vision boxes are loose | Marked approximate, owner can correct, measured in job 3 on real pictures, one function to upgrade (3.1) |
| Capturing the right app screen needs an agent to drive the app | The working agent does it as part of its build check; a capture run is the fallback, and its failure shows as a normal failed job |
| The simulator's accessibility tree needs a command-line tool that is not part of the system tools | Job 4 starts with a one-hour check of the tool on the owner's machine; if it is not usable, the fallback is the vision path on the app picture, marked approximate |
| Refactors R1 to R6 land in the same files | Section 1.10: each need has one import point and a named fallback; jobs 1 to 3 do not wait |
| The panel is wider than the inspector the layout rules were written for | Width becomes an argument of the two layout functions, with tests at 1100, 1440 and 1920 before any panel markup |

### Questions for the owner

Each is a real fork. Our proposal is first.

1. **A read-only token for the design source?** With only the connector, Sidekick gets pictures and boxes but no
   prototype links (so no Flow view) and no version history, and it needs a live agent session to read at all. A
   read-only token in the server's secret store gives links, real versions and reads without a session. Proposal:
   start without it (jobs 3 and 4 work). If yes, job 3b adds the token reader, the Flow layout and the link hotspots.
   It is a credential,
   so it is the owner's call.
2. **Which code first in the Code tab?** The product brief says Swift first. We propose TypeScript first inside the
   same job, because it proves the plan and diff logic with no outside tool, and Swift directly after. If the owner
   wants to see Swift before anything else, job 5 takes that order and carries more risk at its start.
3. **Backfill scope.** All kept chats, or only the last 30 days? Finding works in old chats is free; extraction costs
   tokens against the daily cap, so a full backfill can take several days. Proposal: find works everywhere, extract
   only for the works the owner picks.
4. **May a work be closed by itself?** The brief says a work is done when its ticket closes or its pull request
   merges. Proposal: Sidekick suggests "Mark done?" on that signal and the owner taps, the same never-silent rule as
   starting a work, because a ticket can close while follow-up work is still open.
5. **Daily cap.** Proposal: 250,000 tokens a day for Sidekick, separate from the owner-goals reader's cap. A lower cap
   means the panel lags on busy days; a higher one costs more of the subscription window.
