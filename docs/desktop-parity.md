# Desktop and web parity with the Mac app

> **Handover (2026-11-29).**
> 1. Done: Electron shell in `desktop/` (commit 314b3d7), how to run and build in `docs/desktop.md`, this comparison. No new screen is built.
> 2. Next: A (tokens, shared parts, new entry in `web/src/next/`) and the specs for B to H. Then B to H, three builders at a time.
> 3. Decisions are in section 6. Desktop only, floor 1000x640, one local server first.
> 4. D builder owns split and chat windows. `setWindowOpenHandler` in `desktop/src/main.js` allows same-origin windows with a default title bar. Add 660x800, minimum 520x420, hidden title bar and memory per agent there.
> 5. G builder: the shell refuses notification permission (`desktop/src/main.js`), and the preload exposes nothing yet.
> 6. H: remove the old-page styles in `desktop/src/preload.js` with the old pages. Keep those the old screens still need.
> 7. Test only on a server with its own `HOME`, `AGENTNET_HOME`, port and `TMUX_TMPDIR` (`docs/desktop.md`). Never use or stop the live one.
> 8. Tests: `bun test desktop/` for the shell, then `bun test` and `bunx tsc --noEmit` at the root.
> 9. Line numbers below are from Mac app commit 2098754. Take fresh Mac page shots before pixel matching.

The Mac app is the design source for new screens. One renderer in `web/` serves both the browser and the Electron
window. This page lists what the Mac app has, what the web app has today, and what is missing. No new screen is built yet.

Read from the Mac app at version 1.3.42 (commit 2098754). Line numbers drift as the Mac app changes. Most rows come
from file reading. The split sizes, chat window sizes, colors, spacing, corner radii, shot paths, quit question and the
web's missing notifications, tabs and shelf were checked a second time.

Path prefixes: **N** = `agentnet-mac/Sources/`, **S** = `agentnet-mac/docs/shots/`, **W** = `web/src/` (this
repository), **E** = `desktop/src/` (this repository). "shell" = the Electron shell as it is today.

## 1. Parity

### Window and shell
| Feature | Native (N) | Web (W / E) | Gap | Looks like (N) | Shot (S) |
|---|---|---|---|---|---|
| Main window, no title bar | App/App.swift:27-78 | partial: E/main.js:53-70, preload.js:8-21 | Min size 900x660 vs native 1000x640. Traffic lights 20,20, native places own (App.swift:52-73) | 1440x900, glass sidebar floats on bg, no toolbar | canvas-build/shell/sidebar-1440-dark.png (old: account rail) |
| Window restore | App.swift:49,123-131; Shell/AccountScreen.swift:185-186; Shell/ChatWindowSets.swift:13-74 | partial: E/window-state.js:14-28; W/ui/chatDock.ts:57-69 | Main window only. No per-chat windows, no per-account set | - | none |
| Stay alive, Dock reopen | App.swift:123-131 | yes: E/main.js:72-77,126-138 | - | - | none |
| Sidebar: groups, counts, Find, foot | Shell/Sidebar.swift:10-65,69-142,191-225 | yes: components/Sidebar.vue:55-78,121 | No account header, no "Read only / Pair" foot | w296, r20 glass; pad top 50, sides 10 (:103-107); Find h36 r10 ink 7% (:132-136); row h36 r9, 14 semibold (:162-164); group head 12 semibold, top 12 (:88-89); badge 11 bold mono min 18 (:181-183); dot 7 + version | canvas-build/shell/sidebar-1440-dark.png (old) |
| Sidebar fold + icon rail | Shell/Views.swift:66-124; Sidebar.swift:235-343; auto at width <=1100 (Views.swift:26) | partial: App.vue:78-91,109-113; Sidebar.vue:80-108,151 | Auto fold <1280; motion differs | rail 64/76, circles 34 (32 at 1000), hover title capsule, usage ring (:495-504). Slide .45 s bezier(.2,.8,.2,1), icons 35 ms apart (:245-257); capsule grow (.34,1.35,.5,1) .55 s (:260); Reduce Motion .2 s fade | canvas-build/shell/collapsed-1440-dark.png (page body old); mapfix/real-app-before-above-after.png |
| Account picker (+ other-account ask badge, drag reorder, right-click) | Shell/AccountPicker.swift:52-98,115-219,258-297 | no: Sidebar.vue:26-41,110-115 (one host) | Whole picker | header h48; popover w340 (:152); rows h46; Add row h40; folded open scale .96 + opacity, snappy .2 (:288-292); name cross-fade .18 | account-picker-r1/dark-expanded-picker.png |
| Multiple servers: add, test, edit, rename, remove | Shell/Model.swift:15-64,467-524; Views.swift:249-419,569-582 | no. shell: one origin from config, E/server.js:27-30 | All of it | two choice cards min h150, max w600, app icon 44 (Views.swift:256-295); sheets w560 / 520 | none |
| Pairing / sign-in (client side) | Model.swift:243-280; Views.swift:198-221 | partial: 401 goes to /login (net.ts:176); shell auto sign-in with local panel token, E/main.js:27-37 | No device pairing to remote server, no token paste | centred, symbol 34, code 40 bold mono, text max 460, Copy Code, spinner | mac-pairing-2026-11-24/1b-app-code-screen.png (old shell) |
| Connection states (connecting, starting, unreachable, stopped, not installed, failed) | Views.swift:145-195,225-246; reconnect Model.swift:229-240 | partial: ui/OfflineBar.vue:17-21; shell E/offline.html, main.js:23,39-50 | No per-state actions (Edit, Service Settings, Pair Again) | centred column spacing 14, symbol 34, text max 520, large buttons | none |
| Read-only mode without token | Model.swift:93-116; Sidebar.swift:208 | no: ui/api.ts:3-18 | - | lock label in foot | dark-expanded picker shot shows "Read only" foot |
| Onboarding: missing tools | Shell/Onboarding.swift:8-57 | no; shell only "agentnet is not installed", E/server.js:102 | Tool list, Copy, Check Again, Use a Server | icon 52, rows name 170 + command + Copy, max w720, gap 18 | none |
| Service card: state, Start/Stop/Restart, 2 toggles, logs, launchd | Shell/ServiceCard.swift:9-143; AppService.swift; AppServiceLaunchd.swift | partial: pages/Settings.vue:95-104 read only; shell starts if none, stops own on quit, E/server.js:95-141, main.js:139-144 | No controls, pill, logs, toggles, unmanaged/old-service rows | card rows h36, gap 10, 12-13 pt, state pill | canvas-build/pages/settings-mac-1440-dark.png (old, 1.2.4) |
| Quit confirm "N agents are working" | App.swift:82-121 | no: E/main.js:139-144 | Shell stops own server without asking | system alert | none |
| Director setup flow (incl. import) | Screens/Director/DirectorSetupFlow.swift; Agents/AgentsScreen.swift:368-389,443-465 | yes: components/AgentnetDirectorSetup.vue:33-42,244-390 | - | sheet min 620x480-520, step dots with separators (:68-76), Return/Esc | C/dev/director-setup-1440x900.png (old harness) |
| Claude sign-in button (opens Terminal) | Director/ClaudeSignIn.swift:31; ClaudeSignInButton.swift | no: only text AgentnetDirectorSetup.vue:85; token paste Settings.vue:125-128 | Button + signed-out state | primary small button on director card / settings | none |

