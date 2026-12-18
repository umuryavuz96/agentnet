// AGENT-1318: one update: backup, switch, restart, sessions; a failure goes back, with a database the older version can read.
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Mode, ServiceApi } from "./service";
import { currentVersion, installVersion, previousVersion, useVersion } from "./versions";
import { updateCommand, updateToVersion, type AgentsSeen, type UDeps } from "./versionUpdate";

const tree = (v: string) => (dir: string) => {
  for (const d of ["src", "plugin", "bin", "web/dist", "node_modules"]) mkdirSync(join(dir, d), { recursive: true });
  for (const [f, text] of [["package.json", JSON.stringify({ version: v })], ["src/server.ts", ""], ["bin/agentnet", ""], ["web/dist/index.html", ""]] as const) writeFileSync(join(dir, f), text);
};
const dbOf = (h: string) => join(h, "data", "agentnet.db");
/** A home on 1.0.0 with 1.0.1 installed, and a database as 1.0.0 writes it: table `notes(body)`, two rows. */
async function home() {
  const h = mkdtempSync(join(tmpdir(), "an-upd-"));
  await installVersion(h, "1.0.0", tree("1.0.0")); await installVersion(h, "1.0.1", tree("1.0.1")); useVersion(h, "1.0.0");
  mkdirSync(join(h, "data"), { recursive: true });
  const d = new Database(dbOf(h), { create: true });
  d.run("PRAGMA journal_mode = WAL"); d.run("CREATE TABLE notes (body TEXT)"); d.run("INSERT INTO notes VALUES ('one'), ('two')"); d.close();
  return h;
}
const QUIET: AgentsSeen = { stale: [], moving: [], settling: false, update: { id: "x", passed: true, refused: [], terminal: [] } };
function deps(o: { mode?: Mode; healthy?: (v: string) => boolean; onRestart?: () => void; seen?: AgentsSeen[] } = {}) {
  const calls: string[] = []; let asked = 0;
  const service: ServiceApi = {
    detectMode: async () => o.mode ?? "launchd",
    restart: async () => { calls.push("restart"); o.onRestart?.(); },
    waitHealth: async (v) => { calls.push(`health ${v}`); return (o.healthy ?? (() => true))(v); },
    stopped: async () => { calls.push("stop"); return () => { calls.push("start"); }; },
  };
  const d: Partial<UDeps> = { service, agents: async () => (o.seen ?? [QUIET])[Math.min(asked++, (o.seen ?? [QUIET]).length - 1)]!, sleep: async () => {}, healthMs: 10, agentsMs: 50 };
  return { calls, d };
}
const opts = (h: string, to = "1.0.1") => ({ home: h, to, host: "127.0.0.1", port: 1 });

test("an update: the databases are copied, `current` moves, the service restarts, and the new service is told to move the sessions", async () => {
  const h = await home(), { calls, d } = deps();
  const r = await updateToVersion({ ...opts(h), deps: d });
  expect(r.outcome).toBe("updated");
  expect(r.steps.map((s) => `${s.id} ${s.state}`)).toEqual(["backup ok", "switch ok", "restart ok", "health ok", "agents ok"]);
  expect(currentVersion(h)).toBe("1.0.1"); expect(previousVersion(h)).toBe("1.0.0");
  expect(calls).toEqual(["restart", "health 1.0.1"]);
  expect(readdirSync(r.backup!)).toEqual(["agentnet.db"]);
  expect(new Database(join(r.backup!, "agentnet.db"), { readonly: true }).query("SELECT count(*) AS n FROM notes").get()).toEqual({ n: 2 });
  const mark = JSON.parse(await Bun.file(join(h, "run", "update-move.json")).text()) as { from: string; to: string };
  expect([mark.from, mark.to]).toEqual(["1.0.0", "1.0.1"]);
  expect(existsSync(join(h, "run", "update.lock"))).toBe(false);
});

