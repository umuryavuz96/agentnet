// AGENT-1244, page side: the row reads the one declared method (method.kind, localBrowser) and names no provider.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { hintOf, startFor } from "./providers";

const p = (kind: string, o: Record<string, unknown> = {}) => ({ method: { kind, label: "Sign in", hint: "H" }, localBrowser: false, ...o }) as never;
const start = (v: never, host: string) => startFor(v, host)?.start ?? null;

test("a paste-code provider with a local browser: paste-code from another device, oauth-browser only on the machine of the server", () => {
  const v = p("paste-code", { localBrowser: true });
  for (const h of ["mini.tail1234.ts.net", "192.168.1.5", "mini.local", "127.0.0.1.evil.test"]) expect(start(v, h), h).toBe("paste-code");
  for (const h of ["localhost", "127.0.0.1", "[::1]", "agentnet.localhost"]) expect(start(v, h), h).toBe("oauth-browser");
});

test("the local-browser button says 'this Mac only'; the other buttons keep the method label", () => {
  expect(startFor(p("paste-code", { localBrowser: true }), "localhost")?.label).toBe("Sign in (this Mac only)");
  expect(startFor(p("paste-code", { localBrowser: true }), "mini.local")?.label).toBe("Sign in");
});

test("a paste-code provider with no local browser keeps paste-code on every host; device-code too", () => {
  expect(start(p("paste-code"), "localhost")).toBe("paste-code");
  expect(start(p("device-code"), "localhost")).toBe("device-code");
  expect(start(p("device-code"), "mini.local")).toBe("device-code");
});

test("key, endpoint and redirect-to-server have no sign-in button here; a manual method has none either", () => {
  for (const k of ["key", "endpoint", "redirect-to-server"]) expect(start(p(k), "localhost"), k).toBeNull();
  expect(start(p("device-code", { method: { kind: "device-code", label: "x", manual: true } }), "localhost")).toBeNull();
});

test("the hint is the one method's hint, else its label", () => {
  expect(hintOf(p("key"))).toBe("H");
  expect(hintOf({ method: { kind: "key", label: "L" } } as never)).toBe("L");
});

test("the row names no provider and reads method.kind (no p.methods list)", () => {
  for (const f of ["Providers.vue", "providers.ts"]) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
    expect(src, f).not.toMatch(/\b(claude|codex|gemini|antigravity)\b/i);
    expect(src, f).not.toMatch(/p\.methods|\.methods\b/);
    expect(src, f).not.toMatch(/api-key/);
  }
  const vue = readFileSync(new URL("./Providers.vue", import.meta.url), "utf8");
  expect(vue).toContain("p.method.kind");
});

test("a loopback host that starts the local browser shows the local-browser hint, not the paste hint (AGENT-1258)", () => {
  const v = p("paste-code", { localBrowser: true, localBrowserHint: "A browser opens on this Mac." });
  expect(hintOf(v, "localhost")).toBe("A browser opens on this Mac.");
  expect(hintOf(v, "mini.local")).toBe("H");
  expect(hintOf(p("paste-code", { localBrowser: true }), "localhost")).toBe("H"); // no own hint: the method's hint stays
});
