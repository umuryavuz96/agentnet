// agentnet terminal: the switch between tmux and agentd, for new agents and for one agent, and the stop of agentd.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { testHost } from "../src/agentd/testHost";
import { askAgentd as ask } from "../src/agentd/words";
import { fakeServer, json } from "./fake";

const CLI = join(resolve(import.meta.dir, ".."), "src", "cli.ts"), home = mkdtempSync(join(tmpdir(), "an-cli-term-")), FILE = join(home, "config", "terminal.json"), h = testHost();
const s = fakeServer({ "POST /api/v1/agentnet/agents/a-1/restart": () => json({ agent: "a-1", session: "agentnet-a-1" }, 202), "POST /api/v1/agentnet/agents/nope/restart": () => json({ detail: "No live agent by that name." }, 404) });
afterAll(async () => { delete process.env.AGENTNET_AGENTD_DIR; s.stop(); await h.end(); rmSync(home, { recursive: true, force: true }); });
async function cli(args: string[], extra: Record<string, string> = {}) {
  const p = Bun.spawn([process.execPath, CLI, ...args], { env: { PATH: process.env.PATH!, HOME: home, NODE_ENV: "test", AGENTNET_HOME: home, AGENTNET_AGENTD_DIR: h.dir, AGENTNET_URL: `${s.url}/api/v1/agentnet`, ...extra }, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); return { out, err, code };
}

test("off by default; on and off for new agents is one file", async () => {
  expect((await cli(["terminal"])).out).toBe("new agents start in tmux\nagentd does not run\n"); expect(existsSync(FILE)).toBe(false);
  expect((await cli(["terminal", "agentd"])).code).toBe(0); expect(JSON.parse(readFileSync(FILE, "utf8"))).toEqual({ host: "agentd" });
  expect((await cli(["terminal"])).out).toContain("new agents start in agentd");
  expect((await cli(["terminal", "tmux"])).code).toBe(0); expect(existsSync(FILE)).toBe(false);
});
test("with a name it moves that agent: a restart with the host", async () => {
  expect((await cli(["terminal", "agentd", "a-1"])).code).toBe(0); expect(s.calls.at(-1)).toMatchObject({ method: "POST", path: "/api/v1/agentnet/agents/a-1/restart", body: { host: "agentd" } });
  const no = await cli(["terminal", "tmux", "nope"]); expect(no.code).toBe(1); expect(no.err).toContain("No live agent by that name."); expect(existsSync(FILE)).toBe(false);
});
test("stop is refused while a session is left; the status names it", async () => {
  process.env.AGENTNET_AGENTD_DIR = h.dir; await h.start(); ask(["new-session", "-d", "-s", "agentnet-a-1", "sleep 60"]);
  expect((await cli(["terminal"])).out).toMatch(/agentd runs, pid \d+\n  agentnet-a-1 {2}pid \d+ {2}0 windows\n/);
  const no = await cli(["terminal", "stop"]); expect(no.code).toBe(1); expect(no.err).toContain("agentnet-a-1 would end");
  ask(["kill-session", "-t", "=agentnet-a-1"]); expect((await cli(["terminal", "stop"])).code).toBe(0); expect((await cli(["terminal"])).out).toContain("agentd does not run");
}, 20_000);
test("an agent may not turn the switch or stop agentd; another word is a usage error", async () => {
  for (const a of [["agentd"], ["tmux"], ["stop"]]) { const r = await cli(["terminal", ...a], { AGENTNET_TOKEN_FILE: "/h/t" }); expect(r.code).toBe(1); expect(r.err).toContain("owner or the director"); }
  expect(existsSync(FILE)).toBe(false); for (const a of [["--help"], ["screen"]]) expect((await cli(["terminal", ...a])).code).toBe(2);
});
test("attach without a terminal says so", async () => { const r = await cli(["attach"]); expect(r.code).toBe(2); });