### System integration
| Feature | Native (N) | Web (W / E) | Gap | Looks like | Shot |
|---|---|---|---|---|---|
| App menus (list in section 2) | App.swift:211-310 | partial: shell standard roles + View, E/main.js:107-123 | No Settings, Check for Updates, Add Account, Go, Agent, Account, Show Sidebar, Inspector, Quick Open; no dynamic titles | system | none |
| Notifications "<agent> asks you", answer buttons | Model.swift:586-631; App.swift:135-162 | no (no Notification API). shell **denies** permission, E/main.js:130-133 | All | account subtitle, sound, thread per server, action per option, bad = destructive | none |
| Asks poll across accounts (15 s) | Model.swift:366-393,540-569 | no | - | - | - |
| Dock badge | Model.swift:633-637 | no | - | count | none |
| App updates (Sparkle, auto check/install, Check Now) | App/Updates.swift:9-96; Shell/ThisMacSettings.swift:132-161 | partial: **server** update only, ui/useUpdate.ts, components/UpdatePill.vue, UpdateSheet.vue | Shell has no updater; build is unsigned dir (desktop/package.json) | version 22 bold + toggles | settings-mac (old) |
| App log file | Model.swift:640-651 | no | - | - | - |
| External links to browser | MarkdownView.swift:31; ChipLayer.swift:324-366 | yes: E/main.js:79-105, links.js | - | - | - |
| Right-click menus | Views.swift:569-582; AccountPicker.swift:132; FiberMapView.swift:693-697; every page table | no web handlers. shell: edit + Open Link only, E/main.js:97-104 | All app menus | system | none |
| Drag and drop | composer images ComposerView.swift:81-87,283-302; account reorder AccountPicker.swift:125-130 | partial: images only, AgentnetChat.vue:601 | Reorder | dashed sel 2 pt [6,4] on composer (:84) | none |
| Menu bar extra, URL scheme / deep links, voice, QuickLook framework, dock menu, login item, global hotkey | **absent in native** | web has hash links only: router.ts:9-19, pages/Agents.vue:64-76 | Nothing to port | - | - |

