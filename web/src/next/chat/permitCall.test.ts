// The permission card names a call the way the tool row of that call does: both go through callOf (src/net/toolName.ts),
// and the card's head reads it with the row's own functions. This runs the real feed parser and the real permit.
import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FeedParser } from "../../../../src/net/feed";
import { addPermit } from "../../../../src/net/permits";
import { connectorOf, permitCall, permitSummary, permitTool, rowName, toolIcon, type ToolItem } from "./toolText";

const dir = mkdtempSync(join(tmpdir(), "permitcall-"));
/** The row the feed makes for one call. */
function row(name: string, input: Record<string, unknown>): ToolItem {
  const f = join(dir, `${Math.random()}.jsonl`); writeFileSync(f, "");
  const p = new FeedParser(f, "a", () => null, 0);
  appendFileSync(f, JSON.stringify({ type: "assistant", uuid: "x", timestamp: "2026-12-02T10:00:00Z", message: { content: [{ type: "tool_use", id: "k", name, input }] } }) + "\n");
  p.update();
  return p.get("k")!;
}
const identity = (i: ToolItem) => ({ connector: connectorOf(i), icon: toolIcon(i), name: rowName(i) });

const CALLS: [string, string, Record<string, unknown>][] = [
  ["an MCP tool with a logo", "mcp__figma__create_session", { fileKey: "AB12cd", description: "Read-only check" }],
  ["an MCP tool of a claude.ai connector", "mcp__claude_ai_Notion__search", { query: "plan" }],
  ["Bash", "Bash", { command: "bun test src/net\nbun run web:build" }],
  ["an unknown MCP tool", "mcp__acme-tools__do_the_thing", { x: 1 }],
  ["an edit", "Edit", { file_path: "/a/b/src/net/feed.ts", old_string: "a", new_string: "b" }],
];

describe("the card and the row name one call alike", () => {
  for (const [what, name, input] of CALLS) {
    test(what, () => {
      const permit = addPermit("a", { tool: name, input });
      expect(identity(permitCall(permit))).toEqual(identity(row(name, input)));
    });
  }
  test("an MCP tool with a logo has its mark, its action and its server", () => {
    const i = permitCall(addPermit("a", { tool: "mcp__figma__create_session", input: { fileKey: "x" } }));
    expect([connectorOf(i), rowName(i)]).toEqual(["figma", { verb: "Create session", object: "Figma" }]);
  });
  test("Bash and an unknown MCP tool have no logo of their own: the row's fallback icon and letter", () => {
    expect(connectorOf(permitCall(addPermit("a", { tool: "Bash", input: { command: "ls -la" } })))).toBeNull();
    const u = permitCall(addPermit("a", { tool: "mcp__acme-tools__do_the_thing", input: {} }));
    expect(rowName(u)).toEqual({ verb: "Do the thing", object: "Acme Tools" });
  });
});

describe("a prompt read from the terminal", () => {
  const dialog = { tool: "terminal", title: "Tool use", reason: "Claude requested permissions to use mcp__fx__create_session, but you haven't granted it yet.", detail: "fx — Create Session Tool: (MCP)\nfileKey: •••\ndescription: \"Read-only check\"\nAbout the fx — Create Session Tool:\nCreate a session." };
  test("the MCP tool is read from the dialog's reason, and names the same call as the row", () => {
    expect(permitTool(dialog)).toBe("mcp__fx__create_session");
    expect(identity(permitCall(dialog))).toEqual(identity(row("mcp__fx__create_session", {})));
  });
  test("its summary is the input fields, not the tool's description", () => {
    expect(permitSummary(permitCall(dialog))).toBe('fileKey: ••• · description: "Read-only check"');
  });
  test("a Bash dialog is Bash; a prompt with no name stays unnamed", () => {
    expect(permitTool({ tool: "terminal", title: "Bash command", detail: "ls", reason: "" })).toBe("Bash");
    expect(permitTool({ tool: "terminal", title: "Tool use", detail: "", reason: "" })).toBe("");
  });
});
