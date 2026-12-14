// One temp folder per `bun test` run: TMPDIR points into it before any test makes a folder, and it is removed after the last test.
// A preloaded afterAll runs once after every file (bun docs, lifecycle hooks); process "exit" handlers do not run under bun test.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "bun:test";

type Env = Record<string, string | undefined>;
/** Point tmpdir() at a fresh folder for this run and remove it after the run. Returns the folder. */
export function runTempDir(env: Env = process.env, onExit: (fn: () => void) => void = afterAll): string {
  const dir = mkdtempSync(join(tmpdir(), "an-run-"));
  env.TMPDIR = dir;
  onExit(() => removeLater(dir));
  return dir;
}

/** Remove a folder in a detached `rm -rf` so the hook returns at once. A sync rmSync of a full run's temp folder took over
 *  bun's 5 s hook limit on the CI runner: "a beforeEach/afterEach hook timed out" after the last file (run 49143970939). */
export function removeLater(dir: string): void {
  try {
    const p = Bun.spawn(["rm", "-rf", dir], { stdio: ["ignore", "ignore", "ignore"], detached: true } as Parameters<typeof Bun.spawn>[1]);
    p.unref();
  } catch { try { rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ } }
}
