// The desktop shell's rules that need no Electron: links, window memory, the server's address (service: service.test.js).
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { originOf, redact } from "../src/server.js";
import { isExternal, sameOrigin } from "../src/links.js";
import { restore } from "../src/window-state.js";

const dir = mkdtempSync(join(tmpdir(), "agentnet-desktop-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("links", () => {
  const origin = "http://127.0.0.1:3096";
  test("only the server's own origin stays in the app", () => {
    expect(sameOrigin(`${origin}/login?code=x`, origin)).toBe(true);
    for (const url of ["http://127.0.0.1:3097/", "http://localhost:3096/", "https://example.com/", "file:///etc/hosts", "data:text/html,x", "nonsense"]) expect(sameOrigin(url, origin)).toBe(false);
  });
  test("only web and mail links reach the default apps", () => {
    for (const url of ["https://example.com", "http://example.com", "mailto:a@example.com"]) expect(isExternal(url)).toBe(true);
    for (const url of ["file:///etc/hosts", "javascript:alert(1)", "vscode://x", "", "about:blank"]) expect(isExternal(url)).toBe(false);
  });
});

describe("window memory", () => {
  const screen = [{ x: 0, y: 25, width: 1920, height: 1055 }];
  test("a saved place comes back", () => {
    expect(restore(JSON.stringify({ bounds: { x: 100, y: 80, width: 1200, height: 800 }, maximized: false }), screen)).toEqual({ x: 100, y: 80, width: 1200, height: 800, maximized: false });
  });
  test("a place on a screen that is gone is centred, the size stays", () => {
    expect(restore(JSON.stringify({ bounds: { x: 4000, y: 80, width: 1200, height: 800 } }), screen)).toEqual({ width: 1200, height: 800, maximized: false });
  });
  test("no file or a broken one gives the default", () => {
    for (const text of ["", "{", "{}", '{"bounds":{"x":"a"}}']) expect(restore(text, screen)).toEqual({ width: 1440, height: 900, maximized: false });
  });
});

describe("server", () => {
  test("the config file sets the port, the environment wins", () => {
    const home = join(dir, "cfg");
    mkdirSync(join(home, "config"), { recursive: true });
    writeFileSync(join(home, "config", "env"), "AGENTNET_PORT=4111\n");
    expect(originOf({ AGENTNET_HOME: home })).toBe("http://127.0.0.1:4111");
    expect(originOf({ AGENTNET_HOME: home, AGENTNET_PORT: "4222" })).toBe("http://127.0.0.1:4222");
  });

  test("sign-in codes are cut from output", () => {
    expect(redact("sign in at http://127.0.0.1:1/login?code=abc_DEF-1")).toBe("sign in at http://127.0.0.1:1/login?code=…");
  });
});
