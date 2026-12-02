// A kill by name in one agent ended other agents and the live service: `pkill -f "src/server.ts" -n` (on macOS the -n after
// the pattern is a second pattern, and every agent's claude runs with `-n <name>`). The mod refuses kills that pick processes
// by name in agentnet sessions; a kill of a pid the agent holds goes through.
import { expect, test } from "bun:test";

const { killGate } = (await import(`../plugin/hooks/register.ts${"?kill"}`)) as { killGate: (tool: string, ev: Record<string, unknown>) => string | null };
const bash = (command: string) => killGate("Bash", { command });

test("kills that pick processes by name are refused", () => {
  for (const c of [
    `pkill -f "src/server.ts" -n 2>/dev/null`,
    `cd ~/projects/x; pkill -f "AGENTNET_PORT=7399" ; echo done`,
    "killall bun",
    "sleep 1 && pkill node",
    "sudo pkill -9 claude",
    "kill $(pgrep -f server.ts)",
    "kill -9 `pgrep bun`",
    "pgrep -f server.ts | xargs kill",
    "pgrep -f x | xargs -r kill -9",
  ]) expect(bash(c)).toContain("by name");
});

test("a kill of a known pid, a pgrep that only looks, and the word in text pass", () => {
  for (const c of ["kill 1234", "kill $PID", "kill $(cat $S/srv.pid)", "pgrep -fl server.ts", "grep -n pkill src/a.ts", `git commit -m "no pkill here"`, "echo killall"]) expect(bash(c)).toBeNull();
  expect(killGate("Read", { file_path: "/x/pkill" })).toBeNull();
});
