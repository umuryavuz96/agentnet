// Provider connections (providers.ts): the registry's connect description, the status of a fake CLI, a device-code login, an API key and
// the disconnect. The CLI is fixtures/fake-codex.sh. No answer, log or folder listing holds the key.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { accountsDir } = await import("../accounts");
const { ROOT } = await import("../../core/config");
const { codexAccount, codexDeviceScreen, plain } = await import("../../runtime/connect");
const { connectProviders } = await import("../../runtime");
const p = await import("./providers");

const FAKE = join(import.meta.dir, "fixtures", "fake-codex.sh");
const dirOf = (d: string) => join(accountsDir(), d);
const oldHome = process.env.AGENTNET_CODEX_ACCOUNT_HOME;
beforeAll(() => { process.env.AGENTNET_CODEX_BIN = FAKE; process.env.AGENTNET_CODEX_ACCOUNT_HOME = dirOf("codex-main"); });
afterEach(async () => { p.stopLogins(); await p.disconnectProvider("codex"); });
afterAll(() => { delete process.env.AGENTNET_CODEX_BIN; if (oldHome === undefined) delete process.env.AGENTNET_CODEX_ACCOUNT_HOME; else process.env.AGENTNET_CODEX_ACCOUNT_HOME = oldHome; });

const wait = async (f: () => Promise<boolean>, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await Bun.sleep(50); } return false; };

test("the registry lists Codex from its runtime, each with a method kind", () => {
  const c = connectProviders();
  expect(c.map((x) => x.kind)).toEqual(expect.arrayContaining(["codex"]));
  expect(c.find((x) => x.kind === "codex")!.method.kind).toBe("device-code");
});

test("parsers: ANSI is removed, the account word is fixed, the screen gives link, code and minutes", () => {
  expect(plain("\u001b[94mhello\u001b[0m")).toBe("hello");
  expect(codexAccount("Logged in using ChatGPT")).toBe("ChatGPT");
  expect(codexAccount("Logged in using an API key - sk-proj-abc***def")).toBe("API key");
  expect(codexAccount("Logged in using something else sk-secret")).toBe("Signed in");
  expect(codexAccount("Not logged in")).toBeNull();
  expect(codexDeviceScreen("1. Open\n   https://auth.example.test/codex/device\n")).toBeNull(); // no code yet
  expect(codexDeviceScreen("https://auth.example.test/codex/device\n2. Enter this one-time code (expires in 15 minutes)\n   ABCD-12345")).toEqual({ url: "https://auth.example.test/codex/device", code: "ABCD-12345", minutes: 15 });
});

test("status: signed out, then signed in with the account word; the list names every provider and holds no secret", async () => {
  let list = await p.listProviders();
  expect(list.find((x) => x.kind === "codex")!.status).toEqual({ connected: false, account: null });
  mkdirSync(dirOf("codex-main"), { recursive: true }); writeFileSync(join(dirOf("codex-main"), "auth.json"), '{"tokens":"TOPSECRET"}');
  list = await p.listProviders();
  expect(list.find((x) => x.kind === "codex")!.status).toEqual({ connected: true, account: "ChatGPT" });
  expect(JSON.stringify(list)).not.toContain("TOPSECRET");
});

test("a missing program is unknown (null), never signed out", async () => {
  process.env.AGENTNET_CODEX_BIN = join(tmpdir(), "no-such-codex");
  mkdirSync(dirOf("codex-main"), { recursive: true });
  try { expect((await p.listProviders()).find((x) => x.kind === "codex")!.status.connected).toBeNull(); } finally { process.env.AGENTNET_CODEX_BIN = FAKE; }
});

test("device code: the first answer has the link and the code; the state turns done when the CLI finishes; the code is the only login text", async () => {
  const v = await p.startProvider("codex", {});
  expect(v.login).toMatchObject({ method: "device-code", state: "waiting", url: "https://auth.example.test/codex/device", code: "ABCD-12345" });
  expect(v.login!.expiresAt! - Date.now()).toBeGreaterThan(14 * 60_000);
  expect(v.status.connected).toBe(false);
  writeFileSync(join(dirOf("codex-main"), ".finish"), "");
  expect(await wait(async () => (await p.finishProvider("codex")).login?.state === "done")).toBe(true);
  const after = await p.finishProvider("codex");
  expect(after.status).toEqual({ connected: true, account: "ChatGPT" });
  expect(JSON.stringify(after)).not.toContain("fake");
});

test("device code: a connected account is refused (409), so a new login never clears a good one", async () => {
  mkdirSync(dirOf("codex-main"), { recursive: true }); writeFileSync(join(dirOf("codex-main"), "auth.json"), "{}");
  expect(await p.startProvider("codex", {}).catch((e: { status: number }) => e.status)).toBe(409);
  expect(existsSync(join(dirOf("codex-main"), "auth.json"))).toBe(true);
});

test("device code: a new start cancels the one before; disconnect cancels and signs out", async () => {
  const first = (await p.startProvider("codex", {})).login!;
  const second = (await p.startProvider("codex", {})).login!;
  expect(second.id).not.toBe(first.id);
  expect(second.state).toBe("waiting");
  const gone = await p.disconnectProvider("codex");
  expect(gone.login).toBeNull();
  expect(gone.status.connected).toBe(false);
});

test("an unknown provider is 404 and an unknown method is 422", async () => {
  expect(await p.startProvider("nope", {}).catch((e: { status: number }) => e.status)).toBe(404);
  expect(await p.startProvider("codex", { method: "api-key" }).catch((e: { status: number }) => e.status)).toBe(422);
});

