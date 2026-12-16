// Work id job 5 backfill (docs/plans/work-id-spec-2026-12-06.md 5.2): work_events from the rows that exist. created = created_at,
// job_linked = owner_links.at, owner_msg = owner_goal_msgs.at, done = done_at, complaints from owner_learned as correction lines.
// reopened and repeat have no history before the log: they start at zero. A second run adds nothing; no goal's updated_at moves.
import { beforeAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-wevb-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { db, useDatabase } = await import("../src/core/db");
const st = await import("../src/net/store");
// the service loads routes.ts first; its modules import each other, so a test that enters at another file loads it first too
await import("../src/net/routes");
const oa = await import("../src/net/ownerAsks");
const bind = await import("../src/net/artifacts/bind");
const bf = await import("../src/net/artifacts/eventsBackfill");

const T0 = Date.parse("2026-12-02T10:00:00Z"), H = 3_600_000;
beforeAll(() => { useDatabase(new Database(":memory:")); st._reset(); oa.ensureSchema(); bind.ensureArtifactSchema(); });

test("backfill writes created, job_linked, owner_msg, done and complaint lines once; updated_at stays", () => {
  const goal = (id: number, status: string, done: number | null) => db().run("INSERT INTO owner_goals (id, source, msg_id, text, status, created_at, updated_at, level_at, done_at) VALUES (?, 'tg', ?, 'an old ask', ?, ?, ?, ?, ?)", [id, `m${id}`, status, T0 + id * H, T0 + 99 * H, T0, done]);
  goal(1, "done", T0 + 5 * H); goal(2, "open", null); goal(3, "dropped", null);
  db().run("INSERT INTO owner_links (goal_id, agent_id, agent, job_id, how, at) VALUES (1, 'a#1', 'a', 1, 'cited', ?), (1, 'b#1', 'b', 1, 'inherited', ?)", [T0 + 2 * H, T0 + 3 * H]);
  db().run("INSERT INTO owner_goal_msgs (goal_id, source, msg_id, role, at) VALUES (1, 'tg', 'm1', 'ask', ?), (1, 'tg', 'm9', 'detail', ?)", [T0 + H, T0 + 4 * H]);
  db().run("CREATE TABLE IF NOT EXISTS owner_learned (goal_id INTEGER NOT NULL, agent_id TEXT NOT NULL, job_id INTEGER NOT NULL, type TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (goal_id, agent_id, job_id, type))");
  db().run("INSERT INTO owner_learned VALUES (1, 'a#1', 1, 'complaint', ?), (1, 'b#1', 1, 'complaint', ?), (1, 'a#1', 1, 'praise', ?)", [T0 + 6 * H, T0 + 6 * H, T0 + 7 * H]);
  oa.chainAdd(2, "tg", "m2", "ask", T0 + 2 * H); // a line the live code already wrote: not written twice
  const stamps = () => db().query("SELECT id, updated_at FROM owner_goals ORDER BY id").all();
  const before = stamps();

  const out = bf.backfillWorkEvents();
  expect(out).toEqual({ created: 3, job_linked: 2, owner_msg: 2, done: 1, complaint: 1 });
  const n = (type: string, goal: number) => (db().query("SELECT count(*) AS n FROM work_events WHERE type = ? AND goal_id = ?").get(type, goal) as { n: number }).n;
  expect([n("created", 1), n("job_linked", 1), n("owner_msg", 1), n("done", 1), n("owner_msg", 2), n("reopened", 1), n("repeat", 1)]).toEqual([1, 2, 3, 1, 1, 0, 0]);
  const c = db().query("SELECT at, data_json FROM work_events WHERE goal_id = 1 AND type = 'owner_msg' AND json_extract(data_json, '$.role') = 'correction'").all() as { at: number; data_json: string }[];
  expect(c.map((r) => [r.at, JSON.parse(r.data_json).backfill])).toEqual([[T0 + 6 * H, true]]);
  expect(db().query("SELECT at FROM work_events WHERE goal_id = 1 AND type = 'done'").get()).toEqual({ at: T0 + 5 * H });

  expect(bf.backfillWorkEvents()).toEqual({ created: 0, job_linked: 0, owner_msg: 0, done: 0, complaint: 0 });
  expect(stamps()).toEqual(before);
});
