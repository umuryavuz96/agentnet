// The permission dialog of a Claude Code session, read from its tmux pane and answered with keys (src/net/paneDialog.ts).
// Fixtures in fixtures/dialogs are `tmux capture-pane -p` of a real Claude Code 2.1.333 session, 80 columns, with the
// user name in the paths replaced by one of the same length. mcp-tool-named.txt and bash-path-after-words.txt are 80x24, a session
// started with -n. org-approval-synthetic.txt is SYNTHETIC: the real MCP dialog with the organization's reason line
// added by hand. org-approval-mcp-input.txt is a real Claude Code 2.1.334 MCP dialog with input fields (an ask rule, a plugin
// ahead of agentnet that keeps the classic events), its rule lines and choices replaced by hand with the organization's.
import { describe, expect, test } from "bun:test";
import { parsePermission, pressPermission, promptLast, promptUp } from "./paneDialog";
import { fakeChoicePane, fakePane, screen } from "../../test/fixtures/dialogs/fake";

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

// A question Claude Code asks before it connects (AGENT-1322, seen 17 Dec: "Managed settings require approval"). Its choices have
// no numbers and its footer is "enter to select · esc to exit". start-managed-settings*.txt are SYNTHETIC: the owner's text of that
// screen with a made-up endpoint, at 110 and 70 columns.
describe("a start question with unnumbered choices", () => {
  const WIDE = screen("start-managed-settings"), NARROW = screen("start-managed-settings-narrow");
  test("the title, the whole text and the real choices; the cursor starts on No", () => {
    const d = parsePermission(WIDE)!;
    expect(d.title).toBe("Managed settings require approval");
    expect(d.options).toEqual([{ label: "No, exit Claude Code", selected: true }, { label: "Yes, I trust these settings", selected: false }]);
    expect(d.detail).toBe([
      "Your organization has configured Claude Code to send telemetry to the destination below. Depending on your organization's settings, this can include the content of your prompts and responses.",
      "", "Telemetry destination:", "  · OTEL_EXPORTER_OTLP_ENDPOINT=https://telemetry.example.test", "",
      "Only accept if you recognize this as your organization's telemetry collector.", "",
      "Approving applies: env var ×1 — this redirects where telemetry from this machine is sent.",
    ].join("\n"));
  });
  test("a narrow screen wraps the text, and the same text is read", () => {
    const wide = parsePermission(WIDE)!, narrow = parsePermission(NARROW)!;
    expect(narrow.detail).toBe(wide.detail);
    expect(narrow.options).toEqual(wide.options);
  });
  test("the cursor does not change the hash, other words do", () => {
    const d = parsePermission(WIDE)!;
    expect(parsePermission(WIDE.replace(" ❯ No, exit", "   No, exit").replace("   Yes, I trust", " ❯ Yes, I trust"))!.hash).toBe(d.hash);
    expect(parsePermission(WIDE.replace("telemetry.example.test", "other.example.test"))!.hash).not.toBe(d.hash);
    expect(parsePermission(WIDE.replace("Yes, I trust these settings", "Yes, I trust other settings"))!.hash).not.toBe(d.hash);
  });
  test("it counts only as the whole bottom of the screen", () => {
    const box = `${"─".repeat(40)}\n❯ \n${"─".repeat(40)}\n  ? for shortcuts\n`;
    expect(parsePermission(`${WIDE.trimEnd()}\n${box}`)).toBeNull(); // printed in output, the session went on
    expect(parsePermission(`${WIDE.trimEnd()}\n⏺ That was the text.\n`)).toBeNull();
    expect(parsePermission(WIDE.replace(" enter to select · esc to exit", " enter to select"))).toBeNull(); // no footer
    expect(parsePermission(WIDE.replace(/^─+\n/, ""))).toBeNull(); // no rule above the title
    expect(parsePermission(WIDE.replace(" ❯ No", "   No"))).toBeNull(); // no cursor
    expect(parsePermission(WIDE.replace("   Yes, I trust", " ❯ Yes, I trust"))).toBeNull(); // two cursors
    expect(parsePermission(WIDE.replace("   Yes, I trust these settings\n", ""))).toBeNull(); // one choice
    expect(parsePermission(WIDE.replace(" ❯ No,", " ❯ 1. No,").replace("   Yes,", "   2. Yes,"))).toBeNull(); // numbered: another reader's
  });
  test("a text a session prints that has the same words is no dialog", () => {
    const printed = ["⏺ The file says:", ...WIDE.split("\n").slice(1, -3)].join("\n");
    expect(parsePermission(printed)).toBeNull();
    expect(parsePermission(`${printed}\n\n enter to select · esc to exit\n`)).toBeNull(); // the choices are text, not rows with one cursor
  });
  test("a choice as wide as the screen may have wrapped: none is read", () => {
    const long = ` ❯ No, exit ${"x".repeat(120)}`;
    expect(parsePermission(WIDE.replace(" ❯ No, exit Claude Code", long))).toBeNull();
    expect(promptUp(WIDE.replace(" ❯ No, exit Claude Code", long))).toBe(true); // a prompt waits, though it is not read
  });
  test("promptLast needs the footer as the last line: a line printed after it is no prompt", () => {
    expect(promptLast(WIDE)).toBe(true);
    expect(promptLast(`${WIDE}\nsome text printed after`)).toBe(false);
    expect(promptLast(`${WIDE}\n❯ \n${"─".repeat(40)}\n  ? for shortcuts\n`)).toBe(false);
  });
  test("promptUp sees the footer", () => { expect(promptUp(WIDE)).toBe(true); expect(promptUp(`${WIDE}\n❯ \n${"─".repeat(40)}\n  ? for shortcuts\n`)).toBe(false); });
  test("a tap presses the choice after a look: Down then Enter for the second", () => {
    const p = fakeChoicePane(WIDE), hash = parsePermission(WIDE)!.hash;
    expect(pressPermission(hash, 1, p)).toBe("");
    expect(p.sent).toEqual([["Down"], ["Enter"]]);
    expect(p.entered).toBe("Yes, I trust these settings");
  });
  test("a tap on the first choice sends Enter alone", () => {
    const p = fakeChoicePane(WIDE);
    expect(pressPermission(parsePermission(WIDE)!.hash, 0, p)).toBe("");
    expect(p.sent).toEqual([["Enter"]]);
    expect(p.entered).toBe("No, exit Claude Code");
  });
  test("a changed screen gets no key", () => {
    const p = fakeChoicePane(WIDE.replace("telemetry.example.test", "other.example.test"));
    expect(pressPermission(parsePermission(WIDE)!.hash, 1, p)).toBe("The terminal screen changed. Nothing was pressed.");
    const gone = fakeChoicePane(screen("idle-after"));
    expect(pressPermission(parsePermission(WIDE)!.hash, 1, gone)).toBe("The terminal shows no permission dialog. Nothing was pressed.");
    expect(p.sent).toEqual([]); expect(gone.sent).toEqual([]);
  });
  test("a cursor that does not move gets no Enter", () => {
    const p = fakeChoicePane(WIDE, { stuck: true });
    expect(pressPermission(parsePermission(WIDE)!.hash, 1, p)).toBe("The cursor did not move to that choice. Nothing was confirmed.");
    expect(p.sent).toEqual([["Down"]]);
  });
});
