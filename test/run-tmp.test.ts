// A test run leaves no temp folders: the preload (test/run-tmp.ts) gathers them in one run folder and removes it on exit.
import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "..");
test("a bun test run leaves no an-* folders in the temp dir", () => {
  const base = mkdtempSync(join(tmpdir(), "an-runcheck-"));
  try {
    const p = Bun.spawnSync(["bun", "test", "./test/fixtures/run-tmp/leaky.fixture.ts"], { cwd: REPO, env: { ...process.env, TMPDIR: base, AGENTNET_HOME: "" }, stdout: "pipe", stderr: "pipe" });
    const out = new TextDecoder().decode(p.stderr);
    expect(out).toContain("1 pass");
    expect(readdirSync(base)).toEqual([]);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
