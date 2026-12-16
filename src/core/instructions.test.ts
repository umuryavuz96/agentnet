import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WRITING_RULES, MANUAL_FILE, toolsFor } from "./capabilities";
import { renderInstructions, type InstructionStyle } from "./instructions";

const REPO = join(import.meta.dir, "..", "..");
const style: InstructionStyle = { tool: (id) => `x_${id}`, search: false, maxBytes: 32 * 1024 };

describe("renderInstructions (neutral source, one style per CLI)", () => {
  test("uses the style's tool name for every worker tool and keeps the work rules and the Writing rule", () => {
    const { text } = renderInstructions(style);
    for (const c of toolsFor("worker", false).filter((x) => !/^Old name/.test(x.summary))) expect(text).toContain(`\`x_${c.id}\``);
    expect(text).toContain("**Plan first.**");
    expect(text).toContain(WRITING_RULES);
  });
  test("has no Claude-only text: no mcp__agentnet__ name, no ToolSearch, no director-only rule", () => {
    const { text } = renderInstructions(style);
    expect(text).not.toContain("mcp__agentnet__");
    expect(text).not.toContain("ToolSearch");
    expect(text).not.toContain("Code jobs go to workers");
  });
  test("fits maxBytes and names what it cut", () => {
    const full = renderInstructions(style);
    expect(full.cut).toEqual([]);
    const small = renderInstructions({ ...style, maxBytes: 6000 });
    expect(Buffer.byteLength(small.text)).toBeLessThanOrEqual(6000);
    expect(small.cut.length).toBeGreaterThan(0);
    expect(small.text).toContain("**Plan first.**");
  });
  test("is deterministic", () => { expect(renderInstructions(style).text).toBe(renderInstructions(style).text); });
  test("the Claude manual is untouched: plugin/AGENTNET-MANUAL.md still carries the same work rules, with ToolSearch", () => {
    const m = readFileSync(join(REPO, "plugin", MANUAL_FILE), "utf8");
    expect(m).toContain("Tool names are `mcp__agentnet__<name>`");
    expect(m).toContain("A tool marked deferred is loaded with ToolSearch `select:<name>`.");
  });
});
