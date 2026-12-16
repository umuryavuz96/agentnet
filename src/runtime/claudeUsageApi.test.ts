// The usage endpoint reader on RECORDED answers (shapes from Orca's types; no real account data) and a stub fetch.
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-cua-home-"));
const api = await import("./claudeUsageApi");
const { readUsage } = await import("./claudeUsage");
const si = await import("./signin");

const NOW = 1_800_000_000, TOKEN = "tok-test-123";
const WEEKLY_ONLY = { seven_day: { utilization: 38.5, resets_at: "2027-02-01T04:00:00.000Z" }, five_hour: null };
const BOTH = { five_hour: { utilization: 41, resets_at: NOW + 3600 }, seven_day: { utilization: 12, resets_at: (NOW + 86400) * 1000 } };
const answer = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const deps = (f: typeof fetch, extra: object = {}) => ({ token: async () => TOKEN, fetch: f, now: () => NOW * 1000, ...extra });
afterEach(() => { api._resetApi(); si._resetSignIn(); });

test("parse: weekly-only plan gives one window", () => {
  expect(api.parseOAuthUsage(WEEKLY_ONLY).map((w) => [w.key, w.pct, w.hours])).toEqual([["seven_day", 38.5, 168]]);
  expect(api.parseOAuthUsage(WEEKLY_ONLY)[0]!.resetsAt).toBe(Date.parse("2027-02-01T04:00:00.000Z") / 1000);
});
test("parse: both windows, reset in seconds or ms, percent clamped", () => {
  expect(api.parseOAuthUsage(BOTH).map((w) => [w.key, w.resetsAt])).toEqual([["five_hour", NOW + 3600], ["seven_day", NOW + 86400]]);
  expect(api.parseOAuthUsage({ seven_day: { utilization: 140 } })[0]!.pct).toBe(100);
  expect(api.parseOAuthUsage({})).toEqual([]);
});
test("fetch sends the bearer token and beta header to the one usage URL", async () => {
  let seen: [string, any] | null = null;
  const f = (async (u: string, init: any) => { seen = [u, init.headers]; return new Response(JSON.stringify(BOTH)); }) as unknown as typeof fetch;
  const r = await api.fetchUsage(deps(f));
  expect(r.ok).toBe(true);
  expect(seen![0]).toBe("https://api.anthropic.com/api/oauth/usage");
  expect(seen![1].Authorization).toBe(`Bearer ${TOKEN}`);
  expect(seen![1]["anthropic-beta"]).toBe("oauth-2025-04-20");
});
test("401, 429, 500, no token, timeout give a kind and never the token", async () => {
  expect(await api.fetchUsage(deps(answer(401)))).toEqual({ ok: false, kind: "unauthorized" });
  expect(await api.fetchUsage(deps(answer(429)))).toEqual({ ok: false, kind: "rate-limited" });
  expect(await api.fetchUsage(deps(answer(500)))).toEqual({ ok: false, kind: "failed" });
  expect(await api.fetchUsage({ ...deps(answer(200, BOTH)), token: async () => null })).toEqual({ ok: false, kind: "no-token" });
  const hang = ((_u: string, init: any) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted"))))) as unknown as typeof fetch;
  expect(await api.fetchUsage(deps(hang, { timeoutMs: 20 }))).toEqual({ ok: false, kind: "timeout" });
});
test("readUsage takes the API reading, weekly only means no 5-hour stop line", async () => {
  process.env.AGENTNET_USAGE_FILE = join(mkdtempSync(join(tmpdir(), "an-cua-")), "none.json");
  process.env.USAGE_GUARD_FILE = process.env.AGENTNET_USAGE_FILE;
  await api.refreshUsage(deps(answer(200, WEEKLY_ONLY)));
  const r = readUsage(NOW + 60);
  expect([r.source, r.windows.map((w) => w.key), r.noSessionLimit, r.reason]).toEqual(["api", ["seven_day"], true, null]);
});
test("an API failure keeps the older reading; with none, readUsage falls back to its files", async () => {
  process.env.AGENTNET_USAGE_FILE = join(mkdtempSync(join(tmpdir(), "an-cua-")), "none.json");
  process.env.USAGE_GUARD_FILE = process.env.AGENTNET_USAGE_FILE;
  expect(readUsage(NOW).source).toBe("none (stale or missing)");
  await api.refreshUsage(deps(answer(200, BOTH)));
  const bad = await api.refreshUsage(deps(answer(401), { now: () => (NOW + 400) * 1000 }));
  expect(bad).toEqual({ ok: false, kind: "unauthorized" });
  expect(api.lastFailure()).toBe("unauthorized");
  expect(readUsage(NOW + 400).windows.length).toBe(2);
});

test("a newer status line reading of a turn beats an older API reading: a fast burn shows at once", async () => {
  const { writeFileSync } = await import("node:fs");
  const f = join(mkdtempSync(join(tmpdir(), "an-cua-")), "claude-usage.json");
  process.env.AGENTNET_USAGE_FILE = f; process.env.USAGE_GUARD_FILE = f + ".none";
  await api.refreshUsage(deps(answer(200, BOTH)));
  expect(readUsage(NOW + 120).windows.find((w) => w.key === "five_hour")!.pct).toBe(41);
  writeFileSync(f, JSON.stringify({ last: { fetchedAt: NOW + 100, windows: [{ key: "five_hour", pct: 77, resetsAt: NOW + 3600 }, { key: "seven_day", pct: 14, resetsAt: NOW + 86400 }] } }));
  const r = readUsage(NOW + 120);
  expect([r.source, r.windows.find((w) => w.key === "five_hour")!.pct]).toEqual(["host", 77]);
});

test("two accounts keep two readings; a 401 on one leaves the other counting", async () => {
  process.env.AGENTNET_USAGE_FILE = join(mkdtempSync(join(tmpdir(), "an-cua-")), "none.json");
  process.env.USAGE_GUARD_FILE = process.env.AGENTNET_USAGE_FILE;
  const other = { five_hour: { utilization: 90, resets_at: NOW + 3600 }, seven_day: { utilization: 20, resets_at: NOW + 86400 } };
  await api.refreshUsage({ ...deps(answer(200, BOTH)), account: "main" });
  await api.refreshUsage({ ...deps(answer(200, other)), account: "work" });
  expect(readUsage(NOW + 60, 3, "main").windows[0]!.pct).toBe(41);
  expect(readUsage(NOW + 60, 3, "work").windows[0]!.pct).toBe(90);
  const bad = await api.refreshUsage({ ...deps(answer(401), { now: () => (NOW + 400) * 1000 }), account: "work" });
  expect(bad).toEqual({ ok: false, kind: "unauthorized" });
  expect([api.lastFailure("work"), api.lastFailure("main")]).toEqual(["unauthorized", null]);
  expect(readUsage(NOW + 400, 3, "main").windows.length).toBe(2);
});
test("another account has no reading, with a reason, until its own read works; main's files are not its", async () => {
  const { writeFileSync } = await import("node:fs");
  const f = join(mkdtempSync(join(tmpdir(), "an-cua-")), "claude-usage.json");
  process.env.AGENTNET_USAGE_FILE = f; process.env.USAGE_GUARD_FILE = f + ".none";
  writeFileSync(f, JSON.stringify({ last: { fetchedAt: NOW, windows: [{ key: "five_hour", pct: 5, resetsAt: NOW + 3600 }] } }));
  expect(readUsage(NOW + 10, 3, "main").windows.length).toBe(1);
  const none = readUsage(NOW + 10, 3, "work");
  expect([none.windows.length, none.source, none.reason, none.plan]).toEqual([0, "none (stale or missing)", "no reading: not read yet", null]);
  await api.refreshUsage({ ...deps(answer(401)), account: "work" });
  expect(readUsage(NOW + 10, 3, "work").reason).toBe("no reading: unauthorized");
});
test("the token of another account is its own file, never the Mac login", async () => {
  const prev = process.env.NODE_ENV; process.env.NODE_ENV = "dev";
  try { expect(await api.loginToken("nofile-acct")).toBeNull(); } finally { process.env.NODE_ENV = prev; }
});
