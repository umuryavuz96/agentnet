import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeServer, json } from "./fake";

const REPO = resolve(import.meta.dir, "..");
const PKG = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));
// Async spawn: the fake servers live in this process, so a sync spawn would deadlock them.
async function cli(args: string[], env: Record<string, string> = {}) {
  const base: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: tmp("an-home-"), AGENTNET_HOME: tmp("an-data-") };
  const all = { ...base, ...env };
  const p = Bun.spawn([process.execPath, "run", "src/cli.ts", ...args], { env: all, cwd: REPO, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err, env: all };
}
const servers: { stop(): void }[] = [];
afterAll(() => servers.forEach((s) => s.stop()));
const fake = (r: Parameters<typeof fakeServer>[0]) => { const f = fakeServer(r); servers.push(f); return f; };

describe("pick-model", () => {
  test("qa example + log line", async () => {
    const r = await cli(["pick-model", "--role", "qa-1", "--risk", "0", "--usage", "10"]);
    expect(r.out).toContain("model=sonnet effort=medium hours=n/a pct=n/a"); expect(r.out).toContain("reason=nothing to read: default; risk0 qa"); // no text: the default tier
    const log = readFileSync(join(r.env.AGENTNET_HOME!, "logs", "model-routing.jsonl"), "utf8").trim().split("\n");
    expect(log).toHaveLength(1);
  });
  test("no usage file: mode=normal, no stderr noise", async () => {
    const r = await cli(["pick-model", "--role", "backend-1", "--risk", "1"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("mode=normal");
    expect(r.err).toBe("");
  });
  test("AGENTNET_USAGE_FILE drives the mode", async () => {
    const f = join(tmp("an-usage-"), "usage.json");
    const win = [{ key: "seven_day", pct: 85, resetsAt: Date.now() / 1000 + 100 * 3600, hours: 168 }]; // 100 h left: H 0.18 -> eco
    writeFileSync(f, JSON.stringify({ last: { fetchedAt: Date.now() / 1000, windows: win } }));
    const r = await cli(["pick-model", "--role", "backend-1", "--risk", "1"], { AGENTNET_USAGE_FILE: f });
    expect(r.out).toContain("mode=eco");
    expect(r.out).toContain("usage=85");
  });
  test("the reader's hours pick the model (test/router-complexity.test.ts); the risk floor needs no reading", async () => {
    const r = await cli(["pick-model", "--role", "backend-1", "--risk", "3", "--usage", "10", "--no-log"]);
    expect(r.out).toContain("model=opus "); expect(r.out).toContain("floor:risk3>=opus");
  });
  test("env file sets log path, real env wins", async () => {
    const home = tmp("an-data-"), t = tmp("an-x-");
    mkdirSync(join(home, "config"));
    writeFileSync(join(home, "config", "env"), `# c\n\nMODEL_ROUTING_LOG=${t}/x.jsonl\n`);
    const a = ["pick-model", "--role", "qa-1", "--risk", "0", "--usage", "10"];
    await cli(a, { AGENTNET_HOME: home });
    expect(readFileSync(join(t, "x.jsonl"), "utf8").trim().split("\n")).toHaveLength(1);
    await cli(a, { AGENTNET_HOME: home, MODEL_ROUTING_LOG: join(t, "y.jsonl") });
    expect(existsSync(join(t, "y.jsonl"))).toBe(true);
  });
  describe("pace ratio modes", () => {
    const base = ["pick-model", "--role", "backend-1", "--risk", "0", "--no-log"];
    // --windows key=<used %>/<hours left>: the same H = (stop - used) / (stop x hours_left / window_hours) the service shows
    const CHECKS: [string, number, number, string, string][] = [
      ["67% with 20.15 h left", 67, 20.15, "2.46", "normal"], ["day 1, 10%", 10, 144, "1.04", "normal"], ["day 3, 60%", 60, 96, "0.64", "eco"],
      ["day 5, 60%", 60, 48, "1.29", "normal"], ["day 6, 80%", 80, 24, "1.11", "normal"], ["day 6.5, 92%", 92, 12, "0.44", "eco"],
    ];
    for (const [name, pct, left, h, mode] of CHECKS) test(`week, stop 95: ${name} -> H ${h} ${mode}`, async () => {
      const r = await cli([...base, "--windows", `seven_day=${pct}/${left}`]);
      expect(r.code).toBe(0); expect(r.out).toContain(`mode=${mode} `); expect(r.out).toContain(`pace=seven_day:${h}`);
    });
    test("careful sits between the cuts; the strictest window wins; both windows show in the audit line", async () => {
      expect((await cli([...base, "--windows", "seven_day=50/84"])).out).toContain("mode=careful ");
      const r = await cli([...base, "--windows", "five_hour=80/1,seven_day=10/120"]);
      expect(r.out).toContain("mode=eco "); expect(r.out).toContain("pace=five_hour:0.79,seven_day:1.25"); // week: 85 / (95 x 120 / 168)
    });
    test("no hours left given: no pace to judge (normal, pace n/a); the stop line still blocks", async () => {
      const r = await cli([...base, "--windows", "seven_day=80"]);
      expect(r.out).toContain("mode=normal "); expect(r.out).toContain("pace=seven_day:n/a");
      expect((await cli([...base, "--windows", "seven_day=96"])).code).toBe(2);
      expect((await cli([...base, "--windows", "seven_day=94/0"])).out).toContain("mode=normal "); // reset now: no divide by zero
    });
    test("the cuts come from the config; the old fixed % lines are ignored and migrated", async () => {
      const home = tmp("an-data-"); mkdirSync(join(home, "config"));
      writeFileSync(join(home, "config", "model-routing.json"), JSON.stringify({ usage: { modes: { careful: { min_pct: { value: 5 } }, eco: { below_h: { value: 0.5 } } } } }));
      expect((await cli([...base, "--windows", "seven_day=60/96"], { AGENTNET_HOME: home })).out).toContain("mode=careful "); // H 0.64: under 1.0, over the eco cut 0.5
    });
    test("--mode-json prints the mode, the cuts and each window's H for the service", async () => {
      const r = await cli(["pick-model", "--mode-json", "--windows", "five_hour=10/2.5,seven_day=60/96"]);
      const j = JSON.parse(r.out);
      expect(j).toMatchObject({ mode: "eco", cuts: { careful: 1, eco: 0.8 }, stoppedBy: null });
      expect(j.windows.map((w: any) => [w.key, w.mode, Math.round(w.h * 100) / 100])).toEqual([["five_hour", "normal", 1.79], ["seven_day", "eco", 0.64]]);
    });
  });
  describe("per-window stop lines", () => {
    const base = ["pick-model", "--role", "backend-1", "--risk", "0", "--no-log"];
    const withCfg = (reserve: Record<string, unknown>) => {
      const home = tmp("an-data-"); mkdirSync(join(home, "config"));
      writeFileSync(join(home, "config", "model-routing.json"), JSON.stringify({ usage: { modes: { reserve } } }));
      return home;
    };
    test("default 95 per window: the 5-hour window stops at 96 although the week is low", async () => {
      const r = await cli([...base, "--windows", "five_hour=96,seven_day=10"]);
      expect([r.code, r.out.startsWith("mode=reserve")]).toEqual([2, true]);
      expect(r.err).toContain("5-hour window 96% >= its stop line 95");
      expect((await cli([...base, "--windows", "five_hour=94,seven_day=94"])).code).toBe(0);
    });
    test("each window has its own line, and no 90 floor", async () => {
      const home = withCfg({ five_hour: { value: 99 }, seven_day: { value: 60 } });
      const r = await cli([...base, "--windows", "five_hour=96,seven_day=61"], { AGENTNET_HOME: home });
      expect(r.code).toBe(2); expect(r.err).toContain("weekly window 61% >= its stop line 60");
      expect((await cli([...base, "--windows", "five_hour=98,seven_day=59"], { AGENTNET_HOME: home })).code).toBe(0);
      expect(r.err).not.toContain("WARNING");
    });
    test("an old single min_pct becomes both lines", async () => {
      const home = withCfg({ min_pct: { value: 97 } });
      expect((await cli([...base, "--windows", "five_hour=96,seven_day=96"], { AGENTNET_HOME: home })).code).toBe(0);
      const r = await cli([...base, "--windows", "five_hour=10,seven_day=97"], { AGENTNET_HOME: home });
      expect(r.code).toBe(2); expect(r.err).toContain("stop line 97");
    });
    test("usage-limit.json overrides both lines until it expires", async () => {
      const f = join(tmp("an-lim-"), "usage-limit.json");
      writeFileSync(f, JSON.stringify({ limit: 60, until: Date.now() / 1000 + 3600, why: "t" }));
      const r = await cli([...base, "--windows", "five_hour=70,seven_day=10"], { AGENTNET_USAGE_LIMIT_FILE: f });
      expect(r.code).toBe(2); expect(r.err).toContain("(temporary override)");
      writeFileSync(f, JSON.stringify({ limit: 60, until: Date.now() / 1000 - 1 }));
      expect((await cli([...base, "--windows", "five_hour=70,seven_day=10"], { AGENTNET_USAGE_LIMIT_FILE: f })).code).toBe(0);
    });
    test("a bare --usage number meets the lower line; a bad --windows is refused", async () => {
      const home = withCfg({ five_hour: { value: 99 }, seven_day: { value: 80 } });
      expect((await cli([...base, "--usage", "85"], { AGENTNET_HOME: home })).code).toBe(2);
      expect((await cli([...base, "--windows", "hourly=5"])).code).toBe(1);
    });
  });
});

describe("join", () => {
  test("prints export line", async () => {
    const f = fake({ "POST /api/v1/agentnet/spawn": () => json({ token_file: "/tmp/agentnet-test.token" }) });
    const r = await cli(["join", "t-1", "test bot"], { AGENTNET_URL: `${f.url}/api/v1/agentnet` });
    expect(r.code).toBe(0);
    const line = r.out.trim();
    expect(line.split("\n")).toHaveLength(1);
    expect(line.startsWith("export AGENTNET_TOKEN_FILE='/tmp/agentnet-test.token' AGENTNET_AGENT='t-1'")).toBe(true);
    expect(line.match(/AGENTNET_\w+=/g)).toHaveLength(6);
    const body = f.calls[0]!.body as Record<string, unknown>;
    expect(body.kind).toBe("member"); expect(body.boss).toBe("root");
    expect(f.calls[0]!.headers.authorization).toBeUndefined();
  });
  test("not joined when nothing answers", async () => {
    const r = await cli(["join", "t-1", "x"], { AGENTNET_URL: "http://127.0.0.1:9/api/v1/agentnet" });
    expect(r.code).toBe(1); expect(r.out).toBe(""); expect(r.err).toContain("agentnet: not joined");
  });
});

describe("token choice", () => {
  const home = () => { const h = tmp("an-data-"); mkdirSync(join(h, "run"), { recursive: true }); writeFileSync(join(h, "run", "root.token"), "ROOT-TOK\n"); writeFileSync(join(h, "run", "panel.token"), "PANEL-TOK\n"); return h; };
  test("outside an agent the CLI and the scripts send run/root.token", async () => {
    const f = fake({ "POST /api/v1/agentnet/despawn": () => json({ ok: true }), "POST /api/v1/agentnet/spawn": () => json({ token_file: "/tmp/agentnet-test.token" }) });
    const h = home();
    await cli(["despawn", "t-1"], { AGENTNET_HOME: h, AGENTNET_URL: `${f.url}/api/v1/agentnet` });
    await cli(["join", "t-2", "x"], { AGENTNET_HOME: h, AGENTNET_URL: `${f.url}/api/v1/agentnet` });
    expect(f.calls.map((c) => c.headers.authorization)).toEqual(["Bearer ROOT-TOK", "Bearer ROOT-TOK"]);
  });
  test("inside an agent (AGENTNET_TOKEN_FILE set) neither the CLI nor the scripts pick up root.token", async () => {
    const f = fake({ "POST /api/v1/agentnet/despawn": () => json({ ok: true }), "POST /api/v1/agentnet/spawn": () => json({ token_file: "/tmp/agentnet-test.token" }) });
    const h = home(), own = join(h, "own.token"); writeFileSync(own, "AGENT-TOK\n");
    const env = { AGENTNET_HOME: h, AGENTNET_URL: `${f.url}/api/v1/agentnet`, AGENTNET_TOKEN_FILE: own, AGENTNET_ROOT_TOKEN_FILE: join(h, "run", "root.token") };
    await cli(["despawn", "t-1"], env);
    await cli(["join", "t-2", "x"], env);
    expect(f.calls.map((c) => c.headers.authorization)).toEqual(["Bearer AGENT-TOK", "Bearer AGENT-TOK"]);
  });
  test("login asks for a code with run/panel.token and prints the link", async () => {
    const f = fake({ "POST /api/v1/login/code": () => json({ code: "c", url: "http://h/login?code=c", expiresIn: 60 }) });
    const r = await cli(["login"], { AGENTNET_HOME: home(), AGENTNET_URL: `${f.url}/api/v1/agentnet` });
    expect(r.code).toBe(0); expect(r.out.trim()).toBe("http://h/login?code=c");
    expect(f.calls[0]!.headers.authorization).toBe("Bearer PANEL-TOK");
  });
});

describe("despawn / status", () => {
  test("despawn posts body; 403 -> exit 1", async () => {
    const f = fake({ "POST /api/v1/agentnet/despawn": () => json({ ok: true }) });
    const r = await cli(["despawn", "t-1", "--reason", "done"], { AGENTNET_URL: `${f.url}/api/v1/agentnet` });
    expect(r.code).toBe(0);
    expect(f.calls[0]!.body).toEqual({ agent: "t-1", reason: "done" });
    const g = fake({ "POST /api/v1/agentnet/despawn": () => json({ detail: "no" }, 403) });
    expect((await cli(["despawn", "t-1"], { AGENTNET_URL: `${g.url}/api/v1/agentnet` })).code).toBe(1);
  });
  test("status lists agents", async () => {
    const f = fake({
      "GET /v1/health": () => json({ name: "agentnet", version: PKG.version, api: 1, minClientApi: 1, features: [] }),
      "GET /api/v1/agentnet/agents": () => json({ agents: [{ name: "a-1", life: "live", state: "working", doing: "x" }, { name: "a-2", life: "live", state: "idle", asleepAt: 1, desired: "running" }, { name: "a-3", life: "live", state: "idle", asleepAt: 1, desired: "stopped" }] }),
    });
    const r = await cli(["status"], { AGENTNET_URL: `${f.url}/api/v1/agentnet` });
    expect(r.code).toBe(0);
    expect(r.out).toContain(`agentnet ${PKG.version} api 1 at http://127.0.0.1:`);
    expect(r.out).toMatch(/^a-1  live  working/m); expect(r.out).toMatch(/^a-2  live  asleep/m); expect(r.out).toMatch(/^a-3  live  stopped/m);
    expect((await cli(["status"], { AGENTNET_URL: "http://127.0.0.1:9/api/v1/agentnet" })).code).toBe(1);
  });
});

describe("install-service", () => {
  const mac = process.platform === "darwin";
  test("dry run renders a valid unit", async () => {
    const r = await cli(["install-service", "--dry-run"]);
    expect(r.code).toBe(0);
    const f = join(tmp("an-unit-"), "unit");
    writeFileSync(f, r.out);
    if (mac) {
      expect(Bun.spawnSync(["plutil", "-lint", f]).exitCode).toBe(0);
      expect(r.out).toContain("<string>dev.agentnet.server</string>");
      expect(r.out).toContain(r.env.AGENTNET_HOME!);
    } else { expect(r.out).toContain("ExecStart="); expect(r.out).toContain('"AGENTNET_PORT=3096"'); }
    expect(r.err).toContain("would write");
  });
  test("AGENTNET_SERVICE_LABEL / _UNIT name the unit; odd characters are refused", async () => {
    const HOME = tmp("an-home-"), env = { HOME, AGENTNET_HOME: join(HOME, "data"), AGENTNET_SERVICE_LABEL: "dev.agentnet.updtest", AGENTNET_SERVICE_UNIT: "agentnet-updtest" };
    const a = await cli(["install-service"], env);
    expect(a.code).toBe(0);
    const unit = mac ? join(HOME, "Library/LaunchAgents/dev.agentnet.updtest.plist") : join(HOME, ".config/systemd/user/agentnet-updtest.service");
    expect(existsSync(unit)).toBe(true);
    const text = readFileSync(unit, "utf8");
    if (mac) { expect(text).toContain("<string>dev.agentnet.updtest</string>"); expect(text).toMatch(/AGENTNET_SERVICE_LABEL<\/key>\s*<string>dev\.agentnet\.updtest</); }
    else { expect(text).toContain('"AGENTNET_SERVICE_UNIT=agentnet-updtest"'); expect(a.out).toContain("enable --now agentnet-updtest"); }
    const bad = await cli(["install-service", "--dry-run"], { AGENTNET_SERVICE_LABEL: "a b" });
    expect(bad.code).toBe(1); expect(bad.err).toContain("may only contain");
  });
  test("plist env keeps BUN_JSC_sampleInterval=10000 (G646 loop sampler)", async () => {
    if (!mac) return;
    const r = await cli(["install-service", "--dry-run"]);
    expect(r.out).toMatch(/<key>BUN_JSC_sampleInterval<\/key>\s*<string>10000<\/string>/);
  });
  test("ampersand in AGENTNET_HOME still lints", async () => {
    if (!mac) return;
    const home = join(tmp("an-"), "a&b");
    const r = await cli(["install-service", "--dry-run"], { AGENTNET_HOME: home });
    const f = join(tmp("an-unit-"), "u.plist"); writeFileSync(f, r.out);
    expect(Bun.spawnSync(["plutil", "-lint", f]).exitCode).toBe(0);
    expect(r.out).toContain("a&amp;b");
  });
  test("writes once under temp HOME, second run keeps it", async () => {
    const HOME = tmp("an-home-");
    const env = { HOME, AGENTNET_HOME: join(HOME, "data") };
    const a = await cli(["install-service"], env);
    expect(a.code).toBe(0);
    const unit = mac ? join(HOME, "Library/LaunchAgents/dev.agentnet.server.plist") : join(HOME, ".config/systemd/user/agentnet.service");
    expect(existsSync(unit)).toBe(true);
    expect(a.out).toContain(mac ? "launchctl bootstrap" : "systemctl --user");
    expect((await cli(["install-service"], env)).out).toContain("exists, not overwritten");
    // .bun is the Bun runtime's own cache dir (created on Linux), not agentnet.
    expect(readdirSync(HOME).sort().every((n) => ["Library", ".config", ".bun", "data"].includes(n))).toBe(true);
  });
});

describe("bg and misc", () => {
  test("bg writes card and exit file", async () => {
    const dir = tmp("an-bg-");
    const r = await cli(["bg", "t", "--", "sh", "-c", "echo hi"], { AGENTNET_BGJOBS: dir });
    expect(r.code).toBe(0);
    const card = readdirSync(dir).find((n) => n.endsWith(".json"))!;
    expect(JSON.parse(readFileSync(join(dir, card), "utf8")).desc).toBe("t");
    const ex = join(dir, card.replace(/\.json$/, ".exit"));
    for (let i = 0; i < 30 && !existsSync(ex); i++) await Bun.sleep(100);
    expect(readFileSync(ex, "utf8").trim()).toBe("0");
  });
  test("url, plugin-dir, unknown, update", async () => {
    expect((await cli(["url"], { AGENTNET_PORT: "3196" })).out.trim()).toBe("http://127.0.0.1:3196/api/v1/agentnet");
    const pd = (await cli(["plugin-dir"])).out.trim();
    expect(existsSync(join(pd, ".claude-plugin", "plugin.json"))).toBe(true);
    expect((await cli(["frobnicate"])).code).toBe(2);
    expect((await cli(["update", "--bogus"])).code).toBe(2); // bad option; update itself is tested in test/update.test.ts on a fixture repo
  });
});

describe("plugin install", () => {
  /** A claude that logs its arguments and lists nothing, first on PATH, so no real Claude Code is touched. */
  const fakeClaude = () => { const d = tmp("an-fakeclaude-"), log = join(d, "calls.log"); writeFileSync(join(d, "claude"), `#!/bin/sh\necho "$@" >> '${log}'\necho '[]'\n`, { mode: 0o755 }); return { d, log }; };
  test("status is read only; install runs marketplace add and install in user scope; usage errors exit 2", async () => {
    const f = fakeClaude(), env = { PATH: `${f.d}:${process.env.PATH}` };
    const st = await cli(["plugin", "status", "--json"], env);
    expect(st.code).toBe(0); expect(JSON.parse(st.out)).toMatchObject({ state: "not-installed", claude: true, appPath: REPO });
    expect(readFileSync(f.log, "utf8")).not.toContain("install ");
    const ins = await cli(["plugin", "install"], env);
    expect(ins.code).toBe(0);
    const calls = readFileSync(f.log, "utf8");
    expect(calls).toContain(`plugin marketplace add ${REPO} --scope user`);
    expect(calls).toContain("plugin install agentnet@agentnet --scope user");
    expect((await cli(["plugin", "frob"], env)).code).toBe(2);
    expect((await cli(["plugin", "status", "--x"], env)).code).toBe(2);
  });
});

describe("adopt", () => {
  test("usage errors exit 2", async () => {
    expect((await cli(["adopt"])).code).toBe(2);
    expect((await cli(["adopt", "scan"])).code).toBe(2);
    expect((await cli(["adopt", "plan"])).code).toBe(2);
    expect((await cli(["adopt", "apply"])).code).toBe(2);
  });
  test("runs and rollback work with no server and an empty home", async () => {
    expect((await cli(["adopt", "runs"])).out).toContain("no adopt runs");
    expect((await cli(["adopt", "rollback"])).out).toContain("nothing to roll back");
  });
  test("static scan then plan and apply talk to the panel routes", async () => {
    const report = { scanId: "scan-1", summary: "Basic scan: 1 thing.", findings: [{ id: "f1", title: "A", risk: "low", actions: [{ id: "a1" }] }, { id: "f2", title: "B", risk: "high", actions: [] }] };
    const f = fake({
      "POST /api/v1/agent-adopt/scan": () => json({ ok: true, scanId: "scan-1", phase: "reported" }),
      "GET /api/v1/agent-adopt": () => json({ phase: "reported", scanId: "scan-1", report }),
      "POST /api/v1/agent-adopt/plan": () => json({ planId: "plan-1", ops: [{ op: "park-mcp", file: "/w/.mcp.json", diff: "-x\n+y" }], warnings: [], backupDir: "/b", needsConfirmGlobal: false }),
      "POST /api/v1/agent-adopt/apply": () => json({ ok: true, runId: "run-1" }),
    });
    const env = { AGENTNET_URL: `${f.url}/api/v1/agentnet` };
    const s = await cli(["adopt", "scan", "--dir", "/w", "--static"], env);
    expect(s.code).toBe(0); expect(s.out).toContain("f1"); expect(s.out).toContain("Basic scan");
    expect(f.calls.find((c) => c.path.endsWith("/scan"))?.body).toEqual({ dir: "/w", mode: "static" });
    const p = await cli(["adopt", "plan", "--scan", "scan-1"], env);
    expect(p.code).toBe(0); expect(p.out).toContain("plan-1");
    expect(f.calls.find((c) => c.path.endsWith("/plan"))?.body).toEqual({ scanId: "scan-1", picks: { findings: { f1: "apply", f2: "skip" } } });
    const a = await cli(["adopt", "apply", "--plan", "plan-1"], env);
    expect(a.code).toBe(0); expect(a.out).toContain("rollback run-1");
  });
  test("a 409 from the server prints its detail and exits 1", async () => {
    const f = fake({ "POST /api/v1/agent-adopt/apply": () => json({ detail: "That is not the current plan. Preview again." }, 409) });
    const r = await cli(["adopt", "apply", "--plan", "x"], { AGENTNET_URL: `${f.url}/api/v1/agentnet` });
    expect(r.code).toBe(1); expect(r.err).toContain("not the current plan");
  });
});

describe("serve", () => {
  // The CLI runs the server as a child: stopping the CLI must stop the server too, or the port stays taken.
  const listening = async (port: number) => { try { await fetch(`http://127.0.0.1:${port}/v1/health`); return true; } catch { return false; } };
  const freePort = () => { const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() }); const p = s.port!; s.stop(true); return p; };
  for (const sig of ["SIGTERM", "SIGINT"] as const) test(`${sig} to agentnet serve stops the server child`, async () => {
    const port = freePort();
    const p = Bun.spawn([process.execPath, "run", "src/cli.ts", "serve"], { cwd: REPO, stdout: "ignore", stderr: "ignore",
      env: { PATH: process.env.PATH ?? "", HOME: tmp("an-home-"), AGENTNET_HOME: tmp("an-data-"), AGENTNET_PORT: String(port), AGENTNET_SWEEP: "0", AGENTNET_AUTH_CHECK: "0" /* a spawned server never asks the real Claude Code */ } });
    let up = false;
    for (let i = 0; i < 100 && !up; i++) { up = await listening(port); if (!up) await Bun.sleep(100); }
    expect(up).toBe(true);
    p.kill(sig);
    await p.exited;
    let down = false;
    for (let i = 0; i < 50 && !down; i++) { down = !(await listening(port)); if (!down) await Bun.sleep(100); }
    expect(down).toBe(true);
  }, 20_000);
});
