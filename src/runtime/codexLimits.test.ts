// codexLimits: the app-server read with a fake `codex app-server` (a shell script), the window names by length, the background refresh.
import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _resetLimits, _waitLimits, keptLimits, limitsOf, readLimits } from "./codexLimits";

// The shape of a live answer (free plan, 2026-12-15): one monthly window as primary, secondary null.
const FREE = { rateLimits: { primary: { usedPercent: 2, windowDurationMins: 43200, resetsAt: 1799876805 }, secondary: null, planType: "free" } };
const PAID = { rateLimits: { primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 1 }, secondary: { usedPercent: 7, windowDurationMins: 10080, resetsAt: 2 }, planType: "plus" } };

function fake(answer: object): { bin: string; home: string; done(): void } {
  const d = mkdtempSync(join(tmpdir(), "an-cxl-")), bin = join(d, "codex"), home = join(d, "home");
  writeFileSync(bin, `#!/bin/sh\n[ "$1" = app-server ] || exit 2\nwhile read -r l; do case "$l" in *'"id":1'*) echo '{"id":1,"result":{}}';; *'"id":2'*) echo '${JSON.stringify({ id: 2, result: answer })}';; esac; done\n`);
  chmodSync(bin, 0o755);
  return { bin, home, done: () => rmSync(d, { recursive: true, force: true }) };
}
afterEach(() => _resetLimits());

test("limitsOf: names come from windowDurationMins; free has one monthly window, a paid plan (fixture only) has 5-hour and weekly", () => {
  expect(limitsOf(FREE, 9)).toEqual({ windows: [{ key: "primary", pct: 2, resetsAt: 1799876805, hours: 720 }], plan: "free", at: 9 });
  expect(limitsOf(PAID, 9)!.windows.map((w) => w.hours)).toEqual([5, 168]);
  expect(limitsOf({}, 9)).toBeNull();
  expect(limitsOf({ rateLimits: { primary: null, secondary: null } }, 9)).toBeNull();
});

test("readLimits: initialize, initialized, account/rateLimits/read on a fake app server; no turn is sent", async () => {
  const f = fake(FREE);
  try {
    const l = await readLimits(f.bin, f.home, 5000);
    expect(l!.windows).toEqual([{ key: "primary", pct: 2, resetsAt: 1799876805, hours: 720 }]);
    expect(l!.plan).toBe("free");
    expect(await readLimits("/nonexistent/codex", f.home, 2000)).toBeNull();
  } finally { f.done(); }
});

test("keptLimits: no login file, no read; with one, a background read is kept and served until it is 15 minutes old", async () => {
  const f = fake(FREE);
  try {
    expect(keptLimits(f.bin, f.home)).toBeNull(); await _waitLimits();
    expect(keptLimits(f.bin, f.home)).toBeNull(); // still no auth.json: nothing was read
    require("node:fs").mkdirSync(f.home, { recursive: true }); writeFileSync(join(f.home, "auth.json"), "{}");
    _resetLimits();
    expect(keptLimits(f.bin, f.home)).toBeNull(); // the first call starts the read
    await _waitLimits();
    const now = Date.now() / 1000, k = keptLimits(f.bin, f.home, now);
    expect(k!.windows[0]!.hours).toBe(720);
    expect(keptLimits(f.bin, f.home, now + 15 * 60 + 1)).toBeNull(); // too old: not served
  } finally { f.done(); }
});

// Recorded answer of /backend-api/wham/usage (shape from Orca's types; fixture values only).
import { fetchCodexUsage, limitsOfBackend } from "./codexUsageApi";
import { readAccountLimits } from "./codexLimits";
const WHAM = { plan_type: "plus", rate_limit: { primary_window: { used_percent: 40, limit_window_seconds: 18000, reset_at: 1800003600 }, secondary_window: { used_percent: 7, limit_window_seconds: 604800, reset_at: 1800400000 } } };
const login = () => ({ token: "tok-test-123", accountId: "acct-test" });
const ans = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

test("limitsOfBackend: 5-hour and weekly by window length", () => {
  expect(limitsOfBackend(WHAM, 9)).toEqual({ windows: [{ key: "primary", pct: 40, resetsAt: 1800003600, hours: 5 }, { key: "secondary", pct: 7, resetsAt: 1800400000, hours: 168 }], plan: "plus", at: 9 });
  expect(limitsOfBackend({ plan_type: "free", rate_limit: null }, 9)).toBeNull();
});
test("fetchCodexUsage: sends token and account id to the one URL; 401 and timeout give kinds", async () => {
  let seen: [string, any] | null = null;
  const f = (async (u: string, init: any) => { seen = [u, init.headers]; return new Response(JSON.stringify(WHAM)); }) as unknown as typeof fetch;
  expect((await fetchCodexUsage("h", { login, fetch: f })).ok).toBe(true);
  expect(seen![0]).toBe("https://chatgpt.com/backend-api/wham/usage");
  expect([seen![1].Authorization, seen![1]["ChatGPT-Account-Id"]]).toEqual(["Bearer tok-test-123", "acct-test"]);
  expect(await fetchCodexUsage("h", { login, fetch: ans(401) })).toEqual({ ok: false, kind: "unauthorized" });
  expect(await fetchCodexUsage("h", { login: () => null, fetch: ans(200, WHAM) })).toEqual({ ok: false, kind: "no-token" });
  const hang = ((_u: string, init: any) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(new Error("x"))))) as unknown as typeof fetch;
  expect(await fetchCodexUsage("h", { login, fetch: hang, timeoutMs: 20 })).toEqual({ ok: false, kind: "timeout" });
});
test("readAccountLimits: the API answer wins; on 401 the app server answers", async () => {
  const f = fake(PAID);
  try {
    const a = await readAccountLimits(f.bin, f.home, 5000, { login, fetch: ans(200, WHAM) });
    expect([a!.source, a!.windows.map((w) => w.hours)]).toEqual(["api", [5, 168]]);
    const b = await readAccountLimits(f.bin, f.home, 5000, { login, fetch: ans(401) });
    expect([b!.source, b!.plan]).toEqual(["app-server", "plus"]);
  } finally { f.done(); }
});

test("kept readings belong to their own account homes", async () => {
  const a = fake(FREE), b = fake(PAID);
  try {
    for (const f of [a, b]) { require("node:fs").mkdirSync(f.home, { recursive: true }); writeFileSync(join(f.home, "auth.json"), "{}"); }
    keptLimits(a.bin, a.home); await _waitLimits();
    keptLimits(b.bin, b.home); await _waitLimits();
    expect(keptLimits(a.bin, a.home)?.plan).toBe("free");
    expect(keptLimits(b.bin, b.home)?.plan).toBe("plus");
  } finally { a.done(); b.done(); }
});

test("account connection homes are distinct", async () => {
  const { codexConnect } = await import("./codex");
  const { antigravityConnect } = await import("./antigravity");
  for (const c of [codexConnect, antigravityConnect]) {
    const home = c.home as (id?: string) => string;
    expect(home("work")).not.toBe(home("main"));
  }
});

test("turn readings stay with their account home", async () => {
  const { noteLimits } = await import("./codexLimits");
  const a = fake(FREE), b = fake(PAID);
  try {
    noteLimits(limitsOf(FREE, Date.now() / 1000), a.home);
    expect(keptLimits(a.bin, a.home, Date.now() / 1000, false)?.plan).toBe("free");
    expect(keptLimits(b.bin, b.home, Date.now() / 1000, false)).toBeNull();
  } finally { a.done(); b.done(); }
});
