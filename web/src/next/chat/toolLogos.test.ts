// Which mark a tool call gets (owner, 2026-11-30: "Shell has git logo for example for some reason"). A logo shows only
// when the call really is that product; null keeps the call's own icon (a shell call: the terminal).
// SHELL and MCP are real calls from agent transcripts, with names, paths and long parts shortened.
// EDGE is written for cases those transcripts do not have.
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { connectorOf, logoKey, toolIcon, type ToolItem } from "./toolText";

type Call = [call: string | Partial<ToolItem>, logo: string | null];
const mcp = (server: string, tool: string): Partial<ToolItem> => ({ tool: "other", mcp: { server, tool } });

const SHELL: Call[] = [
  ["git show --stat fce0498 | tail -8 && git show fce0498 -- src/update/git.ts src/update/service.ts | grep \"^[+-]\" | head -70", "git"],
  ["git add app.xcodeproj/project.pbxproj && git commit -q --amend --no-edit && git log --oneline -1 && git status --short", "git"],
  ["git add Sources/Screens/Stats/UsageScreen.swift", "git"],
  ["git log --all --format='%h %ad %s' --date=short | grep -iE 'hover|chip|ref' | head -40", "git"],
  ["date +%H:%M && git log --oneline -3 && git show --format='%h %s%n%b' e5a7206 | grep -v \"^$\" | cut -c1-220 | head -40", "git"],
  ["cd ~/projects/app && git add README.md && git diff --cached --stat && git commit -q -F - <<'EOF'\ndocs: readme\n\nRun bun test first.\nEOF", "git"],
  ["cd ~/projects/app; for c in ddbe001 16cf113; do git show --stat --format='== %h %s' $c | head -14; done", "git"],
  ["cd ~/projects/app && git add -A docs src test && git commit -q -m \"$(cat <<'EOF'\nfeat(director): ask for the sign-in state first\n\nA signed-out CLI looked like a director that was \"signed out; starting\".\nEOF\n)\"", "git"],
  ["gh run list -L 3 2>&1 | head", "github"],
  ["gh run view 46106285855 -R owner/repo --json conclusion,url --jq '\"\\(.conclusion) \\(.url)\"'", "github"],
  ["for r in owner/one owner/two; do gh api repos/$r --jq '.stargazers_count'; done", "github"],
  ["cd ~/projects/app && xcodebuild -list -project App.xcodeproj 2>&1 | sed -n 1,25p", "xcode"],
  ["xcrun xctrace export --input drag.trace --toc 2>&1 | grep -E \"schema|table\" | head -20", "xcode"],
  // a word, a path or a mixed script is a plain shell call
  ["cat web/src/next/pagekit/Sheet.vue; sed -n 95,260p src/net/director.ts", null],
  ["bun test 2>&1 | tail -5; bunx tsc --noEmit 2>&1 | tail -5; git status --short", null],
  ["cd ~/projects/app && bun test src/net/usage.test.ts 2>&1 | tail -4; git stash list | head -2", null],
  ["git log --oneline -5; git status --short | head; date +%H:%M; uptime; ls build 2>/dev/null", null],
  ["sed -n 85,100p web/src/office3d/plan.ts; git log --oneline -1 -- web/dist | head -2", null],
  ["claude plugin validate plugin 2>&1 | head -20; git stash list | head -2", null],
  ["cat docs/desktop/README.md && ls desktop/src; git log --oneline -15", null],
  ["pgrep -fl \"xcodebuild\" | cut -c1-260", null],
  ["ls ~/Library/Caches/ms-playwright/; grep -n \"launch\" ~/scripts/ui-check.mjs | head -3", null],
  ["python3 -c \"import playwright; print(playwright.__version__)\"", null],
];

const MCP: Call[] = [
  [mcp("playwright", "browser_navigate"), "playwright"],
  [mcp("claude-in-chrome", "navigate"), "chrome"],
  [mcp("xcode", "BuildProject"), "xcode"],
  // a server with no bundled mark keeps its own name (a letter tile)
  [mcp("house", "ask"), "house"],
  [mcp("cronitor", "list_cronjobs"), "cronitor"],
];

const EDGE: Call[] = [
  ["npx playwright test --reporter=line", "playwright"],
  ["git diff --stat -- src/server.ts 2>&1 | tail -3; git -C ../other status --short", "git"],
  ["ls ~/projects/git-tools; grep -rn \"git push\" docs", null],
  ["git add -A && git commit -qm wip && gh pr create --fill", null],
  [mcp("telegram", "reply"), "telegram"],
  // every server Claude itself makes shows the Claude mark, by rule; a connector Claude hosts keeps its own product's
  [mcp("claude-artifacts", "read_artifact"), "claude"],
  [mcp("claude_ai_Claude_Docs", "read"), "claude"],
  [mcp("claude-code-remote", "send"), "claude"],
  [mcp("claude_ai_Gmail", "search_threads"), "gmail"],
  [mcp("claude_ai_Google_Calendar", "list_events"), "googlecalendar"],
  [mcp("claude-in-chrome", "navigate"), "chrome"],
  [mcp("Gmail", "search_threads"), "gmail"],
  [mcp("Google_Calendar", "list_events"), "googlecalendar"],
  // not a connector, whatever the words say
  [{ tool: "read", title: "Reading git.ts", inp: "~/projects/app/src/update/git.ts" }, null],
  [{ tool: "edit", title: "Editing github.yml", inp: ".github/workflows/github.yml" }, null],
  [{ tool: "search", title: "Searching the code", inp: "git push" }, null],
  [{ tool: "agentnet", title: "Sent to root: git branch is ready" }, null],
];

const logo = (c: Call[0]) => {
  const item = { id: "t", kind: "step", ts: 0, ...(typeof c === "string" ? { tool: "command", inp: c } : c) } as ToolItem;
  const server = connectorOf(item);
  return { item, key: server === null ? null : logoKey(server) };
};

describe("tool logos", () => {
  test.each(SHELL)("shell: %s", (c, want) => {
    const { item, key } = logo(c);
    expect(key).toBe(want);
    if (want === null) expect(toolIcon(item)).toBe("terminal");
  });
  test.each(MCP)("connector: %o", (c, want) => { expect(logo(c).key).toBe(want); });
  test.each(EDGE)("edge: %o", (c, want) => { expect(logo(c).key).toBe(want); });
  test("a tool row's mark exists as a file for every Claude-made server", () => {
    for (const server of ["claude-artifacts", "claude_ai_Claude_Docs", "claude-code-remote", "claude_ai_Gmail"]) expect(existsSync(new URL(`./Logos/connector-${logoKey(server)}.svg`, import.meta.url))).toBe(true);
  });
  test("every command brand has its bundled mark", () => {
    for (const [c, want] of [...SHELL, ...EDGE]) if (want && typeof c === "string") expect(existsSync(new URL(`./Logos/connector-${want}.svg`, import.meta.url))).toBe(true);
  });
});
