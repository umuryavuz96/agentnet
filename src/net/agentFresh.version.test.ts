// The director restarts through the one routine of agents. Its differences are data: a version folder for the note, an own start
// command (config/director.json), a setup def. Scratch AGENTNET_HOME (test/preload.ts) and an in-memory store.
import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
const store = await import("./store");
const routes = await import("./routes");
const { ROOT } = await import("../core/config");
const af = await import("./agentFresh");
const as = await import("./agentStart");
const { restartState, restarting, restartDirectorFresh } = await import("./director");

beforeEach(() => { useDatabase(new Database(":memory:")); store._reset(); af._reset(); });

describe("versionDeps: the note of a row that is never rotated", () => {
  test("a version folder inside the director folder; rotate copies the note to handoff-in.md there and keeps the work place", async () => {
    const base = { now: Date.now, sleep: async () => {}, waitMs: 1, stableMs: 1, pollMs: 1 } as unknown as import("./agentFresh").FreshDeps;
    const v = af.versionDeps("root", base, { now: Date.parse("2026-12-14T10:00:00Z"), cwd: "/work/here" }), folder = v.folder!();
    expect(folder).toBe(join(ROOT, "director", "handoff", "2026-12-14T10-00-00-000Z"));
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    writeFileSync(join(folder, af.HANDOFF), "my note");
    const r = await v.rotate("root", "/p", { now: 1, handoff: af.HANDOFF });
    expect(readFileSync(join(folder, af.HANDOFF_IN), "utf8")).toBe("my note");
    expect(r).toMatchObject({ old: folder, current: folder, place: { work: "/work/here" } });
    v.placed("root", r.place, r.current); // nothing is kept: no env_def is written for it
    expect(existsSync(join(folder, af.AUTO))).toBe(false);
  });
});

describe("the own start command is data of the row", () => {
  const cfg = (v: unknown) => { mkdirSync(join(ROOT, "config"), { recursive: true }); writeFileSync(join(ROOT, "config", "director.json"), JSON.stringify(v)); };
  test("a row with the director property gets the launcher of config/director.json; an agent never does", () => {
    const bin = join(ROOT, "my launch.command"); mkdirSync(ROOT, { recursive: true }); writeFileSync(bin, "#!/bin/sh\n", { mode: 0o755 });
    cfg({ launcher: bin });
    expect(as.launcherOf({ director: true })).toBe(bin);
    expect(as.launcherOf({ director: false })).toBeNull();
    expect(as.launcherOf(null)).toBeNull();
    expect(as.launcherCommand(bin, ["--settings", "x y"])).toBe(`exec '${bin}' '--settings' 'x y'`);
    cfg({ launcher: "/no/such/file" }); expect(as.launcherOf({ director: true })).toBeNull();
    cfg({});
  });
});

describe("the page view of a restart comes from the run in agentFresh", () => {
  test("idle without a run", () => { expect(restartState().state).toBe("idle"); expect(restarting()).toBe(false); });
  test("no live director: refused before anything is asked, with a reason", async () => {
    const r = await restartDirectorFresh("test");
    expect(r.ok).toBe(false);
    expect(restartState().state).toBe("idle");
  });
});
