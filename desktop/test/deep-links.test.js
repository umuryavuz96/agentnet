// agentnet:// links: which addresses are links, where each one goes in the web app, and when the page can take it.
import { describe, expect, test } from "bun:test";
import { createDeepLinks, fromArgv, routeOf } from "../src/deep-links.js";
import { deepLink } from "../../src/core/deepLink.ts";
import { parseHash } from "../../web/src/router.ts";
import pkg from "../package.json";

describe("routeOf", () => {
  test("a chat, a work and a goal map to the web app's own addresses", () => {
    expect(routeOf("agentnet://chat/root")).toBe("#/agents?chat=root");
    expect(routeOf("agentnet://chat/web-dev-1/")).toBe("#/agents?chat=web-dev-1");
    expect(routeOf("agentnet://work/7")).toBe("#/works?work=7");
    expect(routeOf("agentnet://work/W7")).toBe("#/works?work=w7");
    expect(routeOf("agentnet://goal/G866")).toBe("#/works?work=g866");
    expect(routeOf("AGENTNET://goal/g866")).toBe("#/works?work=g866");
  });

  test("the web router reads each address back", () => {
    expect(parseHash(routeOf("agentnet://chat/root"))).toEqual({ page: "agents", query: { chat: "root" } });
    expect(parseHash(routeOf("agentnet://goal/G866"))).toEqual({ page: "works", query: { work: "g866" } });
  });

  test("anything else is no link", () => {
    for (const url of [
      "", "agentnet:", "agentnet://", "agentnet://chat", "agentnet://chat/", "agentnet://page/settings", "https://chat/root",
      "agentnet://chat/..", "agentnet://chat/%2e%2e", "agentnet://chat/../login", "agentnet://chat/a%2Fb", "agentnet://chat/a/b",
      "agentnet://work/../../login", "agentnet://chat/root?code=x", "agentnet://chat/root#/settings", "agentnet://chat/ro%22);alert(1)//",
      "agentnet://chat/%E0%A4", "agentnet://work/abc", "agentnet://work/g5", "agentnet://goal/866", "agentnet://goal/G", `agentnet://chat/${"a".repeat(300)}`,
      undefined, null,
    ]) expect(routeOf(url)).toBeNull();
  });

  test("the links the server prints are the links the app reads", () => {
    expect(deepLink("chat", "root")).toBe("agentnet://chat/root");
    expect(deepLink("work", 7)).toBe("agentnet://work/7");
    expect(deepLink("goal", 866)).toBe("agentnet://goal/G866");
    expect(deepLink("goal", "G866")).toBe("agentnet://goal/G866");
    for (const [kind, id] of [["chat", "root"], ["work", 7], ["goal", 866]]) expect(routeOf(deepLink(kind, id))).not.toBeNull();
    expect(() => deepLink("chat", "../x")).toThrow();
  });

  test("a second instance's arguments give the link", () => {
    expect(fromArgv(["/App/agentnet", "--flag", "agentnet://chat/root"])).toBe("agentnet://chat/root");
    expect(fromArgv(["/App/agentnet", "agentnet://nothing/x"])).toBeNull();
  });

  test("the built app declares the scheme", () => {
    expect(pkg.build.protocols).toEqual([{ name: "agentnet", schemes: ["agentnet"] }]);
  });
});

describe("opening", () => {
  const origin = "http://127.0.0.1:3096";
  function setup() {
    const run = [];
    let url = "", loading = true, window = null, ready = false;
    const win = { isDestroyed: () => false, webContents: { getURL: () => url, isLoadingMainFrame: () => loading, executeJavaScript: (code) => { run.push(code); return Promise.resolve(); } } };
    let shown = 0;
    const links = createDeepLinks({ app: { isReady: () => ready }, origin: () => origin, getWindow: () => window, showWindow: () => { shown++; window = win; } });
    return {
      links, run, shown: () => shown,
      ready: () => { ready = true; window = win; },
      // as Electron does it: inside `did-finish-load` the main frame still says it is loading
      load: (to) => { url = to; loading = true; links.flush({ loaded: true }); loading = false; },
      reloading: () => { loading = true; },
    };
  }

  test("a cold start keeps the link until the signed-in app is on screen", () => {
    const s = setup();
    expect(s.links.open("agentnet://chat/root")).toBe(true);
    expect(s.shown()).toBe(0); // before ready there is no window to show
    s.ready();
    s.load("file:///offline.html?state=starting");
    s.load(`${origin}/login`);
    s.load("https://example.com/");
    expect(s.run).toEqual([]);
    s.load(`${origin}/`);
    expect(s.run).toEqual(['location.hash = "#/agents?chat=root"']);
    s.load(`${origin}/`); // a reload does not open it again
    expect(s.run.length).toBe(1);
  });

  test("a running app shows its window and goes there at once", () => {
    const s = setup();
    s.ready();
    s.load(`${origin}/#/usage`);
    s.links.open("agentnet://goal/G5");
    expect(s.shown()).toBe(1);
    expect(s.run).toEqual(['location.hash = "#/works?work=g5"']);
  });

  test("a link during a load waits for the new page", () => {
    const s = setup();
    s.ready();
    s.load(`${origin}/`);
    s.reloading();
    s.links.open("agentnet://work/7");
    expect(s.run).toEqual([]);
    s.load(`${origin}/`);
    expect(s.run).toEqual(['location.hash = "#/works?work=7"']);
  });

  test("an unknown link does nothing", () => {
    const s = setup();
    s.ready();
    s.load(`${origin}/`);
    expect(s.links.open("agentnet://chat/..")).toBe(false);
    expect(s.shown()).toBe(0);
    expect(s.run).toEqual([]);
  });
});
