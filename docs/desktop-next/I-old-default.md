# I: the old screens are the default again, with the new chat

Part H made the new screens the default. The owner prefers the old web app: its sidebar, its map and its agent panel.
Part I turns the default back and keeps one thing from the new screens, the chat.

## Addresses (`web/src/landing.ts`)

| Address | Opens |
|---|---|
| `#/<page>`, `#/old/<page>` | the old screens, in a browser, on a phone, in embed mode and in the desktop app |
| `#/next/<page>` | the new screens; a window that started there reads a later plain link as a new page |
| `#/next/chat/<agent>` | a chat's own window |
| pairing, `#/asks?code=`, `#/agents?view=3d`, `#/agents?setup=1` | the old screens, also from a `#/next` window |

## The chat

`web/src/components/ChatDock.vue` puts `web/src/next/chat` inside the old Agents page. The old floating chat
(`AgentChatView`, `AgentnetChat`, `ChatWork`) is removed.

- A card, a map node, the agent panel or an agent's name opens the chat beside the page. It covers the page when the
  window has no room for both, and always on a phone. `mode=full` in the address covers the page too.
- More chats add up as tabs. A tab or the pane can move to its own window.
- The address `#/agents?chat=<agent>&mode=panel` keeps the chat over a reload, and Back closes it.
- The chat's Details button opens the old agent panel. A chat that covers the page closes for it.
- The chat's look comes from `next/tokens.css`. Its variables start with `--an-` and its base rules need the `.an-app`
  class, which only the chat pane and the chat's popovers carry. The old pages keep their look.

## The first open

On a machine whose director never connected, the old Agents page shows the setup checklist
(`web/src/next/setup`) over the map. Closed by hand, it stays closed until a reload; the director card opens it again.
The old "Set up director" sheet is behind "Import from existing workspace", and `#/agents?setup=1` still opens it.
The old sidebar starts folded until the owner saves a choice.

## Gone with the old chat

The floating window (drag, free resize), its grow-from-the-card motion and the plan rail's "step finished" motion in the
chat feed.

## Desktop app

The old screens report to the app's menus (`web/src/oldDesktop.ts`): pages, Settings, sidebar, Quick Open, Check for
Updates, Stop Agent and Add Server. Show Inspector is off there.
In the app, the sidebar's account tile lists this Mac and the saved servers, with "Add server…" and the pairing sheet
(`next/shell/AccountMenu.vue`, `AddServer.vue`). A browser keeps the one-row account menu. The "This Mac" service settings are only in
`#/next/settings`.
