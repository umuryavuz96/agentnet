// AGENT-1320: the page's update button and the night update, for a service in version folders: the same job as before, new steps.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runUpdate, type UpdateEvent } from "./run";
import { VERSIONED_STEPS } from "./runVersioned";
import type { ServiceApi } from "./service";
import { currentVersion, installVersion, listVersions, usesVersions, useVersion, versionDir } from "./versions";
import type { AgentsSeen } from "./versionUpdate";

const tree = (v: string) => (dir: string) => {
  for (const d of ["src", "plugin", "bin", "web/dist", "node_modules"]) mkdirSync(join(dir, d), { recursive: true });
  for (const [f, text] of [["package.json", JSON.stringify({ version: v })], ["src/server.ts", ""], ["bin/agentnet", ""], ["web/dist/index.html", ""]] as const) writeFileSync(join(dir, f), text);
};
async function home() {
  const h = mkdtempSync(join(tmpdir(), "an-runv-"));
  await installVersion(h, "1.0.0", tree("1.0.0")); useVersion(h, "1.0.0"); mkdirSync(join(h, "data"), { recursive: true });
  return h;
}
const service = (healthy = true): ServiceApi => ({ detectMode: async () => "launchd", restart: async () => {}, waitHealth: async (v) => healthy || v === "1.0.0", stopped: async () => () => {} });
const seen: AgentsSeen = { stale: [{ name: "stuck", how: "restart" }], moving: [{ name: "worker", why: "turn" }], settling: false, update: { id: "x", passed: true, refused: [{ name: "stuck", detail: "no saved conversation" }], terminal: [] } };
const run = (h: string, o: { healthy?: boolean; fill?: (v: string) => (dir: string) => void; events?: UpdateEvent[] } = {}) =>
  runUpdate({ repo: versionDir(h, currentVersion(h)!), home: h, source: "web", expectTag: "v1.0.1", jobId: "upd-1", onEvent: (e) => o.events?.push(e),
    versioned: { fill: o.fill ?? tree, update: { service: service(o.healthy), agents: async () => seen, sleep: async () => {}, healthMs: 5, agentsMs: 5 } } } as Parameters<typeof runUpdate>[0]);

test("a service in version folders: the update job fetches the release into its own folder and switches; the result names the sessions", async () => {
  const h = await home(), events: UpdateEvent[] = [];
  expect(usesVersions(versionDir(h, "1.0.0"), h)).toBe(true); expect(usesVersions("/somewhere/checkout", h)).toBe(false);
  const r = await run(h, { events });
  expect(r.outcome).toBe("updated"); expect([r.from, r.to]).toEqual(["v1.0.0", "v1.0.1"]);
  expect(r.steps.map((s) => s.id)).toEqual(VERSIONED_STEPS);
  expect(r.steps.filter((s) => s.id !== "agents").every((s) => s.state === "ok")).toBe(true);
  expect(r.agents).toEqual({ waiting: ["worker"], notMoved: [{ name: "stuck", why: "no saved conversation" }] });
  expect(currentVersion(h)).toBe("1.0.1"); expect(listVersions(h)).toEqual(["1.0.1", "1.0.0"]);
  expect(readFileSync(join(versionDir(h, "1.0.0"), "package.json"), "utf8")).toBe(JSON.stringify({ version: "1.0.0" })); // the version before is as it was
  expect(events[0]).toMatchObject({ type: "start", from: "v1.0.0", to: "v1.0.1", steps: VERSIONED_STEPS }); // the page draws these steps
  expect(events.at(-1)).toMatchObject({ type: "done" });
  const state = JSON.parse(readFileSync(join(h, "run", "update-state.json"), "utf8")) as { outcome: string; agents: unknown };
  expect(state.outcome).toBe("updated"); expect(state.agents).toEqual(r.agents); // what the page shows the next morning
});

test("a release that does not build never becomes current, and the running version is untouched", async () => {
  const h = await home();
  const r = await run(h, { fill: () => () => { throw new Error("the web build failed: out of memory"); } });
  expect(r.outcome).toBe("rolled-back"); expect(r.reason).toContain("checkout failed: the web build failed");
  expect(currentVersion(h)).toBe("1.0.0"); expect(listVersions(h)).toEqual(["1.0.0"]);
  expect(existsSync(join(h, "run", "update-move.json"))).toBe(false);
});

test("a new version that never gets healthy: back on the version before, and the night update skips that release", async () => {
  const h = await home(), r = await run(h, { healthy: false });
  expect(r.outcome).toBe("rolled-back"); expect(currentVersion(h)).toBe("1.0.0");
  expect((JSON.parse(readFileSync(join(h, "run", "update-state.json"), "utf8")) as { skipTag?: string }).skipTag).toBe("v1.0.1");
});

test("nothing newer: the job says current and changes nothing", async () => {
  const h = await home();
  const r = await runUpdate({ repo: versionDir(h, "1.0.0"), home: h, source: "cli", expectTag: "v1.0.0", versioned: { fill: tree } } as Parameters<typeof runUpdate>[0]);
  expect(r.outcome).toBe("current"); expect(listVersions(h)).toEqual(["1.0.0"]);
});
