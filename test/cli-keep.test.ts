// agentnet stop and agentnet start: an agent that is stopped stays, and goes on later in the same conversation.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeServer, json } from "./fake";

const CLI = join(resolve(import.meta.dir, ".."), "src", "cli.ts"), home = mkdtempSync(join(tmpdir(), "an-cli-keep-"));
const s = fakeServer({ "POST /api/v1/agentnet/agents/a-1/desired": () => json({ agent: "a-1", state: "x" }, 202), "POST /api/v1/agentnet/agents/busy/desired": () => json({ detail: "busy is in a turn." }, 409) });
afterAll(() => { s.stop(); rmSync(home, { recursive: true, force: true }); });
async function cli(args: string[], extra: Record<string, string> = {}) {
  const p = Bun.spawn([process.execPath, CLI, ...args], { env: { PATH: process.env.PATH!, HOME: home, NODE_ENV: "test", AGENTNET_HOME: home, AGENTNET_URL: `${s.url}/api/v1/agentnet`, ...extra }, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); return { out, err, code };
}
test("stop and start send what is wanted, and say what happens", async () => {
  const stop = await cli(["stop", "a-1"]); expect(stop.code).toBe(0); expect(stop.out).toContain("agentnet start a-1"); expect(s.calls.at(-1)).toMatchObject({ body: { state: "stopped" } });
  expect((await cli(["start", "a-1"])).out).toContain("same conversation"); expect(s.calls.at(-1)).toMatchObject({ body: { state: "running" } });
  expect((await cli(["start", "a-1", "--fresh", "--force"])).out).toContain("new conversation"); expect(s.calls.at(-1)).toMatchObject({ body: { state: "running", fresh: true, force: true } });
});
test("a refusal is an error; no name, or an agent that asks, is refused here", async () => {
  const no = await cli(["stop", "busy"]); expect(no.code).toBe(1); expect(no.err).toContain("in a turn"); expect(no.err).toContain("--force");
  expect((await cli(["stop"])).code).toBe(2); expect((await cli(["start", "--fresh"])).code).toBe(2); expect((await cli(["stop", "a-1", "--fresh"])).code).toBe(2);
  const n = s.calls.length, agent = await cli(["stop", "a-1"], { AGENTNET_TOKEN_FILE: "/h/t" }); expect(agent.code).toBe(1); expect(agent.err).toContain("owner or the director"); expect(s.calls.length).toBe(n);
});
test("status and doctor read the agents with the token, and show a channel", async () => {
  const row = { name: "bot-1", life: "live", state: "idle", doing: "waits", channel: { id: "server:stub", server: "stub", state: "down", poller: null, token: true, plugin: "failed" } };
  const f = fakeServer({ "GET /v1/health": () => json({ name: "agentnet", version: "9.9.9", api: 1 }), "GET /api/v1/agentnet/agents": (r) => (r.headers.get("authorization") === "Bearer the-token" ? json({ agents: [row, { name: "bot-2", life: "live", state: "idle", asleepAt: 5 }] }) : json({}, 401)) });
  const file = join(home, "owner.token"); writeFileSync(file, "the-token\n");
  const env = { AGENTNET_URL: `${f.url}/api/v1/agentnet`, AGENTNET_ROOT_TOKEN_FILE: file, AGENTNET_HOST: "127.0.0.1", AGENTNET_PORT: new URL(f.url).port };
  try {
    const s = await cli(["status"], env); expect(s.out).toContain("bot-1  live  idle  channel down  waits"); expect(s.out).toContain("bot-2  live  asleep");
    const d = await cli(["doctor"], env); expect(d.out).toContain("FAIL channel bot-1 server:stub: no poller"); expect(d.out).not.toContain("the-token"); expect(d.code).toBe(1);
  } finally { f.stop(); }
});
