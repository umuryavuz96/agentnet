// AGENT-1103: a service on a copied or moved database starts no agent by itself until the user says so; every normal restart still does.
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-homemark-"));
const { Database } = await import("bun:sqlite");
const { db, useDatabase } = await import("../core/db");
const { ROOT } = await import("../core/config");
const { realOf } = await import("../core/paths");
const store = await import("./store"), routes = await import("./routes"), imp = await import("./agent-import"), hm = await import("./homeMark"), { health } = await import("./health");

const tmp = mkdtempSync(join(tmpdir(), "sd-homemark-db-")), real = { ...imp.importSeams }, HERE = realOf(ROOT)!, OTHER = "/Users/someone/agentnet-data";
let n = 0, file = "", started: string[] = [], sessions = new Set<string>();
/** The service starts on this database file: nothing of the last run is in memory. */
const open = (f: string) => { const d = new Database(f, { create: true }); d.run("DROP TABLE IF EXISTS library_prompts"); return useDatabase(d); }; // after its own tests, library.ts adds a column at every open in this process
const boot = async (f = file) => { hm._reset(); open(f); store._reset(); store.ensureSchema(); started = []; return imp.restartStanding(); };
const agent = (name: string, standing = true) => { const a = routes.createAgent({ name, job: "j", boss: "root", by: "root", standing }); sessions.add(`agentnet-${name}`); return a; };
/** A copy of the database file, as a backup or a test makes it. `from`: the home whose files its rows name. */
const copied = (from = OTHER) => { store.flush(); db().run("PRAGMA wal_checkpoint(TRUNCATE)"); const f = join(tmp, `copy-${n++}.db`); copyFileSync(file, f); const d = new Database(f); d.run("UPDATE home_mark SET home = ?", [from]); d.run("UPDATE agents SET token_file = replace(replace(token_file, ?, ?), ?, ?)", [HERE, from, ROOT, from]); d.close(); return f; };
const ids = () => db().query("SELECT name FROM agents WHERE archived_at IS NULL AND standing = 1 AND director = 0").all().length;

beforeEach(async () => {
  Object.assign(imp.importSeams, { hasSession: (s: string) => sessions.has(s), spawn: async (d: { name: string }) => { started.push(d.name); agent(d.name); return { ok: true }; } });
  file = join(tmp, `own-${n++}.db`); sessions = new Set(); await boot();
  routes.createAgent({ name: "root", job: "r", by: "root", standing: true }); agent("keeper-1"); agent("keeper-2"); agent("helper-1", false); store.flush();
});
afterEach(() => { hm._reset(); Object.assign(imp.importSeams, real); });
afterAll(() => { useDatabase(new Database(":memory:")); store._reset(); rmSync(tmp, { recursive: true, force: true }); }); // no other file works on a copy

test("a restart of the service leaves running agents alone and holds nothing", async () => {
  expect(await boot()).toEqual([]); expect(hm.foreignHome()).toBeNull(); expect(health().held).toBeUndefined();
  sessions.delete("agentnet-keeper-2"); expect(await boot()).toEqual(["keeper-2"]); // the one whose session is gone comes back
});
test("a start of the machine brings every standing agent back, also a second time", async () => {
  for (let i = 0; i < 2; i++) { sessions.clear(); expect(await boot()).toEqual(["keeper-1", "keeper-2"]); expect(started).toEqual(["keeper-1", "keeper-2"]); store.flush(); }
});
test("a database from before the mark: its own agents come back, and from then on it knows its folder", async () => {
  db().run("DROP TABLE home_mark"); sessions.clear();
  expect(await boot()).toEqual(["keeper-1", "keeper-2"]); expect((db().query("SELECT home FROM home_mark").get() as { home: string }).home).toBe(HERE);
});
test("a copy starts no agent at any start, and says so in one line", async () => {
  const f = copied(); sessions.clear();
  for (let i = 0; i < 2; i++) { expect(await boot(f)).toEqual([]); expect(started).toEqual([]); }
  expect(health().held).toBe(`This database belongs to another agentnet folder (${OTHER}), so no agent starts by itself here. To start its agents from this folder: agentnet claim-home`);
});
test("a copy of a database from before the mark is seen by the files its agents name", async () => {
  const f = copied(), d = new Database(f); d.run("DROP TABLE home_mark"); d.close(); sessions.clear();
  expect(await boot(f)).toEqual([]); expect(hm.foreignHome()).toBe(OTHER); expect(await boot(f)).toEqual([]);
});
test("the user says so once: the agents that waited start, also when the sweep closed them meanwhile, and the next start is a normal one", async () => {
  const f = copied(); sessions.clear(); await boot(f);
  for (const s of store.live()) if (s.name.startsWith("keeper")) store.emit({ agent: s.id, type: "AgentGone", data: { reason: "lost" }, source: "service", ts: Date.now() }); store.flush();
  expect(hm.claimHome()).toBe(OTHER); expect(hm.claimHome()).toBeNull(); expect(health().held).toBeUndefined();
  hm.whenClaimed(() => imp.restartStanding(), 5); await Bun.sleep(60); expect(started).toEqual(["keeper-1", "keeper-2"]); expect(ids()).toBe(2);
  store.flush(); expect(await boot(f)).toEqual([]); sessions.clear(); expect(await boot(f)).toEqual(["keeper-1", "keeper-2"]);
});
test("an agent that was down before the copy was made does not start after the yes", async () => {
  store.emit({ agent: routes.byName("keeper-2")!.id, type: "AgentGone", data: { reason: "lost" }, source: "service", ts: Date.now() }); const f = copied(); sessions.clear(); await boot(f);
  hm.claimHome(); expect(await imp.restartStanding()).toEqual(["keeper-1"]);
});
test("a running service waits for the yes by itself", async () => {
  const f = copied(); sessions.clear(); hm._reset(5); open(f); store._reset(); started = []; expect(await imp.restartStanding()).toEqual([]);
  await Bun.sleep(40); expect(started).toEqual([]); hm.claimHome(); await Bun.sleep(60); expect(started).toEqual(["keeper-1", "keeper-2"]);
});
