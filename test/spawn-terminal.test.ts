// AGENT-1027: `--terminal agentd` is opt-in. Without it an agent starts in tmux with the same calls as before.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { agentdPid } from "../src/agentd/host";
import { until } from "../src/agentd/testHost";
import { askAgentd as ask } from "../src/agentd/words";
import { fakeServer, json } from "./fake";

const REPO = resolve(import.meta.dir, ".."), S = "agentnet-t-7", T = `=${S}:`;
const t = mkdtempSync(join(tmpdir(), "an-term-")), bin = join(t, "bin"), proj = join(t, "app"), data = join(t, "data"), log = join(t, "tmux.log"), dir = mkdtempSync("/tmp/an-agentd-");
let s: ReturnType<typeof fakeServer>;
beforeAll(() => {
  mkdirSync(bin); mkdirSync(proj); mkdirSync(join(data, "config"), { recursive: true });
  writeFileSync(join(bin, "tmux"), `#!/bin/sh\necho "$*" >> '${log}'\n`); writeFileSync(join(bin, "claude"), "#!/bin/sh\necho claude runs; env | sort; sleep 60\n");
  for (const n of ["tmux", "claude"]) chmodSync(join(bin, n), 0o755);
  writeFileSync(join(proj, ".env"), "FROM_PROJECT=leak\n"); writeFileSync(join(data, "config", "env"), "FROM_CONFIG=leak\n"); // neither is in the agent's environment in tmux
  s = fakeServer({ "POST /api/v1/agentnet/spawn": () => json({ token_file: join(t, "t-7.token"), agent: "t-7#1", state: "starting" }, 201) });
  process.env.AGENTNET_AGENTD_DIR = dir;
});
afterAll(() => { const p = agentdPid(); if (p) process.kill(p); delete process.env.AGENTNET_AGENTD_DIR; s.stop(); for (const d of [t, dir]) rmSync(d, { recursive: true, force: true }); });
async function spawn(...args: string[]) {
  writeFileSync(log, ""); s.calls.length = 0;
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: t, AGENTNET_HOME: data, AGENTNET_AGENTD_DIR: dir, ARSENAL_DIR: t, TMPDIR: t, AGENTNET_URL: `${s.url}/api/v1/agentnet`, FROM_CALLER: "yes", TMUX: "/x,1,0" };
  const p = Bun.spawn([join(REPO, "scripts", "spawn-agent.sh"), "t-7", "--project", proj, "--no-wait", "--job", "J", ...args], { env, cwd: proj, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code, tmux: readFileSync(log, "utf8").split("\n").filter(Boolean), registered: s.calls.some((c) => c.method === "POST" && c.path.endsWith("/spawn")), launch: s.calls.some((c) => c.path.endsWith("/launch")) };
}
const inAgentd = () => ask(["has-session", "-t", `=${S}`]).code === 0;
const STARTS = (tmux: string[]) => tmux.filter((l) => l.includes("new-session"));

test("without the flag: tmux, and nothing of agentd", async () => {
  const r = await spawn(); expect(r.code).toBe(0);
  expect(r.tmux.map((l) => l.replace(/ [^ ]*\/agentnet-boot[^ ]*| \/[^ ]*$/, ""))).toEqual([
    `-L default show-options -qv -t ${T} @agentnet_token`, `-L ${S} show-options -qv -t ${T} @agentnet_token`, `-L default kill-session -t =${S}`, `-L ${S} kill-session -t =${S}`,
    expect.stringMatching(new RegExp(`^-L ${S} new-session -d -s ${S} -n t-7 -c `)), `-L ${S} set-option -t ${T} @agentnet_token`, `-L ${S} set-option -t =${S} remain-on-exit on`, `-L ${S} set-option -t =${S} automatic-rename off`]);
  expect(readdirSync(dir)).toEqual([]); expect(existsSync(join(data, "run", "agentd"))).toBe(false); expect(r.out).toContain("in detached tmux session");
}, 30_000);
test("--terminal agentd: the agent runs in agentd, with the environment of the caller and the mark of its home", async () => {
  const r = await spawn("--terminal", "agentd"); expect(r.err).not.toContain("unknown"); expect(r.code).toBe(0); expect(r.launch).toBe(true);
  expect(STARTS(r.tmux)).toEqual([]); expect(r.tmux).toContain(`-L ${S} kill-session -t =${S}`); // one of the same name in tmux ends
  expect(existsSync(join(dir, "on", S))).toBe(true); expect(inAgentd()).toBe(true);
  expect(ask(["show-options", "-qv", "-t", T, "@agentnet_token"]).out).toBe(`${join(t, "t-7.token")}\n`);
  await until(() => ask(["capture-pane", "-p", "-S", "-2000", "-t", T]).out.includes("claude runs"), 10_000); await Bun.sleep(200);
  const screen = ask(["capture-pane", "-p", "-S", "-2000", "-t", T]).out;
  expect(screen).toContain("FROM_CALLER=yes"); expect(screen).toContain("TERM=xterm-256color"); expect(screen).not.toContain("leak"); expect(screen).not.toMatch(/^TMUX=/m);
  expect(r.out).toContain("agentnet attach t-7");
}, 30_000);
test("the next start without the flag goes back to tmux and ends the one in agentd", async () => {
  expect(inAgentd()).toBe(true); const r = await spawn(); expect(r.code).toBe(0);
  expect(inAgentd()).toBe(false); expect(existsSync(join(dir, "on", S))).toBe(false); expect(STARTS(r.tmux)).toHaveLength(1);
}, 30_000);
test("the switch for all new agents is config/terminal.json; --terminal tmux wins over it", async () => {
  writeFileSync(join(data, "config", "terminal.json"), '{ "host": "agentd" }');
  expect(STARTS((await spawn()).tmux)).toEqual([]); expect(inAgentd()).toBe(true);
  expect(STARTS((await spawn("--terminal", "tmux")).tmux)).toHaveLength(1); expect(inAgentd()).toBe(false);
  rmSync(join(data, "config", "terminal.json"));
}, 30_000);
test("a session that another home started in agentd is not touched", async () => {
  await spawn("--terminal", "agentd"); ask(["set-option", "-t", T, "@agentnet_token", "/other/home/t-7.token"]);
  for (const a of [["--terminal", "agentd"], []]) { const r = await spawn(...a); expect(r.code).toBe(1); expect(r.err).toContain("another agentnet home"); expect(inAgentd()).toBe(true); }
  ask(["kill-session", "-t", `=${S}`]);
}, 30_000);
test("another word is refused before the service registers the agent", async () => { const r = await spawn("--terminal", "screen"); expect(r.code).toBe(1); expect(r.registered).toBe(false); }, 30_000);
