// The owner's sign-in in native Chrome (spec docs/plans/browser-native-2026-12-14.md section 5): Chrome runs with the control pipe, the
// page is a HIDDEN target (Target.createTarget {hidden: true}: no window, no Dock icon). The picture is a Page.captureScreenshot loop
// (a screencast gives no frame on a hidden target); the owner's input is Input.* on that target. The visits for the end check come from
// the page's own navigations, not from Chrome's history file. A page that opens another page (a "sign in with" popup) would get a window:
// it is closed and its address loads in the hidden target.
import { logEvent } from "../../core/logger";
import type { Cdp, Launched, Screen } from "./types";
import { dispatchOwnerEvents, type OwnerEvent } from "./watch";

/** Chrome's mark of the last visit of a navigation (ui::PAGE_TRANSITION_CHAIN_END). Every committed navigation of this page is one. */
export const CHAIN_END = 0x20000000;
export const SIGNIN_SIZE = { width: 1280, height: 900 };
export const SHOT_MS = 500;

/** Chrome answers on its control line before its remote debugging has started, and until then it refuses a hidden page with this text
 *  (the T1 spike waited 1.5 s before its first call). The call goes again until Chrome accepts it or `ms` have passed; any other error stops at once. */
export const HIDDEN_REFUSED = /Hidden target can be created only when remote debugging is enabled/;
export const HIDDEN_WAIT_MS = 10_000, HIDDEN_AGAIN_MS = 200;
async function createHiddenTarget(cdp: Cdp, ms: number): Promise<string> {
  const end = Date.now() + ms;
  for (;;) {
    try { return String(((await cdp.send("Target.createTarget", { url: "about:blank", hidden: true, ...SIGNIN_SIZE })) as { targetId: string }).targetId); }
    catch (e) { if (!HIDDEN_REFUSED.test((e as Error).message) || Date.now() >= end) throw e; await Bun.sleep(HIDDEN_AGAIN_MS); }
  }
}

/** A hidden page that gives no picture: Chrome 159 on Linux (headless and under Xvfb, measured G1100) never answers Page.captureScreenshot on
 *  a hidden target, while a normal target answers in under 100 ms. The first picture is asked for with this bound; no answer means the page
 *  is a normal one in its own window instead (nobody sees a window on a server with no screen). */
export const PROBE_MS = 3000;
async function shows(cdp: Cdp, session: string, ms: number): Promise<boolean> {
  const answered = cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 10 }, session).then(() => true, () => false);
  return Promise.race([answered, Bun.sleep(ms).then(() => false)]);
}

