// A standing agent is the same agent in each run: a message that waits when the service restarts it (an update) reaches its next run.
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
const { db, useDatabase } = await import("../core/db");
useDatabase(new Database(":memory:")); (await import("./store"))._reset();
const { createAgent, enqueueMessage, byName, OWNER } = await import("./routes");
const { emit, flush } = await import("./store");
const to = (id: number) => (db().query("SELECT to_agent, state FROM messages WHERE id = ?").get(id) as { to_agent: string; state: string });

test("a waiting message moves to the next run of a standing agent, not to another agent that takes a finished name", () => {
  for (const [name, standing, gen] of [["keeper-1", true, 2], ["dev-1", false, 1]] as const) {
    createAgent({ name, job: "t", by: "t", standing });
    const id = enqueueMessage(OWNER, byName(name)!, "before the restart", "info", null, "note").id!;
    emit({ agent: `${name}#1`, type: "AgentGone", data: { reason: "server-restart" }, source: "service", ts: Date.now() }); flush();
    createAgent({ name, job: "t", by: "t", standing });
    expect(to(id)).toEqual({ to_agent: `${name}#${gen}`, state: "queued" });
  }
});
