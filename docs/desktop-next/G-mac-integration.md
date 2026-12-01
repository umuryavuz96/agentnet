# G: Mac integration (Electron)

Goal: the Electron app behaves like the Mac app outside the page: full app menus with keys, notifications for asks with
answer buttons, a Dock badge, the quit question, and a This Mac settings scope with service controls. The browser keeps
working without any of these.

Mac source: `agentnet-mac/Sources/App/App.swift:135-310` (menus, keys, notifications, stop), `Shell/Model.swift:366-393,
540-651` (asks poll, notifications, Dock badge, log), `Shell/ThisMacSettings.swift:16-181`, `Shell/AppService.swift`,
`Shell/AppServiceLaunchd.swift`. Rows: `docs/desktop-parity.md` section 1 "System integration", section 2 "Menus and
keys". Current shell: `desktop/src/main.js`, `preload.js`, `server.js`, `docs/desktop.md`.

## Decided (do not reopen)

Service controls (start, stop, restart, open log) go only through the Electron bridge. The browser shows the service
state read only. One local server first: no account list beyond this one. (Later: other servers, see "Other servers" in
`docs/desktop.md`.)

## Files (owned by G)

| File | What |
|---|---|
| `desktop/src/menu.js` (new) + `desktop/test/menu.test.js` | the template (App.swift:256-308): agentnet (About, Check for Updates, Settings ⌘,, Services, Hide, Quit), Edit, View (Show/Hide Sidebar ⌃⌘S, Show Inspector ⌥⌘I, Quick Open ⌘K, Reload, Full Screen), Go (all pages, ⌘1-⌘9 for the first nine), Agent (Stop Agent ⌘.), Window (Minimize, Zoom, Close, agentnet ⌥⌘0, Bring All to Front). Items send `menu` events to the page; titles that change (Show / Hide Sidebar) come from the page's state |
| `desktop/src/notify.js` (new) + test | polls `v1/panel/checks` every 15 s with the app's session (or listens to the page's `asks` event), shows "<agent> asks you" with one action per option (bad tone = destructive), answers through the same route; click opens the agent's chat window. Removes the current permission denial only for `notifications` from the app's own origin |
| `desktop/src/dock.js` (new) | `app.dock.setBadge(count)` from the asks count |
| `desktop/src/service.js` (new) | start / stop / restart / status / log path of the local service; macOS launchd as `AppServiceLaunchd.swift` does; the quit question (keep the service running or stop it) on ⌘Q when the app started it |
| `desktop/src/preload.js` | `window.agentnetDesktop = { onMenu(cb), setMenuState(state), service: { status, start, stop, restart, openLog }, platform }` via `contextBridge`, nothing else |
| `desktop/src/main.js` | wiring only: build the menu, start notify and dock, the quit hook |
| `web/src/next/desktop.ts` (new) + test | the page side: `isDesktop()`, menu event to action map (calls `go`, `shell` and `withFold`), sends `setMenuState` when `shell.collapsed` or the inspector changes; no-ops in a browser |
| `web/src/next/pages/settings/ThisMac.vue` (new) | This Mac scope (ThisMacSettings.swift): service card with state and the four controls, app version and update toggles if the build supports updates, asks note; F's `SettingsPage.vue` mounts it when `isDesktop()` (one line, agreed with F) |

## Data

`v1/panel/checks`, `v1/panel/checks/{id}/resolve`, `v1/health`; the service through the bridge only.

## Acceptance

1. `bun test desktop/ web/src/next/desktop.test.ts` passes: menu template has every item and key above; menu events
   map to the right action; notify builds one action per option and marks bad ones.
2. Electron on a test server (`docs/desktop.md`): each menu shown open in a shot; ⌘1 to ⌘9 go to the first nine
   pages; ⌃⌘S folds; ⌘, opens Settings.
3. Create an ask on the test server: a notification shows within 15 s; answering from it resolves the check (`curl`
   the checks route); the Dock badge shows the count and clears.
4. Settings, This Mac: Stop and Start change the state shown within 5 s (against the test service only, never the live
   one); in a browser the scope is not shown and the service state is read only.
5. ⌘Q with the service started by the app asks keep / stop; both choices do what they say (`curl v1/health` after).
6. `claude plugin validate plugin` is not needed (no change under `plugin/`).
