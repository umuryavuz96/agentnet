# H: where every old feature is after the switch

The "Before" list of [H-switch-over.md](H-switch-over.md): every user-visible feature of the old web app, from
`docs/desktop-parity.md` section 1 and the old router. Nothing was deleted in part H, so every old page is still at
`#/old/<page>`.

- **New**: in the new screens, at the place named. Rows marked (E) need part E merged; (G) part G.
- **Kept old**: only on the old screens. The new screens link to it, or the old link opens it.
- **Deferred**: not in the new screens yet. It is still on the old screens at the place named.
- **Dropped**: replaced by an earlier decision.

Parts E and G were read from their branches, not run here.

## Frame

| Old feature | Mark | Where |
|---|---|---|
| Sidebar with page groups and counts | New | sidebar |
| Sidebar fold and icon rail | New | sidebar, ⌃⌘S |
| Command palette: agents, teams, pages | New | ⌘K |
| Command palette row "Search past work" | Deferred | new Search page does the search; `#/old/<page>`, ⌘K |
| Theme System / Light / Dark | New | Settings, Appearance |
| Health dot and version | New | sidebar foot |
| Offline banner | New | connection states over the page |
| Update pill in the header | Deferred | new: Settings, Updates; pill at `#/old/<page>` |
| Phone layouts (bottom tabs, More sheet) | Kept old | a window of 760 px or less opens the old screens on `#/<page>` links; not in the desktop app |
| Embed mode (`?embed=1`, route messages) | Kept old | `?embed=1` opens the old screens on `#/<page>` links |

## Agents

| Old feature | Mark | Where |
|---|---|---|
| Live pill, map, cards, New team, Close all windows | New (E) | Agents head and body |
| "N waiting for you" pill and its answer sheet | Deferred | answers are on Asks and above the chat; pill at `#/old/agents` |
| 3D office and the 2D / 3D switch | Kept old | `#/old/office`; link in Settings; `#/agents?view=3d` |
| Open and close terminal windows | New (E) | agent menu and inspector |
| Director: first setup and import, resume, start fresh, move | New (E) | the director's place on the map |
| Director: "Setup again" | Kept old | `#/agents?setup=1`, from Settings, Director |
| Empty state with a copyable spawn command | Deferred | `#/old/agents` |
| Prompt triage tip over the board | Deferred | new Hooks page adds the hook; tip at `#/old/agents` |
| Chat as side panel and full view | New | chat beside the page, and a window per chat |
| Floating chat | Dropped | split view and chat windows replace it (parity section 6); still on the old screens |
| Agent panel: now, trail, usage and score, background jobs | New (E) | agent inspector |
| Agent panel: stop and despawn | New (E) | agent inspector foot, ⌘. |
| Agent panel: schedules (session jobs, monitors, Run now) | Deferred | `#/old/agents`, agent panel |
| Team panel: people and channel | New (E) | team inspector, plus tasks and archive |
| Team panel: Plans tab | Deferred | `#/old/agents`, team panel |
| Chat: feed, filter, tool runs, composer, images, drafts, retry | New | chat |
| Chat: reference chips, rich blocks, sandbox, focus view, copy code, closed cover | New | chat |

## Pages

| Old feature | Mark | Where |
|---|---|---|
| Asks: questions with answer buttons, reports, own requests (mark, missing, like) | New | Asks |
| Asks: approve or deny a pairing request | Kept old | `#/old/asks`; link in Asks and Settings; `#/pair?code=` |
| Activity | New | Activity |
| Search | New | Search |
| Usage and stop lines | New | Usage |
| Scores and trends | New | Scores |
| Trails | New | Trails |
| Lines | New | Lines |
| Hooks, add sheet, starter set | New | Hooks |
| Routing and the compact window | New | Routing |
| Brains and brain import | New | Brains |
| Evals | New | Evals |
| Settings: updates, release notes, theme, office blur, service, director, Claude account, reset | New | Settings |
| Settings: paired devices and Revoke | Kept old | `#/old/settings`; link in Settings and Asks |

## Links

| Old link | Opens |
|---|---|
| `#/<page>` for all 13 pages, and an empty address | the new page |
| `#/teams`, `#/personas`, `#/waiting` | new Agents, Brains, Asks |
| `?agent=`, `?team=` on Agents | new Agents with that inspector |
| `?chat=`, `?check=`, `?goal=`, `?line=`, `?brain=`, `?q=`, `?view=rules`, `?starter=1` | the same thing on the new page |
| `#/pair`, `#/pair?code=`, `#/asks?code=` | old Asks (pairing) |
| `#/agents?view=3d` | old Agents, 3D office |
| `#/agents?setup=1` | old Agents, director setup |
| `#/next/...` | unchanged |
| `#/old/<page>`, `#/old/office`, `#/old/asks/pairing`, `#/old/settings/devices` | the old screens |
