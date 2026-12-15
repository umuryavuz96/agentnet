import { expect, test } from "bun:test";
import { presence, type Presence, type SupervisorFacts } from "./presence";
import type { Desired, Life } from "./store";

const snap = (life: Life) => ({ life, lifeSince: 1000, goneReason: life === "gone" ? "lost" : life === "failed" ? "no hello" : null });
const LIVES: Life[] = ["starting", "live", "stopping", "gone", "failed"], DESIRED: Desired[] = ["running", "stopped", "retired"];

// desired x life with no supervisor facts: the whole table
const TABLE: Record<Desired, Record<Life, Presence>> = {
  running: { starting: "starting", live: "running", stopping: "running", gone: "lost", failed: "failed" },
  stopped: { starting: "stopped", live: "stopped", stopping: "stopped", gone: "stopped", failed: "stopped" },
  retired: { starting: "retired", live: "retired", stopping: "retired", gone: "retired", failed: "retired" },
};
for (const d of DESIRED) for (const l of LIVES) test(`presence ${d} x ${l} = ${TABLE[d][l]}`, () => expect(presence(d, snap(l)).state).toBe(TABLE[d][l]));

const SUPS: [string, SupervisorFacts][] = [["restarting", { restarting: true }], ["gaveUp", { gaveUp: true }], ["unrecoverable", { unrecoverable: true }]];
test("supervisor facts apply only to a wanted agent with no live process", () => {
  for (const [, f] of SUPS) {
    for (const l of ["live", "stopping"] as Life[]) expect(presence("running", snap(l), f).state).toBe("running"); // hello wins over any fact
    for (const d of ["stopped", "retired"] as Desired[]) expect(presence(d, snap("gone"), f).state).toBe(d);
  }
  expect(presence("running", snap("gone"), { restarting: true, attempt: 2, nextAt: 5000 })).toMatchObject({ state: "restarting", attempt: 2, nextAt: 5000 });
  expect(presence("running", snap("starting"), { restarting: true }).state).toBe("restarting");
  expect(presence("running", snap("gone"), { gaveUp: true }).state).toBe("failed");
  expect(presence("running", snap("gone"), { unrecoverable: true })).toMatchObject({ state: "unrecoverable", reason: "no-conversation", canRestore: false });
  expect(presence("running", snap("failed"), { unrecoverable: true }).state).toBe("unrecoverable");
});
test("canRestore needs a launch record and a lost or failed state", () => {
  expect(presence("running", snap("gone")).canRestore).toBe(false);
  expect(presence("running", snap("gone"), { hasRecord: true })).toMatchObject({ state: "lost", canRestore: true, since: 1000, reason: "lost" });
  expect(presence("running", snap("failed"), { hasRecord: true }).canRestore).toBe(true);
  expect(presence("running", snap("live"), { hasRecord: true }).canRestore).toBe(false);
  expect(presence("stopped", snap("gone"), { hasRecord: true }).canRestore).toBe(false);
});
test("running carries no reason; a lost one keeps why", () => {
  expect(presence("running", snap("live")).reason).toBeNull();
  expect(presence("running", snap("gone")).reason).toBe("lost");
});

// AGENT-1273: a start that failed stays on the map with its reason; an agent closed on purpose does not
import { startFailedOf } from "./presence";
test("startFailedOf: a failed start or a restart that failed gives the reason; any other end gives null", () => {
  const f = (life: Life, goneReason: string | null, desired: Desired = "running") => startFailedOf(desired, { life, goneReason });
  expect(f("failed", "no hello")).toBe("no hello");
  expect(f("failed", null)).toBe("the start failed");
  expect(f("gone", "restart_failed")).toBe("restart_failed");
  expect(startFailedOf("running", { life: "gone", goneReason: "restart_failed", goneDetail: "agentd could not start the session: no tty" })).toBe("agentd could not start the session: no tty");
  for (const why of ["despawn", "exit", "killed", "lost", "replaced", "aged_out", "during_restart"]) expect(f("gone", why)).toBeNull();
  for (const l of ["starting", "live", "stopping"] as Life[]) expect(f(l, null)).toBeNull();
  expect(f("failed", "no hello", "retired")).toBeNull(); // removed on purpose (Remove, despawn)
  expect(f("failed", "no hello", "stopped")).toBeNull();
});
