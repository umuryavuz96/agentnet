// GET /accounts gives each account its own usage (AGENT-1308). A fake runtime and a temp home: no real login, no live call.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-acc-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
const st = await import("./store");
const { accountsWithUsage, accountsDir } = await import("./accounts");
const { DEFAULT_PROVIDER } = await import("../runtime");
const { apiRuntime } = await import("../runtime/api");
type Runtime = import("../runtime").Runtime;

const NOW = 1_800_000_000_000;
const base = apiRuntime({ config: () => null });
const rt: Runtime = { ...base, kind: DEFAULT_PROVIDER, caps: { ...base.caps, accountWindows: true }, account: (_n, id) => {
  if (id === "work") throw new Error("boom");
  return { windows: [{ key: "five_hour", pct: 40, resetsAt: NOW / 1000 + 3600, hours: 5 }], readAt: NOW / 1000, source: "api", reason: null, plan: "max", noSessionLimit: false } as never;
} };

test("each account lists with its own usage; one that cannot be read has a stop reason and no windows", async () => {
  useDatabase(new Database(":memory:")); st._reset();
  for (const id of ["main", "work"]) { mkdirSync(join(accountsDir(), id), { recursive: true }); writeFileSync(join(accountsDir(), id, "oauth-token"), "tok-test\n"); }
  const out = await accountsWithUsage(NOW, [rt]);
  expect(out.map((a) => a.id)).toEqual(["main", "work"]);
  expect(out[0]!.usage).toMatchObject({ plan: "max", stopped: null, windows: [{ kind: "5-hour", hours: 5, pct: 40 }] });
  expect(out[1]!.usage).toMatchObject({ stopped: "no reading", windows: [] });
  expect(JSON.stringify(out)).not.toContain("tok-test");
});

// AGENT-1311: every reader and writer goes through the account store. A fake store in memory: no keychain, no real token.
test("with a store that is not the file: add, find, list and remove an account; no token file is made; the read command holds no token", async () => {
  useDatabase(new Database(":memory:")); st._reset();
  const { memoryStore, setAccountStore } = await import("../runtime/accountStore");
  const { addAccount, accountToken, listAccounts, removeAccount, tokenOf } = await import("./accounts");
  const fake = memoryStore(); setAccountStore(fake);
  try {
    addAccount("kc-one", { token: "tok-test-kc" });
    expect(fake.read("kc-one")).toBe("tok-test-kc");
    expect(existsSync(join(accountsDir(), "kc-one", "oauth-token"))).toBe(false);
    const t = accountToken("kc-one")!;
    expect(t).toMatchObject({ kind: "oauth", id: "kc-one" });
    expect(t.read).not.toContain("tok-test");
    expect(tokenOf("kc-one")).toBe("tok-test-kc");
    expect(listAccounts().map((a) => a.id)).toContain("kc-one");
    expect(JSON.stringify(listAccounts())).not.toContain("tok-test");
    removeAccount(DEFAULT_PROVIDER, "kc-one");
    expect(fake.has("kc-one")).toBe(false);
    expect(accountToken("kc-one")).toBeNull();
    expect(() => tokenOf("kc-one")).toThrow("has no token");
  } finally { setAccountStore(null); }
});

test("start-time move: the dry run names the ids and writes nothing; the move empties the files after the read-back; a second start does nothing", async () => {
  const { fileStore, memoryStore } = await import("../runtime/accountStore");
  const { upgradeAccountTokens } = await import("./accounts");
  const root = mkdtempSync(join(tmpdir(), "an-move-")), from = fileStore(root), to = memoryStore();
  from.write("main", "tok-test-a"); from.write("temper", "tok-test-b");
  expect(upgradeAccountTokens({ from, to, dryRun: true })).toEqual({ moved: [], kept: [], wouldMove: ["main", "temper"] });
  expect(to.list()).toEqual([]); expect(from.list()).toEqual(["main", "temper"]);
  expect(upgradeAccountTokens({ from, to })).toEqual({ moved: ["main", "temper"], kept: [], wouldMove: ["main", "temper"] });
  expect(to.read("temper")).toBe("tok-test-b"); expect(from.list()).toEqual([]);
  expect(upgradeAccountTokens({ from, to })).toEqual({ moved: [], kept: [], wouldMove: [] });
  expect(upgradeAccountTokens({ from, to: fileStore(root) }).moved).toEqual([]); // Linux and test homes: a file store target moves nothing
});

test("configured main home remains listed beside a second account", async () => {
  const { listAccounts } = await import("./accounts");
  const { accountDir } = await import("../core/layout");
  const { rmSync } = await import("node:fs");
  const main = mkdtempSync(join(tmpdir(), "account-main-")), second = accountDir("codex", "work");
  const old = process.env.AGENTNET_CODEX_ACCOUNT_HOME;
  process.env.AGENTNET_CODEX_ACCOUNT_HOME = main;
  writeFileSync(join(main, "auth.json"), "{}"); mkdirSync(second, { recursive: true }); writeFileSync(join(second, "auth.json"), "{}");
  try { expect(listAccounts("codex").map((a) => a.id)).toEqual(["main", "work"]); }
  finally { if (old === undefined) delete process.env.AGENTNET_CODEX_ACCOUNT_HOME; else process.env.AGENTNET_CODEX_ACCOUNT_HOME = old; rmSync(main, { recursive: true, force: true }); rmSync(second, { recursive: true, force: true }); }
});
