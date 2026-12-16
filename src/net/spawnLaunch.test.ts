// The spawn tool starts the agent (docs/plans/agent-capability-discovery.md 2.6): the server runs the launcher, root only.
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeServer, json } from "../../test/fake";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-launch-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
const st = await import("./store");
const rt = await import("./routes");
const { launchArgs } = await import("./spawnLaunch");
type Env = import("../core/http").Env;

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
useDatabase(new Database(":memory:")); st._reset();
const tok: Record<string, string> = {};
for (const [name, boss] of [["root", null], ["worker-1", "root"]] as const) tok[name] = rt.createAgent({ name, boss: boss ?? undefined, by: "t" }).token;
const spawn = (who: string, body: unknown) => app.request("/api/v1/agentnet/spawn", { method: "POST", headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });

describe("launchArgs", () => {
  test("one launcher flag per field, no wait, a role becomes @role", () => {
    expect(launchArgs({ name: "web-dev-1", job: "ui", goal: "the page passes the gate", project: "/p", permissionMode: "plan", brief: "/b.md", max_steps: 9 }))
      .toEqual(["web-dev-1", "--no-wait", "--project", "/p", "--job", "ui", "--goal", "the page passes the gate", "--brief", "/b.md", "--max-steps", "9", "--permission-mode", "plan"]);
    expect(launchArgs({ role: "backend", goal: "x" }).slice(0, 2)).toEqual(["@backend", "--no-wait"]);
    expect(launchArgs({ name: "c-1", provider: "codex" })).toEqual(["c-1", "--no-wait", "--provider", "codex"]);
    expect(launchArgs({ name: "c-2", provider: "codex", model: "gpt-6-luna", effort: "high" })).toEqual(["c-2", "--no-wait", "--model", "gpt-6-luna", "--effort", "high", "--provider", "codex"]); // AGENT-1260
    expect(launchArgs({ name: "qa-1", unlike: "web-dev-1" })).toEqual(["qa-1", "--no-wait", "--unlike", "web-dev-1"]);
  });
  test("the brain and the setup reach the launcher: a type of a team pack starts with both (team packs, line L3)", () => {
    expect(launchArgs({ role: "builder", brain: "web-feature/builder", env: { def: "/h/packs/web-feature/types/builder/setup.json" } }))
      .toEqual(["@builder", "--no-wait", "--brain", "web-feature/builder", "--def", "/h/packs/web-feature/types/builder/setup.json"]);
    expect(launchArgs({ role: "builder", env: { add_servers: ["x"] } })).toEqual(["@builder", "--no-wait"]); // no setup named: no --def
  });
});
describe("a role with a name", () => {
  test("launchArgs and spawn-agent.sh send both to the plan; the name stays", async () => {
    const t = mkdtempSync(join(tmpdir(), "an-role-")), bin = join(t, "bin"), repo = resolve(import.meta.dir, "..", ".."); mkdirSync(bin);
    for (const n of ["tmux", "claude"]) { writeFileSync(join(bin, n), "#!/bin/sh\n"); chmodSync(join(bin, n), 0o755); }
    const s = fakeServer({ "POST /api/v1/agentnet/spawn": () => json({ token_file: join(t, "t.token"), agent: "backend-1#1", state: "starting" }, 201) });
    try {
      const argv = launchArgs({ name: "backend-1", role: "verifier", job: "J" });
      const env = { PATH: `${bin}:${process.env.PATH}`, HOME: t, AGENTNET_HOME: join(t, "data"), ARSENAL_DIR: t, TMPDIR: t, AGENTNET_URL: `${s.url}/api/v1/agentnet` };
      const p = Bun.spawn([join(repo, "scripts", "spawn-agent.sh"), ...argv, "--project", repo, "--print-boot"], { env, cwd: repo, stdout: "pipe", stderr: "pipe" });
      expect([await p.exited, await new Response(p.stderr).text()]).toEqual([0, expect.any(String)]);
      expect(s.calls.find((c) => c.method === "POST")?.body).toMatchObject({ name: "backend-1", role: "verifier" });
    } finally { s.stop(); }
  }, 30_000);
});
describe("spawn-agent.sh --channel none", () => {
  const run = async (args: string[], caller: Record<string, string> = {}) => {
    const t = mkdtempSync(join(tmpdir(), "an-none-")), bin = join(t, "bin"), own = join(t, "own"), repo = resolve(import.meta.dir, "..", ".."); mkdirSync(bin); mkdirSync(own);
    for (const n of ["tmux", "claude"]) { writeFileSync(join(bin, n), "#!/bin/sh\n"); chmodSync(join(bin, n), 0o755); }
    const s = fakeServer({ "POST /api/v1/agentnet/spawn": () => json({ token_file: join(t, "t.token"), agent: "desk-1#1", state: "starting", model: "opus", channel_vars: [] }, 201) });
    try {
      const env = { PATH: `${bin}:${process.env.PATH}`, HOME: t, AGENTNET_HOME: join(t, "data"), ARSENAL_DIR: t, TMPDIR: t, AGENTNET_URL: `${s.url}/api/v1/agentnet`, ...caller };
      const p = Bun.spawn([join(repo, "scripts", "spawn-agent.sh"), "desk-1", "--project", own, ...args, "--print-boot"], { env, cwd: repo, stdout: "pipe", stderr: "pipe" });
      const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
      return { code: await p.exited, out, err, own, data: join(t, "data"), sent: s.calls.find((c) => c.path.endsWith("/spawn"))?.body };
    } finally { s.stop(); }
  };
  test("starts in its folder with no channel flag and no plan text; the first prompt is the boot prompt alone", async () => {
    const r = await run(["--channel", "none", "--model", "opus"]);
    expect([r.code, r.err]).toEqual([0, expect.any(String)]);
    expect(r.sent).toMatchObject({ name: "desk-1", project: expect.stringContaining("/own"), channel: { spec: "none" } });
    expect(r.out).toMatch(/^cd .*\/own /m);
    expect(r.out).toContain("--model opus"); expect(r.out).not.toContain("--channels"); expect(r.out).not.toContain("--dangerously-load"); expect(r.out).not.toContain("PRIORITY");
    const soul = /--append-system-prompt-file (\S+)/.exec(r.out)![1]!, text = readFileSync(soul, "utf8");
    expect(text).toContain("CLAUDE.md of your folder says who you are"); expect(text).not.toContain("your own channel");
  }, 30_000);
  test("no shell is left when Claude Code ends: what another program types next must not run as a command", async () => {
    expect((await run(["--channel", "none"])).out).not.toContain("exec \"${SHELL");
    expect((await run([])).out).toContain("exec \"${SHELL"); // a worker's terminal stays open for the owner
  }, 30_000);
  test("a state folder or an env file with it is refused", async () => {
    const r = await run(["--channel", "none", "--channel-state", tmpdir()]);
    expect(r.code).toBe(1); expect(r.err).toContain("--channel none takes no --channel-state"); expect(r.sent).toBeUndefined();
  }, 30_000);
});
describe("spawn with launch", () => {
  test("unlike reaches the planner from the tool body: an unknown agent is refused before the launcher runs", async () => {
    let ran = false; rt._setLauncher(async () => { ran = true; return { ok: true, output: "" }; });
    const r = await spawn("root", { name: "qa-9", job: "j", goal: "a goal that is long enough", unlike: "nobody", launch: true });
    expect(r.status).toBe(422); expect(JSON.stringify(await r.json())).toContain("no agent named nobody"); expect(ran).toBe(false);
    rt._setLauncher(undefined);
  });
  test("root: the launcher runs with the spawn fields and its answer comes back; nothing else registers the agent here", async () => {
    const calls: string[][] = [];
    rt._setLauncher(async (argv) => { calls.push(argv); return { ok: true, output: "agentnet-web-dev-1 started" }; });
    const r = await spawn("root", { name: "web-dev-1", job: "build the page", goal: "the page passes the UI gate", launch: true });
    expect(r.status).toBe(200); expect(await r.json()).toMatchObject({ started: true, output: "agentnet-web-dev-1 started" });
    expect(calls).toEqual([["web-dev-1", "--no-wait", "--job", "build the page", "--goal", "the page passes the UI gate"]]);
    expect(st.all().some((a) => a.name === "web-dev-1")).toBe(false);
  });
  test("a launcher that fails is an error with its text, never 'starting'", async () => {
    rt._setLauncher(async () => ({ ok: false, output: "spawn-agent: no tmux" }));
    const r = await spawn("root", { name: "web-dev-2", job: "j", goal: "a goal that is long enough", launch: true });
    expect(r.status).toBe(502); expect(JSON.stringify(await r.json())).toContain("no tmux");
  });
  test("a worker is refused, a bad permission mode is refused before the launcher runs", async () => {
    let ran = false; rt._setLauncher(async () => { ran = true; return { ok: true, output: "" }; });
    expect((await spawn("worker-1", { name: "x-1", job: "j", goal: "a goal that is long enough", launch: true })).status).toBe(403);
    expect((await spawn("root", { name: "x-2", job: "j", goal: "a goal that is long enough", permissionMode: "nope", launch: true })).status).toBe(422);
    expect(ran).toBe(false); rt._setLauncher(undefined);
  });
});
