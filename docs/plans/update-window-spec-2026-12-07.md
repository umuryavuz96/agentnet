# Update window: design system look and formatted notes (2026-12-07)

Goal: G636, ticket AGENT-766.

## Cause
The window is `desktop/src/update.html`. It sets the notes with `textContent` (`pre-wrap`). The feed `latest-mac.yml` sends Markdown, so the user sees `#`, `-` and backticks. The page also copies the colours by hand and uses its own button sizes.

## Design
Keep the window, `updateView()`, its phases, texts and action ids. Change only the look, the notes and links. The window stays 560x480.

1. **One parser.** Move `inline()` and `notes()` from `web/src/ui/update.ts` to a new `web/src/ui/release-notes.js`. It is a classic script with no `import` or `export`. It sets `globalThis.releaseNotes = { inline, notes }`. `update.ts` imports it for the side effect and re-exports `inline` and `notes` with the same types. The tests in `update.test.ts` stay unchanged and pass.
2. **One token file.** The page links `web/src/next/tokens.css`. Delete the hand-copied `:root` blocks. Use only `--an-*` variables for colour, type, corner and motion.
3. **Paths.** The page loads both addresses of each shared file; the one that does not exist fails silently:
   - packaged: `../shared/tokens.css`, `../shared/release-notes.js`
   - from the repo: `../../web/src/next/tokens.css`, `../../web/src/ui/release-notes.js`
   Add to `desktop/package.json` `build.files`: `{"from":"../web/src/next","to":"shared","filter":["tokens.css"]}` and `{"from":"../web/src/ui","to":"shared","filter":["release-notes.js"]}`.
   Add `file:` to `style-src` and `script-src` in the page's CSP.
4. **Theme.** `tokens.css` selects light with `:root[data-theme="light"]`. The page sets `data-theme` from `matchMedia("(prefers-color-scheme: light)")` before the first paint, and on its `change` event.
5. **Notes.** Draw the blocks of `releaseNotes.notes(md)` with `createElement` and `textContent`. Never use `innerHTML`. Same grouping as `web/src/components/UpdateNotes.vue`: list items in one `ul`; `b`, `em`, `code`, `a`. Skip a first heading of level 1 (it repeats the title). Headings: `--an-font-card-title`, space above. Body: `--an-font-reading`. Code: `--an-font-code` size, `--an-track` fill. Links: `--an-sel`. Empty notes keep the current sentence. Only the notes list scrolls.
6. **Links.** `will-navigate` in `update-window.js` now always calls `preventDefault()` for a URL that is not the page itself. An `https://` URL goes to a new `openExternal(url)` argument of `createUpdateWindow`. `main.js` passes `openOutside`.
7. **Buttons.** Small size of the design system: height 32px, padding 0 11px, corner `--an-radius-small`, font `--an-font-button-sm`, fill `--an-ink-8`, hover `--an-ink-14`, press `scale(var(--an-press))`. Primary: `--an-ink` fill, `--an-bg` text. No `min-width`. Do not link `ui/system.css`: below 760px width it makes buttons 44px.
8. **Header.** Smaller: icon area 48px, image 32px, title `--an-font-card-title-lg`, text `--an-font-note`. Ring and badge scale with it.
9. Keep all states, the no-resize grid, Escape, focus and reduced motion.

## Rejected
- A web app page in the window: the updater must work when the local server is down or old.
- `marked` in the desktop app: a new dependency and a sanitizer for the same result.
- HTML notes support: both release paths pass a Markdown file to `release-build.sh`.
- The web app's `UpdateSheet.vue` (server update): it already formats notes. The ticket is about the window that opens by itself.

## Acceptance criteria
Render each state in Electron, 1920 screen, with `nativeTheme.themeSource` dark and light. Use `docs/releases/0.8.10.md` as the notes.
1. Ready state: headings, bullet lists and inline code draw as such. No visible `#`, backtick or leading `- `.
2. Each button is 32px high (measured) and not wider than its label plus 24px.
3. Dark and light: window colours equal the `--an-*` values of `web/src/next/tokens.css`. `update.html` has no hex colour.
4. The body does not scroll. Only the notes list scrolls. No text is cut off at 560x480 and at 420x400.
5. checking, downloading 42 %, ready, current, failed: each draws, and the card and button row do not move between states.
6. A notes link `[x](https://example.com)` calls `openExternal` and the window stays on `update.html`. `<img src=x onerror=...>` in notes shows as text.
7. `cd desktop && npm test`, `bun test web/src/ui/update.test.ts`, typecheck and `bun run web:build` pass.
8. A packed app (`electron-builder --dir`, unsigned) holds `shared/tokens.css` and `shared/release-notes.js` in `app.asar`.
