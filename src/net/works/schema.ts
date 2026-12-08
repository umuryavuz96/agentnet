// The core tables (docs/plans/sidekick-plan.md 1.3). Tables of the picture and graph jobs live with those jobs
// (pictures.ts PICTURE_DDL, graph.ts GRAPH_DDL) and join through `addWorksDdl`, so no job edits another job's table text.
// Kept apart from model.ts so the web can import the types without the database.
import type { Database } from "bun:sqlite";
import { db, schema } from "../../core/db";

export const WORKS_DDL = [
  // kind and status: docs/plans/sidekick-architecture.md 4.3; only status.ts writes status (an old table gets them from its migration)
  `CREATE TABLE IF NOT EXISTS works (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'active', project TEXT, pinned INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, done_at INTEGER, merged_into INTEGER, kind TEXT NOT NULL DEFAULT 'tracked', status TEXT NOT NULL DEFAULT 'open',
     status_by TEXT, status_reason TEXT, status_at INTEGER, rev INTEGER NOT NULL DEFAULT 1, agent TEXT, parent INTEGER, goal_id INTEGER)`,
  `CREATE TABLE IF NOT EXISTS work_anchors (work_id INTEGER NOT NULL, source TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, ref_json TEXT NOT NULL, at INTEGER NOT NULL,
     PRIMARY KEY (source, kind, key))`,
  `CREATE TABLE IF NOT EXISTS work_chats (work_id INTEGER NOT NULL, agent_id TEXT NOT NULL, agent TEXT NOT NULL, first_item TEXT, last_item TEXT, at INTEGER NOT NULL,
     PRIMARY KEY (work_id, agent_id))`,
  // where the anchor scan and the extractor stopped in each chat (feed item id), so no message is read twice
  `CREATE TABLE IF NOT EXISTS work_cursors (agent_id TEXT NOT NULL, what TEXT NOT NULL, item_id TEXT, at INTEGER NOT NULL, PRIMARY KEY (agent_id, what))`,
  `CREATE TABLE IF NOT EXISTS work_suggestions (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, source TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, item TEXT NOT NULL,
     label TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open', work_id INTEGER, at INTEGER NOT NULL, title TEXT)`,
  "CREATE UNIQUE INDEX IF NOT EXISTS work_suggestions_key ON work_suggestions (agent, source, kind, key)",
  `CREATE TABLE IF NOT EXISTS work_items (id INTEGER PRIMARY KEY AUTOINCREMENT, work_id INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, data_json TEXT NOT NULL DEFAULT '{}',
     state TEXT, ref_json TEXT NOT NULL, replaces INTEGER, by TEXT NOT NULL, at INTEGER NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS work_items_work ON work_items (work_id, id)",
  `CREATE TABLE IF NOT EXISTS refs (id TEXT PRIMARY KEY, work_id INTEGER, kind TEXT NOT NULL, source TEXT NOT NULL, target_json TEXT NOT NULL, selector_json TEXT, version_id TEXT,
     label TEXT NOT NULL, crop_path TEXT, by TEXT NOT NULL, at INTEGER NOT NULL)`,
  "CREATE TABLE IF NOT EXISTS ref_grants (ref_id TEXT NOT NULL, agent_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (ref_id, agent_id))",
  "CREATE TABLE IF NOT EXISTS project_sources (project TEXT NOT NULL, source TEXT NOT NULL, enabled INTEGER NOT NULL, PRIMARY KEY (project, source))",
];

const more: string[] = [];
const migrations: ((d: Database) => void)[] = [];
let ran = false;
/** Another job's tables (PICTURE_DDL, GRAPH_DDL). Safe before or after the first use of the store. */
export function addWorksDdl(...sql: string[]) {
  more.push(...sql);
  if (ran) schema(...sql);
}
/** An additive change to an old table (ALTER TABLE ... ADD COLUMN), run once after the tables exist. */
export function addWorksMigration(fn: (d: Database) => void) {
  migrations.push(fn);
  if (ran) fn(db());
}
/** Registers the core tables and every added list once; importing a module never adds tables. */
export function ensureWorksSchema() {
  if (ran) return;
  ran = true;
  schema(...WORKS_DDL, ...more);
  for (const m of migrations) m(db());
}

// the title an agent gives with its track request (AGENT-995); a row without one came from the old key scan
addWorksMigration((d) => { if (!(d.query("PRAGMA table_info(work_suggestions)").all() as { name: string }[]).some((c) => c.name === "title")) d.run("ALTER TABLE work_suggestions ADD COLUMN title TEXT"); });
