// AGENT-1244: one declared method per provider. Every Connect description has `method` (one kind of key | device-code | paste-code |
// redirect-to-server | endpoint), never a list; the view carries it; `api-key` is still read as `key` for one release.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

const { connectProviders } = await import("../../runtime");
const p = await import("./providers");
const KINDS = ["key", "device-code", "paste-code", "redirect-to-server", "endpoint"];
const FAKE = join(import.meta.dir, "fixtures", "fake-codex.sh");
const BINS = ["AGENTNET_CODEX_BIN", "AGENTNET_CLAUDE_BIN", "AGENTNET_ANTIGRAVITY_BIN"];
beforeAll(() => { for (const b of BINS) process.env[b] = FAKE; p._setPs(async () => ""); });
afterEach(() => { p.stopLogins(); });
afterAll(() => { for (const b of BINS) delete process.env[b]; p._setPs(); });

const one = (kind: string) => connectProviders().find((c) => c.kind === kind)!;

test("every provider declares exactly one method of the new union, and no list", () => {
  const all = connectProviders();
  expect(all.length).toBe(4);
  for (const c of all) {
    expect((c as unknown as { methods?: unknown }).methods, c.kind).toBeUndefined();
    expect(KINDS, c.kind).toContain(c.method?.kind);
    expect(typeof c.method.label, c.kind).toBe("string");
  }
});

test("the kind of each provider: Claude and Antigravity paste-code, Codex device-code, the API endpoint", () => {
  expect(Object.fromEntries(connectProviders().map((c) => [c.kind, c.method.kind]))).toEqual({
    "claude-code": "paste-code", antigravity: "paste-code", codex: "device-code", api: "endpoint",
  });
});

test("oauth-browser is no method: it is the localBrowser of a paste-code description, with its own command", () => {
  for (const k of ["claude-code", "antigravity"]) {
    const c = one(k);
    expect(c.paste?.localBrowser?.argv({}), k).toEqual(expect.arrayContaining(["login"].filter(() => k === "antigravity")));
    expect(typeof c.paste?.localBrowser?.argv, k).toBe("function");
  }
  for (const k of ["codex", "api"]) expect(one(k).paste?.localBrowser, k).toBeUndefined();
});

test("the view: method, localBrowser, and methods kept as [method] for one release", async () => {
  const v = await p.listProviders();
  for (const x of v) {
    expect(x.method.kind, x.kind).toBe(one(x.kind).method.kind);
    expect(x.methods, x.kind).toEqual([x.method]);
    expect(x.localBrowser, x.kind).toBe(x.kind === "claude-code" || x.kind === "antigravity");
  }
});

test("a method the provider does not declare is refused (422); oauth-browser is accepted only where a local browser is declared", async () => {
  expect(await p.startProvider("codex", { method: "key" }).catch((e: { status: number }) => e.status)).toBe(422);
  expect(await p.startProvider("codex", { method: "api-key" }).catch((e: { status: number }) => e.status)).toBe(422);
  expect(await p.startProvider("codex", { method: "oauth-browser" }).catch((e: { status: number }) => e.status)).toBe(422);
  expect(await p.startProvider("api", { method: "paste-code" }).catch((e: { status: number }) => e.status)).toBe(422);
});

test("the server's sign-in code names no provider: the method comes from the description", async () => {
  const { readFileSync } = await import("node:fs");
  const code = readFileSync(join(import.meta.dir, "providers.ts"), "utf8").split("\n").filter((l) => !/^\s*(\/\/|\/?\*)/.test(l)).map((l) => l.replace(/\s\/\/.*$/, "")).join("\n");
  expect(code).not.toMatch(/\b(claude|codex|gemini|antigravity)\b/i);
});