### Settings
| Feature | Native (N) | Web (W) | Gap | Looks like | Shot |
|---|---|---|---|---|---|
| Settings page, agentnet scope: updates, theme, service, director, Claude token, reset | Screens/Admin/SettingsScreen.swift:35-160,160-366 | yes: pages/Settings.vue:62-154 | Notes sheet differs slightly | head + segmented scope; two grouped Forms on glass r14, gap 16, each scrolls (:70-85); notes sheet 560x480 | canvas-build/pages/settings-1440-dark.png (old: three card columns) |
| This Mac scope: accounts, sign-in, app updates, service, asks note | Shell/ThisMacSettings.swift:16-181; ⌘, App.swift:187-209; offline window Views.swift:443-564 | no | Whole tab | two grouped Forms; account tile 28 r8 + ⌃⌘n chip (:35-82). Offline window min 760x460, list 190-340 | settings-mac (old) |
| Theme System/Light/Dark | SettingsScreen.swift appearance section | yes: theme.ts:1-7; Settings.vue:83-92 | - | segmented | settings |

### Chat
| Feature | Native (N/Chat) | Web (W/components) | Gap | Looks like (N/Chat) | Shot |
|---|---|---|---|---|---|
| Chat inside main window with tabs (3 kept alive) | ../Shell/MainChats.swift:9-67; Header/ChatNav.swift:3-42; ChatTabsHeader.swift:45-176 | no: one chat, pages/Agents.vue:83-122 | Tabs, "+", per-tab detach/close, ask count, context bar | header h60; glass capsules h36 gap 8; tab h28, dot 7, context bar 28x3; tab add (.34,1.4,.5,1) .6 s (:95); select spring .35/.82 | none (header style: canvas-build/chat/chat-1440-dark.png, old rail) |
| Chat beside page (split) | Header/ChatSplit.swift:7-41,137-297; ../Shell/AccountScreen.swift:19-92 | partial: right panel, resize, AgentChatView.vue:203-234 | Divider split on map; defaults differ (web 520, min 380) | pane 640, 440-1200; page min 360; 1 pt divider, double-click reset; pane lead 20; pane and details panel slide in and out, .45 s bezier(.2,.8,.2,1), instant with Reduce Motion | split-polish/divider-sheet.png |
| Window per chat (detach) | ../Shell/AccountScreen.swift:137-253 | no: float only, AgentChatView.vue:169-201. shell allows same-origin new windows (E/main.js:92-95) | Window per agent, restore, cascade | 660x800, min 520x420, header capsules h32 (Header/ChatHeader.swift:21-64) | canvas-build/chat/window-dark.png |
| Float / dock chat | none (replaced by windows) | yes, web only | Dropped (section 6) | - | - |
| Filter All / Messages / Terminal | Header/ViewSwitcher.swift:5-23 | yes: AgentnetChat.vue:49-51 | - | glass capsule segments (:40-58) | chat-details-1440-dark (canvas-build/pages) |
| Feed: lane, time gutter, owner bubble, fold, history paging | Feed/FeedListView.swift:127-157; FeedRowView.swift:40-210 | yes: AgentnetChat.vue:236-264 | - | lane 780, row gap 18, gutter 46, line 23, text 15; owner bubble max 680, r14 with 4 corner; fold 12 lines + 44 fade, open (.2,.8,.2,1) .28; top/bottom edge fades (ChatScreen.swift:162-166) | design-v2/02-chat-sheet.png |
| Latest / N new pill, ⌘down | Feed/FeedListView.swift:258-301 | partial: AgentnetChat.vue:281 | No ⌘down | glass pill h24, pad 10, fade .15 | canvas-build/chat/chat-1440-dark.png |
| Tool runs and tool rows, diff, output | Feed/WorkRunView.swift; ToolRow.swift | partial: ChatWork.vue:130; chat/StepDetail.vue | No copy of tool in/out found (ToolRow.swift:154-155) | folded capsule h36, open head 38 glass, spring; row min 36 r12, 12.5; output max 220/200 | design-v2/03-tool-calls-sheet.png |
| App logos / connectors on tool calls | Feed/Connectors.swift; Logos/*.svg | no brand logos found: chat/ToolTile.vue kinds only | Logos | 18-26 pt marks | docs/design/LOGOS-tool-calls.md (doc) |
| Working line | Feed/WorkingLine.swift:29-52; NetMark.swift:42,73 | yes: AgentnetChat.vue:602,780 | Mark differs | animated net mark, 3.2 s loop; web 1.6 s arc | 02-chat-sheet |
| Rich blocks incl. sandbox HTML | Blocks/*.swift; BlockSurface.swift:55,75 | yes: ChatBlock.vue, ChatSandbox.vue | - | pad 14, r14; draft dashed 1.5 [5,4] | canvas-build/chat/blocks-dark.png |
| Ref chips + hover cards | Blocks/ChipLayer.swift; Support/ChipHover.swift:8-14 | yes: chat/useRefChips.ts, chat/RefCard.vue | - | rest 400 ms; lift .14 (.3,1.4,.5,1); card in .18 out .12; press .97 | none |
| Shelf pins over composer: ask answers, progress, running | Shelf/ShelfView.swift:24-170; AskPin/ProgressPin/RunningPin.swift; Composer/ComposerView.swift:65-67 | **no**: no checks in AgentnetChat.vue / AgentChatView.vue (asks via CheckSheet.vue, pages/Asks.vue; plan trail only :125-145) | Whole shelf | stacked sheets top r18, inset 5 per depth, tuck 20 under composer, pad 14/6, ask tint pend 16%, darken 14% per depth; spring .45 bounce .25; fill spring .6/.15 | design-v2/04-shelf-sheet.png |
| Composer box | Composer/ComposerView.swift:95-117,344-400 | yes: AgentnetChat.vue:600-624 | - | r22, pad 10/16/10/10, card + white 6% top gradient, 0.75 border ink 12%, shadow black 30% r14 y6; text max 200; buttons 30; stop red circle | 02-chat-sheet |
| Send as You/Message, Queue/Interrupt, Send now | ComposerView.swift:113-161,222-245; ComposerSettings.swift:8-76 | partial: AgentnetChat.vue:603-606,621,626-650 | No ⌘Return send-now binding (:514) | popover w360, rows min 28 | parity-composer/G03-settings-popover.jpg |
| Retry / discard failed send | ChatScreen.swift:122-138 | yes: AgentnetChat.vue:466-474,567 | - | red line under bubble | none |
| Drafts, scroll kept per chat; ↑/↓ history; byte counter | ChatKeeps.swift; ComposerModel.swift:28-31; ComposerView.swift:248-272,354-364 | yes: AgentnetChat.vue:2,511-525,617 | Scroll per tab n/a (no tabs) | mono counter | - |
| Images: paste, drop, picker | ComposerModel.swift:52,91-103; ComposerView.swift:72-87,187-218,305-314 | yes: AgentnetChat.vue:406,601,607-618 | No TIFF paste (accept png/jpeg/gif/webp) | thumbs 64, remove circle 20 | none |
| Closed-agent cover | ChatScreen.swift:199-205,280-313 | yes: AgentChatView.vue:26-39,282-294 | - | card w400 r26 glass, fade .2; Esc | updates/closed-dark.png (old style) |
| Offline banner | ChatScreen.swift:192-198 | yes: AgentnetChat.vue:370-372,547 | - | lane width | none |
| Focus view (file/image/diff quick look) | Support/FocusView.swift:9,96-190 | yes: chat/FocusView.vue, FileCard.vue:40 | Check feature depth | grows from source, head 44 foot 30; open (.23,1,.32,1) .26, close (.4,0,1,1) .18; code 12.5 mono, line 20 | none |
| Copy code | Markdown/MarkdownView.swift:326-327 | yes: AgentnetChatBody.vue:91-98 | - | head row + Copy | blocks-dark |

### Agents
| Feature | Native (N/Screens/Agents) | Web (W) | Gap | Looks like | Shot |
|---|---|---|---|---|---|
| Header: live pill, Map/Cards, New team, Close all, zoom -/Fit/+ | AgentsScreen.swift:142-182 | partial: pages/Agents.vue:206-223 | No header zoom; web adds 2D/3D, "N waiting" | glass capsules h36; compact "..." menu | canvas-build/pages/map-1440-dark.png (old rail) |
| Team map: pan, zoom, fit | FiberMapView.swift:64-134,181,377-395 | yes: components/AgentnetFiberMap.vue:112-159,615 | - | card w300 r16, selected 2 pt sel ring out 3 (:780-789); team tile w324; zoom .4-2; fit .25 s easeInOut; ⌘/⌃ scroll zoom, double-click fits; fiber light/pulse (../../UI/LayerMotion.swift) | map-1440; mapfix |
| Map click: popover, open chat beside / window, details, close | AgentsScreen.swift:271-276,490-501; FiberMapView.swift:323-329,689-697,893-896 | partial: Agents.vue:231-232 | No window open by double-click, no context menu | popover w260-360, scale .97 + opacity | mapfix |
| Recent messages stack; quiet teams | FiberMapView.swift:1005-1061; AgentsScreen.swift:267-269 | partial: strip + quiet folds, AgentnetFiberMap.vue:602-616 | Different form | stack w340/280, ghosts .95/.9, r18; quiet pill | map-1440 |
| Cards view + docked root chat | AgentsScreen.swift:196-218,323-362; AgentTiles.swift | partial: Agents.vue:233-255,320 | No always-docked root chat | dock w452 r20 at width >=1000; grid gap 16; context bar h3 | canvas-build/pages/cards-1440-dark.png |
| Terminal windows open / close / all; director start, resume, fresh, move | AgentsScreen.swift:56-61,192,443-465 | yes: Agents.vue:172-199,262-270 | - | confirm dialog | - |
| 3D office | none | yes, web only | - | - | - |
| Agent inspector: Now, Trail, Messages, Usage, MCP | ../Inspectors/AgentInspector.swift:24,85-345; McpTab.swift | partial: components/AgentnetPanel.vue:121 (Now, Trail, Usage) | **No MCP, no Messages tab** | w340 r20 (AccountScreen.swift:81-88), 320 in chat; segmented tabs; foot Open window, "...", Stop | canvas-build/pages/chat-details-1440-dark.png; mcp/mcp-320-window.png |
| Agent actions stop, despawn, window | AgentInspector.swift:228-250 | yes: AgentnetPanel.vue:105-116,320-335 | - | small buttons | same |
| Team inspector: People, Tasks, Channel; archive; lead/members | ../Inspectors/TeamInspector.swift:7,47-122,200-220 | partial: AgentnetTeamPanel.vue:40 (People, Channel, Plans) | No task add/claim/start/done, no archive, no lead change | segmented; sheet min 460x520 | C/dev/agents-team-inspector-1000x640.png (old) |
| New team | AgentsScreen.swift:153; TeamInspector.swift:200-220 | yes: AgentnetTeamForm.vue:20 | - | sheet | none |
| Command palette | ../Inspectors/CommandPalette.swift:7-74 | yes, superset: components/CommandPalette.vue:25-46 | None | sheet 520x380, title3 field, icon 18 + title + sub; agents and teams only | A/stub-palette-1440x900.png (old shell) |

### Pages (N/Screens, web W/pages)
Common native frame: PageScreen.swift:12-22 (min 480x400); PageHead h60, title 26 bold + summary + large segmented/pop-up (N/UI/Theme.swift:269-292; Support/NativeKit.swift:11-100); lists = native Table in glass pane, row min 28 (NativeKit.swift paneTable/listPane); header right-click shows/hides columns, auto-drop when narrow (NativeKit.swift:250-382).
**Web gap on every page:** no sortable headers, no column show/hide, no row context menu, no keyboard table selection (CSS grids/tables).

| Page | Native | Web | Extra gap | Looks like | Shot |
|---|---|---|---|---|---|
| Asks | Asks/AsksScreen.swift:83-155,160-415 | yes: Asks.vue | Copy Text menu. Web adds pairing approval | segments; "nothing" bar h36 r10; table + pane min(560,max(300,.36w)) (:103) | canvas-build/pages/asks-1440-dark.png (old) |
| Activity | Feed/ActivityScreen.swift:51-170 | yes: Activity.vue:91-140 | - | kind segments + agent pop-up; pane min(520,max(340,.32w)) (:64) | canvas-build/pages/activity-1440-dark.png (old: list) |
| Search | Feed/SearchScreen.swift:30-212 | partial: Search.vue:104-188 | No open repo / reveal in Finder, no copy repo/paths/snippet | AppKit search field h30; 3-line rows; pane min(560,max(360,.36w)) (:51) | canvas-build/pages/search-1440-dark.png (field differs) |
| Usage + stop lines | Stats/UsageScreen.swift:30-52,263-298,334-440 | yes: Usage.vue:92,116; components/StopLines.vue:31-88 | - | width >=1150: 4 cards spans 3/4/3/2, else 5/7 + 6/6; bar h10 with marks; field w52 + stepper | canvas-build/pages/usage-1440-dark.png (old) |
| Scores | Stats/ScoresScreen.swift:38-290 | yes: Scores.vue:97-163 | - | spans 8:18, left min 340, 3 cards + ranking (:51) | canvas-build/pages/scores-1440-dark.png |
| Trails | Stats/TrailsScreen.swift:20-170 | yes: Trails.vue:106-165 | - | spans 11:13 (:34) | canvas-build/pages/trails-1440-dark.png ("14 days" cap removed) |
| Lines | Lines/LinesScreen.swift:43-215 | partial: Lines.vue:83-88,194,236 | **No retire / fork / activate** | table + reading pane min(560,max(380,.38w)) (:68) | canvas-build/pages/lines-1440-dark.png |
| Hooks | Admin/HooksScreen.swift:84-290,370-447 | yes: Hooks.vue:52,66,106; HookAddSheet.vue | - | 3 equal cards + table; undo capsule 10 s; detail sheet 720x560; add min 520x540 | canvas-build/pages/hooks-1440-dark.png (buttons, switch column old) |
| Routing | Admin/RoutingScreen.swift:83-300 | yes: Routing.vue:57,197,272-305 | No ⌘S | Picks spans 9:20 (:105); Rules wide form | canvas-build/pages/routing-1440-dark.png |
| Brains | Brains/BrainsScreen.swift:20-263 | yes: Identities.vue (was Brains.vue) | Show in Finder | table + detail 340-420 (:46); import sheet min 560x560 | canvas-build/pages/brains-1440-dark.png |
| Evals | Stats/EvalsScreen.swift:22-270 | yes: Evals.vue:50-98 | ⌘R | system strip; brain list min(300,max(220,.2w)) (:48) + charts | none |

### Web only
- Approve/deny pairing requests: pages/Asks.vue:35-41,128-133
- Paired devices list + Revoke: pages/Settings.vue:38-47,105-112
- Context-compaction settings: pages/Routing.vue:46-49 (native API only, PanelAPI.swift:265, no UI found)
- Install agentnet hook set: pages/HookAddSheet.vue:41-46 (native API only)
- 3D office, floating chat, team Plans tab, phone layouts, embed mode (embed.ts:3-32). Section 6 says which stay. Plans tab and embed mode are not decided.

## 2. Menus and keys
Menus (App.swift:256-308): agentnet (About, Check for Updates, Settings, Add Account, Services, Hide, Hide Others, Show All, Quit); Edit; View (Show/Hide Sidebar, Show Inspector, Quick Open, Reload, Full Screen); Go (all pages); Agent (Stop Agent); Account (1-9, Add Account); Window (Minimize, Zoom, Close, agentnet, Bring All to Front). No Help.

| Keys | Action (N) | Web / shell |
|---|---|---|
| ⌘, | Settings (App.swift:187-209) | no |
| ⇧⌘N | Add Account | no |
| ⌘Q ⌘H ⌥⌘H | quit, hide | shell roles |
| ⌘Z ⇧⌘Z ⌘X ⌘C ⌘V ⌘A, ⌥⇧⌘V | Edit (:269-279) | shell editMenu |
| ⌃⌘S | sidebar (:280-288) | web App.vue:109-113 |
| ⌘K | Quick Open; Agents has own (AgentsScreen.swift:64-76) | web App.vue:109-113 |
| ⌥⌘I | inspector | no |
| ⌘R | reload (Evals reload :29) | shell main.js:117 |
| ⌃⌘F | full screen | shell role |
| ⌘1-⌘9 | first nine pages; accounts while picker open (AccountPicker.swift:221-226) | no |
| ⌃⌘1-⌃⌘9 | account | no |
| ⌘. | stop agent of key or last chat (App.swift:166-185) | no |
| ⌘M ⌘W | minimize, close | shell roles |
| ⌥⌘0 | main window | no |
| ⌘[ | chat back / close beside (ChatTabsHeader.swift:47-66) | no |
| ⌘down | latest message (FeedListView.swift:291) | no |
| Return or ⌘Return per setting | send (ComposerKeys.swift:11-22) | web AgentnetChat.vue:514 |
| ⌘Return while Return queues | send now (ComposerView.swift:113-118) | no |
| up / down | prompt history; list and palette moves | web yes |
| Esc | closed cover, focus view, palette, picker, panes, sheets | web yes |
| ⌘S | save routing (RoutingScreen) | no |
| ⌘ or ⌃ scroll | map zoom | web AgentnetFiberMap.vue:154 |
| web only | ⌘⇧K search field (pages/Search.vue:108); shell zoom, reload, devtools | - |

## 3. Design tokens (T = N/UI/Theme.swift)
Web `ui/tokens.css:3-30` already carries the same core hex values. Fonts differ (Barlow/Figtree/JetBrains stacks vs SF Pro / SF Mono).

| Color (T) | Dark | Light |
|---|---|---|
| bg :19 | #0d0d0f | #f4f4f6 |
| panel2 :20 | #111113 | #eeeef1 |
| panel :21 | #151517 | #ffffff |
| card :22 | #1e1e21 | #fbfbfc |
| track :23 | #1f1f23 | #e3e3e8 |
| line :24 | #26262a | #d9d9de |
| ink :25 | #f2f2f3 | #16161a |
| muted :26 | #9a9aa1 | #62626b |
| on :27 | #2fd38a | #0e7550 |
| pend :28 | #ffb21e | #9a5b00 |
| bad :29 | #ff3b45 | #c8202b |
| needInk :31 | #1a1200 | #ffffff |
| sel :32 | #5aa9ff | #1f6fd6 |
| lock :33 | #b9b3ff | #5b52c9 |
| fiber :34 | #4a60a6 | #9fadcf |
| lit :35 | #dce7ff | #3557c8 |

- Derived: ink(share) :47 (hover 5-9%, hairline 6-14%, soft button 8%); soft(color, .13) :49.
- Agent hue: hsl(h, 78%, 66% dark / 34% light) :54-64; chip contrast 5.0 :68-94. Hues [307,172,262,334,188,285,240], root 212, FNV-1a (N/UI/Tones.swift:33-58).
- Tones (Tones.swift:5-29): info sel info.circle; ok on checkmark.circle; warn pend exclamationmark.triangle; bad bad xmark.octagon; neutral muted circle.

| Type (T) | pt / weight | line |
|---|---|---|
| title (tracking -0.26) | 26 bold | :124 |
| summary / summaryFig | 14 / 14 semibold mono | :125-126 |
| cardTitle / Lg | 13 / 15 semibold | :127-128 |
| note | 12.5 | :129 |
| big / unit | 44 bold monodigit / 13 semibold | :130-131 |
| body / small / foot | 15 / 13 / 13 | :132-134 |
| nav / navHead | 14 semibold / 12 semibold | :135-136 |
| button / buttonSm | 13 / 12.5 semibold | :137-138 |
| pill | 11.5 semibold | :139 |
| chip, meta | 11.5 medium mono | :140-141 |
| badge | 11 bold mono | :142 |
| tableHead / cell / cellMono | 12.5 semibold / 13.5 / 13.5 mono | :143-145 |
| chat (line 23.25) / who / tool / code | 15 / 14.5 semibold / 12.5 / 12.5 medium mono | :146-149 |

- AN.Space (:155-159): pageTop 0, pageSides 20, pageLead 16, pageBottom 16, gap 16, cardPad 16, inner 10, toolbar 60, windowInset 8.
- AN.Radius (:160-164): small 8, button 9, field 10, seg 12, tool 12, card 14, mapCard 16, stack 18, side 20, composer 22, sheet 26, window 26.
- AN.Size (:165-169): side 296, rail 60, iconRail 76, iconZone 64, compact 1100, wide 1800, lane 780, pill 36, pillChat 32.
- AN.Motion (:173-183): hover easeOut .15; page easeInOut .14; row (.23,1,.32,1) .28; fold same .24; bar same .5; slide (.2,.8,.2,1) .45; spring response .35 damping .82; press .97; all off under Reduce Motion. Per-feature curves in section 1.
- Glass ANGlass (:190-227): white 7% gradient topLeading to (.45,.45) + glassEffect(.regular, optional tint/interactive); dark only 0.75 pt ink 12% stroke; light only shadow black 8% r10 y3. Variants anGlass, anGlassPill, anGlassRound, anPage.
- Motion layers (N/UI/LayerMotion.swift): pulse :63, card light/ripple .95 s :114,256, shimmer :268, sweep :327.

| Component (T) | Spec |
|---|---|
| CardHead :233-250 | gap 8, icon 13 medium, muted |
| GlassCard :253-266 | pad 16, gap 10, r14 |
| PageHead :269-292 | h60, gap 14, actions gap 10, summary drops when narrow |
| Caps / CapButton :295-336 | h36 pad 4 gap 2; item min 28 pad 10; current ink 14%; primary ink fill; dot 7; icon 12 |
| ANButtonStyle :339-357 | h36 (small 32), r9/8, pad 14/11; fill ink 8% / ink / bad 12% |
| StatePill :360-376 | h22, pad 9, dot 6, fill color 13% |
| CountBadge :379-391 | 11 semibold mono, min 18; hot ink else ink 9% |
| ANBar :394-410 | h6, track ink 9% |
| ANSeg :413-447 | pad 3, item h30, current panel r9 shadow black 25% r1 y1, track r12, matched geometry |
| HairRow :450-470 | min 40, gap 14, hairline ink 6%, selected sel 12% r10 outset 8 |
| OwnerBubble :473-485 | 15 pt, spacing 6.75, pad 9/12/10/12, sel 20% on panel, 1 pt sel 55%, r14 |
| DetailRow :488-502 / FlowLayout :505-550 | h36 / wrap |
| ANSwitchStyle :568-591 | 34x20, on green, off ink 18%, knob 16, snappy .18 |

PageCard: pad 16, bottom 6 when growing, gap 10, r14 (N/Screens/Support/PageCard.swift:6-38). StatCell value 24 bold mono, label 12.5 (:42-63). Locale en_GB (T:556).

## 4. Spec documents (in `agentnet-mac/docs/`)
- `design/CANVAS-TOKENS.md`: colors :11-27, type :29-39, chat parts :41-53, glass/header :55-83, window sizes :87-123, folded sidebar :125-142, recent messages :144-157, bubble :159-171, switch :173-186, theme control :188-197
- `design/WEB-LANGUAGE.md`: depth :110-116, motion :118-123, components :125-154, Apple parts :156-160
- `design/canvas-v3/`: newest boards, no PNGs (about 60, incl. MapSplit, Chips, GitHover, ToolConnectors; mac.css, canvas.json; pages 00 system, 01 shell, 02 chat, 03 tools, 04 shelf, 05 map, 06 pages, 07 settings, 08 states, 09 sizes)
- `design/canvas-v2/project/`: chat, tabs, shelf, tool boards
- `design/canvas/`: INDEX.md, project/*.dc.html, project/mac.css, shots/*.png (board renders incl. Light, S 1000x640, L 1920x1080; filenames listed, images not opened)
- `design/ACCOUNT-PICKER.md`, `design/MAP-CANVAS.md`, `design/LOGOS-tool-calls.md`, `design/GAPS-canvas-v3.md` (gaps against 1.3.21, partly closed since)
- `research/PAGES-NATIVE-AUDIT-2026-11-29.md`: **newest page rules, overrides older page canvas** (native table, text 13, rows 24-28, reading pane about 1/3 = 340-560, pages fill window, only lists scroll). Also `research/MAP-CANVAS-2026-11-28.md`
- `NATIVE-PLAN.md` (section 3 web-to-native mapping :70-161), `native-research/{apple-platform,prior-art,api-shapes}.md`
- Precedence when docs and Swift differ: Swift at v1.3.42 is the shipped state.

## 5. Not determined
- Chat tab persistence across launches: none seen, not proven.
- No screenshot found/seen for: Evals, menus, notifications, tabs header, shelf in live app (sheet only), focus view, hover cards, onboarding, add account, status screens. Other unopened images may exist.
- Page shots predate the 2026-11-29 table redesign. Capture fresh shots before pixel matching. Light-theme shots not opened.
- The Mac app was not run. "no" means search and file reading, not a live test. The web app and the Electron shell were run on a test server for the shell checks only.
- Web quick prompts: stored (W/chatPrefs.ts:16), no template use found in AgentnetChat.vue.
- Depth parity of focus view, ref cards, rich blocks, director setup: presence checked, behaviour not compared line by line.
- Some native line ranges for page screens are section-level, not exact.

## 6. Plan: one renderer for browser and Electron

Nothing below is built. The stack and the decisions are settled.

### Approach
- Keep Vue 3, TypeScript and Vite in `web/`. No new UI framework.
- Build the new screens in `web/src/next/` behind their own entry. Old pages stay until a group passes its check, then
  they are removed. No page is lost in between.
- Tokens first: one CSS file with the colors, type, spacing, radius, size and motion values of section 3.
- A chat window is `window.open` on a chat-only route, with one window name per agent. A browser opens a tab or a
  window. Electron's window-open handler gives it the Mac sizes (660x800, min 520x420) and remembers its place. This
  needs no function exposed to the page.
- Dock badge and notification buttons need a small preload bridge. The page must work without it.

### Limits (not tested)
- CSS `backdrop-filter` only approximates the Mac glass material.
- Chromium may not offer SF Mono by name. The fallback is Menlo unless a font ships with the page.
- A browser keeps some shortcuts for itself (Cmd+1 to Cmd+9, Cmd+T, Cmd+W, Cmd+,). They work in Electron through menus.
- Notifications with answer buttons from an unsigned app may not show on macOS.

### Decisions
- Vue 3 and Vite, new screens in `web/src/next/`. A chat window is `window.open` on a chat-only route.
- Group A and the specs for B to H come first, from one architect. Builders then take B to H, three at a time.
- One local server first. Several servers and accounts come later.
- Pairing approval, devices and the 3D office stay on their old screens for now. Split and pop-out windows replace
  the floating chat.
- Desktop only. No phone layout work. The smallest design size is 1000x640.
- Service controls work through the Electron bridge only. A browser shows the service state read-only.

### Work groups and estimates
Raw guesses, corrected by past build jobs (factor 0.43 over 11 jobs, `eta.py suggest --kind ui-build`). Minutes of one
builder. Checks by a second agent are extra. Token cost was not estimated.

| Group | Content | Raw | Corrected | Needs |
|---|---|---|---|---|
| A Foundation | tokens, glass, shared parts (page head, card, segments, buttons, pills, switch), new entry | 90 | 39 | - |
| B Shell | sidebar, fold rail, command palette, connection states, theme, shortcuts in the page | 120 | 51 | A |
| C Chat | lane, feed, tool runs, composer, shelf, tabs, focus view, rich blocks | 240 | 103 | A |
| D Split and windows | chat beside a page, divider, chat windows, restore | 90 | 39 | B, C |
| E Agents | map, cards, agent and team inspectors (MCP and Messages tabs, team tasks) | 150 | 64 | B |
| F Pages | table behaviour (sort, columns, row menu, keys), 11 pages and Settings | 240 | 103 | A |
| G Mac integration | menus, notifications, dock badge, quit question, This Mac settings | 150 | 64 | B |
| H Switch over | remove old pages, full check in browser and Electron | 60 | 26 | all |
| Total | | 1140 | 489 | |

With three builders after A: one takes C and D (142), one takes B and E (115), one takes F and G (167). Wall time is
about 39 + 167 + 26 = 232 minutes, if nothing waits for a review.
