// No test can reach the owner's GitHub login (G603): dummy tokens, an empty gh config folder and a stub `gh` that exits 1, first
// on PATH. Bun.spawn and Bun.spawnSync do not see a changed process.env (they keep the one the process started with), so both are
// wrapped to pass the guarded one, whatever env the caller gives. preload.ts imports this first.
import { afterAll } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "an-gh-guard-"));
export const GH_BIN = join(dir, "bin");
export const GH_DUMMY = "agentnet-test-dummy-token";
mkdirSync(GH_BIN); mkdirSync(join(dir, "config"));
writeFileSync(join(GH_BIN, "gh"), "#!/bin/sh\necho 'gh is blocked in tests (test/gh-guard.ts)' >&2\nexit 1\n");
chmodSync(join(GH_BIN, "gh"), 0o755);
afterAll(() => rmSync(dir, { recursive: true, force: true }));   // "exit" handlers do not run under bun test

const KEYS = { GH_TOKEN: GH_DUMMY, GITHUB_TOKEN: GH_DUMMY, GH_ENTERPRISE_TOKEN: GH_DUMMY, GH_CONFIG_DIR: join(dir, "config") };
const guarded = (env: Record<string, string | undefined>) => {
  const path = env.PATH ?? "/usr/bin:/bin";
  return { ...env, ...KEYS, PATH: path.startsWith(`${GH_BIN}:`) ? path : `${GH_BIN}:${path}` };
};
// what a spawn without an env got before the wrap: the environment the run started with, not later changes to process.env
export const START: Record<string, string | undefined> = { ...process.env };
Object.assign(process.env, guarded(process.env));

type Opts = { env?: Record<string, string | undefined> } & Record<string, unknown>;
const wrap = (real: (...a: never[]) => unknown) => (first: unknown, opts?: Opts) => {
  const call = real as (...a: unknown[]) => unknown;
  if (Array.isArray(first)) return call(first, { ...opts, env: guarded(opts?.env ?? START) });
  const o = first as Opts;
  return call({ ...o, env: guarded(o.env ?? START) });
};
const bun = Bun as unknown as Record<"spawn" | "spawnSync", unknown>;
bun.spawn = wrap(Bun.spawn as never);
bun.spawnSync = wrap(Bun.spawnSync as never);
