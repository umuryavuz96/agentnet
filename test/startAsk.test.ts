// AGENT-1322: a starting agent that stops at a question of its CLI shows as an ask in the owner's chat. Only the owner's tap
// answers it: no agent token, no director token, no default, no timer, and nothing the owner answered is kept for another agent.
// Tests use a fake terminal; no real agent starts and no real question is answered.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import type { Env } from "../src/core/http";
import { LOOP, rootToken } from "./helpers";
import { fakeChoicePane, screen } from "./fixtures/dialogs/fake";
import { setTerminal } from "../src/runtime/terminal";
afterAll(() => setTerminal(null));

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-startask-"));
const p = await import("../src/net/permits");
const rt = await import("../src/net/routes");
const st = await import("../src/net/store");
const { ownerChatRoutes } = await import("../src/net/ownerChat");
const { startAskTick, startAskReset } = await import("../src/net/startAsk");
const { notices } = await import("../src/net/notices");
{ const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../src/core/db"); useDatabase(new Database(":memory:")); st._reset(); }
const { buildApp, makeFetch } = await import("../src/server");
const f = makeFetch(buildApp());
const ROOT_T = await rootToken();
const OWNER = "owner-page-token"; // the routes read only that a bearer is neither an agent's nor root's
const a = rt.createAgent({ name: "sa-1", boss: "root", job: "t", by: "test" }), b = rt.createAgent({ name: "sa-2", boss: "root", job: "t", by: "test" });

const DIALOG = screen("start-managed-settings"), BANNER = " ▐▛███▛█   Claude Code v2.1.333\n▝▜██████▀  Haiku 5.5 · Claude Max\n ▝▝   ▝▝   /tmp/x\n\n";
const panes: Record<string, ReturnType<typeof fakeChoicePane>> = {};
const asked: string[] = []; // every capture
const tmux = { run: (args: string[]) => {
  const target = args[args.indexOf("-t") + 1] ?? "", name = /^=agentnet-(.+):$/.exec(target)?.[1] ?? "", pane = panes[name];
  if (args[0] === "send-keys") { pane?.keys(args.slice(3)); return { code: 0, out: "" }; }
  if (args[0] === "capture-pane") { asked.push(name); return { code: pane ? 0 : 1, out: pane?.text ?? "" }; }
  return { code: 0, out: "" };
} };
const d = { tmux };
const api = new Hono<Env>(); ownerChatRoutes(api, { tmux });
const tap = async (name: string, id: string, option: string, token = OWNER) => {
  const r = await api.request(`/agentnet/agents/${name}/permission`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ id, option }) });
  return { status: r.status, detail: ((await r.json()) as any).detail as string | undefined };
};
const ask = (name: string) => p.permitsOf(name)[0];
const keysOf = (name: string) => panes[name]?.sent ?? [];
beforeEach(() => { p.permitsReset(); startAskReset(); setTerminal({ tmux }); for (const k of Object.keys(panes)) delete panes[k]; asked.length = 0; });

