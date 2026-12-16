// AGENT-1292: every model row with an id has a size class, so the router can rank models of any provider by tier.
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-size-"));
process.env.AGENTNET_CODEX_HOME = mkdtempSync(join(tmpdir(), "an-size-cx-")); // no live Codex cache: the fallback rows
process.env.AGENTNET_CODEX_ACCOUNT_HOME = process.env.AGENTNET_CODEX_HOME;
const { runtimes } =await import("../src/runtime/index");
const { SIZES } = await import("../src/runtime/types");

test("every runtime model row with an id has a size in SIZES", () => {
  const rts = runtimes();
  expect(rts.length).toBeGreaterThan(0);
  for (const rt of rts) for (const m of rt.models().filter((r) => r.id)) expect({ kind: rt.kind, id: m.id, ok: SIZES.includes(m.size as never) }).toEqual({ kind: rt.kind, id: m.id, ok: true });
});

test("the shipped families keep their vendor tier", () => {
  const by = (kind: string, id: string) => runtimes().find((r) => r.kind === kind)!.models().find((m) => m.id === id)?.size;
  expect(by("claude-code", "claude-haiku-5-5")).toBe("small");
  expect(by("claude-code", "claude-sonnet-5-5")).toBe("medium");
  expect(by("claude-code", "claude-opus-5-5")).toBe("big");
  expect(by("claude-code", "claude-fable-5-2")).toBe("top");
  expect(by("antigravity", "gemini-4-hydrogen-high")).toBe("small");
});
