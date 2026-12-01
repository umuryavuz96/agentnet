// The guard of test/home-guard.ts: a test file run on its own must never resolve the live data home.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertNotLive, liveHomes } from "./home-guard";

const REPO = join(import.meta.dir, "..");
const CONFIG = JSON.stringify(join(REPO, "src", "core", "config"));

/** Run one probe file as its own `bun test` (so only the preload prepares it), in a shell whose HOME is a fresh folder. */
function probe(body: string, env: (home: string) => Record<string, string>) {
  const home = mkdtempSync(join(tmpdir(), "an-guard-home-")), file = join(mkdtempSync(join(tmpdir(), "an-guard-probe-")), "probe.test.ts");
  writeFileSync(file, `import { test } from "bun:test";\ntest("probe", async () => {\n${body}\n});\n`);
  const p = Bun.spawnSync([process.execPath, "test", file], { cwd: REPO, env: { PATH: process.env.PATH ?? "", HOME: home, ...env(home) } });
  return { home, code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
}
const live = (home: string) => join(home, ".local", "share", "agentnet");
const PRINT = `const { ROOT } = await import(${CONFIG}); console.log("ROOT=" + ROOT);`;

describe("no test touches the live data home", () => {
  test("this run resolves a temp home", async () => {
    const { ROOT } = await import("../src/core/config");
    expect(() => assertNotLive(ROOT, [resolve(join(process.env.HOME!, ".local", "share", "agentnet"))])).not.toThrow();
  });
  test("a file run alone, with no home set or with the shell naming a live one: a temp home", () => {
    for (const env of [() => ({}), (h: string) => ({ AGENTNET_HOME: live(h) }), (h: string) => ({ AGENTNET_HOME: join(h, "elsewhere") })]) {
      const p = probe(PRINT, env), root = /ROOT=(.*)/.exec(p.out)?.[1] ?? "";
      expect([p.code, root.includes("an-test-home-")]).toEqual([0, true]);
      expect(existsSync(join(p.home, ".local"))).toBe(false);
    }
  }, 30_000);
  test("a test that points the config at the live home fails the run", () => {
    const p = probe(`process.env.AGENTNET_HOME = process.env.HOME + "/.local/share/agentnet";\n${PRINT}`, () => ({}));
    expect(p.code).not.toBe(0);
    expect(p.out).toContain("a test resolved the live data home");
  }, 30_000);
  test("what counts as live", () => {
    expect(liveHomes({ HOME: "/h", AGENTNET_HOME: "/srv/an" })).toEqual(["/h/.local/share/agentnet", "/srv/an"]);
    expect(() => assertNotLive("/srv/an/data", ["/srv/an"])).toThrow();
    expect(() => assertNotLive("/srv/an-2", ["/srv/an"])).not.toThrow();
  });
});
