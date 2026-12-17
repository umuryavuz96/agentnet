// AGENT-1317: the dev instance is a second service with its own home, port, job and sockets, and its seeded copy can run no real agent.
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devCommand, devJob, devPlan, seedDev } from "./instance";

const top = mkdtempSync(join(tmpdir(), "an-dev-")), stable = { home: join(top, "agentnet"), port: 3096, label: "dev.agentnet.server", userHome: top };
const tmpl = readFileSync(join(import.meta.dir, "..", "..", "install", "launchd", "dev.agentnet.server.plist.tmpl"), "utf8");

test("everything of dev follows from stable and differs from it", () => {
  const p = devPlan(stable);
  expect(p).toEqual({ home: join(top, "agentnet-dev"), port: 3196, label: "dev.agentnet.server.dev", prefix: "agentnet-dev-", plist: join(top, "Library", "LaunchAgents", "dev.agentnet.server.dev.plist"), db: join(top, "agentnet-dev", "data", "agentnet.db") });
  const job = devJob(tmpl, p, { bun: "/b/bun", repo: "/r/agentnet", host: "127.0.0.1", path: "/usr/bin" });
  for (const [k, v] of [["AGENTNET_HOME", p.home], ["AGENTNET_PORT", "3196"], ["AGENTNET_SERVICE_LABEL", p.label], ["AGENTNET_TMUX_SOCKET_PREFIX", "agentnet-dev-"], ["AGENTNET_RESTART_STANDING", "0"]])
    expect(job).toContain(`<key>${k}</key>\n    <string>${v}</string>`);
  expect(job).toContain("<string>/r/agentnet</string>"); expect(job).toContain(`${p.home}/logs/service.out.log`);
  expect(job).not.toContain(`<string>${stable.home}</string>`); expect(job).not.toContain("{{");
  expect(devPlan(stable, 4000).port).toBe(4000); // a named port
  mkdirSync(join(top, "Library", "LaunchAgents"), { recursive: true }); writeFileSync(p.plist, devJob(tmpl, devPlan(stable, 4000), { bun: "/b/bun", repo: "/r", host: "127.0.0.1", path: "" }));
  expect(devPlan(stable).port).toBe(4000); rmSync(p.plist); // a restart keeps the port of its job file
});

test("seed: one copy; no agent is wanted, none has a token file, a channel or a saved start; no scheduled job; the stable database is not changed", () => {
  mkdirSync(join(stable.home, "data"), { recursive: true });
  const file = join(stable.home, "data", "agentnet.db"), s = new Database(file);
  s.run("CREATE TABLE agents (id TEXT, name TEXT, token_file TEXT, channel TEXT, desired TEXT NOT NULL DEFAULT 'running', archived_at INTEGER)");
  s.run("INSERT INTO agents VALUES ('a#1','a','/h/agents/a/token','{\"spec\":\"server:x\"}','running',NULL), ('b#1','b','/h/agents/b/token',NULL,'running',NULL), ('old#1','old',NULL,NULL,'retired',5)");
  s.run("CREATE TABLE schedules (id INTEGER PRIMARY KEY, name TEXT)"); s.run("INSERT INTO schedules (name) VALUES ('daily'), ('weekly')");
  s.run("CREATE TABLE schedule_runs (id INTEGER PRIMARY KEY)"); s.run("INSERT INTO schedule_runs DEFAULT VALUES");
  s.run("CREATE TABLE agent_launch (agent_id TEXT, argv TEXT)"); s.run("INSERT INTO agent_launch VALUES ('a#1','[]')");
  s.run("CREATE TABLE agent_status (agent_id TEXT PRIMARY KEY, json TEXT)");
  s.run("INSERT INTO agent_status VALUES ('a#1', ?), ('old#1', ?)", [JSON.stringify({ id: "a#1", life: "live", pid: 4242, pane: "=agentnet-a:", turn: { id: "t" }, state: "working", channel: { state: "ok", poller: 7 }, bg: [{ id: 1 }] }), JSON.stringify({ id: "old#1", life: "gone", pid: null, goneReason: "despawn" })]);
  s.run("CREATE TABLE home_mark (one INTEGER PRIMARY KEY, home TEXT)"); s.run("INSERT INTO home_mark VALUES (1, ?)", [stable.home]);
  s.close();
  const p = devPlan(stable);
  expect(seedDev(file, p)).toEqual({ agents: 2, schedules: 2 });
  const d = new Database(p.db, { readonly: true });
  expect(d.query("SELECT name, token_file, channel, desired FROM agents ORDER BY name").all()).toEqual([{ name: "a", token_file: null, channel: null, desired: "stopped" }, { name: "b", token_file: null, channel: null, desired: "stopped" }, { name: "old", token_file: null, channel: null, desired: "retired" }]);
  const kept = Object.fromEntries((d.query("SELECT agent_id, json FROM agent_status").all() as { agent_id: string; json: string }[]).map((r) => [r.agent_id, JSON.parse(r.json)]));
  expect(kept["a#1"]).toMatchObject({ life: "gone", goneReason: "copy", pid: null, pane: null, turn: null, state: "idle", bg: [] }); expect("channel" in kept["a#1"]).toBe(false); // no real process is known here
  expect(kept["old#1"]).toMatchObject({ life: "gone", goneReason: "despawn", pid: null }); // an ended one keeps why it ended
  for (const t of ["schedules", "schedule_runs", "agent_launch"]) expect((d.query(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n).toBe(0);
  expect((d.query("SELECT home FROM home_mark").get() as { home: string }).home).toBe(stable.home); // it still belongs to stable: dev starts none of its agents by itself
  d.close();
  const again = new Database(file, { readonly: true });
  expect((again.query("SELECT COUNT(*) AS n FROM schedules").get() as { n: number }).n).toBe(2); expect((again.query("SELECT token_file FROM agents WHERE name='a'").get() as { token_file: string }).token_file).toBe("/h/agents/a/token"); again.close();
  expect(() => seedDev(file, p)).toThrow(/has a database already/); // a second seed needs --force
  expect(seedDev(file, p, { force: true }).agents).toBe(2); expect(existsSync(`${p.db}.seed`)).toBe(false);
});

test("the command touches only the dev job, and seed refuses while dev runs", async () => {
  const ran: string[][] = [], said: string[] = [];
  const c = { ...stable, host: "127.0.0.1", repo: join(import.meta.dir, "..", ".."), bun: "/b/bun", path: "/usr/bin", uid: 501, log: (l: string) => said.push(l), sh: (cmd: string[]) => { ran.push(cmd); return { code: cmd[1] === "print" ? 1 : 0, out: "" }; } };
  expect(await devCommand(["seed"], { ...c, fetchFn: (async () => Response.json({ version: "0.8.23-dev+abc" })) as unknown as typeof fetch })).toBe(1); expect(said.at(-1)).toContain("stop it first");
  expect(await devCommand(["stop"], { ...c, sh: (cmd) => { ran.push(cmd); return { code: 0, out: "" }; } })).toBe(0);
  expect(ran.filter((x) => x[1] !== "print")).toEqual([["launchctl", "bootout", "gui/501/dev.agentnet.server.dev"]]);
  expect(ran.flat().some((x) => x === "gui/501/dev.agentnet.server")).toBe(false); // the stable job is never named
});
