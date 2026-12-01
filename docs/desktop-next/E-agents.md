# E: Agents page and inspectors

Goal: the Agents page shows the team map and the cards like the Mac app, and the agent and team inspectors have every
Mac tab (agent: Now, Trail, Messages, Usage, MCP; team: People, Tasks, Channel), with the actions that go with them.

Mac source: `agentnet-mac/Sources/Screens/Agents/` (AgentsScreen.swift: head :142-182, map click :271-276 and
:490-501, cards + docked root chat :196-218 and :323-362, director :443-465; FiberMapView.swift: card w300 r16, selected
ring 2 sel outset 3 :780-789, team tile w324, zoom .4-2, fit .25 s, ⌘ scroll zoom, double-click fits, popover w260-360,
recent stack :1005-1061; AgentTiles.swift; AgentCardView.swift), `Screens/Inspectors/AgentInspector.swift` (:24, :85-345,
foot :228-250), `McpTab.swift`, `TeamInspector.swift` (:7, :47-122, :200-220), `UI/LayerMotion.swift` (fiber pulse,
card light). Rows: `docs/desktop-parity.md` section 1 "Agents".
Shots: `agentnet-mac/docs/shots/canvas-build/pages/map-1440-dark.png`, `cards-1440-dark.png`, `chat-details-1440-dark.png`,
`mapfix/real-app-before-above-after.png`, `mcp/mcp-320-window.png`, `C/dev/agents-team-inspector-1000x640.png`.

## Reuse first

The web map `web/src/components/AgentnetFiberMap.vue` (props `selected`, `cover`; emits `select`, `details`) and the
layout modules `web/src/crewTree.ts`, `trailMotion.ts`, `trailView.ts` already draw the fiber map. Start by mounting the
old map inside the new page (it reads the old tokens, which stay loaded) and compare with the Mac shots. Build a new
map view in `web/src/next/agents/` only for what differs; reuse the layout modules either way. The same holds for
`AgentnetPanel.vue` (Now, Trail, Usage) and `AgentnetTeamPanel.vue` (People, Channel): take their data code, draw the new
inspector with the `ui/` parts.

## Files (owned by E)

| File | What |
|---|---|
| `web/src/next/pages/AgentsPage.vue` | head: live pill, Caps Map / Cards (remembered), New team, Close all windows, zoom − Fit + (map only); compact "…" menu under 1100. Body: map or cards. Cards: grid gap 16, root chat docked at the right w452 r20 when the window is >= 1000 (C's `Chat.vue`, `place="pane"`); the agents table of part A moves under Cards as "List" or goes, E decides and says why |
| `web/src/next/agents/Map.vue` (+ pure `map.ts`) | as above; single click selects and opens the popover (w260-360: Open chat beside, Open in window, Details, Close); double-click opens a chat window (`openChatWindow`); right-click the row menu (`ui/Menu`) |
| `web/src/next/agents/Cards.vue` | agent tiles (AgentTiles.swift), context bar h3 |
| `web/src/next/agents/TeamForm.vue` | New team sheet (reuse `AgentnetTeamForm.vue` logic) |
| `web/src/next/inspectors/Inspector.vue` | switch agent / team; w340 r20 glass (Shell.vue gives the frame) |
| `inspectors/AgentInspector.vue` | segmented tabs (`ui/Seg` fill): Now, Trail, Messages, Usage, MCP; foot: Open window, "…" (Close terminal window, Despawn), Stop (danger) |
| `inspectors/AgentMessages.vue` | `net.messages` to or from the agent, newest last, 13 text |
| `inspectors/AgentMcp.vue` | `GET v1/panel/agents/{name}/mcp` (McpTab.swift, shot `mcp/mcp-320-window.png`) |
| `inspectors/TeamInspector.vue` | People (lead first; change lead via `teams/{id}/members`), Tasks (add, claim, start, done: `POST v1/panel/teams/{id}/tasks`, `.../tasks/{tid}/{op}`), Channel (`teams/{id}/messages`), Archive (`teams/{id}/archive`, confirm) |
| `web/src/next/NextApp.vue` (E block only) | ⌘. stops the agent in the inspector or the last chat (App.swift:166-185), with a confirm popover |

## Data

`net.agents`, `net.messages`, `teams`, `useTeams`, `windowCall` (`web/src/net.ts`); routes above, all in
`src/net/mount.ts`. Stop / despawn / open / close: `v1/panel/agents/{name}/{stop|despawn|open|close}` as the old
`AgentnetPanel.vue` calls them.

## Acceptance

1. `bun test web/src/next/agents web/src/next/inspectors` passes (pure map/cards logic, task state moves, messages filter).
2. Test server with a real-data copy, 1440 x 900 dark: Map shot beside `canvas-build/pages/map-1440-dark.png`; card
   width 300 and radius 16 measured; selected card ring 2 px in `--an-sel`.
3. Cards shot beside `cards-1440-dark.png`; at 1000 x 640 the docked root chat is not shown (< 1000 content) and the
   grid still fits without body scroll.
4. Agent inspector, each tab: shot beside `chat-details-1440-dark.png`; MCP tab lists the servers the route returns
   (`curl` the same route and compare counts).
5. Team inspector: add a task, claim, start, done on the test server; each step shows at once and `curl
   v1/panel/teams/{id}` agrees. Archive asks first.
6. Double-click a map card: one chat window for that agent (`context.pages()` count).
7. Zoom −/+/Fit and ⌘ scroll: zoom stays within .4-2; Fit animates .25 s; Reduce Motion: no animation.
8. Light and dark for 2, 3, 4. No body scroll at 1000 x 640, 1440 x 900, 1920 x 1080.
