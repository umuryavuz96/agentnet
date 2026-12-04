// Lifecycle job 1 (docs/plans/agent-lifecycle-architecture.md 3.1, 3.2, 3.6): rows L1, L11, L12 on an in-memory DB and a scratch home.
import { beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, fetchAsRoot } from "./helpers";

const home = mkdtempSync(join(tmpdir(), "an-lc-"));
process.env.AGENTNET_HOME = home;
beforeAll(() => {
  process.env.AGENTNET_USAGE_FILE = join(home, "usage.json"); process.env.USAGE_GUARD_FILE = join(home, "none"); process.env.USAGE_OVERRIDE_FILE = join(home, "none2");
  writeFileSync(join(home, "usage.json"), JSON.stringify({ last: { fetchedAt: Date.now() / 1000, windows: [{ key: "five_hour", pct: 10, resetsAt: null, hours: 5 }] } }));
});
const { buildApp, makeFetch } = await import("../src/server");
const { Database } = await import("bun:sqlite"), { useDatabase, db } = await import("../src/core/db");
const fresh = () => { useDatabase(new Database(":memory:")); store._reset(); };
const store = await import("../src/net/store");
const lr = await import("../src/net/launchRecord"), bf = await import("../src/net/launchBackfill"), { snapshot, everHadAgents } = await import("../src/net/stream");
fresh();
const f = await fetchAsRoot(makeFetch(buildApp()));
const call = (path: string, body?: unknown) => f(new Request(`http://x${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), LOOP);
const spawn = async (name: string) => { expect((await call("/v1/admin/spawn", { name, job: "x", project: "/tmp/proj-lc" })).status).toBe(201); };
const SECRET = "sk-live-0123456789abcdef";

test("L1: a launch record per start; the env keeps the allowlist only, a secret value is never stored, files are copied", async () => {
  const soul = join(home, "soul.md"); writeFileSync(soul, "soul text"); const other = join(home, "other.txt"); writeFileSync(other, "not in argv");
  for (const n of ["lc-a", "lc-b", "lc-c"]) {
    await spawn(n);
    const body = { argv: ["claude", "--model", "m", "--append-system-prompt-file", soul, "-n", n], first_prompt: "go", cwd: "/tmp/proj-lc", files: [soul, other, "/etc/hosts"], tmux_session: `agentnet-${n}`,
      env: { AGENTNET_AGENT: n, AGENTNET_TOKEN_FILE: "/h/run/agentnet/x.token", LANG: "en_US.UTF-8", VENDOR_ACCESS_VALUE: SECRET, AGENTNET_BOSS: "root", AGENTNET_JOB: "rotate the API_KEY of the vendor", PATH: "/bin", CLAUDE_CONFIG_DIR: "/h/agents/x/claude" } };
    expect((await call(`/v1/admin/agents/${n}/launch`, body)).status).toBe(204);
  }
  const rows = db().query("SELECT agent_id, cwd, session_id, env, files, source FROM agent_launch ORDER BY agent_id").all() as { agent_id: string; cwd: string; env: string; files: string; source: string }[];
  expect(rows.map((r) => r.agent_id)).toEqual(["lc-a#1", "lc-b#1", "lc-c#1"]);
  for (const r of rows) {
    expect(r.cwd).toBe("/tmp/proj-lc"); expect(r.source).toBe("spawn");
    const env = JSON.parse(r.env) as Record<string, string>;
    expect(Object.keys(env).sort()).toEqual(["AGENTNET_AGENT", "AGENTNET_BOSS", "AGENTNET_TOKEN_FILE", "CLAUDE_CONFIG_DIR", "LANG"]); // PATH and the API key are not on the allowlist; a secret-looking job text is dropped
    expect(r.env).not.toContain(SECRET);
    for (const v of Object.values(env)) expect(/TOKEN|SECRET|KEY/.test(v) && !v.startsWith("/")).toBe(false);
    const files = JSON.parse(r.files) as { orig: string; copy: string }[];
    expect(files.map((x) => x.orig)).toEqual([soul]); // a file argv does not name (other, /etc/hosts) is never read
    expect(readFileSync(files[0]!.copy, "utf8")).toBe("soul text"); expect(statSync(files[0]!.copy).mode & 0o777).toBe(0o600);
  }
  expect((await call("/v1/admin/agents/lc-a/launch", { argv: [] })).status).toBe(422);
  expect((await call("/v1/admin/agents/nobody/launch", { argv: ["claude"] })).status).toBe(404);
});

test("a second start rewrites the record and keeps the conversation id; a hello updates it", async () => {
  lr.saveLaunch({ agent_id: "lc-a#1", argv: ["claude", "--x"], session_id: "s-1" });
  lr.saveLaunch({ agent_id: "lc-a#1", argv: ["claude", "--y"] }); // a restart with no id yet
  expect(lr.getLaunch("lc-a#1")).toMatchObject({ argv: ["claude", "--y"], session_id: "s-1" });
  lr.touchSession("lc-a#1", "s-2"); expect(lr.getLaunch("lc-a#1")!.session_id).toBe("s-2");
});

test("a lost agent stays on the board with presence lost; only retire removes it; a reload keeps it (L11)", () => {
  const now = Date.now();
  store.emit({ agent: "lc-a#1", type: "AgentConnected", data: { session: "s-2", pid: 4242 }, source: "mod", ts: now }); store.flush();
  const out = (() => { store.emit({ agent: "lc-a#1", type: "AgentGone", data: { reason: "lost" }, source: "service", ts: now + 1 }); return store.flush(); })();
  expect(out[0]).toMatchObject({ id: "lc-a#1", removed: false });
  expect(store.live().map((s) => s.name)).not.toContain("lc-a"); // message routing: no process
  expect(store.onBoard().map((s) => s.name)).toContain("lc-a");
  const lost = snapshot().agents["lc-a#1"] as unknown as { desired: string; presence: { state: string; canRestore: boolean; reason: string } };
  expect(lost).toMatchObject({ desired: "running", presence: { state: "lost", canRestore: true, reason: "lost" } });
  store._reset(); // the service restarts: the fold is read back from the DB
  const again = snapshot();
  expect(Object.keys(again.agents).sort()).toEqual(["lc-a#1", "lc-b#1", "lc-c#1"]);
  expect((again.agents["lc-a#1"] as unknown as { presence: { state: string } }).presence.state).toBe("lost");
  expect(again.everHadAgents).toBe(true);
});

test("retire (despawn) is the only thing that removes: removed patch, desired retired, off the board", async () => {
  const r = await call("/v1/admin/despawn", { agent: "lc-b" }); expect(r.status).toBe(200);
  expect(db().query("SELECT desired FROM agents WHERE id = 'lc-b#1'").get()).toEqual({ desired: "retired" });
  expect(store.onBoard().map((s) => s.name)).not.toContain("lc-b");
  expect(snapshot().agents["lc-b#1"]).toBeUndefined();
});

test("everHadAgents: false on an empty install, true with only a retired row", () => {
  fresh(); store.ensureSchema();
  expect(everHadAgents()).toBe(false); expect(snapshot().everHadAgents).toBe(false);
  db().run("INSERT INTO agents (id, name, gen, spawned_at, archived_at, desired) VALUES ('old#1', 'old', 1, 1, 2, 'retired')");
  expect(snapshot().everHadAgents).toBe(true); expect(Object.keys(snapshot().agents)).toEqual([]);
});

test("L12: a 0.8.7 DB: desired and restart backfill, records only for live processes, default-socket adoption", () => {
  useDatabase(new Database(":memory:")); store._reset();
  db().run("DROP TABLE agents");
  db().run(`CREATE TABLE agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, gen INTEGER NOT NULL, job TEXT, boss TEXT, model TEXT, effort TEXT, soul TEXT, project TEXT, spawned_by TEXT, spawned_at INTEGER NOT NULL, token_hash TEXT UNIQUE, archived_at INTEGER, placement TEXT)`);
  db().run("ALTER TABLE agents ADD COLUMN kind TEXT NOT NULL DEFAULT 'agent'"); db().run("ALTER TABLE agents ADD COLUMN scan INTEGER NOT NULL DEFAULT 0");
  const ins = (id: string, o: { archived?: number; kind?: string; scan?: number } = {}) => db().run("INSERT INTO agents (id, name, gen, spawned_at, archived_at, kind, scan, project) VALUES (?, ?, 1, 1, ?, ?, ?, '/tmp/p')", [id, id.split("#")[0], o.archived ?? null, o.kind ?? "agent", o.scan ?? 0]);
  ins("live-1#1"); ins("live-2#1"); ins("done-1#1", { archived: 5 }); ins("bot-1#1", { kind: "member" }); ins("setup-scan#1", { scan: 1 });
  store.ensureSchema();
  const cols = db().query("SELECT id, desired, restart FROM agents ORDER BY id").all();
  expect(cols).toEqual([{ id: "bot-1#1", desired: "running", restart: "never" }, { id: "done-1#1", desired: "retired", restart: "auto" }, { id: "live-1#1", desired: "running", restart: "auto" }, { id: "live-2#1", desired: "running", restart: "auto" }, { id: "setup-scan#1", desired: "running", restart: "never" }]);
  const t = Date.now();
  for (const [id, pid] of [["live-1#1", 111], ["live-2#1", 222]] as const) { store.emit({ agent: id, type: "AgentSpawned", data: { id, name: id.split("#")[0], gen: 1, project: "/tmp/p" }, source: "spawn", ts: t }); store.emit({ agent: id, type: "AgentConnected", data: { session: `sess-${pid}`, pid, pane: `=agentnet-${id.split("#")[0]}:` }, source: "mod", ts: t + 1 }); }
  store.emit({ agent: "done-1#1", type: "AgentSpawned", data: { id: "done-1#1", name: "done-1", gen: 1 }, source: "spawn", ts: t }); store.emit({ agent: "done-1#1", type: "AgentGone", data: { reason: "despawn" }, source: "service", ts: t + 2 }); store.flush();
  const procs: Record<number, { argv: string[]; env: Record<string, string> }> = { 111: { argv: ["claude", "--model", "m", "--resume", "old", "first prompt"], env: { AGENTNET_AGENT: "live-1", VENDOR_ACCESS_VALUE: SECRET, LANG: "C" } } };
  const scratch = mkdtempSync(join(tmpdir(), "an-lc-root-")), filled = bf.backfillLaunch({ proc: (pid) => procs[pid] ?? null, root: scratch });
  expect(filled).toEqual(["live-1#1"]); // live-2's process cannot be read, done-1 is retired: no record
  expect(lr.getLaunch("live-1#1")).toMatchObject({ source: "backfill", tmux_socket: "default", tmux_session: "agentnet-live-1", session_id: "sess-111", cwd: "/tmp/p", argv: ["claude", "--model", "m"], env: { AGENTNET_AGENT: "live-1", LANG: "C" } });
  expect(lr.getLaunch("live-2#1")).toBeNull(); expect(lr.getLaunch("done-1#1")).toBeNull();
  expect(bf.backfillLaunch({ proc: () => null, root: scratch })).toEqual([]); // a second pass has nothing left to read
  expect(existsSync(join(scratch, "run", "launch"))).toBe(false); // no file in argv: no copies made
});
