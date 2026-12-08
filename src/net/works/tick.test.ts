import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-tick-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../core/db");
const { setLightCall, usageToday } = await import("../lightModel");
const { processChat } = await import("./tick");
const { answerSuggestion, askTrack } = await import("./anchors");
const { attachChat, addItem, createWork, currentItems, openSuggestions, listWorks } = await import("./store");
const { setStatus } = await import("./status");
const { chatSource } = await import("../sources/chat");
import type { AnchorAgent, AnchorItem, Source } from "../sources/types";

const KEY = /\b[A-Z][A-Z0-9]{1,9}-[1-9]\d{0,6}\b/g;
const tickets: Source = { id: "toy-tickets", anchors: [{ kind: "ticket", find: (i) => [...i.text.matchAll(KEY)].map((m) => ({ key: m[0], label: m[0] })) }], kinds: [] };
const sources = [chatSource, tickets];
const agent: AnchorAgent = { id: "id-a", name: "a", project: null, branch: null };
const BOOT = 1_000;
let items: AnchorItem[] = [];
const read = () => ({ agent, items });
const say = (id: string, text: string, ts: number, kind: AnchorItem["kind"] = "owner") => items.push({ id, kind, text, ts });
let calls = 0;

beforeEach(() => {
  useDatabase(new Database(":memory:")); items = []; calls = 0;
  setLightCall(async (a) => { calls++; const ids = [...a.input.matchAll(/^\[(m\d+)\] owner: decide (.*)$/gm)]; return { text: JSON.stringify({ items: ids.map((m) => ({ kind: "decision", text: m[2], from: m[1] })) }), tokens: 7 }; });
});
afterAll(() => setLightCall(null));

describe("tick settles", () => {
  test("a chat read that sees the owner write after a question closes it", async () => {
    const w = createWork("W", null);
    attachChat(w.id, agent.id, agent.name, "m0", BOOT);
    say("m1", "Which port?", BOOT + 1, "assistant");
    addItem(w.id, { kind: "question", text: "Which port?", ref: { kind: "msg", source: "chat", target: { agent: agent.name, item: "m1" }, label: "a · 00:00" }, by: "extract", state: "open", at: BOOT + 1 });
    await processChat(agent.id, read, sources, BOOT);
    expect(currentItems(w.id).filter((i) => i.state === "open")).toHaveLength(1);
    say("m2", "use 8080 please", BOOT + 2);
    await processChat(agent.id, read, sources, BOOT);
    expect(currentItems(w.id).filter((i) => i.kind === "question").map((i) => i.state)).toEqual(["closed"]);
  });
});

describe("tick", () => {
  test("messages from before the server started are never read (no backfill)", async () => {
    say("m0", "old ABC-1", BOOT - 1);
    await processChat(agent.id, read, sources, BOOT);
    expect(openSuggestions()).toEqual([]);
  });
  test("a new key suggests nothing (AGENT-995) and calls no model", async () => {
    say("m1", "work on ABC-123", BOOT + 1);
    await processChat(agent.id, read, sources, BOOT);
    expect(openSuggestions()).toEqual([]);
    expect(calls).toBe(0);
    expect(usageToday("works-").calls).toBe(0);
  });
  test("after Yes the chat is read from that moment on, and no message is read twice", async () => {
    say("m1", "work on ABC-123", BOOT + 1);
    await processChat(agent.id, read, sources, BOOT);
    const s = askTrack({ agent: agent.name, source: "toy", kind: "ticket", key: "ABC-123", label: "ABC-123", title: "T" }, BOOT + 1)!;
    const w = answerSuggestion(s.id, "yes", sources, agent.id, BOOT + 1)!.work!;
    say("m2", "decide one-time codes only", BOOT + 2);
    await processChat(agent.id, read, sources, BOOT);
    expect(currentItems(w.id).map((i) => i.text)).toEqual(["one-time codes only"]);
    const before = calls;
    await processChat(agent.id, read, sources, BOOT);
    expect(calls).toBe(before);
    say("m3", "decide inline errors", BOOT + 3);
    await processChat(agent.id, read, sources, BOOT);
    expect(currentItems(w.id).map((i) => i.text)).toEqual(["one-time codes only", "inline errors"]);
    expect(listWorks().length).toBe(1);
  });
  test("no backfill on track", async () => {
    say("m1", "decide the 0.8.7 release notes", BOOT + 1);
    say("m2", "decide tmux timers", BOOT + 2);
    say("m3", "track the benchmark", BOOT + 10);
    const w = createWork("Benchmark", null);
    attachChat(w.id, agent.id, "a", null, BOOT + 11);
    say("m4", "decide one trial run first", BOOT + 12);
    await processChat(agent.id, read, sources, BOOT);
    expect(currentItems(w.id).map((i) => i.text)).toEqual(["one trial run first"]);
    expect(calls).toBe(1);
  });
  test("an ended work is read up to its end, then never again", async () => {
    const w = createWork("Benchmark", null);
    attachChat(w.id, agent.id, "a", null, BOOT + 1);
    say("m1", "decide keep it", BOOT + 2);
    setStatus(w.id, "done", "owner", null, BOOT + 3);
    say("m2", "decide after the end", BOOT + 4);
    await processChat(agent.id, read, sources, BOOT);
    expect(currentItems(w.id).map((i) => i.text)).toEqual(["keep it"]);
    say("m3", "decide later still", BOOT + 5);
    const before = calls;
    await processChat(agent.id, read, sources, BOOT);
    expect(calls).toBe(before);
  });
  test("a chat in no work never reaches the model", async () => {
    say("m1", "decide nothing tracked", BOOT + 1);
    await processChat(agent.id, read, sources, BOOT);
    expect(calls).toBe(0);
  });
});
