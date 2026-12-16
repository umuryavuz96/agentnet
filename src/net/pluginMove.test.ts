// The service-start pass for plugin-stale sessions (pluginMove.ts). Fake rows, a fake launch reader and a fake restart: no tmux.
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "pm-agentnet-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
const pm = await import("./pluginMove");
const { pluginSource } = await import("../runtime/pluginDir");
type Row = import("./pluginMove").MoveRow;

const OLD = join(pluginSource(), ".."), NOW = pluginSource();
const row = (name: string, o: Partial<Row> = {}): Row => ({ name, life: "live", pid: 100, turn: null, ...o });
function fake(rows: Row[], paths: Record<string, string>) {
  const restarted: string[] = [], told: { to: string; body: string }[] = [];
  const deps: import("./pluginMove").MoveDeps = {
    rows: () => rows,
    launch: (s) => (paths[s.name] ? { env: { AGENTNET_MOD: paths[s.name] }, argv: ["claude", "--plugin-dir", paths[s.name]!] } : null),
    restart: (n) => { restarted.push(n); return n === "refuses" ? { ok: false, code: "not-in-tmux", detail: "no pane" } : { ok: true }; },
    tell: (to, body) => told.push({ to, body }),
  };
  return { deps, restarted, told };
}
beforeEach(() => pm._reset());

describe("service start: plugin-stale agents", () => {
  test("an idle stale agent restarts now; a current one, a sleeper, a gone one and one with no record stay", () => {
    const rows = [row("idle"), row("current"), row("sleeper", { asleepAt: 5 }), row("gone", { life: "gone" }), row("norecord")];
    const f = fake(rows, { idle: OLD, current: NOW, sleeper: OLD, gone: OLD });
    const r = pm.movePass(f.deps);
    expect(f.restarted).toEqual(["idle"]);
    expect(r).toEqual({ restarted: ["idle"], waiting: [], director: null, refused: [] });
    expect(f.told).toEqual([]);
  });

  test("a working stale agent waits for its TurnEnded, then restarts once", () => {
    const rows = [row("busy", { turn: { id: "t1" } })];
    const f = fake(rows, { busy: OLD });
    expect(pm.movePass(f.deps).waiting).toEqual(["busy"]);
    expect(f.restarted).toEqual([]);
    rows[0] = row("busy"); // its turn ended
    pm.turnOver("busy", f.deps);
    pm.turnOver("busy", f.deps); // a second TurnEnded does nothing
    expect(f.restarted).toEqual(["busy"]);
  });

  test("a TurnEnded of an agent that is not waiting restarts nothing", () => {
    const f = fake([row("other")], { other: OLD });
    pm.turnOver("other", f.deps);
    expect(f.restarted).toEqual([]);
  });

  test("a retry tick restarts a waiting agent whose turn the server closed (no TurnEnded from a broken hook)", () => {
    const rows = [row("stuck", { turn: { id: "t1" } })];
    const f = fake(rows, { stuck: OLD });
    pm.movePass(f.deps);
    pm.retryWaiting(f.deps); expect(f.restarted).toEqual([]);
    rows[0] = row("stuck");
    pm.retryWaiting(f.deps); expect(f.restarted).toEqual(["stuck"]);
  });

  test("the director (a row property, not a name) is never restarted: it gets one message to restart itself", () => {
    const rows = [row("lead-of-all", { director: true }), row("root")];
    const paths = { "lead-of-all": OLD, root: OLD }, f = fake(rows, paths);
    const r = pm.movePass(f.deps);
    paths.root = NOW; // its restart loaded plugin/claude
    pm.movePass(f.deps); // a second pass tells it no second time
    expect(f.restarted).toEqual(["root"]);
    expect(r.director).toBe("lead-of-all");
    expect(f.told.length).toBe(1);
    expect(f.told[0]!.to).toBe("lead-of-all");
    expect(f.told[0]!.body).toContain("Restart your session");
    expect(f.told[0]!.body).toContain(NOW);
  });

  test("a refused restart is named, and the pass goes on", () => {
    const f = fake([row("refuses"), row("fine")], { refuses: OLD, fine: OLD });
    const r = pm.movePass(f.deps);
    expect(f.restarted).toEqual(["refuses", "fine"]);
    expect(r.restarted).toEqual(["fine"]);
    expect(r.refused).toEqual([{ name: "refuses", detail: "not-in-tmux: no pane" }]);
  });
});
