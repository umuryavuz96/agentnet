// A hook the plugin timed around a tool call reaches that call's step, though the transcript has no line for it (PreToolUse and
// PostToolUse hooks that print nothing leave none), and it is still there after a restart.
import { afterAll, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tmp = mkdtempSync(join(tmpdir(), "an-hookspans-"));
const ENV = ["AGENTNET_HOME", "HOME", "CLAUDE_SETTINGS_FILE", "AGENTNET_CLAUDE_HOME"], old: Record<string, string | undefined> = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
afterAll(() => { for (const k of ENV) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
process.env.AGENTNET_HOME = join(tmp, "agentnet"); process.env.HOME = join(tmp, "home"); process.env.AGENTNET_CLAUDE_HOME = join(tmp, "claude");
mkdirSync(join(process.env.HOME, ".claude"), { recursive: true });
writeFileSync(join(process.env.HOME, ".claude", "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "/opt/hooks/guard-bash.py" }] }], PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "/opt/hooks/note-run.sh" }] }] } }));
process.env.CLAUDE_SETTINGS_FILE = join(tmp, "base.json"); writeFileSync(process.env.CLAUDE_SETTINGS_FILE, "{}");
const { setActivity, clearActivity } = await import("../net/activity");
const { FeedParser } = await import("../net/feed");
const { spanRunsOf, _forget } = await import("./hookSpans");
const { dir } = await import("../core/config"); // the data dir the module really writes to: config reads AGENTNET_HOME once per test process
const none = () => null;

const call = (use: string) => JSON.stringify({ type: "assistant", uuid: `a-${use}`, timestamp: "2026-12-02T10:00:00Z", message: { content: [{ type: "tool_use", id: use, name: "Bash", input: { command: "ls" } }] } }) + "\n";
const result = (use: string) => JSON.stringify({ type: "user", uuid: `r-${use}`, timestamp: "2026-12-02T10:00:01Z", message: { content: [{ type: "tool_result", tool_use_id: use, content: "ok" }] } }) + "\n";
/** A hook span of one call, open then ended, as the plugin posts it. */
function span(agent: string, boot: string, seq: number, use: string, event: string) {
  setActivity(agent, boot, seq, [{ id: `hook:${seq}`, kind: "hook", event, tool: "Bash", use, since: Date.now() - 40 }]);
  setActivity(agent, boot, seq + 1, []);
}

test("a finished hook span is kept by tool_use_id and shows as a row of that call's step", () => {
  const f = join(tmp, "a.jsonl"); writeFileSync(f, call("toolu_1") + result("toolu_1"));
  const p = new FeedParser(f, "spanner", none, 0); p.update();
  expect(p.get("toolu_1")!.hooks).toBeUndefined(); // the transcript has no hook line
  span("spanner", "b1", 1, "toolu_1", "PreToolUse"); span("spanner", "b1", 3, "toolu_1", "PostToolUse");
  expect(spanRunsOf("spanner").calls.get("toolu_1")).toHaveLength(2);
  p.update();
  const hooks = p.get("toolu_1")!.hooks!;
  expect(hooks.map((h) => [h.event, h.name, h.state])).toEqual([["PreToolUse", expect.stringMatching(/guard-bash/), "ok"], ["PostToolUse", expect.stringMatching(/note-run/), "ok"]]);
  expect(hooks[0]!.ms).toBeGreaterThanOrEqual(0); expect(hooks[0]!.tool).toBe("Bash");
  const again = p.changedSince(p.cursor); p.update(); expect(p.changedSince(p.cursor).items).toHaveLength(0); expect(again.items).toHaveLength(0); // read twice: no second row
  clearActivity("spanner");
});

test("a span that ends before the transcript has the call is attached when the call arrives", () => {
  const f = join(tmp, "b.jsonl"); writeFileSync(f, "");
  const p = new FeedParser(f, "early", none, 0); p.update();
  span("early", "b2", 1, "toolu_2", "PreToolUse");
  p.update();
  appendFileSync(f, call("toolu_2")); p.update();
  expect(p.get("toolu_2")!.hooks).toHaveLength(1);
  clearActivity("early");
});

test("the spans survive a restart and a second reader, and a hook the transcript already has is not doubled", async () => {
  span("kept", "b3", 1, "toolu_3", "PreToolUse");
  const saved = join(dir("data"), "hook-spans", "kept.json");
  for (let i = 0; i < 100 && !existsSync(saved); i++) await Bun.sleep(50); // the write is a moment after the run
  _forget(); // the file is written; memory is gone
  expect(spanRunsOf("kept").calls.get("toolu_3")).toHaveLength(1);
  const f = join(tmp, "c.jsonl");
  const said = JSON.stringify({ type: "attachment", uuid: "h1", timestamp: "2026-12-02T10:00:00Z", attachment: { type: "hook_success", hookEvent: "PreToolUse", toolUseID: "toolu_3", command: "/opt/hooks/guard-bash.py", durationMs: 12, stdout: "noted" } }) + "\n";
  writeFileSync(f, call("toolu_3") + said);
  const p = new FeedParser(f, "kept", none, 0); p.update();
  expect(p.get("toolu_3")!.hooks!.filter((h) => h.event === "PreToolUse")).toHaveLength(1);
  expect(p.get("toolu_3")!.hooks![0]!.said).toBe("noted"); // the transcript's row stands
  clearActivity("kept");
});
