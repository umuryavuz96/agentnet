// An api turn that failed opens an api-turn need on the row (needs.ts apiTurnOver); the next good turn clears it. A claude row gets none.
import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-apineed-"));
const { useDatabase, db } = await import("../core/db");
const st = await import("./store");
const { apiTurnOver } = await import("./needs");

beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); st.get("warm-up"); }); // get loads the schema

/** The row the spawn route writes (routes.ts), with its provider, and the snapshot the store reads. */
function agent(id: string, provider: string) {
  db().run("INSERT INTO agents (id, name, gen, spawned_at, provider) VALUES (?, ?, 1, 0, ?)", [id, id.split("#")[0], provider]);
  st.emit({ agent: id, type: "AgentSpawned", data: { id, name: id.split("#")[0], project: "/work/api" }, source: "spawn", ts: 1 });
  st.flush();
}

test("a failed api turn opens the need with its reason; the next good turn clears it", () => {
  agent("api-dev#1", "api");
  apiTurnOver("api-dev#1", "error", "endpoint 500");
  expect(st.get("api-dev#1")?.needs).toMatchObject([{ kind: "api-turn", what: "endpoint", why: "The endpoint failed in the last turn: endpoint 500.", button: null, by: "turn" }]);
  apiTurnOver("api-dev#1", "answer", "fine");
  expect(st.get("api-dev#1")?.needs ?? []).toEqual([]);
});

test("a later failure replaces the reason on the same need", () => {
  agent("api-dev#2", "api");
  apiTurnOver("api-dev#2", "error", "endpoint 500");
  apiTurnOver("api-dev#2", "error", "endpoint answer has no choices");
  const n = st.get("api-dev#2")?.needs ?? [];
  expect(n).toHaveLength(1);
  expect(n[0]!.why).toBe("The endpoint failed in the last turn: endpoint answer has no choices.");
});

test("a claude row gets no api need, whatever its turn said", () => {
  agent("claude-dev#1", "claude-code");
  apiTurnOver("claude-dev#1", "error", "endpoint 500");
  expect(st.get("claude-dev#1")?.needs ?? []).toEqual([]);
});
