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
const env = { PATH: "/nonexistent", AGENTNET_HOME: "/data/an", HOME: "/home/u" };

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

test("the server runs from the data folder, never the home folder, with no .env autoload", () => {
  const bin = join(dir, "bin"); mkdirSync(bin, { recursive: true }); writeFileSync(join(bin, "bun"), "#!/bin/sh\n"); chmodSync(join(bin, "bun"), 0o755);
  const e = { ...env, PATH: bin, AGENTNET_REPO: join(dir, "repo") };
  mkdirSync(join(dir, "repo", "src"), { recursive: true }); writeFileSync(join(dir, "repo", "package.json"), '{"name":"agentnet"}'); writeFileSync(join(dir, "repo", "src", "server.ts"), "");
  const own = startCommand({ env: e, appDir: "/x/app.asar", packaged: false, bundled: null });
  expect(own.cwd).toBe("/data/an");
  expect(own.args.slice(0, 2)).toEqual(["--no-env-file", "run"]);
  expect(startCommand({ env, appDir: "/x/app.asar", packaged: true, bundled: cli }).cwd).toBe("/data/an");
});

test("a .env in the home folder does not reach a server started the way the service starts it", () => {
  const home = join(dir, "home"), data = join(dir, "data"); mkdirSync(home, { recursive: true }); mkdirSync(data, { recursive: true });
  writeFileSync(join(home, ".env"), "G901_DUMMY=x\n");
  const probe = join(dir, "probe.ts"); writeFileSync(probe, "console.log(String(process.env.G901_DUMMY));");
  const bun = process.execPath;
  const run = (cwd, args) => require("node:child_process").spawnSync(bun, args, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: home } }).stdout.trim();
  expect(run(home, ["run", probe])).toBe("x"); // the old behaviour: cwd = home
  expect(run(data, ["--no-env-file", "run", probe])).toBe("undefined");
  expect(run(data, ["run", probe])).toBe("undefined"); // the data folder has no .env
});
