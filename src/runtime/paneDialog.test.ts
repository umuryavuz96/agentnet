// The permission dialog of a Claude Code session, read from its tmux pane and answered with keys (src/net/paneDialog.ts).
// Fixtures in fixtures/dialogs are `tmux capture-pane -p` of a real Claude Code 2.1.333 session, 80 columns, with the
// user name in the paths replaced by one of the same length. mcp-tool-named.txt and bash-path-after-words.txt are 80x24, a session
// started with -n. org-approval-synthetic.txt is SYNTHETIC: the real MCP dialog with the organization's reason line
// added by hand. org-approval-mcp-input.txt is a real Claude Code 2.1.334 MCP dialog with input fields (an ask rule, a plugin
// ahead of agentnet that keeps the classic events), its rule lines and choices replaced by hand with the organization's.
import { describe, expect, test } from "bun:test";
import { parsePermission, pressPermission, promptUp } from "./paneDialog";
import { fakePane, screen } from "../../test/fixtures/dialogs/fake";

const labels = (name: string) => parsePermission(screen(name))!.options.map((o) => o.label);

describe("what the pane shows", () => {
  test("a Bash call an ask rule stopped", () => {
    const d = parsePermission(screen("bash-ask-rule"))!;
    expect(d).toMatchObject({ title: "Bash command", question: "Do you want to proceed?" });
    expect(d.options).toEqual([{ label: "Yes", selected: true }, { label: "No", selected: false }]);
    expect(d.detail).toContain("echo hello-from-scratch");
    expect(d.detail).toContain("Rule Bash(echo:*) from command line arguments says to ask.");
    expect(d.detail).not.toContain("╌");
  });
  test("the don't-ask-again choice and the others, in screen order", () => {
    expect(labels("bash-always")).toEqual(["Yes", "Yes, and don’t ask again for: mkdir *", "Yes, and switch to auto mode · auto mode handles these prompts for you", "No"]);
  });
  test("the tip about auto mode is left out: it points at a choice the chat does not offer, above the command", () => {
    expect(screen("bash-path-after-words")).toContain("Tip: auto mode");
    expect(parsePermission(screen("bash-path-after-words"))!.detail).toBe("Create second-try directory and empty y file\nmkdir -p second-try && touch second-try/y");
  });
  test("a label that wraps is one label", () => {
    expect(labels("write-file")).toEqual(["Yes", "Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)", "No"]);
    expect(parsePermission(screen("write-file"))).toMatchObject({ title: "Create file", question: "Do you want to create note.txt?" });
  });
  test("a path too long for one line is not broken by a space", () => {
    expect(labels("bash-long-path")[1]).toBe("Yes, and don't ask again for mkdir -p made-from-chat and touch made-from-chat/x commands in /private/tmp/claude-501/-Users-exampleuser1-projects-agentnet/a924bd02-cd1d-4557-b980-1617f7864273/scratchpad/scratch-proj");
  });
  test("a path cut after other words on its line is not broken either", () => {
    expect(labels("bash-path-after-words")[1]).toEndWith("commands in /private/tmp/claude-501/-Users-exampleuser1-projects-agentnet/a924bd02-cd1d-4557-b980-1617f7864273/scratchpad/scratch-proj");
  });
  test("an MCP tool, and the same with an organization's reason (synthetic)", () => {
    expect(parsePermission(screen("mcp-tool"))).toMatchObject({ title: "Tool use" });
    expect(parsePermission(screen("mcp-tool"))!.detail).toStartWith("figma — Create New File Tool: (MCP)");
    expect(parsePermission(screen("org-approval-synthetic"))!.detail).toContain("Your organization requires approval for this tool");
    expect(labels("org-approval-synthetic")).toEqual(["Yes", "No"]);
    const org = parsePermission(screen("org-approval-mcp-input"))!;
    expect(org).toMatchObject({ title: "Tool use", question: "Do you want to proceed?" });
    expect(org.detail).toStartWith("fx — Create Session Tool: (MCP)\nfileKey: \"AB12cd\"");
    expect(org.detail).toContain("Your organization requires approval for this tool");
    expect(labels("org-approval-mcp-input")).toEqual(["Yes", "No"]);
  });
  test("AGENT-1268: the owner's organization dialog has a lowercase footer (esc to cancel) and is read and pressed", () => {
    const org = parsePermission(screen("org-approval-lowercase-footer"))!;
    expect(org).toMatchObject({ title: "Tool use", question: "Do you want to proceed?" });
    expect(org.options.map((o) => o.label)).toEqual(["Yes", "No"]);
    expect(org.detail).toContain("Your organization requires approval for this tool");
    expect(org.hash).toBe(parsePermission(screen("org-approval-mcp-input"))!.hash);
    expect(promptUp(screen("org-approval-lowercase-footer"))).toBe(true);
    const p = fakePane(screen("org-approval-lowercase-footer"));
    expect(pressPermission(org.hash, 1, p)).toBe("");
    expect(p.entered).toBe("No");
  });
  test("a session with a name (claude -n, as every agent has) draws its name rule under the dialog", () => {
    expect(screen("mcp-tool-named").trimEnd()).toEndWith(" termdemo ─");
    expect(labels("mcp-tool-named")).toEqual(["Yes", "No"]);
    expect(parsePermission(screen("mcp-tool-named"))!.hash).toBe(parsePermission(screen("mcp-tool"))!.hash);
  });
  test("the same dialog has the same hash with the cursor anywhere, another dialog another", () => {
    const p = fakePane(screen("bash-always")), first = parsePermission(p.text)!.hash;
    p.keys(["Down", "Down"]);
    expect(parsePermission(p.text)!.hash).toBe(first);
    expect(parsePermission(screen("mcp-tool"))!.hash).not.toBe(first);
    expect(parsePermission(screen("org-approval-synthetic"))!.hash).not.toBe(parsePermission(screen("mcp-tool"))!.hash);
  });
  test("no dialog: an idle prompt, and a dialog printed above the input box", () => {
    expect(parsePermission(screen("idle-after"))).toBeNull();
    const box = `${"─".repeat(69)} termdemo ─\n❯ \n${"─".repeat(80)}`;
    expect(parsePermission(`${screen("bash-ask-rule")}\n⏺ That was the file.\n${box}\n  ? for shortcuts\n`)).toBeNull();
    expect(parsePermission(`${screen("bash-ask-rule").trimEnd()}\n${box}\n`)).toBeNull();
  });
  test("a dialog cut at the top, without a cursor or with a gap in its numbers is not read", () => {
    const s = screen("bash-always");
    expect(parsePermission(s.slice(s.indexOf(" Do you want to proceed?")))).toBeNull();
    expect(parsePermission(s.replace("❯ 1.", "  1."))).toBeNull();
    expect(parsePermission(s.replace("   4. No", "   5. No"))).toBeNull();
  });
});

