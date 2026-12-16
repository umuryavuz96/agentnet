// The auto handoff of the director: it names what only the director knows.
import { expect, test } from "bun:test";

const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes");
const { autoHandoff } = await import("./agentFresh");
const { createCheck } = await import("./checks");

test("fallback handoff names live agents, their steps, open asks, owner checks and goals", () => {
  routes.createAgent({ name: "root", job: "Director", by: "test" });
  const a = routes.createAgent({ name: "builder-one", job: "Builder", boss: "root", goal: "ship the parser", by: "root" });
  routes.startJob(a.id, { by: "root", goal: "ship the parser", steps: ["write the parser", "wire the route"] });
  store.emit({ agent: a.id, type: "AgentConnected", data: { session: "s1", pid: 4242 }, source: "mod" }); store.flush();
  routes.enqueueMessage(routes.ADMIN, routes.byName("builder-one")!, "also handle empty files", "task", null, "handle empty files"); store.flush();
  createCheck({ agent: "builder-one", question: "Does the upload work on the phone?", by: "builder-one" });
  const md = autoHandoff("root", Date.parse("2026-12-01T10:00:00Z"));
  for (const s of ["written by agentnet", "builder-one", "ship the parser", "write the parser", "wire the route", "handle empty files", "Does the upload work on the phone?", "## Owner goals"]) expect(md).toContain(s);
});

