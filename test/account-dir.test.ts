// AGENT-1261 part 1: one accountDir(kind, id) for every provider, a per-provider account list, and one removal rule.
// Claude keeps accounts/<id> (today's token folders). Every other kind uses accounts/<kind>-<id> (today's codex-main, ...).
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-acctdir-"));
{ const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../src/core/db"); useDatabase(new Database(":memory:")); (await import("../src/net/store"))._reset(); }
const { ROOT } = await import("../src/core/config");
const { accountDir } = await import("../src/core/layout");
const { runtimes } = await import("../src/runtime");
const acc = await import("../src/net/accounts");
const rt = await import("../src/net/routes");
const { db } = await import("../src/core/db");
const made: string[] = [];
// the files of a run share one home: leave no account folder behind for the next file
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const put = (kind: string, id: string) => { const d = accountDir(kind, id); made.push(d); mkdirSync(d, { recursive: true }); writeFileSync(join(d, kind === "claude-code" ? "oauth-token" : "login"), "made-up\n"); };

test("accountDir: Claude keeps accounts/<id>; every other kind is accounts/<kind>-<id>", () => {
  expect(accountDir("claude-code", "main")).toBe(join(ROOT, "accounts", "main"));
  expect(accountDir("codex", "main")).toBe(join(ROOT, "accounts", "codex-main"));
  expect(accountDir("codex", "work")).toBe(join(ROOT, "accounts", "codex-work"));
  expect(accountDir("codex", "work", "/r")).toBe(join("/r", "accounts", "codex-work"));
});

test("id rule: own is reserved; a Claude id may not start with a registered kind and a dash", () => {
  expect(acc.checkAccountId("claude-code", "work")).toBe("work");
  expect(() => acc.checkAccountId("codex", "own")).toThrow(/reserved/);
  expect(() => acc.checkAccountId("claude-code", "own")).toThrow(/reserved/);
  expect(() => acc.checkAccountId("codex", "Bad_Id")).toThrow(/1-32/);
  for (const k of runtimes().map((r) => r.kind).filter((k) => k !== "claude-code")) {
    expect(() => acc.checkAccountId("claude-code", `${k}-x`)).toThrow(/may not start/);
    expect(acc.checkAccountId(k, "x")).toBe("x"); // another kind may use the same id
    expect(acc.checkAccountId("claude-code", `${k}x`)).toBe(`${k}x`); // no dash: no collision
  }
});

test("listAccounts(kind): each provider lists only its own folders", () => {
  put("claude-code", "main"); put("claude-code", "team"); put("codex", "main"); put("codex", "work");
  expect(acc.listAccounts("claude-code").map((a) => a.id)).toEqual(["main", "team"]);
  expect(acc.listAccounts("codex").map((a) => a.id)).toEqual(["main", "work"]);
  expect(acc.listAccounts("antigravity")).toEqual([]);
  expect(acc.listAccounts().map((a) => a.id)).toEqual(["main", "team"]); // no kind: the Claude list, as before
  expect(acc.listAccounts("codex")[0]).toMatchObject({ provider: "codex", agents: 0 });
});

test("removeAccount(kind, id): 409 while a live agent of that kind uses it; the other kind is not touched", async () => {
  rt.createAgent({ name: "codex-user-1", boss: "root", job: "t", goal: "g", by: "test", account: "work" });
  db().run("UPDATE agents SET provider = 'codex' WHERE name = 'codex-user-1'");
  expect(acc.agentsOn("codex", "work")).toEqual(["codex-user-1"]);
  expect(acc.agentsOn("claude-code", "work")).toEqual([]);
  expect(acc.listAccounts("codex").find((a) => a.id === "work")?.agents).toBe(1);
  await expect(acc.removeAccount("codex", "work")).rejects.toThrow(/codex-user-1/);
  try { await acc.removeAccount("codex", "work"); } catch (e) { expect((e as InstanceType<typeof acc.AccountError>).status).toBe(409); }
  rt.retireAgent(rt.byName("codex-user-1")!, "despawn", Date.now(), () => {});
  await acc.removeAccount("codex", "work");
  expect(acc.listAccounts("codex").map((a) => a.id)).toEqual(["main"]);
  expect(acc.listAccounts("claude-code").map((a) => a.id)).toEqual(["main", "team"]); // the Claude "work" id never existed: nothing else went
  try { await acc.removeAccount("codex", "work"); } catch (e) { expect((e as InstanceType<typeof acc.AccountError>).status).toBe(404); }
});

test("renameLoginAccount: the new name takes over the normal sign-in and its folder; a token account with a token stays", async () => {
  const { loginDir, isLoginAccount, markLogin } = await import("../src/runtime/claudeLogin");
  const from = accountDir("claude-code", "rn-from"), to = accountDir("claude-code", "rn-to"); made.push(from, to);
  mkdirSync(join(from, "claude"), { recursive: true }); markLogin("rn-from");
  const dir = loginDir("rn-from");
  expect(acc.renameLoginAccount("rn-from", "rn-to")).toEqual({ from: "rn-from", to: "rn-to" });
  expect(isLoginAccount("rn-from")).toBe(false); expect(isLoginAccount("rn-to")).toBe(true);
  expect(loginDir("rn-to")).toBe(dir); // the folder Claude Code signed in stays: its keychain item is named after it
  expect(acc.listAccounts().map((a) => a.id)).toContain("rn-to"); expect(acc.listAccounts().map((a) => a.id)).not.toContain("rn-from");
  put("claude-code", "rn-tok");
  expect(() => acc.renameLoginAccount("rn-to", "rn-tok")).toThrow(/has a token/);
  expect(() => acc.renameLoginAccount("rn-none", "rn-x")).toThrow(/no normal sign-in/);
});
