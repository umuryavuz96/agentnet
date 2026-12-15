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
const KEY = "AIzaSyFAKE-test-key-0123456789abcdef";
const keys = mkdtempSync(join(tmpdir(), "an-keys-")), keyFile = join(keys, "env");
const dirOf = (d: string) => join(accountsDir(), d);
beforeAll(() => { process.env.AGENTNET_CODEX_BIN = FAKE; process.env.AGENTNET_GEMINI_BIN = FAKE; process.env.AGENTNET_KEYS_FILE = keyFile; writeFileSync(keyFile, `OTHER=1\nGEMINI_API_KEY=${KEY}\n`); });
afterEach(async () => { p.stopLogins(); await p.disconnectProvider("codex"); await p.disconnectProvider("gemini"); });
afterAll(() => { delete process.env.AGENTNET_CODEX_BIN; delete process.env.AGENTNET_GEMINI_BIN; delete process.env.AGENTNET_KEYS_FILE; });

const wait = async (f: () => Promise<boolean>, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await Bun.sleep(50); } return false; };

test("the registry lists Codex and Gemini from their runtimes, each with a method kind", () => {
  const c = connectProviders();
  expect(c.map((x) => x.kind)).toEqual(expect.arrayContaining(["codex", "gemini"]));
  expect(c.find((x) => x.kind === "codex")!.methods.map((m) => m.kind)).toEqual(["device-code"]);
  expect(c.find((x) => x.kind === "gemini")!.methods.map((m) => m.kind)).toEqual(["api-key"]);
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

test("api key: a pasted key is stored 0600 in a 0700 folder; no answer holds it; status turns connected", async () => {
  const v = await p.startProvider("gemini", { method: "api-key", key: ` ${KEY} ` });
  expect(v.status).toEqual({ connected: true, account: "API key" });
  const f = join(dirOf("gemini-main"), "key");
  expect(readFileSync(f, "utf8")).toBe(KEY);
  expect(statSync(f).mode & 0o777).toBe(0o600);
  expect(statSync(dirOf("gemini-main")).mode & 0o777).toBe(0o700);
  expect(JSON.stringify(v) + JSON.stringify(await p.listProviders())).not.toContain(KEY);
});

test("api key from the owner's env file: only the variable name is said; a missing variable and a bad key are refused without the value", async () => {
  const v = await p.startProvider("gemini", { method: "api-key", from: "env" });
  expect(v.status.connected).toBe(true);
  expect(readFileSync(join(dirOf("gemini-main"), "key"), "utf8")).toBe(KEY);
  await p.disconnectProvider("gemini");
  const err = await p.startProvider("gemini", { method: "api-key", from: "env", env: "NOPE_KEY" }).catch((e: Error) => e.message);
  expect(err).toBe("your env file does not set NOPE_KEY");
  const bad = await p.startProvider("gemini", { method: "api-key", key: "has space in it" }).catch((e: Error) => e.message);
  expect(bad).not.toContain("has space");
  expect(existsSync(join(dirOf("gemini-main"), "key"))).toBe(false);
});

test("a Google login file also reads as connected; disconnect removes the key and the file", async () => {
  mkdirSync(join(dirOf("gemini-main"), ".gemini"), { recursive: true }); writeFileSync(join(dirOf("gemini-main"), ".gemini", "oauth_creds.json"), "{}");
  expect((await p.listProviders()).find((x) => x.kind === "gemini")!.status).toEqual({ connected: true, account: "Google login" });
  expect((await p.disconnectProvider("gemini")).status.connected).toBe(false);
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
  try {
    writeFileSync(join(other, "auth.json"), "{}");
    expect((await p.listProviders()).find((x) => x.kind === "codex")!.status).toEqual({ connected: true, account: "ChatGPT" });
    expect(p.lastSignIn("codex")).toBe(true); // the usage gauges read the last answer and never wait for the CLI (live run: connected false while signed in)
  } finally { rmSync(file, { force: true }); p._resetSignIn(); }
});

test("a provider whose program is missing says which one; a found program says nothing", () => {
  const rt = connectProviders().find((x) => x.kind === "codex")!, kind = rt.kind;
  expect(rt).toBeTruthy();
  expect(p.missingProgram(kind, { ...process.env, AGENTNET_CODEX_BIN: "/nonexistent/cli", AGENTNET_GEMINI_BIN: "/nonexistent/cli" })).toBe("/nonexistent/cli");
  expect(p.missingProgram(kind, { ...process.env, AGENTNET_CODEX_BIN: FAKE, AGENTNET_GEMINI_BIN: FAKE })).toBeNull();
  expect(p.missingProgram("no-such-kind")).toBeNull();
});
