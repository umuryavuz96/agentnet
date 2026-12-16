import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-pstart-"));
const { bootPrompt } = await import("./providerStart");
const { resolveRuntime } = await import("../runtime");
const { INSTRUCTION_FILES } = await import("../runtime/instructions");

test("a protocol runtime gets the short boot text: no marker, no pointer to the manual", () => {
  const rt = resolveRuntime({ provider: "antigravity" });
  expect(rt.caps.protocol).toBe("acp");
  const t = bootPrompt("a-1", "boss", "do x", !!rt.caps.protocol, true);
  expect(t).toStartWith("You are a-1 on agentnet (boss: boss). Your job: do x. Messages from the owner and your boss reach you as new prompts: do not poll the inbox. Use the agentnet tools only when the work needs them, and report to your boss when the job is done.");
  expect(t).not.toContain("agentnet:boot");
  expect(t).not.toContain("Read your instructions");
  expect(t).toContain("MANUAL-SHORT.md"); // the short manual, from one source
  expect(t).not.toContain("AGENTNET-MANUAL.md"); // never the 45 KB manual
  expect(t).not.toContain("whole");
});

test("a terminal runtime keeps the boot marker and the pointer", () => {
  expect(bootPrompt("a-1", "boss", "do x", !!resolveRuntime({ provider: "claude-code" }).caps.protocol)).toContain("[agentnet:boot]");
});

test("the pointer shows only for a runtime with no instruction file", () => {
  const base = "You are a-1 on agentnet (boss: boss). Your job: do x. Messages from the owner and your boss reach you as new prompts: do not poll the inbox. Use the agentnet tools only when the work needs them, and report to your boss when the job is done.";
  expect(bootPrompt("a-1", "boss", "do x", true, false)).toBe(base); // Codex: AGENTS.md has the rules already
  expect(bootPrompt("a-1", "boss", "do x", true, true)).toContain("MANUAL-SHORT.md"); // agy
  expect(INSTRUCTION_FILES).toHaveProperty(resolveRuntime({ provider: "codex" }).kind);
  expect(INSTRUCTION_FILES).not.toHaveProperty(resolveRuntime({ provider: "antigravity" }).kind);
});

test("a protocol first prompt carries the goal and the brief text; a long brief is cut (AGENT-1288)", async () => {
  const { writeFileSync } = await import("node:fs");
  const f = join(mkdtempSync(join(tmpdir(), "an-brief-")), "brief.md");
  writeFileSync(f, "# Brief\nreply PONG");
  const t = bootPrompt("a-1", "boss", "probe", true, false, "reply PONG to root then stop", f);
  expect(t).toContain("Your job: probe.");
  expect(t).toContain("Goal (what done looks like): reply PONG to root then stop");
  expect(t).toContain(`Your brief is ${f}. Its text:\n# Brief\nreply PONG`);
  writeFileSync(f, "x".repeat(12000) + "TAIL");
  const c = bootPrompt("a-1", "boss", "probe", true, false, null, f);
  expect(c).toContain("(cut at 12000 characters: read the file for the rest)");
  expect(c).not.toContain("TAIL");
  expect(bootPrompt("a-1", "boss", "probe", true)).not.toContain("Goal (what");
});
