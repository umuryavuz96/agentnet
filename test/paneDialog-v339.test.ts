// Real `tmux capture-pane -p` captures of a Claude Code 2.1.339 session (a scratch folder). `-scroll` ones also hold
// the scrollback (`-S`). Each name says the tool and the pane width. A chat card that offered only "No" came from these.
import { describe, expect, test } from "bun:test";
import { parsePermission, promptUp, switchesMode } from "../src/runtime/paneDialog";
import { choicesUnread } from "../web/src/next/chat/shelf";
import { screen } from "./fixtures/dialogs/fake";

const offered = (name: string) => parsePermission(screen(`v339-${name}`))?.options.map((o) => o.label).filter((l) => !switchesMode(l));
const WANT: Record<string, string[]> = {
  bash: ["Yes", "Yes, and don't ask again for mkdir -p made and touch made/x commands in /private/tmp/claude-501/s/825980644384/scratchpad/proj", "No"],
  "bash-narrow-50": ["Yes", "Yes, and don’t ask again for: mkdir *", "No"],
  "write-narrow-36": ["Yes", "No"],
  "read-outside": ["Yes", "Yes, allow reading from /etc and /private/etc during this session", "No"],
  webfetch: ["Yes", "Yes, and don't ask again for example.com", "No, and tell Claude what to do differently"],
  "write-tall-scroll": ["Yes", "No"],
  "plan-scroll": ["Yes, manually approve edits"],
};

describe("Claude Code 2.1.339 prompts", () => {
  for (const [name, want] of Object.entries(WANT)) test(`${name}: the real choices`, () => {
    expect(offered(name)).toEqual(want);
    expect(promptUp(screen(`v339-${name}`))).toBe(true);
  });
  test("a tall dialog keeps its hash when the cursor moves, so a tap can press it", () => {
    const first = parsePermission(screen("v339-write-tall-scroll"))!, moved = parsePermission(screen("v339-write-tall-scroll-down"))!;
    expect(moved.hash).toBe(first.hash);
    expect(moved.options.findIndex((o) => o.selected)).toBe(1);
  });
  test("the report hint is not part of the title", () => {
    expect(parsePermission(screen("v339-webfetch"))!.title).toBe("Fetch · from the web-fetch agent");
  });
  test("a tall dialog without its scrollback is a prompt that waits, never a guess", () => {
    expect(parsePermission(screen("v339-write-tall"))).toBeNull();
    expect(promptUp(screen("v339-write-tall"))).toBe(true);
  });
  test("words about Esc in ordinary output are no prompt", () => {
    expect(promptUp("⏺ Press Esc to cancel the run.\n❯ \n")).toBe(false);
  });
});

describe("a card without real choices", () => {
  const no = { id: "no", label: "No" }, yes = { id: "pane:x:0", label: "Yes" };
  test("a terminal notice that offers No alone, or nothing, says so", () => {
    expect(choicesUnread({ terminal: true, options: [no] })).toBe(true);
    expect(choicesUnread({ terminal: true, options: [] })).toBe(true);
    expect(choicesUnread({ terminal: true, options: [yes, no] })).toBe(false);
    expect(choicesUnread({ options: [{ id: "yes", label: "Yes" }, no] })).toBe(false);
  });
});
