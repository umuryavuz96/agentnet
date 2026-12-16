// A browser Connect (AGENT-1236): the server reads the sign-in link, opens it once with the OS default handler (the opener is injected here),
// and the view carries the link. The CLIs are fixtures/fake-browser-cli.sh: a real `agy login` or `claude auth login` is never run.
import { afterAll, afterEach, beforeAll, expect, jest, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { antigravityConnect } = await import("../../runtime/antigravity");
const { claudeConnect } = await import("../../runtime/claude");
const { firstUrl, plain } = await import("../../runtime/connect");
const { openCommand, webUrl, catchOpen } = await import("../../runtime/openUrl");
const p = await import("./providers");

const FAKE = join(import.meta.dir, "fixtures", "fake-browser-cli.sh");
const tmp = mkdtempSync(join(tmpdir(), "an-browser-open-")), cfg = join(tmp, "claude-cfg"), agyHome = join(tmp, "agy-home");
const saved = { ...process.env };
const opened: string[] = [];
beforeAll(() => {
  mkdirSync(cfg, { recursive: true }); mkdirSync(agyHome, { recursive: true });
  Object.assign(process.env, { AGENTNET_CLAUDE_BIN: FAKE, AGENTNET_ANTIGRAVITY_BIN: FAKE, CLAUDE_CONFIG_DIR: cfg, AGENTNET_ANTIGRAVITY_ACCOUNT_HOME: agyHome, FAKE_DIR: tmp });
});
afterEach(() => { p.stopLogins(); p._resetSignIn(); p._setOpener(); p._setPs(async () => ""); p._setShowClock(); opened.length = 0; });
beforeAll(() => p._setPs(async () => "")); // a real automation browser on this machine must not skip the open here
afterAll(() => { for (const k of ["AGENTNET_CLAUDE_BIN", "AGENTNET_ANTIGRAVITY_BIN", "CLAUDE_CONFIG_DIR", "AGENTNET_ANTIGRAVITY_ACCOUNT_HOME", "FAKE_DIR", "FAKE_MODE", "FAKE_TICKS"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
const fakeOpener = (ok = true) => p._setOpener(async (u) => { opened.push(u); return ok; });
const URL1 = "https://sign.example.test/auth?state=abc&redirect_uri=http%3A%2F%2Flocalhost%3A1%2Fcb";
const advance = async (ms: number) => { jest.useFakeTimers(); try { jest.advanceTimersByTime(ms); await Promise.resolve(); } finally { jest.useRealTimers(); } };

test("antigravity parse: the link after 'visit:' from the real CLI screen, not other links; null before it", () => {
  const parse = antigravityConnect.paste!.localBrowser!.parse!;
  expect(parse("Opening your browser to sign in with Google...\nIf the browser doesn't open automatically, visit:\n\n  https://accounts.google.com/o/oauth2/auth?a=1&b=2\n\nWaiting for sign-in to complete...\n")).toBe("https://accounts.google.com/o/oauth2/auth?a=1&b=2");
  expect(parse("\u001b[94mIf the browser doesn't open automatically, visit: https://x.example.test/a.\u001b[0m")).toBe("https://x.example.test/a");
  expect(parse("Opening your browser to sign in with Google...\n")).toBeNull();
  expect(parse("see https://docs.example.test/help first\n")).toBeNull();
  expect(firstUrl(plain("no link"))).toBeNull();
});

test("claude has no screen parse: its printed link is the paste-a-code flow; the link it opens is used", () => {
  expect(claudeConnect.paste!.localBrowser!.parse).toBeUndefined();
});

test("openUrl: the OS handler, never a browser name; only web links", () => {
  expect(openCommand("darwin")).toBe("open");
  expect(openCommand("linux")).toBe("xdg-open");
  expect(webUrl("https://a.example.test/x?y=1")).toBe("https://a.example.test/x?y=1");
  expect(webUrl("file:///etc/passwd")).toBeNull();
  expect(webUrl("javascript:alert(1)")).toBeNull();
  const src = ["../../runtime/openUrl.ts", "providers.ts"].map((f) => readFileSync(join(import.meta.dir, f), "utf8")).join("\n");
  expect(/chrome|safari|firefox|edge|brave/i.test(src)).toBe(false);
});

test("catchOpen: the shim writes the link it gets and opens nothing", async () => {
  const g = catchOpen();
  try {
    expect(g.url()).toBeNull();
    const r = Bun.spawnSync([join(g.dir, "open"), "https://z.example.test/a?b=1&c=2"]);
    expect(r.exitCode).toBe(0);
    expect(g.url()).toBe("https://z.example.test/a?b=1&c=2");
    expect(g.path("/usr/bin").startsWith(`${g.dir}:`)).toBe(true);
  } finally { g.remove(); }
  expect(existsSync(g.dir)).toBe(false);
});

test("antigravity: the link is read from the screen, shown in the view and opened exactly once", async () => {
  process.env.FAKE_MODE = "print"; fakeOpener();
  const v = await p.startProvider("antigravity", { method: "oauth-browser" });
  expect(v.login).toMatchObject({ method: "oauth-browser", state: "waiting", url: URL1, code: null });
  expect(v.login!.expiresAt! - Date.now()).toBeGreaterThan(9 * 60_000);
  for (let i = 0; i < 50 && opened.length === 0; i++) await Bun.sleep(20);
  await advance(150);
  expect(opened).toEqual([URL1]);
  const again = (await p.listProviders()).find((x) => x.kind === "antigravity")!;
  expect(again.login).toMatchObject({ url: URL1, opened: true });
});

test("claude: the link the CLI passes to `open` is captured, opened by the server once, and the CLI opens no window itself", async () => {
  process.env.FAKE_MODE = "open"; fakeOpener();
  const before = readdirSync(tmpdir()).filter((n) => n.startsWith("an-open-")).length;
  const v = await p.startProvider("claude-code", { method: "oauth-browser" });
  expect(v.login).toMatchObject({ state: "waiting", url: "https://sign.example.test/loopback?x=1" });
  await advance(150);
  expect(opened).toEqual(["https://sign.example.test/loopback?x=1"]);
  p.stopLogins();
  expect(readdirSync(tmpdir()).filter((n) => n.startsWith("an-open-")).length).toBeLessThanOrEqual(before); // the shim folder is removed
});

test("the opener fails: the view says opened false, the link stays for Open and Copy", async () => {
  process.env.FAKE_MODE = "print"; fakeOpener(false);
  await p.startProvider("antigravity", { method: "oauth-browser" });
  await advance(150);
  const v = (await p.listProviders()).find((x) => x.kind === "antigravity")!;
  expect(v.login).toMatchObject({ state: "waiting", url: URL1, opened: false });
});

test("a CLI that prints no link: the sign-in is not claimed to wait; it ends failed with a reason", async () => {
  process.env.FAKE_MODE = "none"; process.env.FAKE_TICKS = "200"; fakeOpener();
  let now = Date.now();
  p._setShowClock({ now: () => now, sleep: async (ms) => { now += ms; await Bun.sleep(1); } });
  const t = Date.now();
  const v = await p.startProvider("antigravity", { method: "oauth-browser" });
  expect(v.login).toMatchObject({ state: "failed", url: null, opened: null });
  expect(v.login!.reason).toContain("sign-in link");
  expect(opened).toEqual([]);
  expect(Date.now() - t).toBeLessThan(15_000);
  delete process.env.FAKE_TICKS;
}, 20_000);
