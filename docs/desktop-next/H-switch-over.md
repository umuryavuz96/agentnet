# H: switch over

Goal: the new screens become the default for the browser and Electron, old links keep working, and the old screens that
the new ones replace are removed, while pairing approval, paired devices and the 3D office keep their old screens.

Runs alone after B to G pass their checks and the owner has looked at the verifier's report.

## Files (owned by H)

| File | Change |
|---|---|
| `web/src/main.ts`, `web/src/next/router.ts` | the new app is the default: `#/<page>` maps to the new page (`#/agents` = `#/next/agents`); `#/next/...` links keep working. Old-only screens get a route the new app hands to the old app: `#/old/settings/devices`, `#/old/asks/pairing`, `#/old/office` (or the names the old router uses) |
| `web/src/oldMain.ts`, `web/src/App.vue` | keep, trimmed to the kept screens; the old floating chat goes |
| `web/src/pages/*`, `web/src/components/*` | delete each file the new screens no longer import (find them with the Vite build graph or `bunx knip`), keep what the kept screens and the new screens import |
| `web/src/ui/tokens.css` | keep while any kept or reused old file reads it; list which still do |
| `docs/desktop.md`, `README.md` | the new screens are the app; the old ones are named only where kept |

## Before

List every user-visible feature of the old app (from `docs/desktop-parity.md` section 1 and the old router), and mark
each: in the new screens (where), kept old (where), or dropped (with the decision that dropped it: the floating chat by
the split and windows decision). The list goes in the report. Nothing on it may be unmarked.

## Data

None new.

## Acceptance

1. `bun test`, `bunx tsc --noEmit`, `bun run web:check`, `bun run web:build` pass.
2. Test server: every page link in the old router opens the matching new page; the three kept old screens open and
   work (approve a pairing request on the test server, revoke a device, the 3D office renders).
3. A link saved before the switch (`#/agents`, `#/usage`, `#/hooks`) lands on the new page; `#/next/agents` too.
4. The built bundle is not bigger than before H (`du -k web/dist/assets` before and after, both numbers in the report).
5. The feature list from "Before" with no unmarked line.
6. The owner tells root before the live server serves this build; H does not deploy.
