// The server entry must load in a fresh process: an import cycle (e.g. agentHome.ts -> copies.ts -> owned.ts -> agentHome.ts, which crashed the boot
// at `export const realGit = gitLater` in finish.ts) passes the tests, whose own import order differs, and fails only on the real boot.
import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const load = (file: string) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "an-boot-")));
  const p = Bun.spawnSync(["bun", "-e", `await import(${JSON.stringify(join(root, file))}); console.log("LOADED")`], { cwd: root, env: { ...process.env, AGENTNET_HOME: home, AGENTNET_HOMES: join(home, "homes") }, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
test("the server entry loads in a fresh process, no import cycle", () => { const r = load("src/server.ts"); expect(r.err).not.toContain("before initialization"); expect(r.out).toContain("LOADED"); expect(r.code).toBe(0); }, 60_000);
test("the agent home and session modules load first on their own, in a fresh process", () => { for (const f of ["src/net/agentHome.ts", "src/net/sessions.ts", "src/net/agentFresh.ts", "src/net/finish.ts"]) { const r = load(f); expect([f, r.err.includes("before initialization"), r.out.includes("LOADED")]).toEqual([f, false, true]); } }, 120_000);
