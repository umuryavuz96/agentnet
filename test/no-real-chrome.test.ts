// The guard for G940 T2: no test starts the real Chrome (it showed keychain prompts and Chrome pages on the Mini).
// STATIC checks (no Chrome starts here), over every *.test.ts and every file under test/ except this guard, real-chrome.ts and preload.ts:
//   1. no real program path or name: "Google Chrome", "google-chrome", "chromium";
//   2. no `findChrome(` (it finds the real program): a test that needs the real Chrome asks `realChrome()` from test/real-chrome.ts,
//      which is null unless AGENTNET_REAL_CHROME=1;
//   3. AGENTNET_CHROME is assigned only in chrome.test.ts (its test of a program that cannot start).
// RUN checks: the preload makes AGENTNET_CHROME the fake, the fake starts through the real launcher, speaks the protocol, and gets
// --use-mock-keychain. A launch with `throwaway: true` gets the mock keychain too.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const REPO = join(import.meta.dir, "..");
const skip = new Set(["test/no-real-chrome.test.ts", "test/real-chrome.ts", "test/preload.ts"]);
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    if (n === "node_modules" || n === "run-tmp") continue;
    const p = join(dir, n), st = statSync(p);
    if (st.isDirectory()) walk(p, out); else if (/\.(ts|tsx|js|mjs|sh|py)$/.test(n) || !n.includes(".")) out.push(p);
  }
  return out;
}
const files = [...walk(join(REPO, "test")), ...walk(join(REPO, "src")).filter((f) => f.endsWith(".test.ts"))]
  .filter((f) => !skip.has(relative(REPO, f)));

test("the guard sees the test files", () => { expect(files.length).toBeGreaterThan(50); expect(files.map((f) => relative(REPO, f))).toContain("src/net/browser/chrome.test.ts"); });

test("no test or fixture names the real Chrome program or finds it", () => {
  const bad: string[] = [];
  for (const f of files) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((l, i) => {
      if (/google chrome\.app|\/applications\/google chrome|google-chrome|"chromium(-browser)?"|\bfindChrome\(/i.test(l.replace(/Google Chrome\|google-chrome/g, ""))
        && !/^\s*(\/\/|\*)/.test(l) && !/expect\(|\.replace\(|\.not\.|toMatch|toContain/.test(l)) bad.push(`${relative(REPO, f)}:${i + 1}: ${l.trim().slice(0, 100)}`);
    });
  }
  expect(bad).toEqual([]);
});

test("AGENTNET_CHROME is assigned only where a test makes a program that cannot start", () => {
  const bad = files.filter((f) => /AGENTNET_CHROME\s*=[^=]/.test(readFileSync(f, "utf8"))).map((f) => relative(REPO, f)).filter((f) => f !== "src/net/browser/chrome.test.ts");
  expect(bad).toEqual([]);
});

test("a test runs with the fake Chrome: AGENTNET_CHROME is the fake unless AGENTNET_REAL_CHROME=1", async () => {
  const { findChrome } = await import("../src/net/browser/chrome");
  const { realChrome } = await import("./real-chrome");
  if (process.env.AGENTNET_REAL_CHROME === "1") return; // the owner asked for the real one
  expect(findChrome()).toBe(join(REPO, "test", "fixtures", "fake-chrome"));
  expect(statSync(findChrome()!).mode & 0o111).not.toBe(0);
  expect(realChrome()).toBeNull();
});

test("the fake Chrome starts through the launcher, speaks the protocol and gets the mock keychain", async () => {
  const { chromeLauncher, MOCK_KEYCHAIN } = await import("../src/net/browser/chrome");
  const s = await import("../src/net/browser/store");
  if (!s.getBrowser("fk")) s.addBrowser({ name: "fk" });
  s.ensureFolders("fk");
  for (const throwaway of [false, true]) {
    const profile = s.profileDir("fk");
    const run = await chromeLauncher.start({ profile, control: true, args: [], throwaway, window: true }); // a window: the fake refuses a hidden page on a used profile without one (G1097)
    try {
      const cdp = run.cdp!;
      expect(String((await cdp.send("Browser.getVersion")).product)).toContain("FakeChrome");
      const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", hidden: true }) as { targetId: string };
      const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
      const seen: string[] = []; const off = cdp.on((m) => { if (m.method) seen.push(m.method); });
      await cdp.send("Page.navigate", { url: "http://shop.test/a" }, sessionId);
      await Bun.sleep(20); off();
      expect(seen).toContain("Page.loadEventFired");
      expect(((await cdp.send("Runtime.evaluate", { expression: "location.href", returnByValue: true }, sessionId)).result as { value: string }).value).toBe("http://shop.test/a");
      const shot = Buffer.from(String((await cdp.send("Page.captureScreenshot", { format: "jpeg" }, sessionId)).data), "base64");
      expect([shot[0], shot[1], shot.at(-2), shot.at(-1)]).toEqual([0xff, 0xd8, 0xff, 0xd9]);
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 3, y: 4, button: "left", clickCount: 1 }, sessionId);
      const st = await cdp.send("FakeChrome.state") as { args: string[]; inputs: { method: string }[]; targets: { targetId: string }[] };
      expect(st.inputs.map((i) => i.method)).toEqual(["Input.dispatchMouseEvent"]);
      expect(st.targets.map((t) => t.targetId)).toContain(targetId);
      // the keychain: the test home sets AGENTNET_MOCK_KEYCHAIN, a throwaway run has the switch by its option
      expect(st.args).toContain(MOCK_KEYCHAIN);
      expect(st.args).toContain("--remote-debugging-pipe");
    } finally { await run.quit(); }
    await Promise.race([run.exited, Bun.sleep(5000)]);
  }
  expect(existsSync(join(s.profileDir("fk"), "fake-chrome-args.json"))).toBe(true);
});