/** Chrome (started with the control pipe, on the saved folder) turned into a sign-in browser: `screen` and `visits` are the seam that signin.ts reads. */
export async function nativeSignIn(run: Launched, startUrl: string, mac: boolean, shotMs = SHOT_MS, hiddenWaitMs = HIDDEN_WAIT_MS, probeMs = PROBE_MS): Promise<Launched> {
  const cdp = run.cdp!;
  const visits: { url: string; t: number; at: number }[] = [];
  const viewers = new Set<{ frame: (jpeg: Uint8Array) => void; end: () => void }>();
  let closed = false, main = "", session = "", timer: ReturnType<typeof setInterval> | null = null, shooting = false, last = "";

  const off = cdp.on((m) => {
    const p = (m.params ?? {}) as Record<string, any>;
    if (m.method === "Page.frameNavigated" && m.sessionId === session && !p.frame?.parentId && typeof p.frame?.url === "string") visits.push({ url: p.frame.url, t: CHAIN_END, at: Date.now() });
    else if (m.method === "Page.navigatedWithinDocument" && m.sessionId === session && typeof p.url === "string") visits.push({ url: p.url, t: CHAIN_END, at: Date.now() });
    else if ((m.method === "Target.targetCreated" || m.method === "Target.targetInfoChanged") && p.targetInfo?.type === "page" && p.targetInfo.targetId !== main) {
      const { targetId, url } = p.targetInfo as { targetId: string; url: string };
      if (!/^https?:/.test(url)) return; // a blank page of a popup: its address comes in the next message
      void cdp.send("Target.closeTarget", { targetId }).catch(() => {});
      if (session) void cdp.send("Page.navigate", { url }, session).catch(() => {});
    } else if (m.method === "Target.targetDestroyed" && p.targetId === main) end();
  });
  function end() { if (closed) return; closed = true; off(); if (timer) clearInterval(timer); timer = null; for (const v of [...viewers]) { viewers.delete(v); try { v.end(); } catch { /* gone */ } } }
  void run.exited.then(end);

  await cdp.send("Target.setDiscoverTargets", { discover: true });
  main = await createHiddenTarget(cdp, hiddenWaitMs);
  // The start had a window (chrome.ts NO_WINDOW says why). It stays: the hidden page has no window, so closing the last window ends
  // Chrome (measured on Chrome 158, new and used profile: gone after 2 s). The startup window is minimized, so the owner sees no window.
  const targetInfos = ((await cdp.send("Target.getTargets")) as { targetInfos?: { targetId: string; type: string }[] }).targetInfos ?? [];
  for (const t of targetInfos) {
    if (t.type !== "page" || t.targetId === main) continue;
    try {
      const w = (await cdp.send("Browser.getWindowForTarget", { targetId: t.targetId })) as { windowId: number };
      await cdp.send("Browser.setWindowBounds", { windowId: w.windowId, bounds: { windowState: "minimized" } });
    } catch { /* no window to hide: nothing shows */ }
  }
  const attach = async () => {
    session = String(((await cdp.send("Target.attachToTarget", { targetId: main, flatten: true })) as { sessionId: string }).sessionId);
    await cdp.send("Page.enable", {}, session);
    // A hidden target reports visibilityState "hidden" and hasFocus() false, and its requestAnimationFrame waits for a screenshot (measured, G1152):
    // a page that gates its Next on visibility, focus or frames takes the click and does nothing. Focus emulation makes the page visible and focused.
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, session);
    await cdp.send("Emulation.setDeviceMetricsOverride", { ...SIGNIN_SIZE, deviceScaleFactor: 1, mobile: false }, session);
  };
  await attach();
  if (!(await shows(cdp, session, probeMs))) { // a hidden page with no picture: use a normal page in a window of its own
    const gone = main; main = "";
    await cdp.send("Target.closeTarget", { targetId: gone }).catch(() => {});
    main = String(((await cdp.send("Target.createTarget", { url: "about:blank", newWindow: true })) as { targetId: string }).targetId);
    await attach();
    logEvent("info", "browser sign-in page is a normal page: the hidden page gave no picture", { pid: run.pid });
  }
  await cdp.send("Page.navigate", { url: startUrl }, session);

  const shoot = async () => {
    if (shooting || closed || !viewers.size) return;
    shooting = true;
    try { const r = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 70 }, session); if (typeof r.data === "string" && r.data !== last) { last = r.data; const jpeg = Buffer.from(r.data, "base64"); for (const v of viewers) v.frame(jpeg); } }
    catch { /* the page ends; end() ends the viewers */ } finally { shooting = false; }
  };
  const screen: Screen = {
    watch(frame, done) {
      if (closed) { done(); return () => {}; }
      const v = { frame, end: done }; viewers.add(v);
      if (viewers.size === 1) { last = ""; timer = setInterval(() => void shoot(), shotMs); (timer as { unref?: () => void }).unref?.(); void shoot(); }
      return () => { if (!viewers.delete(v)) return; if (!viewers.size && timer) { clearInterval(timer); timer = null; } };
    },
    async input(events: OwnerEvent[]) { if (!closed) await dispatchOwnerEvents(cdp as Cdp, session, events, mac, () => !closed); },
  };
  return {
    ...run,
    screen,
    visits: async (since) => visits.filter((v) => v.at >= since).map(({ url, t }) => ({ url, t })),
    quit: async () => { end(); logEvent("info", "browser sign-in page closed", { pid: run.pid }); await run.quit(); },
  };
}
