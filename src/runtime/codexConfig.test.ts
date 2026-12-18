// X2: prepareConfig of the Codex adapter, on a fake codex and scratch folders. The real login is never read.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareCodexConfig, withManagedBlock } from "./codexConfig";

const FAKE = join(import.meta.dir, "..", "..", "test", "fixtures", "codex", "fake-codex.ts");
const base = mkdtempSync(join(tmpdir(), "codex-cfg-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));
const fresh = (n: string) => { const d = join(base, n); mkdirSync(d, { recursive: true }); return d; };
function world(n: string, signedIn = true) {
  const root = fresh(n), account = join(root, "account"), dir = join(root, "agent", "codex"), log = join(root, "fake.log");
  mkdirSync(account, { recursive: true });
  if (signedIn) writeFileSync(join(account, "auth.json"), '{"secret":"never-printed"}');
  process.env.FAKE_CODEX_LOG = log;
  const deps = { dir, accountHome: account, bin: FAKE, repo: join(import.meta.dir, "..", "..") };
  return { root, account, dir, log, deps, runs: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []) };
}

describe("two prepares on one home", () => {
  test("never overlap: each runs its three commands before the next begins (0 failures in 20 runs)", async () => {
    process.env.FAKE_CODEX_SLOW = "15";
    try {
      for (let i = 0; i < 20; i++) {
        const w = world(`race-${i}`), go = () => prepareCodexConfig("dev-1", { project: "/work/demo" }, w.deps);
        const res = await Promise.allSettled([go(), go()]);
        expect(res.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
        expect(w.runs().map((r) => r.args.slice(0, 2).join(" "))).toEqual(["plugin marketplace", "plugin add", "app-server", "plugin marketplace", "plugin add", "app-server"]);
      }
    } finally { delete process.env.FAKE_CODEX_SLOW; }
  });
  test("a failed prepare does not block the next one", async () => {
    const w = world("race-fail", false);
    await expect(prepareCodexConfig("dev-1", { project: "/p" }, w.deps)).rejects.toThrow("not signed in");
    writeFileSync(join(w.account, "auth.json"), "{}");
    await expect(prepareCodexConfig("dev-1", { project: "/p" }, w.deps)).resolves.toMatchObject({ kind: "codex" });
  });
});
describe("prepareCodexConfig", () => {
  test("makes the folder, links the login, writes config.toml and installs the plugin with CODEX_HOME of the agent", async () => {
    const w = world("a"), p = await prepareCodexConfig("dev-1", { project: "/work/demo", model: "gpt-6-luna", effort: "high", permissionMode: null }, w.deps);
    expect(p).toMatchObject({ dir: w.dir, own: true, kind: "codex", enabled: [], mcpServers: ["agentnet"] });
    for (const f of ["auth.json", "auth.lock"]) {
      expect(lstatSync(join(w.dir, f)).isSymbolicLink()).toBe(true);
      expect(readlinkSync(join(w.dir, f))).toBe(join(w.account, f));
    }
    expect(existsSync(join(w.account, "auth.lock"))).toBe(true);
    const toml = readFileSync(join(w.dir, "config.toml"), "utf8");
    expect(toml).toContain('model = "gpt-6-luna"');
    expect(toml).toContain('model_reasoning_effort = "high"');
    expect(toml).toContain('approval_policy = "never"');
    expect(toml).toContain('sandbox_mode = "danger-full-access"');
    expect(toml).toContain('[projects."/work/demo"]');
    expect(toml).toContain('trust_level = "trusted"');
    expect(toml).toContain("[hooks.state.");
    expect(toml).not.toContain("never-printed");
    const runs = w.runs();
    expect(runs.every((r) => r.codexHome === w.dir)).toBe(true);
    expect(runs.map((r) => r.args.slice(0, 2).join(" "))).toEqual(["plugin marketplace", "plugin add", "app-server"]);
  });
  test("a second run keeps one copy of everything and the same links", async () => {
    const w = world("b"), setup = { project: "/work/demo", model: "m", effort: "low" };
    await prepareCodexConfig("dev-1", setup, w.deps);
    const first = readFileSync(join(w.dir, "config.toml"), "utf8");
    await prepareCodexConfig("dev-1", { ...setup, model: "m2" }, w.deps);
    const toml = readFileSync(join(w.dir, "config.toml"), "utf8");
    expect(toml.match(/^model = /gm)?.length).toBe(1);
    expect(toml).toContain('model = "m2"');
    expect(toml.match(/\[projects\."\/work\/demo"\]/g)?.length).toBe(1);
    expect(toml.match(/\[hooks\.state\./g)?.length).toBe(first.match(/\[hooks\.state\./g)?.length);
    expect(readlinkSync(join(w.dir, "auth.json"))).toBe(join(w.account, "auth.json"));
  });
  test("permission mode picks approval and sandbox", async () => {
    const w = world("c");
    await prepareCodexConfig("d", { project: "/p", permissionMode: null }, w.deps); // no mode: the shell reaches the agentnet server on loopback
    let toml = readFileSync(join(w.dir, "config.toml"), "utf8");
    expect(toml).toContain('approval_policy = "never"'); expect(toml).toContain('sandbox_mode = "danger-full-access"');
    await prepareCodexConfig("d", { project: "/p", permissionMode: "bypassPermissions" }, w.deps);
    toml = readFileSync(join(w.dir, "config.toml"), "utf8");
    expect(toml).toContain('approval_policy = "never"'); expect(toml).toContain('sandbox_mode = "danger-full-access"');
    await prepareCodexConfig("d", { project: "/p", permissionMode: "plan" }, w.deps);
    toml = readFileSync(join(w.dir, "config.toml"), "utf8");
    expect(toml).toContain('sandbox_mode = "read-only"');
  });
  test("no login in the account folder: a clear error, no secret in it, nothing installed", async () => {
    const w = world("d", false);
    await expect(prepareCodexConfig("d", { project: "/p" }, w.deps)).rejects.toThrow(/not signed in/i);
    expect(w.runs()).toEqual([]);
  });
});

test("launch-plan --info says which adapter boots itself", async () => {
  const run = (...a: string[]) => Bun.spawnSync(["bun", "src/cli.ts", "launch-plan", ...a], { cwd: join(import.meta.dir, "..", "..") }).stdout.toString().trim();
  expect(JSON.parse(run("--provider", "codex", "--info"))).toEqual({ ownBoot: false }); // the app-server runner is started by the service
  expect(JSON.parse(run("--info"))).toEqual({ ownBoot: false });
});

describe("built-in image tool", () => {
  test("the written config turns image_generation off, before any table, once, with and without setup", () => {
    for (const isolate of [undefined, { skills: [], docMaxBytes: null }]) {
      const t = withManagedBlock("", { project: "/p", isolate }), again = withManagedBlock(t, { project: "/p", isolate });
      expect(t).toContain("features.image_generation = false");
      expect(t.indexOf("features.image_generation")).toBeLessThan(t.indexOf("["));
      expect(again).toBe(t);
    }
  });
});

test("runtime prepare links the named account on repeated starts", async () => {
  const { codexRuntime } = await import("./codex");
  const { accountDir, providerDir } = await import("../core/layout");
  const account = accountDir("codex", "work"), dir = providerDir("account-test", "codex");
  mkdirSync(account, { recursive: true }); writeFileSync(join(account, "auth.json"), "{}");
  try {
    const rt = codexRuntime();
    for (let i = 0; i < 2; i++) await rt.prepareConfig("account-test", { project: base, account: "work" });
    expect(readlinkSync(join(dir, "auth.json"))).toBe(join(account, "auth.json"));
  } finally { rmSync(account, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); }
});

test("managed configuration includes the project instruction fallback", () => {
  const config = withManagedBlock("", { project: "/p", isolate: { skills: [], docMaxBytes: 65536 } });
  expect(config).toContain('project_doc_fallback_filenames = ["CLAUDE.md"]');
  expect(config).toContain('project_doc_max_bytes = 65536');
  expect(config).toContain('trust_level = "untrusted"');
});