test("a throwaway launch has the mock keychain even when the test environment does not set it", async () => {
  const { chromeLauncher, MOCK_KEYCHAIN, keychain } = await import("../src/net/browser/chrome");
  const s = await import("../src/net/browser/store");
  const reachable = keychain.reachable; keychain.reachable = () => true; // no read of the host keychain
  if (!s.getBrowser("fk2")) s.addBrowser({ name: "fk2" });
  s.ensureFolders("fk2"); mkdirSync(s.profileDir("fk2"), { recursive: true });
  const was = process.env.AGENTNET_MOCK_KEYCHAIN; delete process.env.AGENTNET_MOCK_KEYCHAIN;
  try {
    const states: string[][] = [];
    for (const throwaway of [false, true]) {
      const run = await chromeLauncher.start({ profile: s.profileDir("fk2"), control: true, args: [], throwaway });
      try { states.push(((await run.cdp!.send("FakeChrome.state")) as { args: string[] }).args); } finally { await run.quit(); await Promise.race([run.exited, Bun.sleep(5000)]); }
    }
    expect(states[0]).not.toContain(MOCK_KEYCHAIN); // an account's profile keeps the login keychain
    expect(states[1]).toContain(MOCK_KEYCHAIN);
  } finally { keychain.reachable = reachable; if (was !== undefined) process.env.AGENTNET_MOCK_KEYCHAIN = was; }
});

test("a saved login needs the login keychain: with none reachable the start says one sentence, no Chrome starts, nothing prompts", async () => {
  const { keychainReachable, KEYCHAIN_SAID } = await import("../src/net/browser/chrome");
  const asked: string[][] = [];
  const run = (code: number) => (cmd: string[]) => { asked.push(cmd); return code; };
  if (process.platform === "darwin") {
    expect(keychainReachable(run(0))).toBe(true);
    expect(keychainReachable(run(36))).toBe(false);
    expect(asked[0]!.slice(0, 2)).toEqual(["/usr/bin/security", "show-keychain-info"]); // reads the settings: no prompt
  } else expect(keychainReachable(run(36))).toBe(true);
  expect(KEYCHAIN_SAID.split(". ").length).toBe(1);
});