describe("a choice pressed in the pane", () => {
  const hashOf = (s: string) => parsePermission(s)!.hash;
  test("the cursor moves, the screen is checked, then Enter", () => {
    const p = fakePane(screen("bash-always"));
    expect(pressPermission(hashOf(p.text), 3, p)).toBe("");
    expect(p.sent).toEqual([["Down", "Down", "Down"], ["Enter"]]);
    expect(p.entered).toBe("No");
  });
  test("the choice under the cursor takes Enter alone", () => {
    const p = fakePane(screen("bash-always"));
    expect(pressPermission(hashOf(p.text), 0, p)).toBe("");
    expect(p.sent).toEqual([["Enter"]]);
  });
  test("another dialog on screen: no key", () => {
    const p = fakePane(screen("mcp-tool"));
    expect(pressPermission(hashOf(screen("bash-always")), 0, p)).toBe("The terminal screen changed. Nothing was pressed.");
    expect(p.sent).toEqual([]);
  });
  test("no dialog on screen: no key", () => {
    const p = fakePane(screen("idle-after"));
    expect(pressPermission(hashOf(screen("bash-always")), 0, p)).toBe("The terminal shows no permission dialog. Nothing was pressed.");
    expect(p.sent).toEqual([]);
  });
  test("a cursor that does not move: no Enter", () => {
    const p = fakePane(screen("bash-always"), { stuck: true });
    expect(pressPermission(hashOf(p.text), 3, p)).toBe("The cursor did not move to that choice. Nothing was confirmed.");
    expect(p.sent).toEqual([["Down", "Down", "Down"]]);
  });
  test("a dialog that changes while the cursor moves: no Enter", () => {
    const p = fakePane(screen("bash-always"), { next: screen("mcp-tool") });
    expect(pressPermission(hashOf(p.text), 1, p)).toBe("The cursor did not move to that choice. Nothing was confirmed.");
    expect(p.sent).toEqual([["Down"]]);
  });
  test("an Enter the dialog did not take is said", () => {
    const p = fakePane(screen("bash-always"), { deaf: true });
    expect(pressPermission(hashOf(p.text), 0, p)).toBe("Enter was pressed, but the same dialog is still on screen.");
  });
});

// The question Claude Code asks after /model (captured live: root's captures/4-model-dialog.txt).
const SWITCH_DIALOG = screen("model-switch");
test("parsePermission reads the Switch model dialog: title, detail and both options", () => {
  const d = parsePermission(SWITCH_DIALOG)!;
  expect(d.title).toBe("Switch model?"); expect(d.detail).toContain("slower and use more tokens");
  expect(d.options).toEqual([{ label: "Yes, switch to Sonnet 5.5", selected: true }, { label: "No, go back", selected: false }]);
  expect(parsePermission(SWITCH_DIALOG.replace("❯ 1.", "  1.").replace("    2.", "❯ 2."))!.hash).toBe(d.hash); // the cursor does not change the hash
});
test("a screen with no such dialog is no dialog", () => { expect(parsePermission("Haiku 5.5\n❯ \n")).toBeNull(); expect(parsePermission(SWITCH_DIALOG.replace("Switch model?", "Something else"))).toBeNull(); });
for (const title of ["Switch model?", "Change effort level?"]) {
  test(title + " sends only the owner's Enter or Escape", () => {
    for (const [n, key] of ["Enter", "Escape"].entries()) {
      let text = SWITCH_DIALOG.replace("Switch model?", title);
      const sent: string[][] = [];
      expect(pressPermission(parsePermission(text)!.hash, n, {
        capture: () => text, pause() {}, keys(k) { sent.push(k); text = ""; },
      })).toBe("");
      expect(sent).toEqual([[key]]);
    }
  });
}