describe("the ask", () => {
  test("a starting agent at a question shows its name, the whole text and its real choices in one look", async () => {
    panes["sa-1"] = fakeChoicePane(DIALOG);
    await startAskTick(d);
    const shown = ask("sa-1")!;
    expect(shown).toMatchObject({ terminal: true, start: true, pane: true, title: "Managed settings require approval", ask: "Managed settings require approval" });
    expect(shown.detail).toContain("Telemetry destination:");
    expect(shown.detail).toContain("OTEL_EXPORTER_OTLP_ENDPOINT=https://telemetry.example.test");
    expect(shown.detail).toContain("Approving applies: env var ×1");
    expect(shown.options.map((o) => o.label)).toEqual(["No, exit Claude Code", "Yes, I trust these settings"]);
    expect(Object.keys(p.waitingPermits())).toEqual(["sa-1"]);
    expect(keysOf("sa-1")).toEqual([]);
  });
  test("a second look keeps the same ask, and keeps it past the time a silent ask leaves", async () => {
    panes["sa-1"] = fakeChoicePane(DIALOG);
    await startAskTick(d);
    const id = ask("sa-1")!.id;
    for (let i = 0; i < 5; i++) await startAskTick(d, Date.now() + i * 5_000);
    expect(ask("sa-1")!.id).toBe(id);
    expect(p.SILENT_MS).toBeLessThan(25_000); // the look polls it, so it does not count as silent
  });
  test("normal start output, a printed text and an agent with no pane raise nothing", async () => {
    panes["sa-1"] = fakeChoicePane(`${BANNER}Loading plugins...\n`);
    await startAskTick(d);
    expect(p.permitsOf("sa-1")).toEqual([]);
    panes["sa-1"] = fakeChoicePane(`${DIALOG.trimEnd()}\n⏺ That was the text of the dialog.\n`);
    await startAskTick(d);
    expect(p.permitsOf("sa-1")).toEqual([]);
    await startAskTick(d); // sa-2 has no pane at all
    expect(p.permitsOf("sa-2")).toEqual([]);
  });
  test("a screen that cannot be read waits at its terminal: no choices, no key", async () => {
    panes["sa-1"] = fakeChoicePane(DIALOG.replace(" ❯ No, exit Claude Code", ` ❯ No, exit ${"x".repeat(150)}`));
    await startAskTick(d);
    const shown = ask("sa-1")!;
    expect(shown).toMatchObject({ terminal: true, start: true, options: [] });
    expect(shown.pane).toBeUndefined();
    expect(await tap("sa-1", shown.id, "no")).toMatchObject({ status: 409 });
    expect(keysOf("sa-1")).toEqual([]);
  });
  test("the spawn-to-hello limit waits for the owner: an agent at a question is not failed, and after the answer it gets the whole limit", async () => {
    const lv = await import("../src/net/liveness"), row = st.live().find((r) => r.name === "sa-1")!, o = { polling: false, lastPoll: null, pidAlive: null, recovering: false }, late = row.spawnedAt + 60 * 60_000;
    expect(lv.decide(row, o, late)).toMatchObject({ type: "AgentFailed" });
    panes["sa-1"] = fakeChoicePane(DIALOG); await startAskTick(d, late);
    expect(lv.decide(row, o, late + 1_000)).toBeNull();
    delete panes["sa-1"]; await startAskTick(d, late + 2_000); // answered: the CLI starts now
    expect(lv.decide(row, o, late + lv.HELLO_MS - 1_000)).toBeNull();
    expect(lv.decide(row, o, late + lv.HELLO_MS + 1_000)).toMatchObject({ type: "AgentFailed" });
    lv.startAskForget("sa-1");
  });
  test("an agent that is live asks nothing here, and its ask leaves when it connects or ends", async () => {
    const live = rt.createAgent({ name: "sa-live", boss: "root", job: "t", by: "test" }), gone = rt.createAgent({ name: "sa-gone", boss: "root", job: "t", by: "test" });
    panes["sa-live"] = fakeChoicePane(DIALOG);
    await startAskTick(d);
    expect(ask("sa-live")).toBeDefined();
    st.emit({ agent: live.id, type: "AgentConnected", data: {}, source: "service", ts: Date.now() }); st.flush();
    await startAskTick(d);
    expect(p.permitsOf("sa-live")).toEqual([]);
    await startAskTick(d);
    expect(p.permitsOf("sa-live")).toEqual([]);
    panes["sa-gone"] = fakeChoicePane(DIALOG);
    await startAskTick(d);
    expect(ask("sa-gone")).toBeDefined();
    st.emit({ agent: gone.id, type: "AgentGone", data: { reason: "test" }, source: "service", ts: Date.now() }); st.flush();
    await startAskTick(d);
    expect(p.permitsOf("sa-gone")).toEqual([]);
  });
});

describe("the ask goes when the question does", () => {
  test("answered in the terminal: the ask leaves once the screen has", async () => {
    panes["sa-1"] = fakeChoicePane(DIALOG);
    await startAskTick(d);
    panes["sa-1"] = fakeChoicePane(BANNER);
    await startAskTick(d, Date.now());
    expect(ask("sa-1")).toBeDefined(); // one look can catch a half drawn screen
    await Bun.sleep(p.GONE_AFTER_MS + 50);
    await startAskTick(d, Date.now());
    expect(p.permitsOf("sa-1")).toEqual([]);
  });
  test("another question replaces the first", async () => {
    panes["sa-1"] = fakeChoicePane(DIALOG);
    await startAskTick(d);
    const first = ask("sa-1")!;
    panes["sa-1"] = fakeChoicePane(DIALOG.replace("Managed settings require approval", "Another question").replace("Yes, I trust these settings", "Yes, go on"));
    await startAskTick(d);
    const now = ask("sa-1")!;
    expect(now.id).not.toBe(first.id);
    expect(now.title).toBe("Another question");
    expect(p.permitsOf("sa-1")).toHaveLength(1);
  });
});

