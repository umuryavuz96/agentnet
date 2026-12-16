# agentnet: notes for coding agents

- The running service serves the built UI from `web/dist`, not `web/src`. After any change under `web/`, run `bun run web:build` before you report done, then check the live page. A commit alone changes nothing on screen.
- Before done: `bun test --isolate` (each file on its own, as CI runs it), typecheck, `bun run web:build`, and a screenshot of the live page.
- After any change under `plugin/`, run `claude plugin validate plugin/claude` (must say "Validation passed"). `bun test` does not catch what the engine refuses, and a refused module means new agents start without agentnet (36a2ce4 did that for one spawn).
- Plugin layout: `plugin/claude` is the Claude Code plugin, `plugin/codex` the other CLI package, `plugin/bridge` their shared MCP server and hook script, `plugin/shared` the code the server, the web and every package share. Build these paths only with `src/core/layout.ts` and `src/runtime/pluginDir.ts`. After an edit in `plugin/shared`, run `bun scripts/sync-plugin-shared.ts` (the Claude plugin ships a copy).

## General mechanisms, not special cases
Full list and the refactors that remove today's exceptions: `docs/audits/general-not-patches-2026-12-02.md`. A reviewer runs the checks there on every diff; a count may not grow.
1. No role decided by an agent's name (`=== "root"`, `"setup-scan"`). Use a row property: `director`, `protected`, `standing`, `origin`.
2. No product name in a branch or a CSS selector (jira, github, figma, ...). A provider is one entry in the provider registry; code reads its fields.
3. One source per list or constant: models, efforts, hook events, port, version. Import it or read it from the API; never retype it.
4. One component per shared thing: banner, toast, chip, logo, connection state, globe. Pages use it and never copy its markup or timer.
5. No page-name forks. A page's behaviour comes from its entry in `web/src/next/pages/registry.ts`.
6. Detect capabilities, never compare version numbers to decide behaviour.
7. A fix for one report extends a general mechanism or adds the property that decides. Its commit message names which.
8. Provider names live only in `src/runtime` and `plugin/<provider>`. A new provider is one `Runtime` entry (`docs/research/provider-agnostic.md`, section 3). `test/provider-names.test.ts` guards it: the count may only fall.
