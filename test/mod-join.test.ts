// A Claude Code session the owner started himself (no AGENTNET_TOKEN_FILE) joins on this machine with the owner's local
// credential, as one member row, and then reports its hook runs like any agent. Loopback only; another host never gets a token.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "an-modjoin-"));
const rootFile = join(dir, "root.token"), memberFile = join(dir, "member.token");
writeFileSync(rootFile, "ROOT"); writeFileSync(memberFile, "MEMBER");
let n = 0;
async function host(env: Record<string, string>, files: Record<string, string> = { [rootFile]: "ROOT", [memberFile]: "MEMBER" }) {
  const { register } = await import(`../plugin/claude/hooks/register.ts?j=${++n}`);
  const handlers: Record<string, ((...a: unknown[]) => Promise<unknown>)[]> = {}, calls: { path: string; auth: string; body: unknown }[] = [];
  register((name: string, ...rest: unknown[]) => { (handlers[name] ??= []).push(rest.at(-1) as never); });
  const $ = {
    env: { get: async (k: string) => env[k] ?? null }, fs: { read: async (f: string) => { if (!(f in files)) throw new Error("ENOENT"); return files[f]!; } },
    session: { id: async () => "abcdef12-0000", model: async () => "m", version: async () => ({ version: "2.1.334" }), append: async () => {} },
    process: { run: async () => ({ stdout: "4242\n" }) }, prompt: { submit: async () => ({}) }, turn: { abort: async () => {} }, ui: { status: () => {}, log: () => {} },
    tool: { register: async () => {} }, state: { get: async () => ({ value: undefined }), set: async () => {} },
    clock: { after: () => {}, sleep: async () => {} },
    http: { fetch: async (url: string, init?: { headers?: Record<string, string>; body?: string }) => {
      const path = url.replace(/^.*\/agentnet/, "").split("?")[0]!;
      calls.push({ path, auth: init?.headers?.authorization ?? "", body: init?.body ? JSON.parse(init.body) : null });
      const text = path === "/spawn" ? JSON.stringify({ token_file: memberFile, name: "terminal-abcdef12" }) : "{}";
      return { ok: true, status: 200, text };
    } },
  };
  return { $, calls, start: (e: Record<string, unknown> = { isInteractive: true }) => handlers["session.start"]![0]!($, e, async (x: unknown) => x) as Promise<unknown>, handlers };
}
const LOOP = "http://127.0.0.1:3096/api/v1/agentnet";

describe("a session without an agentnet token joins on loopback", () => {
  test("it registers one member row with the owner's credential, then speaks as that member", async () => {
    const h = await host({ AGENTNET_ROOT_TOKEN_FILE: rootFile, AGENTNET_URL: LOOP });
    await h.start(); await Bun.sleep(30);
    const sp = h.calls.find((c) => c.path === "/spawn")!;
    expect(sp.auth).toBe("Bearer ROOT");
    expect(sp.body).toMatchObject({ kind: "member", boss: "root", name: "terminal-abcdef12" });
    const hello = h.calls.find((c) => c.path === "/hello")!;
    expect(hello.auth).toBe("Bearer MEMBER"); // the credential of the owner is used once, never for the session's own calls
    expect(h.calls.filter((c) => c.auth === "Bearer ROOT")).toHaveLength(1);
  });
  test("a hook run is told to the service as the member's activity", async () => {
    const h = await host({ AGENTNET_ROOT_TOKEN_FILE: rootFile, AGENTNET_URL: LOOP });
    await h.start(); await Bun.sleep(30);
    await h.handlers["classic.UserPromptSubmit"]![0]!(h.$, {}, async () => { await Bun.sleep(5); return {}; });
    const act = h.calls.filter((c) => c.path === "/activity");
    expect((act[0]!.body as { spans: { event: string }[] }).spans[0]!.event).toBe("UserPromptSubmit");
    expect(act[0]!.auth).toBe("Bearer MEMBER");
  });
  test("a print-mode run (claude -p: the triage hook's, a script's) never joins", async () => {
    const h = await host({ AGENTNET_ROOT_TOKEN_FILE: rootFile, AGENTNET_URL: LOOP });
    await h.start({ isInteractive: false }); await Bun.sleep(30);
    expect(h.calls).toHaveLength(0);
    await h.start({}); await Bun.sleep(30);
    expect(h.calls).toHaveLength(0);
  });
  test("another host: no token is sent, the session stays inert", async () => {
    const h = await host({ AGENTNET_ROOT_TOKEN_FILE: rootFile, AGENTNET_URL: "http://example.com/api/v1/agentnet" });
    await h.start(); await Bun.sleep(30);
    expect(h.calls).toHaveLength(0);
  });
  test("no credential file on this machine: inert, nothing is sent", async () => {
    const h = await host({ AGENTNET_ROOT_TOKEN_FILE: join(dir, "none"), AGENTNET_URL: LOOP }, {});
    await h.start(); await Bun.sleep(30);
    expect(h.calls).toHaveLength(0);
  });
  test("an agent the service started keeps its own token and never touches the owner's credential", async () => {
    const h = await host({ AGENTNET_TOKEN_FILE: memberFile, AGENTNET_ROOT_TOKEN_FILE: rootFile, AGENTNET_URL: LOOP });
    await h.start(); await Bun.sleep(30);
    expect(h.calls.some((c) => c.auth === "Bearer ROOT" || c.path === "/spawn")).toBe(false);
  });
});
