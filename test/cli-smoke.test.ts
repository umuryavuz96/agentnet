import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Every top-level subcommand must start. An import cycle shows up only when a command loads its module graph,
// so each command runs once in a child process with its own empty HOME and data folder.
const REPO = resolve(import.meta.dir, "..");
const CLI = readFileSync(join(REPO, "src/cli.ts"), "utf8");
// Top-level commands: the case labels of main()'s switch (nested switches such as adopt's come before main is not used).
const COMMANDS = [...CLI.slice(CLI.indexOf("async function main")).matchAll(/case "([a-z][a-z0-9-]*)":/g)].map((m) => m[1]!);
const TIMEOUT_MS = 20_000;
// A command that loads its module graph and then prints usage or a handled error (exit 1 or 2) has started.
// A load-time crash (import cycle, missing module, syntax error) or a killed or missing process has not.
const CRASH = /ReferenceError|TypeError|SyntaxError|Cannot access|Cannot find (module|package)|panic:/;

async function startCommand(cmd: string): Promise<{ code: number | null; text: string; timedOut: boolean }> {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: mkdtempSync(join(tmpdir(), "an-smoke-home-")),
    AGENTNET_HOME: mkdtempSync(join(tmpdir(), "an-smoke-data-")),
    // A port nobody holds: on a Mac with a live service the default port is taken, which hid a `serve --help` that started a server.
    AGENTNET_PORT: String(40000 + Math.floor(Math.random() * 20000)),
  };
  const p = Bun.spawn([process.execPath, "run", "src/cli.ts", cmd, "--help"], { env, cwd: REPO, stdout: "pipe", stderr: "pipe" });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; p.kill(); }, TIMEOUT_MS);
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  clearTimeout(timer);
  return { code, text: out + err, timedOut };
}

describe("cli smoke: every subcommand starts", () => {
  test("the command list is read from src/cli.ts", () => {
    expect(COMMANDS).toContain("gc");
    expect(COMMANDS.length).toBeGreaterThan(20);
  });

  test.each(COMMANDS)("%s --help starts without a crash", async (cmd) => {
    const r = await startCommand(cmd);
    expect(r.text.match(CRASH)?.[0] ?? null).toBeNull();
    expect(r.timedOut).toBe(false);
    expect(r.code === 0 || r.code === 1 || r.code === 2).toBe(true);
  }, TIMEOUT_MS + 10_000);
});