test("a Codex sign-in records config/codex.json {accountHome, bin} for the spawn; a value that is set stays; the file holds no login", async () => {
  const file = join(ROOT, "config", "codex.json");
  rmSync(file, { force: true });
  await p.startProvider("codex", {});
  const j = JSON.parse(readFileSync(file, "utf8"));
  expect(j).toEqual({ accountHome: dirOf("codex-main"), bin: FAKE });
  expect(statSync(file).mode & 0o777).toBe(0o600);
  p.stopLogins();
  writeFileSync(file, JSON.stringify({ accountHome: dirOf("codex-main"), bin: "/keep/me" }));
  await p.disconnectProvider("codex");
  await p.startProvider("codex", {});
  expect(JSON.parse(readFileSync(file, "utf8")).bin).toBe("/keep/me");
  rmSync(file, { force: true });
});

test("a Codex account folder named in config/codex.json is the folder that status reads and a login writes", async () => {
  const other = mkdtempSync(join(tmpdir(), "an-acct-")), file = join(ROOT, "config", "codex.json");
  mkdirSync(join(ROOT, "config"), { recursive: true }); writeFileSync(file, JSON.stringify({ accountHome: other }));
  delete process.env.AGENTNET_CODEX_ACCOUNT_HOME;
  try {
    writeFileSync(join(other, "auth.json"), "{}");
    expect((await p.listProviders()).find((x) => x.kind === "codex")!.status).toEqual({ connected: true, account: "ChatGPT" });
    expect(p.lastSignIn("codex")).toBe(true); // the usage gauges read the last answer and never wait for the CLI (live run: connected false while signed in)
  } finally { process.env.AGENTNET_CODEX_ACCOUNT_HOME = dirOf("codex-main"); rmSync(file, { force: true }); p._resetSignIn(); }
});

test("a provider whose program is missing says which one; a found program says nothing", () => {
  const rt = connectProviders().find((x) => x.kind === "codex")!, kind = rt.kind;
  expect(rt).toBeTruthy();
  expect(p.missingProgram(kind, { ...process.env, AGENTNET_CODEX_BIN: "/nonexistent/cli" })).toBe("/nonexistent/cli");
  expect(p.missingProgram(kind, { ...process.env, AGENTNET_CODEX_BIN: FAKE })).toBeNull();
  expect(p.missingProgram("no-such-kind")).toBeNull();
});

test("a second account signs in without changing the first", async () => {
  const a = dirOf("codex-main"), b = dirOf("codex-work");
  mkdirSync(a, { recursive: true }); writeFileSync(join(a, "auth.json"), "{}");
  try {
    const view = await p.startProvider("codex", { account: "work" });
    expect(view.login?.state).toBe("waiting");
    expect(existsSync(join(a, "auth.json"))).toBe(true);
    expect(existsSync(b)).toBe(true);
  } finally { p.stopLogins(); rmSync(b, { recursive: true, force: true }); }
});

test("account listing reports separate sign-in status", async () => {
  const a = dirOf("codex-main"), b = dirOf("codex-work");
  mkdirSync(a, { recursive: true }); mkdirSync(b, { recursive: true });
  writeFileSync(join(a, "auth.json"), "{}"); writeFileSync(join(b, "auth.json"), "{}");
  try {
    const accounts = await (p as any).providerAccounts("codex");
    expect(accounts.map((x: any) => [x.id, x.connected])).toEqual([["main", true], ["work", true]]);
  } finally { rmSync(b, { recursive: true, force: true }); }
});

test("a signed-out account is not routed while another is signed in", async () => {
  const a = dirOf("codex-main"), b = dirOf("codex-work");
  mkdirSync(a, { recursive: true }); mkdirSync(b, { recursive: true });
  writeFileSync(join(a, "auth.json"), "{}"); writeFileSync(join(b, "state"), "x");
  try {
    await p.refreshProviderSignIns("codex", ["main", "work"]);
    const { providerSnapshot } = await import("../providerSnapshot"), { codexRuntime } = await import("../../runtime/codex");
    const accounts = providerSnapshot(Date.now(), [codexRuntime()]).providers[0]!.accounts;
    expect(accounts.find((x) => x.id === "work")?.stopped).toBe("signed out");
  } finally { rmSync(b, { recursive: true, force: true }); }
});

test("removing an account used by a live agent is refused", async () => {
  const { Database } = await import("bun:sqlite"), { db, useDatabase } = await import("../../core/db"), store = await import("../store"), routes = await import("../routes");
  useDatabase(new Database(":memory:")); store._reset();
  const agent = routes.createAgent({ name: "worker-test", job: "test", by: "test" });
  db().run("UPDATE agents SET provider = ?, account = ? WHERE id = ?", ["codex", "work", agent.id]);
  store.emit({ agent: agent.id, type: "AgentConnected", data: { session: "test", pid: 123 }, source: "mod" }); store.flush();
  const b = dirOf("codex-work"); mkdirSync(b, { recursive: true }); writeFileSync(join(b, "auth.json"), "{}");
  try {
    expect(await p.removeProviderAccount("codex", "work").catch((e: { status: number }) => e.status)).toBe(409);
    expect(existsSync(join(b, "auth.json"))).toBe(true);
  } finally { rmSync(b, { recursive: true, force: true }); store._reset(); }
});

test("account ids cannot escape their provider folder", async () => {
  expect(await p.startProvider("codex", { account: "../other" }).catch((e: { status: number }) => e.status)).toBe(422);
});

test("an invalid disconnect account does not clear the main login", async () => {
  const a = dirOf("codex-main"); mkdirSync(a, { recursive: true }); writeFileSync(join(a, "auth.json"), "{}");
  expect(await p.disconnectProvider("codex", null).catch((e: { status: number }) => e.status)).toBe(422);
  expect(existsSync(join(a, "auth.json"))).toBe(true);
});
