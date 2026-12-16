// Connect opens the sign-in tab from the click (the page, in the viewer's browser). The server then skips its own `open`; it also skips
// when an automation browser runs. Every try is logged without the link. The CLI is fixtures/fake-browser-cli.sh; nothing real is opened.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { dir } = await import("../../core/config");
const { automationBrowser, tryOpenUrl } = await import("../../runtime/openUrl");
const p = await import("./providers");

const FAKE = join(import.meta.dir, "fixtures", "fake-browser-cli.sh");
const tmp = mkdtempSync(join(tmpdir(), "an-client-opens-")), agyHome = join(tmp, "agy-home");
const saved = { ...process.env };
const opened: string[] = [];
const URL1 = "https://sign.example.test/auth?state=abc&redirect_uri=http%3A%2F%2Flocalhost%3A1%2Fcb";
beforeAll(() => { mkdirSync(agyHome, { recursive: true }); Object.assign(process.env, { AGENTNET_ANTIGRAVITY_BIN: FAKE, AGENTNET_ANTIGRAVITY_ACCOUNT_HOME: agyHome, FAKE_DIR: tmp, FAKE_MODE: "print" }); });
afterEach(() => { p.stopLogins(); p._resetSignIn(); p._setOpener(); p._setPs(); opened.length = 0; });
afterAll(() => { for (const k of ["AGENTNET_ANTIGRAVITY_BIN", "AGENTNET_ANTIGRAVITY_ACCOUNT_HOME", "FAKE_DIR", "FAKE_MODE"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
const fakeOpener = () => p._setOpener(async (u) => { opened.push(u); return true; });
const logLines = () => { const f = join(dir("logs"), "agentnet.jsonl"); return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []; };
const openLogs = (from: number) => logLines().slice(from).filter((r) => r.message === "provider link open");

test("clientOpens: the server does not open the link; the view says the page does", async () => {
  fakeOpener(); p._setPs(async () => "");
  const n = logLines().length;
  const v = await p.startProvider("antigravity", { method: "oauth-browser", clientOpens: true });
  expect(v.login).toMatchObject({ state: "waiting", url: URL1, clientOpens: true, opened: null });
  await Bun.sleep(200);
  expect(opened).toEqual([]);
  const [r] = openLogs(n);
  expect(r.attributes).toMatchObject({ provider: "antigravity", tried: false, reason: "the page opens the link", code: null, ms: 0 });
});

test("no clientOpens and no automation browser: the server opens once and logs tried, exit code 0 and ms", async () => {
  fakeOpener(); p._setPs(async () => "/usr/bin/some-app --flag\n/Applications/Browser --profile=x");
  const n = logLines().length;
  const v = await p.startProvider("antigravity", { method: "oauth-browser" });
  expect(v.login).toMatchObject({ clientOpens: false });
  for (let i = 0; i < 50 && openLogs(n).length === 0; i++) await Bun.sleep(20);
  expect(opened).toEqual([URL1]);
  const [r] = openLogs(n);
  expect(r.attributes).toMatchObject({ provider: "antigravity", tried: true, code: 0 });
  expect(typeof r.attributes.ms).toBe("number");
});

test("an automation browser runs: the server skips the open, says why, and logs it without the link", async () => {
  fakeOpener(); p._setPs(async () => "/x/Browser --remote-debugging-port=9222 --user-data-dir=/t\n/bin/zsh");
  const n = logLines().length;
  await p.startProvider("antigravity", { method: "oauth-browser" });
  for (let i = 0; i < 50 && openLogs(n).length === 0; i++) await Bun.sleep(20);
  expect(opened).toEqual([]);
  const [r] = openLogs(n);
  expect(r.attributes).toMatchObject({ provider: "antigravity", tried: false, reason: "an automation browser could catch the link", code: null });
  expect(JSON.stringify(r)).not.toContain("sign.example.test");
  expect((await p.listProviders()).find((x) => x.kind === "antigravity")!.login).toMatchObject({ opened: false });
});

test("automationBrowser reads --remote-debugging- and --headless; tryOpenUrl does not call the opener when one runs", async () => {
  expect(await automationBrowser(async () => "/a/b --headless=new --x")).toBe(true);
  expect(await automationBrowser(async () => "/a/b --remote-debugging-pipe")).toBe(true);
  expect(await automationBrowser(async () => "/a/b --profile-directory=Default")).toBe(false);
  let called = 0;
  const r = await tryOpenUrl("https://a.example.test/", async () => { called++; return true; }, async () => "x --headless");
  expect(r).toMatchObject({ tried: false, ok: false, code: null });
  expect(called).toBe(0);
});
