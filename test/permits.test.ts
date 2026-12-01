// Permission prompts in the owner's chat: the agent posts the ask, only the owner's tap answers it.
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import type { Env } from "../src/core/http";
import { LOOP, rootToken } from "./helpers";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-permit-"));
const p = await import("../src/net/permits");
const { buildApp, makeFetch } = await import("../src/server");
const rt = await import("../src/net/routes");
const { ownerChatRoutes } = await import("../src/net/ownerChat");
const st = await import("../src/net/store");
{ const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../src/core/db"); useDatabase(new Database(":memory:")); st._reset(); }
const f = makeFetch(buildApp());
const ROOT_T = await rootToken();
const OWNER = (await Bun.file(join((await import("../src/core/config")).ROOT, "run", "panel.token")).text()).trim(); // what the owner's page may carry
const mine = rt.createAgent({ name: "pm-1", boss: "root", job: "t", by: "test" }).token;
const other = rt.createAgent({ name: "pm-2", boss: "root", job: "t", by: "test" }).token;
const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const headers: Record<string, string> = { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const r = await f(new Request(`http://x${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }), LOOP);
  return { status: r.status, body: (await r.json().catch(() => null)) as any, res: r };
};
const ask = { tool: "Bash", input: { command: "touch /outside/x", description: "make x" }, suggestions: [{ type: "addDirectories", directories: ["/outside"], destination: "session" }, { type: "setMode", mode: "acceptEdits", destination: "session" }], reason: "The path is outside the working directories" };
const post = async () => (await call("POST", "/api/v1/agentnet/permission", ask, mine)).body.id as string;
const poll = (id: string, wait = 0, token = mine) => call("GET", `/api/v1/agentnet/permission/${id}?wait=${wait}`, undefined, token);
const answer = (id: string, option: string, token = OWNER, agent = "pm-1") => call("POST", `/v1/panel/agents/${agent}/permission`, { id, option }, token);

beforeEach(() => p.permitsReset());

describe("what the card says", () => {
  test("the command, the reason and the prompt's own options; a mode switch is never offered", () => {
    const shown = p.addPermit("a", ask);
    expect(shown).toMatchObject({ tool: "Bash", title: "Bash", detail: "touch /outside/x", clipped: false, reason: ask.reason });
    expect(shown.options).toEqual([{ id: "yes", label: "Yes" }, { id: "always", label: "Yes, and always allow access to /outside for this session" }, { id: "no", label: "No" }]);
    expect(p.alwaysOf([{ type: "setMode", mode: "bypassPermissions", destination: "session" }])).toBeNull();
    expect(p.alwaysOf([{ type: "addRules", behavior: "deny", rules: [{ toolName: "Bash" }], destination: "session" }])).toBeNull();
  });
  test("an MCP tool by its words, every field of its input, a long call said to be clipped", () => {
    const shown = p.addPermit("a", { tool: "mcp__claude_ai_Figma__create_session", input: { name: "x".repeat(9000) } });
    expect(shown.title).toContain("Figma");
    expect(shown.title).not.toContain("mcp__");
    expect(shown.detail.startsWith("name: x")).toBe(true);
    expect([shown.detail.length, shown.clipped]).toEqual([p.DETAIL_MAX, true]);
    expect(shown.options.map((o) => o.id)).toEqual(["yes", "no"]);
  });
  test("paths stay readable, secrets do not", () => {
    const path = "/private/tmp/claude-501/-Users-someone-projects-App/75b1c328-456f-4d8a-9ac0-0080d6fdeea3/scratchpad/Ran1.txt";
    expect(p.safe(`touch ${path} && cat ~/Library/ApplicationSupport/Claude2/x --out=${path}`)).toBe(`touch ${path} && cat ~/Library/ApplicationSupport/Claude2/x --out=${path}`);
    const secret = "Ab1".repeat(14);
    for (const t of [`cat /tmp/${secret}`, `echo ${secret}`, `API_TOKEN=/x/${secret} run`, `curl -H 'Authorization: Bearer ${secret}' https://x.test`, `curl https://me:${secret}@x.test/a`]) expect(p.safe(t)).not.toContain(secret);
  });
  test("an ask nobody polls any more leaves", () => {
    p.addPermit("a", ask, 1_000);
    expect(p.permitsOf("a", 1_000 + p.SILENT_MS)).toHaveLength(1);
    expect(p.permitsOf("a", 1_001 + p.SILENT_MS)).toHaveLength(0);
  });
});