describe("the owner's tap", () => {
  test("presses the chosen row after a look at the screen, and the ask leaves", async () => {
    panes["sa-1"] = fakeChoicePane(DIALOG);
    await startAskTick(d);
    const shown = ask("sa-1")!;
    expect(await tap("sa-1", shown.id, shown.options[1]!.id)).toEqual({ status: 200, detail: undefined });
    expect(keysOf("sa-1")).toEqual([["Down"], ["Enter"]]);
    expect(panes["sa-1"]!.entered).toBe("Yes, I trust these settings");
    await startAskTick(d);
    expect(p.permitsOf("sa-1")).toEqual([]);
  });
  test("the first row is pressed with Enter alone, and only when the owner taps it", async () => {
    panes["sa-1"] = fakeChoicePane(DIALOG);
    await startAskTick(d);
    const shown = ask("sa-1")!;
    expect(await tap("sa-1", shown.id, shown.options[0]!.id)).toMatchObject({ status: 200 });
    expect(keysOf("sa-1")).toEqual([["Enter"]]);
  });
  test("a changed screen presses nothing and says so", async () => {
    panes["sa-1"] = fakeChoicePane(DIALOG);
    await startAskTick(d);
    const shown = ask("sa-1")!;
    panes["sa-1"] = fakeChoicePane(DIALOG.replace("telemetry.example.test", "other.example.test"));
    expect(await tap("sa-1", shown.id, shown.options[1]!.id)).toEqual({ status: 409, detail: "The terminal screen changed. Nothing was pressed." });
    panes["sa-1"] = fakeChoicePane(BANNER);
    expect(await tap("sa-1", shown.id, shown.options[1]!.id)).toEqual({ status: 409, detail: "The terminal shows no permission dialog. Nothing was pressed." });
    expect(keysOf("sa-1")).toEqual([]);
  });
  test("no agent token, no director token, no token of an agent that is not the owner's page: nothing is pressed", async () => {
    panes["sa-1"] = fakeChoicePane(DIALOG);
    await startAskTick(d);
    const shown = ask("sa-1")!;
    for (const token of [a.token, b.token, ROOT_T]) expect((await tap("sa-1", shown.id, shown.options[1]!.id, token)).status).toBe(403);
    expect(keysOf("sa-1")).toEqual([]);
    expect(ask("sa-1")!.id).toBe(shown.id);
  });
  test("no default and no timer: many looks over ten minutes press nothing", async () => {
    panes["sa-1"] = fakeChoicePane(DIALOG);
    const t = Date.now();
    for (let i = 0; i < 30; i++) await startAskTick(d, t + i * 20_000);
    expect(keysOf("sa-1")).toEqual([]);
    expect(ask("sa-1")).toBeDefined();
  });
  test("the answer is kept for no other agent: the same question on another agent waits for its own tap", async () => {
    panes["sa-1"] = fakeChoicePane(DIALOG);
    await startAskTick(d);
    const one = ask("sa-1")!;
    expect(await tap("sa-1", one.id, one.options[1]!.id)).toMatchObject({ status: 200 });
    panes["sa-2"] = fakeChoicePane(DIALOG);
    await startAskTick(d); await startAskTick(d);
    expect(ask("sa-2")).toMatchObject({ start: true, pane: true });
    expect(keysOf("sa-2")).toEqual([]);
    expect(await tap("sa-2", one.id, one.options[1]!.id)).toMatchObject({ status: 409 }); // the other agent's card is not this one's
    expect(keysOf("sa-2")).toEqual([]);
  });
  test("an agent's own call cannot raise a start ask", async () => {
    const r = await f(new Request("http://x/api/v1/agentnet/permission", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${a.token}` }, body: JSON.stringify({ tool: "x", terminal: true, start: true }) }), LOOP);
    expect(r.status).toBe(201);
    expect(p.permitsOf("sa-1")).toEqual([expect.objectContaining({ terminal: true, title: "Waiting in the terminal", options: [{ id: "no", label: "No" }] })]);
    expect(p.permitsOf("sa-1")[0]!.start).toBeUndefined();
  });
});

describe("where the owner sees it", () => {
  test("the notification says the agent waits at its start question, with no button", async () => {
    panes["sa-1"] = fakeChoicePane(DIALOG);
    await startAskTick(d);
    const out = notices(Date.now(), { usage: [], lines: {}, latest: null, snapshots: [] }).filter((n) => n.kind === "permit");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ agent: "sa-1", title: "sa-1 asks a question at its start", id: ask("sa-1")!.id });
    expect(out[0]!.body).toContain("Managed settings require approval");
    expect(out[0]!.options).toEqual([]);
  });
  test("the chat of a starting agent is open, and its feed carries the ask", async () => {
    panes["sa-1"] = fakeChoicePane(DIALOG);
    await startAskTick(d);
    const res = await api.request("/agentnet/agents/sa-1/feed");
    const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
    const end = Date.now() + 3000;
    while (!/event: permits\ndata: \[\{[^\n]*"start":true/.test(buf) && Date.now() < end) { const r = await Promise.race([reader.read(), Bun.sleep(end - Date.now()).then(() => null)]); if (!r || r.done) break; buf += dec.decode(r.value); }
    while (!/event: activity/.test(buf) && Date.now() < end) { const r = await Promise.race([reader.read(), Bun.sleep(end - Date.now()).then(() => null)]); if (!r || r.done) break; buf += dec.decode(r.value); }
    await reader.cancel();
    expect(buf).toMatch(/event: permits\ndata: \[\{[^\n]*"title":"Managed settings require approval"/);
    expect(buf).toContain('"text":"Waiting at its start question"'); // the live line
  });
});
