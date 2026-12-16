// AGENT-1293: the provider and account snapshot the router reads. A fake registry only: no real account file, no real adapter.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-snap-"));
const limitFile = process.env.AGENTNET_USAGE_LIMIT_FILE, noLimit = join(mkdtempSync(join(tmpdir(), "sd-snap-nl-")), "none.json");
process.env.AGENTNET_USAGE_LIMIT_FILE = noLimit;
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
const st = await import("./store");
const { accountsDir } = await import("./accounts");
const { providerSnapshot } = await import("./providerSnapshot");
const { apiRuntime } = await import("../runtime/api");
type Runtime = import("../runtime").Runtime;
type AccountState = import("../runtime").AccountState;

const NOW = 1_000_000_000_000; // ms
const S = NOW / 1000;
const base = apiRuntime({ config: () => null });
const state = (o: Partial<AccountState>): AccountState => ({ windows: [], readAt: null, source: "fake", reason: null, plan: null, noSessionLimit: false, ...o });
const seen: (string | undefined)[] = [];

const A: Runtime = {
  ...base, kind: "fake-a", caps: { ...base.caps, accountWindows: true },
  account(_now, id) {
    seen.push(id);
    if (id === "a2") throw new Error("boom");
    return state({ readAt: S - 60, plan: "pro", windows: [{ key: "primary", pct: 12, resetsAt: S + 3600, hours: 5 }, { key: "secondary", pct: 40, resetsAt: null, hours: 168 }] });
  },
  models: () => [
    { match: "big", id: "big-1", size: "big", efforts: ["low", "high"], in: 2, out: 10 },
    { match: "small", id: "small-1", size: "small", effortTop: "medium", in: 0.1, out: 0.5 },
    { match: "nosize", id: "no-size" },
    { match: "price-only", in: 1, out: 2 },
  ] as unknown as ReturnType<Runtime["models"]>,
};
const B: Runtime = { ...base, kind: "fake-b", caps: { ...base.caps, accountWindows: true }, account: () => state({}), models: () => [{ match: "m", id: "m-1", size: "medium" }] as unknown as ReturnType<Runtime["models"]> };

afterAll(() => { if (limitFile === undefined) delete process.env.AGENTNET_USAGE_LIMIT_FILE; else process.env.AGENTNET_USAGE_LIMIT_FILE = limitFile; });
beforeEach(() => {
  useDatabase(new Database(":memory:")); st._reset(); seen.length = 0;
  for (const d of ["fake-a-a1", "fake-a-a2"]) { mkdirSync(join(accountsDir(), d), { recursive: true }); writeFileSync(join(accountsDir(), d, "login"), "x"); }
});

test("the snapshot lists each provider, each account, each model; a throwing account is stopped with no reading", () => {
  const snap = providerSnapshot(NOW, [A, B]);
  expect(snap).toEqual({
    at: NOW,
    providers: [
      { kind: "fake-a", connected: true,
        accounts: [
          { id: "a1", plan: "pro", readAt: (S - 60) * 1000, stopped: null,
            windows: [{ kind: "5-hour", hours: 5, pct: 12, resetsAt: (S + 3600) * 1000 }, { kind: "Weekly", hours: 168, pct: 40, resetsAt: null }] },
          { id: "a2", plan: null, readAt: null, stopped: "no reading", windows: [] },
        ],
        models: [
          { id: "big-1", size: "big", efforts: ["low", "high"], price: { in: 2, out: 10 } },
          { id: "small-1", size: "small", efforts: ["low", "medium"], price: { in: 0.1, out: 0.5 } },
        ] },
      { kind: "fake-b", connected: false,
        accounts: [{ id: "main", plan: null, readAt: null, stopped: null, windows: [] }],
        models: [{ id: "m-1", size: "medium", efforts: [], price: null }] },
    ],
  });
  expect(seen.filter((id) => id !== undefined).sort()).toEqual(["a1", "a2"]); // the account id reaches the hook
});

