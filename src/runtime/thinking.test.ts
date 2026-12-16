import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { directorCommand } from "../net/director";
import { saveThinking, showThinking, thinkingSettings, THINKING_KEY } from "./thinking";

const old = process.env.AGENTNET_SPAWN_FILE;
const fresh = () => { process.env.AGENTNET_SPAWN_FILE = join(mkdtempSync(join(tmpdir(), "think-")), "spawn.json"); };
afterEach(() => { if (old === undefined) delete process.env.AGENTNET_SPAWN_FILE; else process.env.AGENTNET_SPAWN_FILE = old; });

describe("Show thinking in chats", () => {
  test("on by default; the claude setting is showThinkingSummaries", () => {
    fresh();
    expect(THINKING_KEY).toBe("showThinkingSummaries");
    expect(showThinking()).toBe(true);
    expect(JSON.parse(thinkingSettings()!)).toEqual({ showThinkingSummaries: true });
  });
  test("off: no --settings value; on again: back", () => {
    fresh();
    saveThinking(false);
    expect(showThinking()).toBe(false);
    expect(thinkingSettings()).toBeNull();
    saveThinking(true);
    expect(showThinking()).toBe(true);
  });
  test("it keeps the compact window in the same file", async () => {
    fresh();
    const { saveCompact, readCompact } = await import("../net/compact");
    saveCompact({ default: "200k" }); saveThinking(false);
    expect(readCompact().default).toBe("200k");
    saveCompact({ default: "250k" });
    expect(showThinking()).toBe(false);
  });
  test("the director starts claude with the setting, and not when it is off", () => {
    fresh();
    expect(directorCommand("/w", { mode: "clean" })).toContain(`"showThinkingSummaries":true`);
    saveThinking(false);
    expect(directorCommand("/w", { mode: "clean" })).not.toContain("showThinkingSummaries"); // the status line stays in --settings
  });
});
