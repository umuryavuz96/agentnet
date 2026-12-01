// The packaged app starts the server it carries (<Resources>/server/agentnet), so a Mac needs no agentnet checkout.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundledServer, startCommand } from "../src/server.js";

const dir = mkdtempSync(join(tmpdir(), "agentnet-bundle-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const cli = join(dir, "server", "agentnet");
mkdirSync(join(dir, "server"), { recursive: true });
writeFileSync(cli, "#!/bin/sh\n"); chmodSync(cli, 0o755);
const env = { PATH: "/nonexistent" };

test("finds the carried server only when it is there", () => {
  expect(bundledServer(dir)).toBe(cli);
  expect(bundledServer(join(dir, "none"))).toBe(null);
  expect(bundledServer(undefined)).toBe(null);
});

test("a packaged app runs the carried server without bun or agentnet on PATH", () => {
  expect(startCommand({ env, appDir: "/Applications/x.app/Contents/Resources/app.asar", packaged: true, bundled: cli }))
    .toEqual({ cmd: cli, args: ["serve"], cwd: expect.any(String) });
});

test("no carried server and nothing on PATH: no command", () => {
  expect(startCommand({ env, appDir: "/Applications/x.app/Contents/Resources/app.asar", packaged: true, bundled: null })).toBe(null);
});
