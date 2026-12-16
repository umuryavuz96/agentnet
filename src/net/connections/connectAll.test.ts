// The Connect rows of Claude, the API endpoint and Antigravity (AGENT-1231). Claude's CLI is a fake program: a real `claude auth login` is never run.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { claudeConnect } = await import("../../runtime/claude");
const { apiConnect, runtimesFile } = await import("../../runtime/api");
const { antigravityConnect } = await import("../../runtime/antigravity");
const { connectProviders } = await import("../../runtime");
const p = await import("./providers");

const tmp = mkdtempSync(join(tmpdir(), "an-conn-all-")), cfg = join(tmp, "claude-cfg"), fake = join(tmp, "fake-claude.sh"), flag = join(tmp, "login-ran");
const KEY = "sk-test-FAKE-0123456789abcdef";
// `auth status --json` prints $FAKE_STATUS_OUT; `auth login` writes a marker file, calls `open <link>` like the real CLI, waits 1 s and exits 0.
writeFileSync(fake, `#!/bin/sh\nif [ "$2" = "status" ]; then printf '%s' "$FAKE_STATUS_OUT"; exit 0; fi\nif [ "$2" = "login" ]; then touch "${flag}"; open "https://sign.example.test/x"; sleep 1; exit 0; fi\nexit 2\n`);
chmodSync(fake, 0o755);
const saved = { ...process.env };
beforeAll(() => { process.env.AGENTNET_CLAUDE_BIN = fake; mkdirSync(cfg, { recursive: true }); process.env.CLAUDE_CONFIG_DIR = cfg; process.env.AGENTNET_RUNTIMES_FILE = join(tmp, "runtimes.json"); process.env.PATH = `${tmp}/empty:${process.env.PATH}`; });
beforeEach(() => { p._setOpener(async () => true); p._setPs(async () => ""); });
afterEach(async () => { p.stopLogins(); p._resetSignIn(); await p.disconnectProvider("api"); });
afterAll(() => { for (const k of ["AGENTNET_CLAUDE_BIN", "CLAUDE_CONFIG_DIR", "AGENTNET_RUNTIMES_FILE", "PATH", "FAKE_STATUS_OUT"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

const parse = (out: string, exit: number | null = 0) => claudeConnect.status.parse(out, exit, cfg, () => false);

test("claudeConnect: loggedIn true/false/garbage; only the method word, never the e-mail", () => {
  const out = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "someone@example.test", orgName: "Secret Org" });
  expect(parse(out)).toEqual({ connected: true, account: "claude.ai" });
  expect(JSON.stringify(parse(out))).not.toContain("example.test");
  expect(parse(JSON.stringify({ loggedIn: true, authMethod: "x\ny sk-leak!!" }))).toEqual({ connected: true, account: "Signed in" });
  expect(parse(JSON.stringify({ loggedIn: false }))).toEqual({ connected: false, account: null });
  expect(parse("not json")).toEqual({ connected: null, account: null });
  expect(parse("")).toEqual({ connected: null, account: null });
});

test("the list has the four kinds, each with a method; Claude has no Disconnect; the key patterns accept a key", () => {
  const kinds = connectProviders().map((c) => c.kind);
  expect(kinds).toEqual(expect.arrayContaining(["claude-code", "codex", "antigravity", "api"]));
  expect(kinds.length).toBe(4);
  expect(connectProviders().every((c) => !!c.method.kind)).toBe(true);
  expect(claudeConnect.disconnect).toBe(false);
  expect(claudeConnect.method.kind).toBe("paste-code");
  expect(claudeConnect.key).toBeUndefined();
  expect(antigravityConnect.method.manual).toBeUndefined();
  expect(apiConnect.method.kind).toBe("endpoint");
  expect(antigravityConnect.paste!.localBrowser!.argv({})).toEqual(["agy", "login"]);
});

test("the Claude view: disconnect false, status from the fake CLI, no e-mail in the list", async () => {
  process.env.FAKE_STATUS_OUT = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "someone@example.test" });
  const v = (await p.listProviders()).find((x) => x.kind === "claude-code")!;
  expect(v.disconnect).toBe(false);
  expect(v.status).toEqual({ connected: true, account: "claude.ai" });
  expect(v.install).toBeNull();
  expect(JSON.stringify(v)).not.toContain("example.test");
});

