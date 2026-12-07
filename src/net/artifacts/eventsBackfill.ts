// work_events backfill (docs/plans/work-id-spec-2026-12-06.md 5.2): the lines the log would hold if it had run from the start, read from
// the rows that exist. created = owner_goals.created_at, job_linked = owner_links.at, owner_msg = owner_goal_msgs.at, done = done_at of a
// goal that is done now, and each owner complaint (owner_learned, one per goal and time) as an owner_msg line with role correction.
// reopened and repeat have no history before the log: they start at zero. Each line carries data.backfill = true. A line that is
// already there is not written again, so a second run adds nothing. It only inserts into work_events: owner_goals is never written.
import { db } from "../../core/db";
import { ensureArtifactSchema } from "./bind";

export interface BackfillCounts { created: number; job_linked: number; owner_msg: number; done: number; complaint: number }

export function backfillWorkEvents(): BackfillCounts {
  ensureArtifactSchema();
  const run = (sql: string) => db().run(sql).changes;
  const created = run(`INSERT INTO work_events (goal_id, type, at, data_json)
    SELECT g.id, 'created', g.created_at, json_object('source', g.source, 'backfill', json('true')) FROM owner_goals g
    WHERE NOT EXISTS (SELECT 1 FROM work_events e WHERE e.goal_id = g.id AND e.type = 'created')`);
  const job_linked = run(`INSERT INTO work_events (goal_id, type, at, agent_id, job_id, data_json)
    SELECT l.goal_id, 'job_linked', l.at, l.agent_id, l.job_id, json_object('how', l.how, 'backfill', json('true')) FROM owner_links l
    WHERE NOT EXISTS (SELECT 1 FROM work_events e WHERE e.goal_id = l.goal_id AND e.type = 'job_linked' AND e.agent_id = l.agent_id AND e.job_id = l.job_id)`);
  const owner_msg = run(`INSERT INTO work_events (goal_id, type, at, data_json)
    SELECT m.goal_id, 'owner_msg', m.at, json_object('source', m.source, 'msg_id', m.msg_id, 'role', m.role, 'backfill', json('true')) FROM owner_goal_msgs m
    WHERE NOT EXISTS (SELECT 1 FROM work_events e WHERE e.goal_id = m.goal_id AND e.type = 'owner_msg'
      AND json_extract(e.data_json, '$.source') = m.source AND json_extract(e.data_json, '$.msg_id') = m.msg_id)`);
  const done = run(`INSERT INTO work_events (goal_id, type, at, data_json)
    SELECT g.id, 'done', g.done_at, json_object('backfill', json('true')) FROM owner_goals g
    WHERE g.status = 'done' AND g.done_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM work_events e WHERE e.goal_id = g.id AND e.type = 'done')`);
  let complaint = 0;
  try { // owner_learned is made by ownerLearn.ts on first use: an old database may not have it
    complaint = run(`INSERT INTO work_events (goal_id, type, at, data_json)
      SELECT DISTINCT l.goal_id, 'owner_msg', l.at, json_object('source', 'owner_learned', 'role', 'correction', 'backfill', json('true')) FROM owner_learned l
      WHERE l.type = 'complaint' AND NOT EXISTS (SELECT 1 FROM work_events e WHERE e.goal_id = l.goal_id AND e.type = 'owner_msg' AND e.at = l.at
        AND json_extract(e.data_json, '$.role') = 'correction')`);
  } catch { /* no owner_learned table */ }
  return { created, job_linked, owner_msg, done, complaint };
}
