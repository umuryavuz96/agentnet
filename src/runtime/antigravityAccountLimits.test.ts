import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _resetLimits, freshLimits, keptLimits } from "./antigravityUsage";

afterEach(() => _resetLimits());
test("usage readings stay with their account homes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agy-accounts-")), bin = join(dir, "fake");
  writeFileSync(bin, `#!/bin/sh\ncase "$HOME" in */a) f=0.8;; *) f=0.3;; esac\necho '{"status":"SUCCESS","command":{"data":{"groups":[{"buckets":[{"id":"bucket","window":"weekly","remaining_fraction":'"$f"',"reset_time":"2030-01-01"}]}]}}}'\n`);
  chmodSync(bin, 0o755);
  try {
    await freshLimits(bin, { HOME: join(dir, "a") });
    await freshLimits(bin, { HOME: join(dir, "b") });
    expect(keptLimits(bin, Date.now() / 1000, { HOME: join(dir, "a") }, false)?.windows[0]?.pct).toBeCloseTo(20);
    expect(keptLimits(bin, Date.now() / 1000, { HOME: join(dir, "b") }, false)?.windows[0]?.pct).toBeCloseTo(70);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("runtime accepts a named account without borrowing the default reading", async () => {
  const { antigravityRuntime } = await import("./antigravity");
  const { codexRuntime } = await import("./codex");
  for (const runtime of [antigravityRuntime(), codexRuntime()]) {
    expect(runtime.account!(Date.now() / 1000, "work", true).windows).toEqual([]);
  }
});

test("prepare links the selected account", async () => {
  const { accountDir } = await import("../core/layout");
  const { prepareConfig } = await import("./antigravity");
  const { LOGIN_FILES } = await import("./antigravityConfig");
  const { mkdirSync, readlinkSync } = await import("node:fs");
  const { dirname } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "agy-selected-")), account = accountDir("antigravity", "work"), file = join(account, LOGIN_FILES[0]!);
  mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, "fake");
  try {
    prepareConfig("test", { account: "work" }, { home: dir });
    expect(readlinkSync(join(dir, LOGIN_FILES[0]!))).toBe(file);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(account, { recursive: true, force: true }); }
});

test("renewal repairs only the selected account", async () => {
  const { accountDir } = await import("../core/layout");
  const { prepareConfig, antigravityProtocolStart } = await import("./antigravity");
  const { LOGIN_FILES } = await import("./antigravityConfig");
  const { mkdirSync, readFileSync, unlinkSync, utimesSync } = await import("node:fs");
  const { dirname } = await import("node:path");
  const home = mkdtempSync(join(tmpdir(), "agy-renew-"));
  const a = accountDir("antigravity", "main"), b = accountDir("antigravity", "work"), rel = LOGIN_FILES[0]!;
  for (const [dir, value] of [[a, "first"], [b, "second"]]) { mkdirSync(dirname(join(dir!, rel)), { recursive: true }); writeFileSync(join(dir!, rel), value!); utimesSync(join(dir!, rel), 1_700_000_000, 1_700_000_000); } // older than the renewed one: Linux gives two quick writes one time
  try {
    prepareConfig("test", { account: "work" }, { home });
    const link = join(home, rel); unlinkSync(link); writeFileSync(link, "renewed");
    const start = antigravityProtocolStart(["fake", `--gemini_dir=${join(home, ".gemini")}`], {}, (() => ({})) as any);
    await start.onStop!();
    expect(readFileSync(join(a, rel), "utf8")).toBe("first");
    expect(readFileSync(join(b, rel), "utf8")).toBe("renewed");
  } finally { rmSync(home, { recursive: true, force: true }); rmSync(a, { recursive: true, force: true }); rmSync(b, { recursive: true, force: true }); }
});
