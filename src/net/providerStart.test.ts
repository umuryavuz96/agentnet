import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-pstart-"));
const { bootPrompt } = await import("./providerStart");
const { resolveRuntime } = await import("../runtime");

test("a protocol runtime gets the short boot text: no marker, no pointer to the manual", () => {
  const rt = resolveRuntime({ provider: "antigravity" });
  expect(rt.caps.protocol).toBe("acp");
  const t = bootPrompt("a-1", "boss", "do x", !!rt.caps.protocol);
  expect(t).toBe("You are a-1 on agentnet (boss: boss). Your job: do x. Use the agentnet tools and report to your boss when done.");
  expect(t).not.toContain("agentnet:boot");
  expect(t).not.toContain("Read your instructions");
});

test("a terminal runtime keeps the boot marker and the pointer", () => {
  expect(bootPrompt("a-1", "boss", "do x", !!resolveRuntime({ provider: "claude-code" }).caps.protocol)).toContain("[agentnet:boot]");
});
