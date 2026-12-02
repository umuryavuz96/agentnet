// A terminal session that joined by itself (kind member, job "terminal session") leaves no row when it quits, and a
// row whose terminal died without a goodbye is archived when the next one joins. Other members (channel bots) are not touched.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchAsRoot } from "./helpers";

const tmp = mkdtempSync(join(tmpdir(), "an-termjoin-"));
const ENV = ["AGENTNET_HOME", "HOME", "TMUX"], old: Record<string, string | undefined> = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
afterAll(() => { for (const k of ENV) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
process.env.AGENTNET_HOME = join(tmp, "agentnet"); process.env.HOME = join(tmp, "home"); delete process.env.TMUX;
const { Database } = await import("bun:sqlite"); const { useDatabase, db } = await import("../src/core/db"); useDatabase(new Database(":memory:")); (await import("../src/net/store"))._reset();
const { buildApp, makeFetch } = await import("../src/server");
const B = "http://x/api/v1/agentnet";
const live = (name: string) => (db().query("SELECT COUNT(*) AS n FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as { n: number }).n;

async function join_(f: Awaited<ReturnType<typeof fetchAsRoot>>, name: string, job = "terminal session") {
  const r = await f(new Request(`${B}/spawn`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, job, boss: "root", kind: "member" }) }));
  const j = (await r.json()) as { token_file: string };
  return (await Bun.file(j.token_file).text()).trim();
}
const as = (f: Awaited<ReturnType<typeof fetchAsRoot>>, tok: string, path: string, body: object) => f(new Request(`${B}${path}`, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify(body) }));

test("bye of a terminal member archives its row; a channel bot's bye does not", async () => {
  const f = await fetchAsRoot(makeFetch(buildApp()));
  const t = await join_(f, "terminal-aa11bb22"), bot = await join_(f, "somebot", "channel bot");
  expect(live("terminal-aa11bb22")).toBe(1);
  expect((await as(f, t, "/bye", { reason: "prompt_input_exit" })).status).toBe(204);
  expect(live("terminal-aa11bb22")).toBe(0);
  expect((await as(f, bot, "/bye", { reason: "exit" })).status).toBe(204);
  expect(live("somebot")).toBe(1);
});

test("three join and quit cycles leave no terminal row; a dead one is reaped by the next join", async () => {
  const f = await fetchAsRoot(makeFetch(buildApp()));
  for (const n of ["terminal-c1", "terminal-c2", "terminal-c3"]) { const t = await join_(f, n); await as(f, t, "/bye", { reason: "prompt_input_exit" }); }
  expect((db().query("SELECT COUNT(*) AS n FROM agents WHERE name LIKE 'terminal-c%' AND archived_at IS NULL").get() as { n: number }).n).toBe(0);
  // a terminal that died without bye: its row is gone (the service lost it), the next join archives it
  const t = await join_(f, "terminal-dead"); await as(f, t, "/hello", { session: "s", pid: 1 });
  const { emit, flush } = await import("../src/net/store");
  emit({ agent: "terminal-dead#1", type: "AgentGone", data: { reason: "lost" }, source: "service" }); flush();
  await join_(f, "terminal-next");
  expect(live("terminal-dead")).toBe(0);
  expect(live("terminal-next")).toBe(1);
});
