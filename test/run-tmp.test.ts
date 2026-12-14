// A test run leaves no temp folders: the preload (test/run-tmp.ts) gathers them in one run folder and removes it on exit.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { runTempDir } from "./run-tmp";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "..");
test("a bun test run leaves no an-* folders in the temp dir", async () => {
  const base = mkdtempSync(join(tmpdir(), "an-runcheck-"));
  try {
    const p = Bun.spawnSync(["bun", "test", "./test/fixtures/run-tmp/leaky.fixture.ts"], { cwd: REPO, env: { ...process.env, TMPDIR: base, AGENTNET_HOME: "" }, stdout: "pipe", stderr: "pipe" });
    const out = new TextDecoder().decode(p.stderr);
    expect(out).toContain("1 pass");
    // the run folder goes in a detached rm after the run (run-tmp.ts removeLater): give it a moment
    for (let i = 0; i < 100 && readdirSync(base).length; i++) await Bun.sleep(50);
    expect(readdirSync(base)).toEqual([]);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// The run's temp folder is removed after the last file in a detached process: the global afterAll must not wait for it
// (a sync remove of a full run's folder passed bun's 5 s hook limit on the CI runner).
test("the run temp folder goes after the run, and the hook returns at once", async () => {
  let hook = () => {};
  const env: Record<string, string | undefined> = {};
  const dir = runTempDir(env, (fn) => { hook = fn; });
  expect(env.TMPDIR).toBe(dir);
  for (let i = 0; i < 2000; i++) { const d = join(dir, `d${i}`); mkdirSync(d); writeFileSync(join(d, "f"), "x"); }
  const t0 = performance.now();
  hook();
  expect(performance.now() - t0).toBeLessThan(200);
  for (let i = 0; i < 100 && existsSync(dir); i++) await Bun.sleep(50);
  expect(existsSync(dir)).toBe(false);
});
