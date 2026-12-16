// AGENT-1283: a taken prompt names the Claude settings hooks only for a runtime whose hooks come from Claude settings.
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-act-"));
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../core/db");
const st = await import("./store");
const rt = await import("./routes");
const act = await import("./activity");

useDatabase(new Database(":memory:")); st._reset();
for (const [name, provider] of [["claude-a", "claude"], ["codex-a", "codex"]] as const) { rt.createAgent({ name, by: "t" }); db().run("UPDATE agents SET provider = ? WHERE name = ?", [provider, name]); }
const claudeHook = (_p: string | null) => [{ event: "UserPromptSubmit", command: "/x/corrections_hook.py", name: "corrections_hook" }];

describe("a taken prompt and the hooks it names", () => {
  test("a Claude agent names the configured prompt hook", () => {
    act.promptTaken("claude-a");
    expect(act.activityOf("claude-a", null, "/p", () => "", claudeHook)?.text).toContain("corrections_hook");
  });
  test("a Codex agent names no Claude hook: its row says Sending", () => {
    act.promptTaken("codex-a");
    const l = act.activityOf("codex-a", null, "/p", () => "", claudeHook);
    expect(l?.text).toBe("Sending");
    expect(JSON.stringify(act.mapHookOf("codex-a", null, "/p", () => "", claudeHook))).not.toContain("corrections_hook");
  });
});
