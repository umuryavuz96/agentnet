// Paste-code Connect: the CLI's own remote flow. The server starts it with stdin piped, shows the sign-in link, takes the code ONCE and writes
// it to the CLI. The code never reaches a log or a view. The CLI is fixtures/fake-paste-cli.sh: a real `agy login` is never run.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { dir } = await import("../../core/config");
const { antigravityConnect } = await import("../../runtime/antigravity");
const { claudeConnect } = await import("../../runtime/claude");
const p = await import("./providers");

const FAKE = join(import.meta.dir, "fixtures", "fake-paste-cli.sh");
const tmp = mkdtempSync(join(tmpdir(), "an-paste-")), agyHome = join(tmp, "agy-home");
const saved = { ...process.env };
const opened: string[] = [];
const URL1 = "https://sign.example.test/auth?state=abc";
beforeAll(() => { mkdirSync(agyHome, { recursive: true }); Object.assign(process.env, { AGENTNET_ANTIGRAVITY_BIN: FAKE, AGENTNET_ANTIGRAVITY_ACCOUNT_HOME: agyHome, FAKE_DIR: tmp }); });
afterEach(() => { p.stopLogins(); p._resetSignIn(); p._setOpener(); p._setPs(); opened.length = 0; rmSync(join(tmp, ".signed"), { force: true }); rmSync(join(tmp, ".lines"), { force: true }); });
afterAll(() => { for (const k of ["AGENTNET_ANTIGRAVITY_BIN", "AGENTNET_ANTIGRAVITY_ACCOUNT_HOME", "FAKE_DIR"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
const logText = () => { const f = join(dir("logs"), "agentnet.jsonl"); return existsSync(f) ? readFileSync(f, "utf8") : ""; };
const view = async () => (await p.listProviders()).find((x) => x.kind === "antigravity")!;
const wait = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await Bun.sleep(30); };

test("parse: agy takes the link after 'sign in with Google:'; claude takes the link after 'visit:'; null before it", () => {
  const agy = antigravityConnect.paste!.parse;
  expect(agy("Open this URL in a browser to sign in with Google:\n\n  https://accounts.example.test/o?a=1&b=2\n\nPaste the authorization code")).toBe("https://accounts.example.test/o?a=1&b=2");
  expect(agy("Starting…\n")).toBeNull();
  const cl = claudeConnect.paste!.parse;
  expect(cl("Opening browser to sign in…\nIf the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?z=1\nPaste code here if prompted > ")).toBe("https://claude.ai/oauth/authorize?z=1");
  expect(cl("Opening browser to sign in…\n")).toBeNull();
  expect(antigravityConnect.paste!.argv(process.env)).toEqual([FAKE, "login", "--no-browser"]);
  expect(claudeConnect.paste!.argv(process.env).slice(1)).toEqual(["auth", "login"]);
});

test("method order: paste-code first, oauth-browser second and 'this Mac only'; codex and gemini unchanged", () => {
  for (const c of [antigravityConnect, claudeConnect]) {
    expect(c.methods.map((m) => m.kind)).toEqual(["paste-code", "oauth-browser"]);
    expect(c.methods[1]!.label).toContain("this Mac only");
  }
});

test("start: stdin is piped, the link shows, needsCode is true, the server opens nothing", async () => {
  p._setOpener(async (u) => { opened.push(u); return true; });
  const v = await p.startProvider("antigravity", { method: "paste-code" });
  expect(v.login).toMatchObject({ method: "paste-code", state: "waiting", url: URL1, needsCode: true, opened: null });
  await Bun.sleep(200);
  expect(opened).toEqual([]);
});

test("a good code: one write, the CLI exits 0, the view says connected; a second call answers 409", async () => {
  await p.startProvider("antigravity", { method: "paste-code" });
  const after = await p.sendCode("antigravity", { code: "  good-code  " });
  expect(JSON.stringify(after)).not.toContain("good-code");
  await wait(() => existsSync(join(tmp, ".signed")));
  await expect(p.sendCode("antigravity", { code: "good-code" })).rejects.toMatchObject({ status: 409 });
  await wait(() => existsSync(join(tmp, ".lines")));
  expect(readFileSync(join(tmp, ".lines"), "utf8").trim()).toBe("1");
  const v = await view(); expect(v.status.connected).toBe(true);
});

test("a wrong code: the login fails, the reason is the CLI's last line with the code removed", async () => {
  await p.startProvider("antigravity", { method: "paste-code" });
  await p.sendCode("antigravity", { code: "bad-code-9" });
  let v = await view();
  for (let i = 0; i < 100 && v.login?.state !== "failed"; i++) { await Bun.sleep(30); v = await view(); }
  expect(v.login?.state).toBe("failed");
  expect(v.login!.reason).toContain("was refused");
  expect(v.login!.reason).not.toContain("bad-code-9");
});

test("the code check: empty, a newline inside and over 4096 characters are refused; nothing waits is 409", async () => {
  await expect(p.sendCode("antigravity", { code: "x" })).rejects.toMatchObject({ status: 409 });
  await p.startProvider("antigravity", { method: "paste-code" });
  await expect(p.sendCode("antigravity", { code: "   " })).rejects.toMatchObject({ status: 422 });
  await expect(p.sendCode("antigravity", { code: "a\nb" })).rejects.toMatchObject({ status: 422 });
  await expect(p.sendCode("antigravity", { code: "a".repeat(4097) })).rejects.toMatchObject({ status: 422 });
  await expect(p.sendCode("antigravity", { code: 5 })).rejects.toMatchObject({ status: 422 });
});

test("no code in the log: only 'provider code sent' with a size bucket", async () => {
  await p.startProvider("antigravity", { method: "paste-code" });
  const secret = "SECRET-code-" + "z".repeat(30);
  const n = logText().length;
  await p.sendCode("antigravity", { code: secret });
  await wait(() => true); await Bun.sleep(300);
  const added = logText().slice(n);
  expect(added).not.toContain("SECRET-code");
  expect(added).toContain('"provider code sent"');
  expect(added).toContain('"size":"1-64"');
});
