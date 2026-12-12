// The session reaper: a gone agent's session ends, the session of the next generation of the same name does not.
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Tmux } from "./windows";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "reaper-agentnet-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
const routes = await import("./routes");
const store = await import("./store");
const { startSessionReaper } = await import("./windows");
const { inAgentd, leaveAgentd, useAgentd } = await import("../agentd/host");

test("a late event of a retired generation leaves the session of the next one alone", async () => {
  useDatabase(new Database(":memory:")); store._reset();
  const was = process.env.AGENTNET_SWEEP; delete process.env.AGENTNET_SWEEP;
  const killed: string[] = []; let created = "100", token = "";
  const tmux: Tmux = { run: (a) => { if (a[0] === "kill-session") killed.push(created); return { code: 0, out: a[0] === "display-message" ? created : a[0] === "show-options" ? token : "" }; } };
  routes.createAgent({ name: "root", job: "Director", by: "test" });
  const spawn = () => { const a = routes.createAgent({ name: "builder-one", job: "Builder", boss: "root", by: "root" }); store.emit({ agent: a.id, type: "AgentConnected", data: { session: "s", pid: 500 }, source: "mod" }); store.flush(); token = routes.byName("builder-one")!.token_file ?? ""; return a; };
  const stop = startSessionReaper(tmux, 20) as () => void;
  const one = spawn(), tokenOfOne = token; routes.retireAgent(routes.byName("builder-one")!, "despawn", Date.now(), () => {}); store.flush(); await Bun.sleep(60);
  expect(killed).toEqual(["100"]); // its own session ends
  created = "200"; spawn(); useAgentd("agentnet-builder-one"); await Bun.sleep(60); expect(killed).toEqual(["100"]);
  expect(routes.byName("builder-one")!.token_file).toBe(tokenOfOne); // the mark cannot tell the two apart
  store.emit({ agent: one.id, type: "JobGraded", data: { job: 1, grade: 4, note: "a late grade" }, source: "service" }); store.flush(); await Bun.sleep(60);
  stop(); if (was !== undefined) process.env.AGENTNET_SWEEP = was;
  const kept = inAgentd("agentnet-builder-one"); leaveAgentd("agentnet-builder-one");
  expect(killed).toEqual(["100"]); expect(kept).toBe(true); // it also stays on its terminal host
});
