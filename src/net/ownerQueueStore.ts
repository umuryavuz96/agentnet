// The owner's chat queue (ownerPlugin.ts) in SQLite, so a held prompt outlives a service restart: owner_queue holds the items
// not yet handed to the plugin, in order; owner_taken the nonces the plugin took, kept TAKEN_TTL (BRIEF-queue-lost-message-2026-12-03).
import { db, schema } from "../core/db";
import { TAKEN_TTL, type OwnerItem, type OwnerStore } from "./ownerPlugin";

let ddl = false;
const ensure = () => {
  if (ddl) return; ddl = true;
  schema(
    "CREATE TABLE IF NOT EXISTS owner_queue (seq INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, nonce TEXT, text TEXT NOT NULL, at INTEGER NOT NULL, go INTEGER NOT NULL DEFAULT 0)",
    "CREATE TABLE IF NOT EXISTS owner_taken (agent TEXT NOT NULL, nonce TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (agent, nonce))");
};

export const ownerQueueStore: OwnerStore = {
  load(now = Date.now()) {
    ensure();
    db().run("DELETE FROM owner_taken WHERE at < ?", [now - TAKEN_TTL]);
    const queue = (db().query("SELECT agent, nonce, text, at, go FROM owner_queue ORDER BY seq").all() as { agent: string; nonce: string | null; text: string; at: number; go: number }[])
      .map((r) => ({ agent: r.agent, item: { nonce: r.nonce, text: r.text, at: r.at, ...(r.go ? { go: true } : {}) } as OwnerItem }));
    const taken = db().query("SELECT agent, nonce, at FROM owner_taken").all() as { agent: string; nonce: string; at: number }[];
    return { queue, taken };
  },
  save(name, items) {
    ensure();
    db().transaction(() => {
      db().run("DELETE FROM owner_queue WHERE agent = ?", [name]);
      for (const i of items) db().run("INSERT INTO owner_queue (agent, nonce, text, at, go) VALUES (?, ?, ?, ?, ?)", [name, i.nonce, i.text, i.at, i.go ? 1 : 0]);
    })();
  },
  took(name, nonce, at) { ensure(); db().run("INSERT OR REPLACE INTO owner_taken (agent, nonce, at) VALUES (?, ?, ?)", [name, nonce, at]); },
};
