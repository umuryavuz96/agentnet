import { VERSION, VERSION_TEXT } from "../core/config";
// The protocol host against a fake ProtocolAgent and a fake agentnet: the queue release, Send now as a steer, Stop as an interrupt, the permission card.
import { afterAll, expect, test } from "bun:test";
import { runProtocolHost, type HostNet } from "./protocolHost";
import type { ProtocolAgent, ProtocolEvent } from "./protocolAgent";

interface Net { calls: { method: string; path: string; body: any }[]; polls: any[]; permission: any; call: HostNet }
function net(): Net {
  const n: Net = { calls: [], polls: [], permission: { state: "pending" }, call: async (method, path, body) => {
    n.calls.push({ method, path, body });
    if (path.startsWith("/poll")) { const a = n.polls.shift(); if (a) return { status: 200, text: JSON.stringify(a) }; await Bun.sleep(15); return { status: 200, text: "{}" }; }
    if (path === "/permission") return { status: 201, text: JSON.stringify({ id: "p1" }) };
    if (path.startsWith("/permission/")) { await Bun.sleep(5); return { status: 200, text: JSON.stringify(n.permission) }; }
    return { status: 200, text: "{}" };
  } };
  return n;
}
function fake() {
  const log: string[] = []; let cb: (e: ProtocolEvent) => void = () => {}, idle = true;
  const a: ProtocolAgent = {
    start: async () => ({ session: "s" }), deliver: async (t) => { log.push(`deliver:${t}`); idle = false; }, steer: async (t) => { log.push(`steer:${t}`); },
    interrupt: async () => { log.push("interrupt"); }, answer: async (id, o) => { log.push(`answer:${id}:${o}`); },
    on: (f) => { cb = f; return () => {}; }, idle: () => idle, stop: async () => { log.push("stop"); },
  };
  return { a, log, emit: (e: ProtocolEvent) => { if (e.type === "turnStarted") idle = false; if (e.type === "turnEnded") idle = true; cb(e); } };
}
const wait = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await Bun.sleep(10); expect(f()).toBe(true); };
const opts = (n: Net) => ({ call: n.call, session: "a#1", model: "m", client: "x", pollS: 1, mailGapMs: 20 });

test("hello says owner-chat and owner-abort: the server queue works for the host", async () => {
  const n = net(), f = fake(), h = await runProtocolHost(f.a, opts(n));
  expect(n.calls[0]).toMatchObject({ path: "/hello", body: { caps: ["owner-chat", "owner-abort", "owner-steer"], client: "x" } });
  expect(n.calls[0]!.body.plugin).toBe(VERSION_TEXT); // the version of this repo: the panel's old-plugin banner skips the host
  await h.stop();
});

test("an owner item between turns is delivered; turn events reach /events", async () => {
  const n = net(), f = fake(), h = await runProtocolHost(f.a, opts(n));
  n.polls.push({ owner: [{ nonce: "n1", text: "lemon" }] });
  await wait(() => f.log.includes("deliver:lemon"));
  f.emit({ type: "turnStarted", turn: "t1" });
  f.emit({ type: "message", role: "agent", text: "PONG lemon" });
  f.emit({ type: "turnEnded", turn: "t1", reason: "done" });
  await wait(() => n.calls.some((c) => c.body?.events?.[0]?.type === "TurnEnded"));
  const ev = n.calls.flatMap((c) => c.body?.events ?? []);
  expect(ev.find((e: any) => e.type === "TurnStarted").data).toMatchObject({ turn: "t1", prompt: "lemon" });
  expect(ev.find((e: any) => e.type === "TurnEnded").data).toMatchObject({ turn: "t1", reason: "answer", text: "PONG lemon" });
  await h.stop();
});

test("Send now (an abort without endCommands plus an item) is a steer, never an interrupt", async () => {
  const n = net(), f = fake(), h = await runProtocolHost(f.a, opts(n));
  f.emit({ type: "turnStarted", turn: "t1" });
  n.polls.push({ abort: "t1", owner: [{ nonce: "n2", text: "change course" }] });
  await wait(() => f.log.includes("steer:change course"));
  expect(f.log).not.toContain("interrupt");
  await h.stop();
});

test("Stop (an abort with endCommands) is an interrupt; the next item is delivered after the turn ended", async () => {
  const n = net(), f = fake(), h = await runProtocolHost(f.a, opts(n));
  f.emit({ type: "turnStarted", turn: "t1" });
  n.polls.push({ abort: "t1", endCommands: true });
  await wait(() => f.log.includes("interrupt"));
  f.emit({ type: "turnEnded", turn: "t1", reason: "interrupted" });
  n.polls.push({ owner: [{ nonce: "n3", text: "after stop" }] });
  await wait(() => f.log.includes("deliver:after stop"));
  expect(n.calls.flatMap((c) => c.body?.events ?? []).find((e: any) => e.type === "TurnEnded").data.reason).toBe("interrupted-by-owner");
  await h.stop();
});

test("agent mail that arrives mid-turn waits for the turn end, then runs", async () => {
  const n = net(), f = fake(), h = await runProtocolHost(f.a, opts(n));
  f.emit({ type: "turnStarted", turn: "t1" });
  n.polls.push({ messages: [{ id: 4 }], text: "mail from boss" });
  await wait(() => n.calls.some((c) => c.path === "/ack"));
  expect(f.log).toEqual([]);
  f.emit({ type: "turnEnded", turn: "t1", reason: "done" });
  await wait(() => f.log.includes("deliver:mail from boss"));
  await h.stop();
});

