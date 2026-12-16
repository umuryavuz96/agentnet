// GET /accounts gives each account its own usage (AGENT-1308). A fake runtime and a temp home: no real login, no live call.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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
