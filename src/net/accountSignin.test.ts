import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import type { Env } from "../core/http";
const root = mkdtempSync(join(tmpdir(), "an-signin-test-"));
process.env.AGENTNET_HOME = root;
process.env.AGENTNET_CLAUDE_BIN = join(import.meta.dir, "connections/fixtures/fake-normal-signin.sh");
process.env.FAKE_SIGNIN_INFO = join(root, "info");
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
useDatabase(new Database(":memory:"));
const { accountRoutes } = await import("./accounts");
const { isLoginAccount, loginDir } = await import("../runtime/accountLogin");
const app = new Hono<Env>();
app.use("*", async (c, next) => { c.set("auth", "token"); await next(); });
accountRoutes(app as never);
const req = (path: string, method = "GET", body?: unknown) => app.request(path, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
const wait = async (fn: () => Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await fn()) return true; await Bun.sleep(30); } return false; };
afterAll(() => rmSync(root, { recursive: true, force: true }));
test("account sign-in displays the fake CLI authorization link and stores its token privately", async () => {
  const res = await req("/accounts/work/signin", "POST", { type: "token" });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ state: "waiting", url: "https://example.test/authorize", needsCode: true });
  const again = await req("/accounts/work/signin", "POST", { type: "token" });
  expect(await again.json()).toMatchObject({ state: "waiting", url: "https://example.test/authorize" });
  const [dir] = readFileSync(join(root, "info"), "utf8").trim().split("\n");
  expect(existsSync(join(root, "accounts/work/oauth-token"))).toBe(false);
  expect((await req("/accounts/work/signin/code", "POST", { code: "code-test" })).status).toBe(200);
  expect(await wait(async () => (await (await req("/accounts/work/signin")).json() as { state: string }).state === "done")).toBe(true);
  const file = join(root, "accounts/work/oauth-token");
  expect(readFileSync(file, "utf8").trim()).toBe("sk-ant-oat01-tok-test");
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(statSync(join(root, "accounts/work")).mode & 0o777).toBe(0o700);
  expect(await wait(async () => !existsSync(dir!))).toBe(true);
  expect(await (await req("/accounts/work/signin")).text()).not.toContain("tok-test");
  expect(await (await req("/accounts")).text()).not.toContain("tok-test");
  const log = join(root, "logs/agentnet.jsonl");
  if (existsSync(log)) expect(readFileSync(log, "utf8")).not.toContain("tok-test");
});
const signIn = async (id: string, code = "code-test") => {
  expect(await (await req(`/accounts/${id}/signin`, "POST")).json()).toMatchObject({ state: "waiting", url: "https://example.test/authorize", needsCode: true });
  expect((await req(`/accounts/${id}/signin/code`, "POST", { code })).status).toBe(200);
  let end = ""; await wait(async () => ["done", "failed"].includes(end = (await (await req(`/accounts/${id}/signin`)).json() as { state: string }).state)); return end;
};
test("a normal sign-in is the default: the CLI keeps the login in the account's own folder, agentnet stores no token", async () => {
  expect(await signIn("home")).toBe("done");
  expect(isLoginAccount("home", root)).toBe(true); expect(loginDir("home", root)).toBe(join(root, "accounts/home/claude"));
  expect(existsSync(join(root, "accounts/home/claude/.fake-login"))).toBe(true); expect(existsSync(join(root, "accounts/home/oauth-token"))).toBe(false);
  expect(await signIn("typo", "wrong")).toBe("failed"); expect(await wait(async () => !existsSync(join(root, "accounts/typo")))).toBe(true); // nothing stays of a first sign-in that failed
});
test("sign in again after a sign-out: a renamed account keeps the folder its login is in", async () => {
  expect((await req("/accounts/home/rename", "POST", { to: "day" })).status).toBe(200);
  const dir = join(root, "accounts/home/claude"); expect(loginDir("day", root)).toBe(dir);
  rmSync(join(dir, ".fake-login")); // the sign-in ended
  expect(await signIn("day", "wrong")).toBe("failed"); expect(isLoginAccount("day", root)).toBe(true); // a failed try takes nothing away
  expect(await signIn("day")).toBe("done");
  expect(existsSync(join(dir, ".fake-login"))).toBe(true); expect(loginDir("day", root)).toBe(dir);
});
test("the same account is not added twice: the sign-in fails with the name of the first one, and nothing of it stays", async () => {
  expect(await signIn("ann", "code-as-ann")).toBe("done");
  expect(await signIn("copy", "code-as-ann")).toBe("failed");
  expect((await (await req("/accounts/copy/signin")).json() as { reason: string }).reason).toContain('already added as "ann"');
  expect(await wait(async () => !existsSync(join(root, "accounts/copy")))).toBe(true);
  expect(isLoginAccount("ann", root)).toBe(true); expect(existsSync(join(root, "accounts/ann/claude/.fake-login"))).toBe(true);
  expect(await signIn("bob", "code-as-bob")).toBe("done"); // another person is fine
  expect(await signIn("ann", "code-as-ann")).toBe("done"); // the same account signs in again in its own place
  const all = await (await req("/accounts")).text(); expect(all).not.toContain("example.test"); expect(all).not.toContain('"who"');
});
test("the same setup token is not stored under two names", async () => {
  expect((await req("/accounts", "POST", { id: "tok-a", token: "sk-ant-oat01-same" })).status).toBe(201);
  const res = await req("/accounts", "POST", { id: "tok-b", token: "sk-ant-oat01-same" });
  expect(res.status).toBe(409); expect(await res.text()).toContain("tok-a"); expect(existsSync(join(root, "accounts/tok-b"))).toBe(false);
  expect((await req("/accounts", "POST", { id: "tok-a", token: "sk-ant-oat01-same" })).status).toBe(201); // its own name again
});
test("cancel ends the fake CLI and removes its scratch folder", async () => {
  expect((await req("/accounts/other/signin", "POST", { type: "token" })).status).toBe(200);
  const [dir, pid] = readFileSync(join(root, "info"), "utf8").trim().split("\n");
  expect((await req("/accounts/other/signin", "DELETE")).status).toBe(200);
  expect(await wait(async () => !existsSync(dir!))).toBe(true);
  expect(await wait(async () => { try { process.kill(Number(pid), 0); return false; } catch { return true; } })).toBe(true);
});

test("account sign-in is restricted to the owner", async () => {
  const unauth = new Hono<Env>(); accountRoutes(unauth);
  expect((await unauth.request("/accounts/blocked/signin", { method: "POST" })).status).toBe(403);
});