test("the result names who waits for a turn's end and each session that did not move", async () => {
  const h = await home();
  const seen: AgentsSeen[] = [
    { stale: [], moving: [{ name: "fast", why: "sent" }], settling: true, update: { id: "x", passed: false, refused: [], terminal: [] } },
    { stale: [{ name: "stuck", how: "restart" }, { name: "term", how: "terminal" }], moving: [{ name: "worker", why: "turn" }], settling: false, update: { id: "x", passed: true, refused: [{ name: "stuck", detail: "no saved conversation" }], terminal: ["term"] } },
  ];
  const { d } = deps({ seen }), lines: string[] = [];
  const code = await updateCommand({ ...opts(h), deps: d, say: (l) => lines.push(l) });
  expect(code).toBe(2); // updated, and somebody did not move
  const text = lines.join("\n");
  expect(text).toContain("updated 1.0.0 -> 1.0.1");
  expect(text).toContain("worker: moves when its turn ends");
  expect(text).toContain("stuck: did not move, no saved conversation");
  expect(text).toContain("term: did not move, a terminal session");
  expect(text).not.toContain("fast"); // it moved
});

test("a failed update goes back: the link, the service, and the database as the older version wrote it (changed schema)", async () => {
  const h = await home();
  // 1.0.1 starts, changes the table in a way 1.0.0 cannot read, writes a row, and then never gets healthy
  const migrate = () => { const d = new Database(dbOf(h)); d.run("ALTER TABLE notes RENAME COLUMN body TO text"); d.run("ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT 'x'"); d.run("INSERT INTO notes (text) VALUES ('three')"); d.close(); };
  const { calls, d } = deps({ onRestart: migrate, healthy: (v) => v === "1.0.0" });
  const r = await updateToVersion({ ...opts(h), deps: d });
  expect(r.outcome).toBe("rolled-back");
  expect(r.reason).toContain("health failed");
  expect(currentVersion(h)).toBe("1.0.0");
  expect(calls).toEqual(["restart", "health 1.0.1", "stop", "start", "health 1.0.0"]); // the databases go back while the service is down
  const back = new Database(dbOf(h), { readonly: true });
  expect(back.query("SELECT body FROM notes ORDER BY rowid").all()).toEqual([{ body: "one" }, { body: "two" }]); // 1.0.0's own query works again
  expect(existsSync(join(h, "run", "update-move.json"))).toBe(false); // nothing asks the old service to move sessions
  expect(existsSync(join(h, "run", "update.lock"))).toBe(false);
});

test("a service that cannot be stopped: the link still goes back, and the answer says what to do by hand", async () => {
  const h = await home(), { d } = deps({ healthy: () => false });
  delete (d.service as Partial<ServiceApi>).stopped;
  const r = await updateToVersion({ ...opts(h), deps: d });
  expect(r.outcome).toBe("rollback-failed");
  expect(currentVersion(h)).toBe("1.0.0");
  expect(r.manual?.[0]).toBe("agentnet versions use 1.0.0");
});

test("refused before anything changes: no such version, a service nobody can restart, a home outside versions/; the same version is current", async () => {
  const h = await home();
  expect((await updateToVersion({ ...opts(h, "2.0.0"), deps: deps().d })).reason).toContain("not installed");
  expect((await updateToVersion({ ...opts(h, "1.0.0"), deps: deps().d })).outcome).toBe("current");
  const fg = await updateToVersion({ ...opts(h), deps: deps({ mode: "foreground" }).d });
  expect(fg.outcome).toBe("rolled-back"); expect(fg.steps[0]).toMatchObject({ id: "backup", state: "failed" }); expect(currentVersion(h)).toBe("1.0.0");
  const bare = mkdtempSync(join(tmpdir(), "an-upd-bare-"));
  expect((await updateToVersion({ ...opts(bare), deps: deps().d })).outcome).toBe("refused");
});
