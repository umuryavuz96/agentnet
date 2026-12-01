// The server's reading of the usage windows: from files a status line wrote, never from a login token or an API.
// A stale, reset or signed-out source gives no percentages, the age and the reason.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Set the home before the module (and core/config) loads, the way the other net tests do.
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-cu-home-"));
const { planWindows, readUsage } = await import("./claudeUsage");
const si = await import("./signin");
const { planName } = si;

const d = mkdtempSync(join(tmpdir(), "an-cu-")), FILE = join(d, "claude-usage.json"), SNAP = join(d, "snapshot.json");
const NOW = 1_800_000_000, H = 3600;
const guard = process.env.USAGE_GUARD_FILE;
beforeEach(() => { process.env.AGENTNET_USAGE_FILE = FILE; process.env.USAGE_GUARD_FILE = SNAP; rmSync(FILE, { force: true }); rmSync(SNAP, { force: true }); si._resetSignIn(); });
afterAll(() => { delete process.env.AGENTNET_USAGE_FILE; process.env.USAGE_GUARD_FILE = guard; si._resetSignIn(); rmSync(d, { recursive: true, force: true }); });

const win = (key: string, pct: number, resetsAt: number | null = NOW + H) => ({ key, pct, resetsAt });
const file = (ago: number, windows: unknown[], extra: Record<string, unknown> = {}) => writeFileSync(FILE, JSON.stringify({ last: { fetchedAt: NOW - ago, windows, ...extra } }));
const snap = (ago: number, five: number) => writeFileSync(SNAP, JSON.stringify({ ts: NOW - ago, windows: { five_hour: { used: five, resets_at: NOW + H } } }));
const signIn = (signedIn: boolean | null, at: number, plan?: string) =>
  si.refreshSignIn(async () => ({ signedIn, authMethod: null, loginExpiresAt: null, error: signedIn === false ? si.NOT_SIGNED_IN : null, ...(plan ? { plan } : {}) }), () => at * 1000);
const pcts = (r: ReturnType<typeof readUsage>) => r.windows.map((w) => [w.key, w.pct]);

describe("readUsage", () => {
  test("a fresh status line reading gives its percentages, reset times and age", () => {
    file(60, [win("five_hour", 41), win("seven_day", 12, NOW + 48 * H)]);
    const r = readUsage(NOW, 3);
    expect(pcts(r)).toEqual([["five_hour", 41], ["seven_day", 12]]);
    expect(r.windows.map((w) => [w.resetsAt, w.hours])).toEqual([[NOW + H, 5], [NOW + 48 * H, 168]]);
    expect([r.readAt, r.reason, r.source]).toEqual([NOW - 60, null, "host"]);
  });
  test("no source: no reading, and the reason names the setup", () => {
    const r = readUsage(NOW, 3);
    expect([r.windows, r.readAt, r.source]).toEqual([[], null, "none (stale or missing)"]);
    expect(r.reason).toContain("No usage reading yet");
    expect(r.reason).toContain("status line");
  });
  test("a stale reading keeps no percentages, but carries its age and says why", () => {
    file(5 * H, [win("five_hour", 41, NOW + H), win("seven_day", 12, NOW + 48 * H)]);
    const r = readUsage(NOW, 3);
    expect([r.windows, r.readAt]).toEqual([[], NOW - 5 * H]);
    expect(r.reason).toContain("5 h ago");
    expect(r.reason).toContain("older than 3 h");
  });
  test("a window whose reset time passed is dropped; when all passed, the reason says so", () => {
    file(60, [win("five_hour", 90, NOW - 1), win("seven_day", 12, NOW + H)]);
    expect([pcts(readUsage(NOW, 3)), readUsage(NOW, 3).reason]).toEqual([[["seven_day", 12]], null]);
    file(60, [win("five_hour", 90, NOW - 1)]);
    expect(readUsage(NOW, 3).windows).toEqual([]);
    expect(readUsage(NOW, 3).reason).toContain("reset");
  });
  test("the fresher of the usage file and the status line snapshot wins", () => {
    file(600, [win("five_hour", 10)]); snap(60, 20);
    expect([pcts(readUsage(NOW, 3)), readUsage(NOW, 3).source]).toEqual([[["five_hour", 20]], "usage-guard"]);
    snap(1200, 20);
    expect(pcts(readUsage(NOW, 3))).toEqual([["five_hour", 10]]);
  });
  test("an unreadable file or one without a time counts as no reading", () => {
    writeFileSync(FILE, "{ nope"); expect(readUsage(NOW, 3).windows).toEqual([]);
    writeFileSync(FILE, JSON.stringify({ last: { windows: [win("five_hour", 5)] } })); expect(readUsage(NOW, 3).windows).toEqual([]);
  });
  test("signed out: old percentages are gone and the reason is the sign-in one", async () => {
    file(60, [win("five_hour", 41)]);
    await signIn(false, NOW - 10);
    const r = readUsage(NOW, 3);
    expect([r.windows, r.reason, r.readAt]).toEqual([[], si.NOT_SIGNED_IN, NOW - 60]);
  });
  test("signed in again: a reading from before the sign-out stays gone, a newer one shows", async () => {
    file(60, [win("five_hour", 41)]);
    await signIn(false, NOW - 30); await signIn(true, NOW - 10);
    expect(readUsage(NOW, 3).windows).toEqual([]);
    expect(readUsage(NOW, 3).reason).toContain("sign-out");
    file(5, [win("five_hour", 3)]);
    expect(pcts(readUsage(NOW, 3))).toEqual([["five_hour", 3]]);
  });
  test("unknown sign-in state (old claude, no check) does not hide a reading", async () => {
    file(60, [win("five_hour", 41)]);
    await signIn(null, NOW - 10);
    expect(pcts(readUsage(NOW, 3))).toEqual([["five_hour", 41]]);
  });
  test("the plan comes from claude auth status, else from the file; week-only is only what the file says", async () => {
    file(60, [win("seven_day", 4)], { plan: "Pro", noSessionLimit: true });
    expect([readUsage(NOW, 3).plan, planWindows(readUsage(NOW, 3))]).toEqual(["Pro", ["seven_day"]]);
    await signIn(true, NOW, "Ultra");
    expect(readUsage(NOW, 3).plan).toBe("Ultra");
    file(60, [win("seven_day", 4)]);
    expect(planWindows(readUsage(NOW, 3))).toEqual(["five_hour", "seven_day"]);
  });
});

test("plan names", () => {
  expect([planName("max", "max_20x"), planName("max", "max_5x"), planName("pro", ""), planName(null, "")]).toEqual(["Ultra", "Max", "Pro", null]);
});
