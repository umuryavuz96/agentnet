// AGENT-1097: an agent must not act as the owner. Real shells against the real service: the process that calls decides, never a variable of it.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-caller-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../src/core/db");
const { ROOT } = await import("../src/core/config");
const { buildApp, makeFetch } = await import("../src/server");
const store = await import("../src/net/store"), rt = await import("../src/net/routes");

const CLI = join(resolve(import.meta.dir, ".."), "src", "cli.ts"), tmp = mkdtempSync(join(tmpdir(), "an-caller-t-"));
const f = makeFetch(buildApp()), server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 60, fetch: (r, s) => f(r, s) }), origin = `http://127.0.0.1:${server.port}`;
const files: Record<string, string> = {}, was = process.env.AGENTNET_PANEL_LOGIN;
beforeAll(() => {
  useDatabase(new Database(":memory:")); store._reset();
  for (const [name, o] of [["root", {}], ["worker-1", {}], ["guest-1", { kind: "member" }], ["victim-1", {}], ["victim-2", {}], ["victim-3", {}]] as const) { files[name] = join(tmp, `${name}.token`); writeFileSync(files[name]!, rt.createAgent({ name, boss: "root", by: "test", ...o }).token); }
});
beforeEach(() => { delete process.env.AGENTNET_PANEL_LOGIN; });
afterAll(() => { server.stop(true); if (was === undefined) delete process.env.AGENTNET_PANEL_LOGIN; else process.env.AGENTNET_PANEL_LOGIN = was; rmSync(tmp, { recursive: true, force: true }); });

/** Run a shell line in a shell of its own. `as`: the agent whose session that shell is (the pid its plugin reported); none = the owner's terminal. */
async function shell(line: string, as?: string, env: Record<string, string> = {}) {
  const p = Bun.spawn(["/bin/bash", "-c", `read go; ${line}; exit $?`], { env: { PATH: process.env.PATH!, HOME: tmp, NODE_ENV: "test", AGENTNET_HOME: ROOT, AGENTNET_URL: `${origin}/api/v1/agentnet`, CLI: `${process.execPath} ${CLI}`, ORIGIN: origin, ...env }, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  if (as) { store.emit({ agent: rt.byName(as)!.id, type: "AgentConnected", data: { session: `sid-${as}`, pid: p.pid }, source: "mod" }); store.flush(); }
  p.stdin.write("go\n"); p.stdin.end();
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); return { out, err, code, all: out + err };
}
const isLive = (name: string) => !!rt.byName(name);
const CURL = `curl -s -o - -w ' %{http_code}' -X POST -H 'content-type: application/json'`;

test("an agent that clears AGENTNET_TOKEN_FILE does not become the owner", async () => {
  for (const line of ["env -u AGENTNET_TOKEN_FILE $CLI despawn victim-1", "env -u AGENTNET_TOKEN_FILE AGENTNET_ROOT_TOKEN_FILE=$AGENTNET_HOME/run/root.token $CLI despawn victim-1", "AGENTNET_TOKEN_FILE=$AGENTNET_HOME/run/root.token $CLI despawn victim-1"]) {
    const r = await shell(line, "worker-1", { AGENTNET_TOKEN_FILE: files["worker-1"]! });
    expect(r.code).toBe(1); expect(r.all).toContain("this call comes from the session of worker-1");
  }
  expect(isLive("victim-1")).toBe(true);
}, 20_000);
test("nor with the owner's token in a request of its own, nor with a sign-in link", async () => {
  expect((await shell(`${CURL} -H "authorization: Bearer $(cat $AGENTNET_HOME/run/root.token)" -d '{"agent":"victim-1"}' $ORIGIN/api/v1/agentnet/despawn`, "worker-1")).out).toEndWith(" 403");
  expect((await shell(`${CURL} -H "authorization: Bearer $(cat $AGENTNET_HOME/run/panel.token)" -d '{}' $ORIGIN/v1/panel/agents/victim-1/despawn`, "worker-1")).out).toEndWith(" 403");
  const link = await shell("$CLI login", "worker-1"); expect(link.code).toBe(1); expect(link.out).not.toContain("/login?code=");
  expect(isLive("victim-1")).toBe(true);
}, 20_000);
test("panel login off: a write with no token is the owner's only outside an agent's session", async () => {
  process.env.AGENTNET_PANEL_LOGIN = "off";
  const write = (name: string) => `${CURL} -d '{}' $ORIGIN/v1/panel/agents/${name}/despawn`;
  expect((await shell(write("victim-1"), "worker-1")).out).toEndWith(" 403"); expect(isLive("victim-1")).toBe(true);
  expect((await shell(write("victim-1"))).out).toEndWith(" 200"); expect(isLive("victim-1")).toBe(false);
}, 20_000);
test("panel login off: a page in an agent's browser can say what it shows, also from an agent's session", async () => {
  process.env.AGENTNET_PANEL_LOGIN = "off";
  // 404: the route answered that it knows no such stream, so the call got past the check
  expect((await shell(`${CURL} -d '{"cid":"x","topic":"hooks","on":true}' $ORIGIN/v1/panel/watch`, "worker-1")).out).toEndWith(" 404");
}, 20_000);
test("the owner's own terminal, the director and a session the owner started keep working", async () => {
  expect((await shell("$CLI despawn victim-2")).code).toBe(0); expect(isLive("victim-2")).toBe(false);
  expect((await shell("$CLI login")).out).toContain("/login?code=");
  expect((await shell("$CLI despawn victim-3", "root")).code).toBe(0); expect(isLive("victim-3")).toBe(false);
  expect((await shell("$CLI login", "guest-1")).code).toBe(0);
}, 20_000);
test("an agent's own token is not looked at: it goes through, with the rights of that agent", async () => {
  const r = await shell(`curl -s -o /dev/null -w '%{http_code}' -X POST -d '{}' -H "authorization: Bearer $(cat $TOK)" $ORIGIN/api/v1/agentnet/inbox`, "worker-1", { TOK: files["worker-1"]! });
  expect(r.out).toBe("200");
});
