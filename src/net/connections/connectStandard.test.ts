// AGENT-1244: one declared method per provider. Every Connect description has `method` (one kind of key | device-code | paste-code |
// redirect-to-server | endpoint), never a list; the view carries it; `api-key` is still read as `key` for one release.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { connectProviders } = await import("../../runtime");
const p = await import("./providers");
const KINDS = ["key", "device-code", "paste-code", "redirect-to-server", "endpoint"];
const FAKE = join(import.meta.dir, "fixtures", "fake-codex.sh");
const KEY = "AIzaSyFAKE-test-key-0123456789abcdef";
const keys = mkdtempSync(join(tmpdir(), "an-std-keys-")), keyFile = join(keys, "env");
const BINS = ["AGENTNET_CODEX_BIN", "AGENTNET_GEMINI_BIN", "AGENTNET_CLAUDE_BIN", "AGENTNET_ANTIGRAVITY_BIN"];
beforeAll(() => { for (const b of BINS) process.env[b] = FAKE; process.env.AGENTNET_KEYS_FILE = keyFile; writeFileSync(keyFile, `GEMINI_API_KEY=${KEY}\n`); p._setPs(async () => ""); });
afterEach(async () => { p.stopLogins(); await p.disconnectProvider("gemini"); });
afterAll(() => { for (const b of [...BINS, "AGENTNET_KEYS_FILE"]) delete process.env[b]; p._setPs(); });

const one = (kind: string) => connectProviders().find((c) => c.kind === kind)!;

test("every provider declares exactly one method of the new union, and no list", () => {
  const all = connectProviders();
  expect(all.length).toBe(5);
  for (const c of all) {
    expect((c as unknown as { methods?: unknown }).methods, c.kind).toBeUndefined();
    expect(KINDS, c.kind).toContain(c.method?.kind);
    expect(typeof c.method.label, c.kind).toBe("string");
  }
});

test("the kind of each provider: Claude and Antigravity paste-code, Codex device-code, Gemini key, the API endpoint", () => {
  expect(Object.fromEntries(connectProviders().map((c) => [c.kind, c.method.kind]))).toEqual({
    "claude-code": "paste-code", antigravity: "paste-code", codex: "device-code", gemini: "key", api: "endpoint",
  });
});

test("oauth-browser is no method: it is the localBrowser of a paste-code description, with its own command", () => {
  for (const k of ["claude-code", "antigravity"]) {
    const c = one(k);
    expect(c.paste?.localBrowser?.argv({}), k).toEqual(expect.arrayContaining(["login"].filter(() => k === "antigravity")));
    expect(typeof c.paste?.localBrowser?.argv, k).toBe("function");
  }
  for (const k of ["codex", "gemini", "api"]) expect(one(k).paste?.localBrowser, k).toBeUndefined();
});

test("the view: method, localBrowser, and methods kept as [method] for one release", async () => {
  const v = await p.listProviders();
  for (const x of v) {
    expect(x.method.kind, x.kind).toBe(one(x.kind).method.kind);
    expect(x.methods, x.kind).toEqual([x.method]);
    expect(x.localBrowser, x.kind).toBe(x.kind === "claude-code" || x.kind === "antigravity");
  }
});

test("method: key starts the Gemini key sign-in; the old word api-key still does, as an alias", async () => {
  const a = await p.startProvider("gemini", { method: "key", from: "env" });
  expect(a.status).toEqual({ connected: true, account: "API key" });
  await p.disconnectProvider("gemini");
  const b = await p.startProvider("gemini", { method: "api-key", key: KEY });
  expect(b.status).toEqual({ connected: true, account: "API key" });
  await p.disconnectProvider("gemini");
  const c = await p.startProvider("gemini", { from: "env" });
  expect(c.status.connected).toBe(true);
});

test("a method the provider does not declare is refused (422); oauth-browser is accepted only where a local browser is declared", async () => {
  expect(await p.startProvider("codex", { method: "key" }).catch((e: { status: number }) => e.status)).toBe(422);
  expect(await p.startProvider("codex", { method: "api-key" }).catch((e: { status: number }) => e.status)).toBe(422);
  expect(await p.startProvider("codex", { method: "oauth-browser" }).catch((e: { status: number }) => e.status)).toBe(422);
  expect(await p.startProvider("gemini", { method: "oauth-browser" }).catch((e: { status: number }) => e.status)).toBe(422);
  expect(await p.startProvider("gemini", { method: "paste-code" }).catch((e: { status: number }) => e.status)).toBe(422);
});

test("the server's sign-in code names no provider: the method comes from the description", async () => {
  const { readFileSync } = await import("node:fs");
  const code = readFileSync(join(import.meta.dir, "providers.ts"), "utf8").split("\n").filter((l) => !/^\s*(\/\/|\/?\*)/.test(l)).map((l) => l.replace(/\s\/\/.*$/, "")).join("\n");
  expect(code).not.toMatch(/\b(claude|codex|gemini|antigravity)\b/i);
});
