// Usage in the agent row of a Gemini agent: the chat file (fixture session) gives cost, context and the request count through the
// live reader, and GET /agents/<name> shows them. No Gemini process, no model call.
import { beforeAll, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-gemini-usage-"));
delete process.env.AGENTNET_GEMINI_HOME;
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../core/db");
const { tracing } = await import("../core/http");
const st = await import("../net/store");
const rt = await import("../net/routes");
const { liveCostSync, _reset } = await import("./liveCost");
const { tailAgent, _resetTail } = await import("../net/transcriptTail");
const { transcriptFileOf } = await import("./index");
const g = await import("./geminiStart");

const SID = "00000000-0000-4000-8000-000000000003";
const app = new Hono(); app.use("*", tracing); const api = new Hono(); rt.agentnetRoutes(api as never); app.route("/api/v1", api);
let rootToken = "";
beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); _reset(); _resetTail();
  rootToken = rt.createAgent({ name: "root", job: "d", by: "t" }).token;
  const m = rt.createAgent({ name: "gem-u", job: "j", boss: "root", by: "t" });
  db().run("UPDATE agents SET provider = ? WHERE id = ?", ["gemini", m.id]);
  const chats = join(g.homeOf("gem-u"), ".gemini", "tmp", "demo", "chats"); mkdirSync(chats, { recursive: true });
  copyFileSync(join(import.meta.dir, "..", "..", "test", "fixtures", "gemini", "session-1.jsonl"), join(chats, `session-2026-12-14T22-29-${SID.slice(0, 8)}.jsonl`));
  st.emit({ agent: m.id, type: "AgentConnected", data: { session: SID, pid: 77 }, source: "mod", ts: 1_800_000_000_000 }); st.flush();
});

test("the chat file of the session is found for the row", () => {
  expect(transcriptFileOf(st.get("gem-u#1")!)).toMatch(/session-.*-00000000\.jsonl$/);
});
test("cost, context and the request count come from the chat file; a record written 3 times counts once", async () => {
  liveCostSync(1_800_000_010_000, st.live(), true); st.flush();
  const s = st.get("gem-u#1")!;
  expect(s.cost).toBeGreaterThan(0);
  expect(s.context?.tokens).toBeGreaterThan(0);
  expect(s.requests).toBe(4); // 6 gemini lines, 4 distinct record ids
  const r = await app.request("/api/v1/agentnet/agents/gem-u", { headers: { authorization: `Bearer ${rootToken}` } });
  const row = ((await r.json()) as { agent: Record<string, any> }).agent;
  expect(row).toMatchObject({ provider: "gemini", own: { cost: true, context: true } });
  expect(row.cost).toBe(s.cost); expect(row.requests).toBe(4); expect(row.context.pct).toBeGreaterThan(0);
});
test("the tailer reads the same file for the provider totals", () => {
  expect(tailAgent("gem-u#1", transcriptFileOf(st.get("gem-u#1")!)!, 1_800_000_020_000)).toBeGreaterThan(0);
});
