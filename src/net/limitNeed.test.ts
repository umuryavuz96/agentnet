// A provider limit or busy turn opens its own need, named by the runtime's label; the next good turn clears it.
import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-limitneed-"));
const { useDatabase, db } = await import("../core/db");
const st = await import("./store");
const { limitTurnOver, limitEvent } = await import("./needs");
const { readRuntime } = await import("../runtime");
const { labelOf } = await import("../runtime/providerMeta");

beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); st.get("warm-up"); });

function agent(id: string, provider: string) {
  db().run("INSERT INTO agents (id, name, gen, spawned_at, provider) VALUES (?, ?, 1, 0, ?)", [id, id.split("#")[0], provider]);
  st.emit({ agent: id, type: "AgentSpawned", data: { id, name: id.split("#")[0], project: "/work/x" }, source: "spawn", ts: 1 });
  st.flush();
}

test("a usage limit opens the need with the provider's words and the reset; a good turn clears it", () => {
  agent("codex-dev#1", "codex");
  limitTurnOver("codex-dev#1", { text: "You’ve hit your usage limit.\n Try again at 3:05 PM.", resetsAt: 1_797_366_300_000 });
  expect(st.get("codex-dev#1")?.needs).toMatchObject([{ kind: "usage-limit", what: labelOf(readRuntime({ provider: "codex" })), why: "You’ve hit your usage limit. Try again at 3:05 PM.", button: null, by: "turn", until: 1_797_366_300_000 }]);
  limitTurnOver("codex-dev#1", null);
  expect(st.get("codex-dev#1")?.needs ?? []).toEqual([]);
});

test("busy attempts count consecutively and clear on a good turn", () => {
  agent("codex-dev#busy", "codex");
  limitTurnOver("codex-dev#busy", { kind: "busy", text: "The server is overloaded" });
  expect(st.get("codex-dev#busy")?.needs).toMatchObject([{ kind: "busy", what: labelOf(readRuntime({ provider: "codex" })), attempt: 1 }]);
  limitTurnOver("codex-dev#busy", { kind: "busy", text: "The server is overloaded" });
  expect(st.get("codex-dev#busy")?.needs).toMatchObject([{ kind: "busy", attempt: 2 }]);
  limitTurnOver("codex-dev#busy", null);
  expect(st.get("codex-dev#busy")?.needs ?? []).toEqual([]);
});

test("a limit with no reset has no until", () => {
  agent("agy-dev#1", "antigravity");
  limitTurnOver("agy-dev#1", { text: "5-hour usage limit reached" });
  const n = st.get("agy-dev#1")?.needs ?? [];
  expect(n).toHaveLength(1);
  expect(n[0]!.until).toBeUndefined();
  expect(n[0]!.why).toBe("5-hour usage limit reached."); // a sentence of its own: the action follows it
});

test("the /events reader: a TurnEnded or TurnFailed with a limit opens it; an answer clears it; other events do nothing", () => {
  agent("codex-dev#2", "codex");
  limitEvent("codex-dev#2", { type: "ToolStarted", data: { limit: { text: "x" } } });
  expect(st.get("codex-dev#2")?.needs ?? []).toEqual([]);
  limitEvent("codex-dev#2", { type: "TurnEnded", data: { reason: "error", limit: { text: "You’ve hit your usage limit." } } });
  expect(st.get("codex-dev#2")?.needs?.[0]?.why).toBe("You’ve hit your usage limit.");
  limitEvent("codex-dev#2", { type: "TurnEnded", data: { reason: "interrupted-by-owner" } });
  expect(st.get("codex-dev#2")?.needs).toHaveLength(1);
  limitEvent("codex-dev#2", { type: "TurnEnded", data: { reason: "answer" } });
  expect(st.get("codex-dev#2")?.needs ?? []).toEqual([]);
  limitEvent("codex-dev#2", { type: "TurnEnded", data: { reason: "error", limit: { kind: "busy", text: "No capacity available" } } });
  expect(st.get("codex-dev#2")?.needs?.[0]).toMatchObject({ kind: "busy", attempt: 1 });
  limitEvent("codex-dev#2", { type: "TurnEnded", data: { reason: "answer" } });
  expect(st.get("codex-dev#2")?.needs ?? []).toEqual([]);
  agent("claude-dev#2", "claude-code");
  limitEvent("claude-dev#2", { type: "TurnFailed", data: { error: "rate_limit", limit: { text: "You've hit your limit · resets 3pm" } } });
  expect(st.get("claude-dev#2")?.needs?.[0]).toMatchObject({ kind: "usage-limit", why: "You've hit your limit · resets 3pm." });
});
