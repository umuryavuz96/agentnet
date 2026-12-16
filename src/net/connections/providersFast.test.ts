// The providers list answers fast (AGENT-1231): a status program that hangs gives unknown, then the cached answer.
import { afterAll, afterEach, beforeAll, expect, jest, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { accountsDir } = await import("../accounts");
const p = await import("./providers");

const tmp = mkdtempSync(join(tmpdir(), "an-fast-"));
const prog = join(tmp, "fake-codex"), mark = join(tmp, "agy-ran");
const home = () => join(accountsDir(), "codex-main"), slow = () => join(home(), ".slow");
const saved = { PATH: process.env.PATH };
// a status program that sleeps 30 s while $CODEX_HOME/.slow exists, else says signed in
beforeAll(() => {
  writeFileSync(prog, `#!/bin/sh\nif [ -f "$CODEX_HOME/.slow" ]; then sleep 30; fi\necho "Logged in using ChatGPT" >&2\nexit 0\n`);
  chmodSync(prog, 0o755);
  process.env.AGENTNET_CODEX_BIN = prog;
  mkdirSync(home(), { recursive: true });
});
afterEach(() => { rmSync(slow(), { force: true }); p._resetSignIn(); process.env.PATH = saved.PATH; });
afterAll(() => { delete process.env.AGENTNET_CODEX_BIN; rmSync(tmp, { recursive: true, force: true }); });
const codex = async () => { const t = Date.now(), v = (await p.listProviders()).find((x) => x.kind === "codex")!; return { v, ms: Date.now() - t }; };

test("a fast program answers normally", async () => {
  const { v, ms } = await codex();
  expect(v.status).toEqual({ connected: true, account: "ChatGPT" });
  expect(ms).toBeLessThan(1500);
});

test("a sleeping program: the list answers in under 1500 ms with connected null", async () => {
  writeFileSync(slow(), "");
  const { v, ms } = await codex();
  expect(ms).toBeLessThan(1500);
  expect(v.status.connected).toBeNull();
});

test("a late provider shows its last status; the background run ends and keeps the cache", async () => {
  expect((await codex()).v.status.connected).toBe(true); // fills the cache
  writeFileSync(slow(), "");
  const a = await codex();
  expect(a.ms).toBeLessThan(1500);
  expect(a.v.status).toEqual({ connected: true, account: "ChatGPT" }); // the cached answer
  await Bun.sleep(3_500); // the run hits the 3 s limit: unknown, never signed out
  rmSync(slow());
  const b = await codex();
  expect(b.v.status).toEqual({ connected: true, account: "ChatGPT" });
});

test("a timeout is unknown, not missing", async () => {
  writeFileSync(slow(), "");
  jest.useFakeTimers();
  let s: Awaited<ReturnType<typeof p.statusOf>>, elapsed: number;
  const t = Date.now();
  try {
    const pending = p.statusOf((await import("../../runtime")).connectProviders().find((x) => x.kind === "codex")!);
    jest.advanceTimersByTime(3_000);
    s = await pending;
    elapsed = Date.now() - t;
  } finally { jest.useRealTimers(); }
  expect(elapsed!).toBeLessThan(4_500);
  expect(s.connected).toBeNull();
  expect(s.missing).toBeFalsy();
}, 10_000);

test("the antigravity row asks `agy login --status`; a hanging agy is unknown, a missing one is missing", async () => {
  delete process.env.AGENTNET_ANTIGRAVITY_BIN; // these tests look agy up on their own PATH (a stub in tmp, or an empty folder); test/preload.ts sets the bin again before the next test
  const bin = join(tmp, "bin"); mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "agy"), `#!/bin/sh\ntouch "${mark}"\nsleep 30\n`); chmodSync(join(bin, "agy"), 0o755);
  process.env.PATH = `${bin}:${saved.PATH}`;
  const t = Date.now(), a = (await p.listProviders()).find((x) => x.kind === "antigravity")!;
  expect(Date.now() - t).toBeLessThan(4_500);
  expect(a.status).toEqual({ connected: null, account: null });
  expect(existsSync(mark)).toBe(true);
  process.env.PATH = join(tmp, "empty");
  const b = (await p.listProviders()).find((x) => x.kind === "antigravity")!;
  expect(b.status.missing).toBe("agy");
}, 10_000);
