// A fake Chrome for tests. It speaks the part of the DevTools protocol that agentnet's browser code uses, over the control pipe
// (fd 3 reads, fd 4 writes, one JSON message per NUL byte). No window, no network, no keychain. It also writes the switches it got
// to `<profile>/fake-chrome-args.json`, and answers the made-up method `FakeChrome.state` with the switches and the recorded input.
import { existsSync, mkdirSync, writeFileSync, createReadStream, writeSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
const profile = argv.find((a) => a.startsWith("--user-data-dir="))?.slice("--user-data-dir=".length);
// Like Chrome 158 (G1097): with --no-startup-window a profile that ran before has no window, and a hidden page is refused for ever.
// A new profile works, because the first run opens a window by itself. A window is a page target (startup page) in this fake.
const usedBefore = !!profile && existsSync(join(profile, "fake-chrome-args.json"));
const noWindow = argv.includes("--no-startup-window") && usedBefore;
if (profile) { try { mkdirSync(profile, { recursive: true }); writeFileSync(join(profile, "fake-chrome-args.json"), JSON.stringify(argv)); } catch { /* a folder that cannot be written */ } }
process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));

/** A 1x1 JPEG: the picture of every page. */
export const FAKE_JPEG = Buffer.concat([Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64"), Buffer.from([0xff, 0xd9])]);

const STARTED = Date.now();
const portArg = argv.find((a) => a.startsWith("--remote-debugging-port="));
if (argv.includes("--remote-debugging-pipe") || portArg) {
  type Target = { targetId: string; type: string; url: string; title: string; browserContextId?: string; hidden: boolean; minimized?: boolean };
  const targets = new Map<string, Target>(), inputs: { method: string; params: unknown; sessionId?: string }[] = [], emulation: { method: string; params: unknown; sessionId?: string }[] = [], sessions = new Map<string, string>();
  let n = 0;
  // A start with no --no-startup-window opens a window: its startup page is a visible target (nativeSignIn closes it).
  if (!argv.includes("--no-startup-window")) targets.set("T0", { targetId: "T0", type: "page", url: "chrome://newtab/", title: "New Tab", hidden: false });
  // The line is the pipe, or with --remote-debugging-port a local websocket; GET /json/version names it, like Chrome.
  let sockets: { send(s: string): void }[] = [];
  const out = (m: unknown) => { if (portArg) { for (const w of sockets) w.send(JSON.stringify(m)); return; } try { writeSync(4, JSON.stringify(m) + "\0"); } catch { process.exit(0); } };
  const info = (t: Target) => ({ targetId: t.targetId, type: t.type, title: t.title, url: t.url, attached: false, canAccessOpener: false, ...(t.browserContextId ? { browserContextId: t.browserContextId } : {}) });
  const titleOf = (url: string) => (url === "about:blank" ? "" : "Fake page");
  const navigate = (t: Target, url: string, sessionId?: string) => {
    // A made-up site for the sign-in check: /account stays when the profile folder holds the file `fake-signed-in`, else it goes to /login.
    if (/^https?:\/\/[^/]+\/account(\?|$)/.test(url) && !(profile && existsSync(join(profile, "fake-signed-in")))) url = url.replace(/\/account.*$/, "/login?from=account");
    t.url = url; t.title = titleOf(url);
    const frameId = `F-${t.targetId}`, loaderId = `L${++n}`;
    queueMicrotask(() => {
      out({ method: "Page.frameNavigated", params: { frame: { id: frameId, loaderId, url, mimeType: "text/html" } }, ...(sessionId ? { sessionId } : {}) });
      out({ method: "Page.domContentEventFired", params: { timestamp: Date.now() / 1000 }, ...(sessionId ? { sessionId } : {}) });
      out({ method: "Page.loadEventFired", params: { timestamp: Date.now() / 1000 }, ...(sessionId ? { sessionId } : {}) });
      out({ method: "Target.targetInfoChanged", params: { targetInfo: info(t) } });
    });
    return { frameId, loaderId };
  };
  const targetOf = (sessionId?: string) => { const id = sessionId && sessions.get(sessionId); return id ? targets.get(id) : undefined; };
  const answer = (method: string, p: Record<string, any>, sessionId?: string): Record<string, unknown> => {
    // A test makes one method fail the way a real Chrome can refuse it: AGENTNET_FAKE_CDP_FAIL=Target.createTarget
    if (process.env.AGENTNET_FAKE_CDP_FAIL === method) throw { code: -32602, message: "Fake Chrome refuses this method" };
    switch (method) {
      case "Browser.getVersion": return { protocolVersion: "1.3", product: "FakeChrome/1.0", revision: "fake", userAgent: "FakeChrome/1.0", jsVersion: "fake" };
      case "Target.createBrowserContext": return { browserContextId: `CTX-${++n}` };
      case "Target.createTarget": {
        // Like Chrome 158: a hidden page is refused until the browser's remote debugging has started (AGENTNET_FAKE_HIDDEN_AFTER_MS after the start).
        if (p.hidden && noWindow) throw { code: -32000, message: "Hidden target can be created only when remote debugging is enabled" };
        if (p.hidden && Date.now() - STARTED < Number(process.env.AGENTNET_FAKE_HIDDEN_AFTER_MS ?? 0)) throw { code: -32000, message: "Hidden target can be created only when remote debugging is enabled" };
        const t: Target = { targetId: `T${++n}`, type: "page", url: "about:blank", title: "", hidden: !!p.hidden, ...(p.browserContextId ? { browserContextId: p.browserContextId } : {}) };
        targets.set(t.targetId, t);
        queueMicrotask(() => { out({ method: "Target.targetCreated", params: { targetInfo: info(t) } }); if (p.url && p.url !== "about:blank") navigate(t, p.url); });
        return { targetId: t.targetId };
      }
      case "Target.getTargets": return { targetInfos: [...targets.values()].map(info) };
      case "Target.attachToTarget": {
        const t = targets.get(p.targetId); if (!t) throw { code: -32602, message: "No target with given id found" };
        const sid = `S${++n}`; sessions.set(sid, t.targetId);
        queueMicrotask(() => out({ method: "Target.attachedToTarget", params: { sessionId: sid, targetInfo: { ...info(t), attached: true }, waitingForDebugger: false } }));
        return { sessionId: sid };
      }
      case "Target.closeTarget": {
        // Like Chrome 158 (measured): the last window closes, Chrome exits, and a hidden page (it has no window) goes with it.
        // A minimized window still counts as a window.
        const was = targets.get(p.targetId), ok = targets.delete(p.targetId);
        if (ok) queueMicrotask(() => out({ method: "Target.targetDestroyed", params: { targetId: p.targetId } }));
        if (ok && was && !was.hidden && ![...targets.values()].some((t) => t.type === "page" && !t.hidden)) setTimeout(() => process.exit(0), 5);
        return { success: ok };
      }
      case "Browser.getWindowForTarget": { const t = targets.get(p.targetId); if (!t || t.hidden) throw { code: -32000, message: "No window with given id found" }; return { windowId: Number(t.targetId.slice(1)) + 1000, bounds: { left: 22, top: 52, width: 1200, height: 953, windowState: "normal" } }; }
      case "Browser.setWindowBounds": { const t = [...targets.values()].find((x) => !x.hidden && Number(x.targetId.slice(1)) + 1000 === p.windowId); if (t) t.minimized = p.bounds?.windowState === "minimized"; return {}; }
      case "Page.navigate": { const t = targetOf(sessionId); if (!t) throw { code: -32000, message: "no page on this session" }; return navigate(t, String(p.url), sessionId); }
      case "Page.getLayoutMetrics": return { cssVisualViewport: { clientWidth: 1280, clientHeight: 900 }, layoutViewport: { clientWidth: 1280, clientHeight: 900 } };
      case "FakeChrome.openPopup": { // a page that opens another page: a visible window in real Chrome
        const t: Target = { targetId: `T${++n}`, type: "page", url: "about:blank", title: "", hidden: false }; targets.set(t.targetId, t);
        queueMicrotask(() => { out({ method: "Target.targetCreated", params: { targetInfo: info(t) } }); t.url = String(p.url); out({ method: "Target.targetInfoChanged", params: { targetInfo: info(t) } }); });
        return { targetId: t.targetId };
      }
      case "Page.captureScreenshot": return { data: FAKE_JPEG.toString("base64") };
      case "Runtime.evaluate": {
        const t = targetOf(sessionId), e = String(p.expression ?? "").trim();
        if (e.startsWith("({ ready:")) return { result: { type: "object", value: { ready: t ? "complete" : "loading", at: t?.url ?? "about:blank", status: 200 } } };
        const value = e === "location.href" || e === "document.location.href" ? t?.url : e === "document.title" ? t?.title : undefined;
        return value === undefined ? { result: { type: "undefined" } } : { result: { type: "string", value } };
      }
      case "Target.getTargetInfo": { const t = targets.get(p.targetId); if (!t) throw { code: -32602, message: "No target with given id found" }; return { targetInfo: info(t) }; }
      case "Browser.close": setTimeout(() => process.exit(0), 5); return {};
      case "FakeChrome.state": return { args: argv, inputs, emulation, targets: [...targets.values()].map((t) => ({ ...info(t), hidden: t.hidden, minimized: !!t.minimized })) };
      default:
        if (method.startsWith("Input.")) { inputs.push({ method, params: p, ...(sessionId ? { sessionId } : {}) }); return {}; }
        if (method.startsWith("Emulation.")) emulation.push({ method, params: p, ...(sessionId ? { sessionId } : {}) });
        return {}; // Page.enable, Emulation.*, Network.*, Fetch.*, Page.startScreencast (no frames), ...
    }
  };
  const handle = (m: { id?: number; method?: string; params?: Record<string, any>; sessionId?: string }) => {
    if (m.id === undefined || !m.method) return;
    // Like Chrome on Linux (measured, 159 headless and under Xvfb): a hidden page never answers a screenshot. AGENTNET_FAKE_HIDDEN_NO_SHOT=1
    if (m.method === "Page.captureScreenshot" && process.env.AGENTNET_FAKE_HIDDEN_NO_SHOT === "1" && targetOf(m.sessionId)?.hidden) return;
    try { out({ id: m.id, result: answer(m.method, m.params ?? {}, m.sessionId), ...(m.sessionId ? { sessionId: m.sessionId } : {}) }); }
    catch (e) { out({ id: m.id, error: { code: (e as any).code ?? -32000, message: (e as any).message ?? "failed" }, ...(m.sessionId ? { sessionId: m.sessionId } : {}) }); }
  };
  if (portArg) {
    Bun.serve({ hostname: "127.0.0.1", port: Number(portArg.split("=")[1]) || 0,
      fetch(r, server) { if (new URL(r.url).pathname === "/json/version") return Response.json({ webSocketDebuggerUrl: `ws://127.0.0.1:${server.port}/devtools/browser/fake` }); return server.upgrade(r) ? undefined : new Response("fake chrome", { status: 426 }); },
      websocket: { open(w) { sockets.push(w); }, close(w) { sockets = sockets.filter((x) => x !== w); }, message(_w, d) { let m = {}; try { m = JSON.parse(String(d)); } catch { /* skipped */ } handle(m); } } });
  } else {
    let buf = Buffer.alloc(0);
    createReadStream("", { fd: 3, autoClose: false }).on("data", (d) => {
      buf = Buffer.concat([buf, d as Buffer]);
      for (let i; (i = buf.indexOf(0)) >= 0;) {
        let m = {}; try { m = JSON.parse(buf.subarray(0, i).toString()); } catch { /* skipped */ }
        buf = buf.subarray(i + 1);
        handle(m);
      }
    }).on("close", () => process.exit(0));
  }
} else {
  setInterval(() => {}, 1 << 30); // a window with no control line stays until it is asked to end
}
