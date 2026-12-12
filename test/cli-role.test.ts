// agentnet stop, start and terminal against the real service: the role of the token decides, never a variable of the shell.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { testHost } from "../src/agentd/testHost";
import { askAgentd as ask } from "../src/agentd/words";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-role-"));
const { Database } = await import("bun:sqlite");
const { db, useDatabase } = await import("../src/core/db");
const { ROOT } = await import("../src/core/config");
const { buildApp, makeFetch } = await import("../src/server");
const store = await import("../src/net/store"), rt = await import("../src/net/routes"), sleep = await import("../src/net/sleep");

const CLI = join(resolve(import.meta.dir, ".."), "src", "cli.ts"), SWITCH = join(ROOT, "config", "terminal.json"), tmp = mkdtempSync(join(tmpdir(), "an-role-t-")), h = testHost();
const f = makeFetch(buildApp()), server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 60, fetch: (r, s) => f(r, s) });
const files: Record<string, string> = {}, was = { login: process.env.AGENTNET_PANEL_LOGIN, dir: process.env.AGENTNET_AGENTD_DIR };
const back = (k: string, v: string | undefined) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
beforeAll(() => {
  useDatabase(new Database(":memory:")); store._reset(); sleep._reset(); process.env.AGENTNET_AGENTD_DIR = h.dir;
  for (const [name, o] of [["root", { standing: true }], ["worker-1", {}], ["bot-1", { standing: true }]] as const) { files[name] = join(tmp, `${name}.token`); writeFileSync(files[name]!, rt.createAgent({ name, boss: "root", by: "test", ...o }).token); }
  store.emit({ agent: rt.byName("bot-1")!.id, type: "AgentConnected", data: { session: "sid-1", pid: 500 }, source: "mod" }); store.flush();
  sleep.useDeps({ tmux: { run: () => ({ code: 1, out: "" }) }, alive: () => false, ppid: () => null });
});
beforeEach(() => { rmSync(SWITCH, { force: true }); delete process.env.AGENTNET_PANEL_LOGIN; });
afterAll(async () => { server.stop(true); sleep._reset(); rmSync(SWITCH, { force: true }); back("AGENTNET_PANEL_LOGIN", was.login); back("AGENTNET_AGENTD_DIR", was.dir); await h.end(); rmSync(tmp, { recursive: true, force: true }); });
async function cli(args: string[], extra: Record<string, string>, url = `http://127.0.0.1:${server.port}`) {
  const p = Bun.spawn([process.execPath, CLI, ...args], { env: { PATH: process.env.PATH!, HOME: tmp, NODE_ENV: "test", AGENTNET_HOME: ROOT, AGENTNET_AGENTD_DIR: h.dir, AGENTNET_URL: `${url}/api/v1/agentnet`, ...extra }, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); return { out, err, code };
}
const desired = () => (db().query("SELECT desired FROM agents WHERE name = 'bot-1'").get() as { desired: string }).desired;

describe("the director, with its own token in AGENTNET_TOKEN_FILE", () => {
  test("stops an agent; its start reaches the service", async () => {
    const env = { AGENTNET_TOKEN_FILE: files.root! }, r = await cli(["stop", "bot-1"], env); expect(r).toMatchObject({ code: 0, err: "" }); expect(desired()).toBe("stopped");
    expect((await cli(["start", "bot-1"], env)).err).toContain("Spawn it again"); // this test keeps no launch record: the answer of startAgent, past the role check
  });
  test("turns the switch for new agents, and stops agentd", async () => {
    const env = { AGENTNET_TOKEN_FILE: files.root! };
    expect((await cli(["terminal", "agentd"], env)).code).toBe(0); expect(existsSync(SWITCH)).toBe(true); expect((await cli(["terminal", "tmux"], env)).code).toBe(0); expect(existsSync(SWITCH)).toBe(false);
    await h.start(); ask(["new-session", "-d", "-s", "agentnet-a-1", "sleep 60"]);
    const no = await cli(["terminal", "stop"], env); expect(no.code).toBe(1); expect(no.err).toContain("agentnet-a-1 would end"); ask(["kill-session", "-t", "=agentnet-a-1"]);
    expect(await cli(["terminal", "stop"], env)).toMatchObject({ code: 0, out: "agentd stopped.\n" });
  }, 20_000);
});
for (const login of ["on", "off"]) for (const [how, v] of [["with the variable of an agent", "AGENTNET_TOKEN_FILE"], ["that unsets the variable and sends its own token", "AGENTNET_ROOT_TOKEN_FILE"]] as const)
  test(`an ordinary agent ${how} is refused (panel login ${login})`, async () => {
    if (login === "off") process.env.AGENTNET_PANEL_LOGIN = "off";
    const env = { [v]: files["worker-1"]! }, before = desired();
    for (const a of [["stop", "bot-1"], ["start", "bot-1"], ["terminal", "agentd"], ["terminal", "tmux"], ["terminal", "stop"], ["terminal", "agentd", "bot-1"]]) {
      const r = await cli(a, env); expect(r.code).toBe(1); expect(r.err).toContain("only the owner or the director");
    }
    expect(desired()).toBe(before); expect(existsSync(SWITCH)).toBe(false);
  }, 20_000);
test("the service does not answer: the owner's shell still turns the switch, an agent does not", async () => {
  const off = "http://127.0.0.1:9";
  for (const v of ["AGENTNET_TOKEN_FILE", "AGENTNET_ROOT_TOKEN_FILE"]) { const r = await cli(["terminal", "agentd"], { [v]: files["worker-1"]! }, off); expect(r.code).toBe(1); expect(r.err).toContain("does not answer"); }
  expect(existsSync(SWITCH)).toBe(false); expect((await cli(["terminal", "agentd"], {}, off)).code).toBe(0); expect(existsSync(SWITCH)).toBe(true);
});
