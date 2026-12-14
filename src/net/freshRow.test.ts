// A fresh restart is on the agent's row (Snapshot.fresh), so a card and the banner read it from the stream: each phase shows, a done or failed run clears it.
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "fr-agentnet-"));
const { Database } = await import("bun:sqlite"), { useDatabase } = await import("../core/db");
const store = await import("./store"); useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes"), f = await import("./agentFresh");

test("the row says each phase of the run and drops it when the run ends", async () => {
  const a = routes.createAgent({ name: "web-dev-5", job: "t", by: "t" }); store.flush();
  const seen: (string | undefined)[] = []; const look = () => { store.flush(); seen.push(store.get(a.id)?.fresh?.state); };
  const folder = mkdtempSync(join(tmpdir(), "fr-dir-")); let clock = 1000;
  const r = f.runFresh("web-dev-5", "t", {
    now: () => clock++, sleep: async () => {}, waitMs: 1, stableMs: 1, pollMs: 1, folder: () => folder,
    agent: () => ({ project: folder, turn: false, awake: true, unsaved: [] }), ask: () => { look(); return false; }, stop: async () => { look(); return true; },
    start: async () => { look(); return { state: "done" as const }; }, auto: () => "# auto\n",
    rotate: (async () => { look(); return { place: { work: folder }, current: folder }; }) as never, placed: () => {},
  });
  if (!r.ok) throw new Error(r.detail);
  const s = await r.done; look();
  expect(s.state).toBe("done");
  expect(seen).toEqual(["asking", "stopping", "rotating", "starting", undefined]);
  expect(store.get(a.id)?.fresh ?? null).toBeNull();
});
test("a failed run clears the row too", async () => {
  const a = routes.createAgent({ name: "web-dev-6", job: "t", by: "t" }); store.flush();
  const folder = mkdtempSync(join(tmpdir(), "fr-dir-")); let clock = 1000;
  const r = f.runFresh("web-dev-6", "t", { now: () => clock++, sleep: async () => {}, waitMs: 1, stableMs: 1, pollMs: 1, folder: () => folder, agent: () => ({ project: folder, turn: false, awake: true, unsaved: [] }), ask: () => false, stop: async () => false, start: async () => ({ state: "done" as const }), auto: () => "# a\n", rotate: (async () => ({})) as never, placed: () => {} });
  if (!r.ok) throw new Error(r.detail);
  expect((await r.done).state).toBe("failed"); store.flush();
  expect(store.get(a.id)?.fresh ?? null).toBeNull();
});
