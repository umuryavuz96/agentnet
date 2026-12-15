// The native sign-in (nativeSignin.ts) on the FAKE Chrome (test/fixtures/fake-chrome): a hidden page, a screenshot loop for the
// picture, Input.* for the owner, the page's own visits for the end check. No real Chrome starts.
import { afterAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const { chromeLauncher } = await import("./chrome");
const { nativeSignIn, CHAIN_END } = await import("./nativeSignin");
const s = await import("./store");
const { ownerEvents } = await import("./watch");

const runs: { quit(): Promise<void> }[] = [];
afterAll(async () => { for (const r of runs) await r.quit().catch(() => {}); rmSync(s.browsersDir(), { recursive: true, force: true }); });
async function start(name: string, shotMs = 30) {
  if (!s.getBrowser(name)) s.addBrowser({ name }); s.ensureFolders(name);
  const raw = await chromeLauncher.start({ profile: s.profileDir(name), control: true, args: [], window: true, port: true }); // like the sign-in starts (holder.ts)
  const run = await nativeSignIn(raw, "http://shop.test/login", false, shotMs); runs.push(run);
  return { run, cdp: raw.cdp! };
}
const state = async (cdp: Awaited<ReturnType<typeof start>>["cdp"]) => await cdp.send("FakeChrome.state") as { inputs: { method: string; params: Record<string, any> }[]; emulation: { method: string; params: Record<string, any>; sessionId?: string }[]; targets: { targetId: string; url: string }[] };

test("the page is a hidden target: no window, the start page loads in it", async () => {
  const { cdp } = await start("n-hidden");
  const st = await state(cdp);
  expect(st.targets.map((t) => t.url).sort()).toEqual(["chrome://newtab/", "http://shop.test/login"]); // the minimized startup window stays (G1097)
  const log = (await Bun.file(`${s.profileDir("n-hidden")}/fake-chrome-args.json`).json()) as string[];
  // G1152: with the pipe navigator.webdriver is true and Google refuses Next. The window uses a local port; no switch hides the mark.
  // a named port: port 0 also sets the mark (Chrome 159, measured)
  expect(log.filter((a) => /^--remote-debugging-port=[1-9]\d*$/.test(a)).length).toBe(1);
  expect(log).not.toContain("--remote-debugging-pipe");
  expect(log.some((a) => /AutomationControlled/.test(a))).toBe(false);
  expect(log.some((a) => a.startsWith("--headless"))).toBe(false); // no switch hides it: only the hidden target has no window
});

test("the hidden page is made visible and focused, or a page that waits for focus or frames ignores the owner's Next (G1152)", async () => {
  // Measured on real Chrome 159: a hidden target has visibilityState "hidden", hasFocus() false, and requestAnimationFrame stalls until a screenshot is taken.
  // Emulation.setFocusEmulationEnabled makes all three normal. Without it a service's Next gets the click and shows nothing.
  const { cdp } = await start("n-focus");
  const st = await state(cdp);
  const main = st.targets.find((t) => t.url === "http://shop.test/login")!;
  const on = st.emulation.find((e) => e.method === "Emulation.setFocusEmulationEnabled");
  expect(on?.params).toEqual({ enabled: true });
  expect(on?.sessionId).toBeDefined();
  expect(main).toBeDefined();
});

test("the picture is a screenshot loop that runs only while somebody watches, and ends with the sign-in", async () => {
  const { run } = await start("n-pic");
  const frames: Uint8Array[] = []; let ended = false;
  const stop = run.screen!.watch((j) => frames.push(j), () => { ended = true; });
  await sleep(150); stop();
  expect(frames.length).toBeGreaterThanOrEqual(1);
  expect([frames[0]![0], frames[0]![1]]).toEqual([0xff, 0xd8]); // a JPEG
  expect(frames.length).toBe(1); // the fake's page never changes: the same picture is sent once
  const watch2 = run.screen!.watch(() => {}, () => { ended = true; });
  await run.quit(); watch2();
  expect(ended).toBe(true);
});

test("the owner's mouse, text and keys reach the page as Input.* on its own session", async () => {
  const { run, cdp } = await start("n-in");
  const events = ownerEvents({ events: [{ kind: "mouse", action: "down", x: 0.5, y: 0.25 }, { kind: "mouse", action: "up", x: 0.5, y: 0.25 }, { kind: "text", text: "a" }, { kind: "key", action: "down", key: "Enter", code: "Enter" }] })!;
  expect(events).not.toBeNull();
  await run.screen!.input(events);
  const st = await state(cdp);
  expect(st.inputs.map((i) => i.method)).toEqual(["Input.dispatchMouseEvent", "Input.dispatchMouseEvent", "Input.insertText", "Input.dispatchKeyEvent"]);
  expect(st.inputs[0]!.params).toMatchObject({ type: "mousePressed", x: 640, y: 225, button: "left" }); // places 0..1 of the 1280x900 page
});

test("visits come from the page's own navigations, each a chain end; a popup is closed and its address loads in the hidden page", async () => {
  const { run, cdp } = await start("n-visit");
  await sleep(50);
  const since = Date.now() - 1;
  await cdp.send("FakeChrome.openPopup", { url: "http://id.test/consent" });
  await sleep(100);
  const seen = await run.visits!(0);
  expect(seen.map((v) => v.url)).toEqual(["http://shop.test/login", "http://id.test/consent"]);
  expect(seen.every((v) => v.t === CHAIN_END)).toBe(true);
  expect((await run.visits!(Date.now() + 1000))).toEqual([]);
  expect((await run.visits!(since)).length).toBeGreaterThanOrEqual(1);
  const st = await state(cdp);
  expect(st.targets.map((t) => t.url).sort()).toEqual(["chrome://newtab/", "http://id.test/consent"]); // the popup's target is gone: the startup page and the hidden page stay
});

test("when Chrome ends, the picture ends and the input does nothing", async () => {
  const { run, cdp } = await start("n-end");
  let ended = false; run.screen!.watch(() => {}, () => { ended = true; });
  await run.quit();
  expect(ended).toBe(true);
  await run.exited;
  await run.screen!.input([{ kind: "text", text: "x" }]); // no throw
  void cdp;
});

test("a Chrome that refuses the hidden page until its remote debugging has started: the call goes again (G940)", async () => {
  process.env.AGENTNET_FAKE_HIDDEN_AFTER_MS = "700";
  try {
    if (!s.getBrowser("n-late")) s.addBrowser({ name: "n-late" }); s.ensureFolders("n-late");
    const raw = await chromeLauncher.start({ profile: s.profileDir("n-late"), control: true, args: [] });
    const run = await nativeSignIn(raw, "http://shop.test/login", false, 30); runs.push(run);
    expect((await state(raw.cdp!)).targets.length).toBe(1);
    // with no time to wait, the refusal is the error: the owner reads Chrome's own words
    if (!s.getBrowser("n-late2")) s.addBrowser({ name: "n-late2" }); s.ensureFolders("n-late2");
    const raw2 = await chromeLauncher.start({ profile: s.profileDir("n-late2"), control: true, args: [] }); runs.push(raw2);
    await expect(nativeSignIn(raw2, "http://shop.test/login", false, 30, 0)).rejects.toThrow(/Hidden target can be created only when remote debugging is enabled/);
  } finally { delete process.env.AGENTNET_FAKE_HIDDEN_AFTER_MS; }
});

test("a profile that ran before: the sign-in start still gets its hidden page, and no startup window stays (G1097)", async () => {
  // Chrome 158 refuses a hidden page for ever when it starts with --no-startup-window on a profile that ran before.
  // The first run of a profile opens a window by itself, so only the second sign-in in a browser failed.
  const { holderOf, configureBrowsers } = await import("./holder");
  // The holder keeps the launcher of the last test file in this process; a stand-in answers {} to FakeChrome.state (Linux CI order).
  configureBrowsers({ launcher: chromeLauncher });
  if (!s.getBrowser("n-again")) s.addBrowser({ name: "n-again" }); s.ensureFolders("n-again");
  const h = holderOf("n-again");
  try {
  const first = await h.openWindow(["http://shop.test/login"]); await first.quit(); h.signInOver();
  const second = await h.openWindow(["http://shop.test/login"]); runs.push(second);
  const st = await (second.cdp as NonNullable<typeof second.cdp>).send("FakeChrome.state") as { args: string[]; targets: { type: string; url: string; hidden: boolean; minimized: boolean }[] };
  expect(st.targets.filter((t) => t.type === "page").map((t) => t.url).sort()).toEqual(["chrome://newtab/", "http://shop.test/login"]); // the startup window stays: it was the last window
  expect(st.args).not.toContain("--no-startup-window");
  } finally { h.signInOver(); } // a failed check must not leave this browser in the sign-in state for the next test file
});

test("the startup window is minimized, never closed: closing the last window ends Chrome and the hidden page with it (G1097)", async () => {
  const { cdp } = await start("n-last");
  const st = await cdp.send("FakeChrome.state") as { targets: { url: string; hidden: boolean; minimized: boolean }[] };
  expect(st.targets.find((t) => !t.hidden)!.minimized).toBe(true);
  await sleep(150);
  expect(((await cdp.send("FakeChrome.state")) as { targets: unknown[] }).targets.length).toBe(2); // Chrome is still up
  // The fake models the real exit: the last window closes, Chrome ends.
  const life = new Promise<boolean>((r) => { cdp.send("Target.closeTarget", { targetId: "T0" }).catch(() => {}); setTimeout(() => r(true), 500); });
  await life;
  await expect(cdp.send("FakeChrome.state")).rejects.toThrow();
});

test("a hidden page that never gives a picture (Chrome 159 on Linux, G1100): the sign-in page is a normal page, and the picture runs", async () => {
  process.env.AGENTNET_FAKE_HIDDEN_NO_SHOT = "1";
  try {
    if (!s.getBrowser("n-noshot")) s.addBrowser({ name: "n-noshot" }); s.ensureFolders("n-noshot");
    const raw = await chromeLauncher.start({ profile: s.profileDir("n-noshot"), control: true, args: [], window: true });
    const run = await nativeSignIn(raw, "http://shop.test/login", false, 30, 10_000, 100); runs.push(run);
    const st = await state(raw.cdp!) as unknown as { targets: { url: string; hidden: boolean }[] };
    const page = (await raw.cdp!.send("FakeChrome.state") as { targets: { url: string; hidden: boolean }[] }).targets.find((t) => t.url === "http://shop.test/login")!;
    expect(page.hidden).toBe(false);
    expect(st.targets.filter((t) => t.url === "http://shop.test/login").length).toBe(1); // the hidden one is closed
    const frames: Uint8Array[] = []; const stop = run.screen!.watch((j) => frames.push(j), () => {});
    await sleep(150); stop();
    expect(frames.length).toBe(1);
  } finally { delete process.env.AGENTNET_FAKE_HIDDEN_NO_SHOT; }
});