test("the host polls with full=1 so a message arrives with its body", async () => {
  const n = net(), h = await runProtocolHost(fake().a, opts(n));
  await wait(() => n.calls.some((c) => c.path.startsWith("/poll")));
  expect(n.calls.find((c) => c.path.startsWith("/poll"))!.path).toContain("full=1");
  await h.stop();
});

test("a permission ask becomes a card; the owner's yes is the allow option, a no is the deny option", async () => {
  const n = net(), f = fake(), h = await runProtocolHost(f.a, opts(n));
  const opts2 = [{ id: "ok", label: "Allow", allow: true }, { id: "no", label: "Deny", allow: false }];
  n.permission = { state: "answered", decision: { behavior: "allow" } };
  f.emit({ type: "permissionAsk", id: "q1", tool: "Bash", detail: "rm x", options: opts2 });
  await wait(() => f.log.includes("answer:q1:ok"));
  expect(n.calls.find((c) => c.path === "/permission")?.body).toMatchObject({ tool: "Bash", input: { detail: "rm x" } });
  n.permission = { state: "answered", decision: { behavior: "deny", message: "no" } };
  f.emit({ type: "permissionAsk", id: "q2", tool: "Bash", detail: "rm y", options: opts2 });
  await wait(() => f.log.includes("answer:q2:no"));
  await h.stop();
});

test("a gone card is a deny, never an allow", async () => {
  const n = net(), f = fake(), h = await runProtocolHost(f.a, opts(n));
  n.permission = { state: "gone" };
  f.emit({ type: "permissionAsk", id: "q3", tool: "Edit", detail: "f", options: [{ id: "ok", label: "Allow", allow: true }, { id: "no", label: "Deny", allow: false }] });
  await wait(() => f.log.includes("answer:q3:no"));
  await h.stop();
});

test("a tool call is one ToolStarted and one ToolFinished", async () => {
  const n = net(), f = fake(), h = await runProtocolHost(f.a, opts(n));
  f.emit({ type: "turnStarted", turn: "t1" });
  f.emit({ type: "toolCall", id: "c1", title: "ls", status: "running" });
  f.emit({ type: "toolCall", id: "c1", title: "ls", status: "done", output: "a" });
  await wait(() => n.calls.flatMap((c) => c.body?.events ?? []).some((e: any) => e.type === "ToolFinished"));
  const ev = n.calls.flatMap((c) => c.body?.events ?? []).map((e: any) => e.type);
  expect(ev.filter((t: string) => t === "ToolStarted").length).toBe(1);
  await h.stop();
});
afterAll(() => {});

test("after polls fail (a server restart) the host says hello again, with the same thread and pid", async () => {
  const n = net(), f = fake(); let down = 0;
  const call: HostNet = async (m, path, body, sig) => { if (path.startsWith("/poll") && down++ < 2) return { status: 502, text: "" }; return n.call(m, path, body, sig); };
  const h = await runProtocolHost(f.a, { ...opts(n), call, pid: 77 });
  await wait(() => n.calls.filter((c) => c.path === "/hello").length === 2);
  expect(n.calls.filter((c) => c.path === "/hello").map((c) => c.body.pid)).toEqual([77, 77]);
  await h.stop();
});

test("a turn end with a provider signal posts TurnEnded with its limit (AGENT-1279/1291)", async () => {
  const n = net(), f = fake(), h = await runProtocolHost(f.a, opts(n));
  const ended = () => n.calls.flatMap((c) => c.body?.events ?? []).filter((e: any) => e.type === "TurnEnded");
  f.emit({ type: "turnStarted", turn: "t1" });
  f.emit({ type: "turnEnded", turn: "t1", reason: "error", detail: "limit", limit: { text: "limit", resetsAt: 5 } });
  await wait(() => ended().length === 1);
  expect(ended()[0]!.data).toMatchObject({ reason: "error", limit: { text: "limit", resetsAt: 5 } });
  f.emit({ type: "turnStarted", turn: "t2" });
  f.emit({ type: "turnEnded", turn: "t2", reason: "error", detail: "busy", limit: { kind: "busy", text: "busy" } });
  await wait(() => ended().length === 2);
  expect(ended()[1]!.data).toMatchObject({ reason: "error", limit: { kind: "busy", text: "busy" } });
  await h.stop();
});

test("settings on a poll answer reach the adapter before the delivery of the same answer", async () => {
  const n = net(), f = fake(), got: any[] = [];
  f.a.setSettings = (w) => { got.push(w); f.log.push("settings"); };
  const h = await runProtocolHost(f.a, opts(n));
  n.polls.push({ settings: { model: "m2", effort: "high" }, settingsRev: 7, owner: [{ nonce: "n1", text: "go" }] });
  await wait(() => f.log.includes("deliver:go"));
  f.emit({ type: "settingsApplied" }); await wait(() => n.calls.some((x) => x.path === "/live-ack"));
  expect(n.calls.find((x) => x.path === "/live-ack")!.body).toEqual({ rev: 7 });
  expect(got).toEqual([{ model: "m2", effort: "high" }]); expect(f.log.indexOf("settings")).toBeLessThan(f.log.indexOf("deliver:go"));
  await h.stop();
});