test("an account at its stop line is stopped with the reason; the other account of the provider is not", () => {
  const full: Runtime = { ...A, account: (_n, id) => state({ readAt: S, windows: [{ key: "primary", pct: id === "a1" ? 100 : 5, resetsAt: null, hours: 5 }] }) };
  const [p] = providerSnapshot(NOW, [full]).providers;
  expect(p!.accounts.map((a) => [a.id, a.stopped === null])).toEqual([["a1", false], ["a2", true]]);
  expect(p!.accounts[0]!.stopped).toContain("5-hour window is at 100%");
});

test("an adapter that reads one account gives no reading for another id, not a copy of its own", () => {
  const onlyDefaultAccount = (id: string | undefined) => { if (id !== undefined && id !== "main") throw new Error("no reading"); };
  const one: Runtime = { ...A, account: (_n, id) => { onlyDefaultAccount(id); return state({ readAt: S, plan: "pro", windows: [{ key: "primary", pct: 7, resetsAt: null, hours: 5 }] }); } };
  const [p] = providerSnapshot(NOW, [one]).providers;
  expect(p!.accounts.map((a) => [a.id, a.stopped, a.windows.length])).toEqual([["a1", "no reading", 0], ["a2", "no reading", 0]]);
  expect(() => onlyDefaultAccount("main")).not.toThrow();
  expect(() => onlyDefaultAccount(undefined)).not.toThrow();
});

test("an adapter that reads per id gives each account its own reading", () => {
  const per: Runtime = { ...A, account: (_n, id) => state({ readAt: S, windows: [{ key: "primary", pct: id === "a1" ? 10 : 60, resetsAt: null, hours: 5 }] }) };
  const [p] = providerSnapshot(NOW, [per]).providers;
  expect(p!.accounts.map((a) => a.windows[0]!.pct)).toEqual([10, 60]);
});

test("two accounts of the Claude reader: each has its own windows; the one with no reading still routes (last, small) and says why", async () => {
  const api = await import("../runtime/claudeUsageApi"), { readUsage } = await import("../runtime/claudeUsage");
  for (const d of ["fake-c-c1", "fake-c-c2"]) { mkdirSync(join(accountsDir(), d), { recursive: true }); writeFileSync(join(accountsDir(), d, "login"), "x"); }
  process.env.AGENTNET_USAGE_FILE = join(mkdtempSync(join(tmpdir(), "sd-snap-u-")), "none.json"); process.env.USAGE_GUARD_FILE = process.env.AGENTNET_USAGE_FILE;
  const f = (code: number) => (async () => new Response(JSON.stringify({ five_hour: { utilization: 33, resets_at: S + 3600 } }), { status: code })) as unknown as typeof fetch;
  await api.refreshUsage({ token: async () => "tok-test", now: () => NOW, account: "c1", fetch: f(200) });
  await api.refreshUsage({ token: async () => "tok-test", now: () => NOW, account: "c2", fetch: f(401) });
  const C: Runtime = { ...A, kind: "fake-c", account: (n, id) => { const r = readUsage(n, 3, id); return state({ readAt: r.readAt, reason: r.reason, windows: r.windows.map((w) => ({ key: "primary", pct: w.pct, resetsAt: w.resetsAt, hours: w.hours })) }); } };
  const [p] = providerSnapshot(NOW, [C]).providers;
  api._resetApi();
  expect(p!.accounts.map((a) => [a.id, a.windows.map((w) => w.pct), a.stopped === null])).toEqual([["c1", [33], true], ["c2", [], true]]);
  expect(p!.accounts[1]!.unread).toBe("no reading: unauthorized");
});

test("a provider remains connected when only its second account has a reading", () => {
  const per: Runtime = { ...A, account: (_n, id) => id === "a2" ? state({ readAt: S, windows: [{ key: "primary", pct: 10, resetsAt: null, hours: 5 }] }) : state({ readAt: null, windows: [] }) };
  expect(providerSnapshot(NOW, [per]).providers[0]?.connected).toBe(true);
});