describe("only the owner's tap decides", () => {
  test("nothing answers by itself", async () => {
    const id = await post();
    expect((await poll(id)).body).toEqual({ state: "pending" });
  });
  test("no agent token and not root.token: 403, still pending", async () => {
    const id = await post();
    for (const t of [mine, other, ROOT_T]) expect((await answer(id, "yes", t)).status).toBe(403);
    expect((await poll(id)).body).toEqual({ state: "pending" });
  });
  test("yes reaches the waiting plugin, once", async () => {
    const id = await post(), waiting = poll(id, 5);
    await Bun.sleep(20);
    expect((await answer(id, "yes")).status).toBe(200);
    expect((await waiting).body).toEqual({ state: "answered", decision: { behavior: "allow" } });
    expect((await poll(id)).body).toEqual({ state: "gone" });
    expect((await answer(id, "yes")).status).toBe(409);
  });
  test("no denies with words; always adds only the offered rules", async () => {
    const a = await post(); await answer(a, "no");
    expect((await poll(a)).body.decision).toEqual({ behavior: "deny", message: p.NO_WORDS });
    const b = await post(); await answer(b, "always");
    expect((await poll(b)).body.decision).toEqual({ behavior: "allow", updatedPermissions: [ask.suggestions[0]] });
  });
  test("an option the prompt does not have, or another agent's ask: 409", async () => {
    const id = await post();
    expect((await answer(id, "auto")).status).toBe(409);
    expect((await answer(id, "yes", OWNER, "pm-2")).status).toBe(409);
    expect((await poll(id, 0, other)).body).toEqual({ state: "gone" });
    expect((await call("POST", `/api/v1/agentnet/permission/${id}/clear`, {}, other)).status).toBe(204);
    expect((await poll(id)).body).toEqual({ state: "pending" });
  });
  test("the terminal answered first: clear takes it away", async () => {
    const id = await post();
    expect((await call("POST", `/api/v1/agentnet/permission/${id}/clear`, {}, mine)).status).toBe(204);
    expect(p.permitsOf("pm-1")).toEqual([]);
    expect((await answer(id, "yes")).status).toBe(409);
  });
});

test("the chat feed says the prompt and the waiting line, then takes both away", async () => {
  const res = await f(new Request("http://x/v1/panel/agents/pm-1/feed", { headers: { authorization: `Bearer ${OWNER}` } }), LOOP);
  const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
  const until = async (re: RegExp) => {
    const end = Date.now() + 3000;
    while (!re.test(buf) && Date.now() < end) { const r = await Promise.race([reader.read(), Bun.sleep(end - Date.now()).then(() => null)]); if (!r || r.done) break; buf += dec.decode(r.value); }
    return re.test(buf);
  };
  expect(await until(/event: reset/)).toBe(true);
  const id = await post();
  expect(await until(/event: permits\ndata: \[\{"id"/)).toBe(true);
  expect(await until(/event: activity\ndata: \{"text":"Waiting for your OK: Bash"/)).toBe(true);
  buf = "";
  await answer(id, "yes");
  expect(await until(/event: permits\ndata: \[\]/)).toBe(true);
  await reader.cancel();
});

describe("a prompt only the terminal answers", () => {
  const note = { tool: "terminal", terminal: true, reason: "Claude needs your permission to use Bash" };
  const raise = async () => (await call("POST", "/api/v1/agentnet/permission", note, mine)).body.id as string;
  const keys: string[][] = [];
  let screen = "";
  const tmux = { run: (a: string[]) => { if (a[0] === "send-keys") keys.push(a); return { code: 0, out: a[0] === "capture-pane" ? screen : "" }; } };
  const api = new Hono<Env>(); ownerChatRoutes(api, { tmux });
  const tap = async (id: string, option: string, token = OWNER) => (await api.request("/agentnet/agents/pm-1/permission", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ id, option }) })).status;
  beforeEach(() => { keys.length = 0; screen = " Bash command\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n Esc to cancel · Tab to amend\n"; });

  test("the chat offers only No: nothing here can allow it", async () => {
    const id = await raise();
    expect(p.permitsOf("pm-1")).toEqual([expect.objectContaining({ id, terminal: true, title: "Waiting in the terminal", detail: "", options: [{ id: "no", label: "No" }], reason: note.reason })]);
    for (const option of ["yes", "always", "1"]) expect(await tap(id, option)).toBe(409);
    expect(keys).toEqual([]);
    expect((await poll(id)).body).toEqual({ state: "pending" });
  });
  test("No presses Escape once in the agent's pane and settles the notice", async () => {
    const id = await raise();
    expect(await tap(id, "no")).toBe(200);
    expect(keys).toEqual([["send-keys", "-t", "=agentnet-pm-1:", "Escape"]]);
    expect(p.permitsOf("pm-1")).toEqual([]);
    expect((await poll(id)).body).toMatchObject({ state: "answered", decision: { behavior: "deny" } });
    expect(await tap(id, "no")).toBe(409);
    expect(keys).toHaveLength(1);
  });
  test("a pane that shows no prompt gets no key", async () => {
    const id = await raise();
    screen = "⏺ Working… (esc to interrupt)\n";
    expect(await tap(id, "no")).toBe(409);
    expect(keys).toEqual([]);
    expect((await poll(id)).body).toEqual({ state: "pending" });
  });
  test("no agent token and not root.token presses it", async () => {
    const id = await raise();
    for (const token of [mine, other, ROOT_T]) expect(await tap(id, "no", token)).toBe(403);
    expect(keys).toEqual([]);
  });
  test("No on an ordinary card presses no key", async () => {
    expect(await tap(await post(), "no")).toBe(200);
    expect(keys).toEqual([]);
  });
  test("the activity line does not ask for an OK in the chat", async () => {
    await raise();
    const res = await f(new Request("http://x/v1/panel/agents/pm-1/feed", { headers: { authorization: `Bearer ${OWNER}` } }), LOOP);
    const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
    const end = Date.now() + 3000;
    while (!/event: activity\ndata: \{/.test(buf) && Date.now() < end) { const r = await Promise.race([reader.read(), Bun.sleep(end - Date.now()).then(() => null)]); if (!r || r.done) break; buf += dec.decode(r.value); }
    await reader.cancel();
    expect(buf).toContain('"text":"Waiting at a prompt in its terminal"');
    expect(buf).not.toContain("Waiting for your OK");
  });
});
