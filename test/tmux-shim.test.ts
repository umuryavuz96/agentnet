// scripts/shims/tmux: first on PATH in an agent's pane. It runs the real tmux but refuses what would stop agentnet
// (docs/plans/agent-lifecycle-architecture.md 3.4). The real tmux here is a stub that prints its argv.
import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SHIM = join(import.meta.dir, "..", "scripts", "shims", "tmux");
const base = mkdtempSync(join(tmpdir(), "tmuxshim-"));
const real = join(base, "real"), shimDir = join(base, "shim");
mkdirSync(real); mkdirSync(shimDir);
writeFileSync(join(real, "tmux"), '#!/bin/sh\necho "REAL $*"\n'); chmodSync(join(real, "tmux"), 0o755);
symlinkSync(SHIM, join(shimDir, "tmux")); // the boot script puts a symlink first on PATH
const run = (args: string[], env: Record<string, string> = {}) => {
  const p = Bun.spawnSync([join(shimDir, "tmux"), ...args], { env: { PATH: `${shimDir}:${real}:/usr/bin:/bin`, ...env }, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString().trim(), err: p.stderr.toString().trim() };
};
const PANE = { TMUX: "/private/tmp/tmux-501/agentnet-a,123,0", TMUX_PANE: "%0" };

test("kill-server is refused with exit 3 and the text", () => {
  const r = run(["kill-server"], PANE);
  expect(r.code).toBe(3);
  expect(r.err).toBe("refused: this would stop agentnet. Use `tmux -L scratch-$$` for your own tests.");
  expect(run(["-L", "scratch-1", "kill-server"], PANE).out).toBe("REAL -L scratch-1 kill-server"); // a scratch socket is yours
  expect(run(["-S", "/x/scratchpad/s", "kill-server"], PANE).code).toBe(0);
});
test("a TMUX_TMPDIR detour does not help", () => { expect(run(["kill-server"], { ...PANE, TMUX_TMPDIR: "/somewhere" }).code).toBe(3); });
test("another agentnet socket is refused, the pane's own is not", () => {
  expect(run(["-L", "agentnet-b", "ls"], PANE).code).toBe(3);
  expect(run(["-L", "agentnet-a", "ls"], PANE).out).toBe("REAL -L agentnet-a ls"); // the pane's own server
  expect(run(["-Lagentnet-b", "ls"], PANE).code).toBe(3);
});
test("kill-session and kill-pane in a pane need a scratch- name", () => {
  expect(run(["kill-session", "-t", "agentnet-b"], PANE).code).toBe(3);
  expect(run(["kill-pane", "-t", "%2"], PANE).code).toBe(3);
  expect(run(["kill-session", "-t", "scratch-x"], PANE).code).toBe(0);
  expect(run(["kill-session", "-t", "agentnet-b"]).code).toBe(0); // outside a pane ($TMUX unset) the owner's shell is not guarded
});
test("an agent in agentd has no TMUX: the same refusals", () => {
  for (const a of [["kill-session", "-t", "bot"], ["kill-pane", "-t", "%2"], ["-L", "agentnet-b", "kill-session", "-t", "x"], ["kill-server"]]) expect(run(a, { AGENTNET_AGENT: "a" }).code).toBe(3);
  expect(run(["kill-session", "-t", "scratch-x"], { AGENTNET_AGENT: "a" }).code).toBe(0);
});
test("everything else goes through to the real tmux with its argv", () => {
  const r = run(["list-sessions", "-F", "#{session_name}"], PANE);
  expect(r).toMatchObject({ code: 0, out: "REAL list-sessions -F #{session_name}" });
});
