// Permission prompts in the owner's chat: the agent posts the ask, only the owner's tap answers it.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import type { Env } from "../src/core/http";
import { LOOP, rootToken } from "./helpers";
import { fakePane, screen as dialog } from "./fixtures/dialogs/fake";
import { setTerminal } from "../src/runtime/terminal";
afterAll(() => setTerminal(null));

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-permit-"));
const p = await import("../src/net/permits");
const { GONE_AFTER_MS } = p;
const { buildApp, makeFetch } = await import("../src/server");
const rt = await import("../src/net/routes");
const { ownerChatRoutes, lookAtPane } = await import("../src/net/ownerChat");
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
  beforeEach(() => { setTerminal({ tmux }); keys.length = 0; screen = " Bash command\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n Esc to cancel · Tab to amend\n"; });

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

describe("a terminal prompt read from the pane is answered in the chat", () => {
  const note = { tool: "terminal", terminal: true, reason: "Claude needs your permission to use figma - create_new_file (MCP)" };
  const raise = async () => (await call("POST", "/api/v1/agentnet/permission", note, mine)).body.id as string;
  let pane = fakePane(dialog("bash-always"));
  const tmux = { run: (a: string[]) => { if (a[0] === "send-keys") pane.keys(a.slice(3)); return { code: 0, out: a[0] === "capture-pane" ? pane.text : "" }; } };
  const api = new Hono<Env>(); ownerChatRoutes(api, { tmux });
  const tap = async (id: string, option: string, token = OWNER) => {
    const r = await api.request("/agentnet/agents/pm-1/permission", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ id, option }) });
    return { status: r.status, detail: ((await r.json()) as any).detail as string | undefined };
  };
  const card = (t = Date.now()) => { lookAtPane("pm-1", { tmux }, t); return p.permitsOf("pm-1")[0]; };
  beforeEach(() => { setTerminal({ tmux }); pane = fakePane(dialog("bash-always")); });

  test("the card shows the dialog and its choices, never a mode switch", async () => {
    const id = await raise();
    const shown = card()!;
    expect(shown).toMatchObject({ id, terminal: true, pane: true, title: "Bash command", ask: "Do you want to proceed?" });
    expect(shown.detail).toContain("mkdir -p");
    expect(shown.options.map((o) => o.label)).toEqual(["Yes", "Yes, and don’t ask again for: mkdir *", "No"]);
    expect(pane.sent).toEqual([]);
  });
  test("a tap presses that choice, and the card goes once the dialog has left the screen", async () => {
    const id = await raise(), always = card()!.options[1]!.id;
    expect((await tap(id, always)).status).toBe(200);
    const t = Date.now();
    expect(pane.entered).toBe("Yes, and don’t ask again for: mkdir *");
    expect(card(t)?.id).toBe(id); // one look without it is not enough: a screen can be half drawn
    expect(card(t + GONE_AFTER_MS)).toBeUndefined();
    expect((await poll(id)).body.state).toBe("answered"); // the plugin stops waiting and does not post it again
  });
  test("No in the dialog is pressed the same way", async () => {
    const id = await raise(), no = card()!.options.at(-1)!;
    expect(no.label).toBe("No");
    expect((await tap(id, no.id)).status).toBe(200);
    expect(pane.entered).toBe("No");
  });
  test("a changed screen: nothing pressed, the card says why and shows the new dialog", async () => {
    const id = await raise(), old = card()!.options[0]!.id;
    pane = fakePane(dialog("mcp-tool"));
    expect(await tap(id, old)).toEqual({ status: 409, detail: "The terminal screen changed. Nothing was pressed." });
    expect(card()).toMatchObject({ id, title: "Tool use" });
    expect(await tap(id, old)).toEqual({ status: 409, detail: "The terminal screen changed. Nothing was pressed." });
    expect(pane.sent).toEqual([]);
  });
  test("no dialog any more: nothing pressed, and why", async () => {
    const id = await raise(), old = card()!.options[0]!.id;
    pane = fakePane(dialog("idle-after"));
    expect(await tap(id, old)).toEqual({ status: 409, detail: "The terminal shows no permission dialog. Nothing was pressed." });
    expect(pane.sent).toEqual([]);
  });
  test("a mode switch or a made-up choice is pressed by no tap", async () => {
    const id = await raise(), yes = card()!.options[0]!.id;
    for (const option of [yes.replace(/0$/, "2"), yes.replace(/0$/, "9"), "yes", "1"]) expect((await tap(id, option)).status).toBe(409);
    expect(pane.sent).toEqual([]);
  });
  test("no agent token and not root.token presses a choice", async () => {
    const id = await raise(), yes = card()!.options[0]!.id;
    for (const token of [mine, other, ROOT_T]) expect((await tap(id, yes, token)).status).toBe(403);
    expect(pane.sent).toEqual([]);
  });
  test("a pane that is not understood keeps the notice with No alone", async () => {
    await raise();
    pane = fakePane(" Some other question\n Esc to cancel\n");
    expect(card()).toMatchObject({ title: "Waiting in the terminal", detail: "", options: [{ id: "no", label: "No" }] });
    expect(card(Date.now() + 60_000)?.options).toHaveLength(1);
  });
  test("a prompt that stops being readable but stays up: the plain notice again, not gone", async () => {
    const id = await raise(), t = Date.now();
    card(t);
    const whole = dialog("bash-always");
    pane = fakePane(whole.slice(whole.indexOf(" Do you want to proceed?"))); // the top scrolled off a small window
    card(t);
    expect(card(t + 60_000)).toMatchObject({ id, title: "Waiting in the terminal", detail: "", options: [{ id: "no", label: "No" }] });
    expect(p.permitsOf("pm-1")[0]!.pane).toBeUndefined();
    pane = fakePane(whole);
    expect(card(t + 61_000)).toMatchObject({ id, pane: true, title: "Bash command" });
    pane = fakePane(whole.slice(whole.indexOf(" Do you want to proceed?")));
    card(t + 62_000);
    pane = fakePane(dialog("idle-after"));
    card(t + 63_000);
    expect(card(t + 63_000 + GONE_AFTER_MS)).toBeUndefined(); // read once: it still ends with its prompt
  });
  test("a tall dialog starts in the scrollback, so the pane is read with it", async () => {
    await raise();
    const full = dialog("v339-write-tall-scroll"), asked: string[][] = [];
    const run = (a: string[]) => { asked.push(a); return { code: 0, out: a[0] !== "capture-pane" ? "" : a.includes("-S") ? full : dialog("v339-write-tall") }; };
    lookAtPane("pm-1", { tmux: { run } }, Date.now());
    expect(asked.some((a) => a[0] === "capture-pane" && a.includes("-S"))).toBe(true);
    expect(p.permitsOf("pm-1")[0]!.options.map((o) => o.label)).toEqual(["Yes", "No"]);
  });
  test("an agent without a tmux session keeps the notice", async () => {
    await raise();
    lookAtPane("pm-1", { tmux: { run: () => ({ code: 1, out: "" }) } }, Date.now());
    expect(p.permitsOf("pm-1")[0]!.options).toEqual([{ id: "no", label: "No" }]);
    expect(p.permitsOf("pm-1")[0]).toMatchObject({ nopane: true }); // AGENT-1268: the card says there is no terminal to read
  });
  test("AGENT-1268: the organization's dialog with a lowercase footer shows Yes and No, and a tap presses No", async () => {
    const id = await raise();
    pane = fakePane(dialog("org-approval-lowercase-footer"));
    expect(card()).toMatchObject({ id, pane: true, title: "Tool use", ask: "Do you want to proceed?" });
    expect(card()!.options.map((o) => o.label)).toEqual(["Yes", "No"]);
    expect(card()!.nopane).toBeUndefined();
  });
  test("an ordinary card is never changed by the pane", async () => {
    await post();
    expect(card()).toMatchObject({ title: "Bash", detail: "touch /outside/x" });
  });
  test("the chat feed sends the pane's choices", async () => {
    await raise();
    const app = new Hono<Env>(); ownerChatRoutes(app, { tmux, tickMs: 20 });
    const res = await app.request("/agentnet/agents/pm-1/feed");
    const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
    const until = async (re: RegExp) => {
      const end = Date.now() + 3000;
      while (!re.test(buf) && Date.now() < end) { const r = await Promise.race([reader.read(), Bun.sleep(end - Date.now()).then(() => null)]); if (!r || r.done) break; buf += dec.decode(r.value); }
      return re.test(buf);
    };
    expect(await until(/event: permits\ndata: \[\{[^\n]*"title":"Bash command"/)).toBe(true);
    pane = fakePane(dialog("idle-after"));
    buf = "";
    expect(await until(/event: permits\ndata: \[\]/)).toBe(true);
    await reader.cancel();
  });
});

describe("a stop of the turn", () => {
  test("denies every ask of that agent that still waits, so the hook's wait returns; other agents' asks stay (live run 2026-12-15)", async () => {
    const a = p.addPermit("stopme", ask), b = p.addPermit("other", ask);
    const waiting = p.pollPermit("stopme", a.id, 5_000);
    expect(p.denyPermits("stopme")).toBe(1);
    const got = await waiting;
    expect(got).toEqual({ state: "answered", decision: { behavior: "deny", message: p.STOP_WORDS } });
    expect(p.permitsOf("other").map((x) => x.id)).toEqual([b.id]);
    expect(p.denyPermits("stopme")).toBe(0);
  });
});