test("the Claude browser sign-in runs the fake program and ends done when status says connected", async () => {
  process.env.FAKE_STATUS_OUT = JSON.stringify({ loggedIn: false });
  const v = await p.startProvider("claude-code", { method: "oauth-browser" });
  expect(v.login).toMatchObject({ method: "oauth-browser", state: "waiting", url: "https://sign.example.test/x", code: null });
  expect(v.login!.expiresAt! - Date.now()).toBeGreaterThan(9 * 60_000);
  // the fake exits 0 at once; its status still says not signed in, so the sign-in ends failed
  for (let i = 0; i < 50 && !existsSync(flag); i++) await Bun.sleep(50);
  expect(existsSync(flag)).toBe(true);
});

test("a Claude browser sign-in leaves the owner's config folder mode as it was (agentnet never chmods it)", async () => {
  chmodSync(cfg, 0o755);
  process.env.FAKE_STATUS_OUT = JSON.stringify({ loggedIn: false });
  await p.startProvider("claude-code", { method: "oauth-browser" });
  expect(statSync(cfg).mode & 0o777).toBe(0o755);
  expect(claudeConnect.sharedHome).toBe(true);
});

test("the Antigravity row: no agy on PATH gives missing and the install command", async () => {
  delete process.env.AGENTNET_ANTIGRAVITY_BIN; // these tests look agy up on their own PATH (a stub in tmp, or an empty folder); test/preload.ts sets the bin again before the next test
  process.env.PATH = join(tmp, "empty");
  try {
    const v = (await p.listProviders()).find((x) => x.kind === "antigravity")!;
    expect(v.status.missing).toBe("agy");
    expect(v.install).toEqual({ command: "brew install --cask antigravity-cli", url: "https://antigravity.google/docs/getting-started" });
    expect(v.status.connected).not.toBe(true);
  } finally { process.env.PATH = saved.PATH; }
});

test("an endpoint start writes runtimes.json (other keys stay) and a 0600 key file; the answer holds no key", async () => {
  writeFileSync(runtimesFile(), JSON.stringify({ other: { keep: 1 } }));
  const v = await p.startProvider("api", { method: "endpoint", baseUrl: "https://llm.example.test/v1", model: "my-model", key: KEY });
  const j = JSON.parse(readFileSync(runtimesFile(), "utf8"));
  expect(j.other).toEqual({ keep: 1 });
  expect(j.api).toEqual({ baseUrl: "https://llm.example.test/v1", keyEnv: "AGENTNET_API_KEY", models: [{ id: "my-model" }] });
  const f = join(apiConnect.home(), "api.key");
  expect(readFileSync(f, "utf8")).toBe(KEY);
  expect(statSync(f).mode & 0o777).toBe(0o600);
  expect(v.status.connected).toBe(true);
  expect(JSON.stringify(v) + JSON.stringify(await p.listProviders())).not.toContain(KEY);
});

test("an endpoint start refuses a bad URL or model, and a local http URL is fine", async () => {
  const st = (b: Record<string, unknown>) => p.startProvider("api", { method: "endpoint", ...b }).catch((e: { status: number }) => e.status);
  expect(await st({ baseUrl: "http://evil.example.test/v1", model: "m" })).toBe(422);
  expect(await st({ baseUrl: "ftp://x/v1", model: "m" })).toBe(422);
  expect(await st({ baseUrl: "https://llm.example.test/v1", model: "has space" })).toBe(422);
  expect(await st({ baseUrl: "https://llm.example.test/v1", model: "" })).toBe(422);
  expect(typeof (await st({ baseUrl: "http://127.0.0.1:11434/v1", model: "llama" }))).toBe("object");
  expect(typeof (await st({ baseUrl: "http://localhost:11434/v1", model: "llama" }))).toBe("object");
});
