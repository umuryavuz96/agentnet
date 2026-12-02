import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-tick-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../core/db");
const { setLightCall, usageToday } = await import("../lightModel");
const { processChat } = await import("./tick");
const { answerSuggestion } = await import("./anchors");
const { currentItems, openSuggestions, listWorks } = await import("./store");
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

describe("tick", () => {
  test("messages from before the server started are never read (no backfill)", async () => {
    say("m0", "old ABC-1", BOOT - 1);
    await processChat(agent.id, read, sources, BOOT);
    expect(openSuggestions()).toEqual([]);
  });
  test("a new key suggests; no model call happens before Yes", async () => {
    say("m1", "work on ABC-123", BOOT + 1);
    await processChat(agent.id, read, sources, BOOT);
    expect(openSuggestions().map((s) => s.key)).toEqual(["ABC-123"]);
    expect(calls).toBe(0);
    expect(usageToday("works-").calls).toBe(0);
  });
  test("after Yes the chat is read from the anchor message on, and no message is read twice", async () => {
    say("m1", "work on ABC-123", BOOT + 1);
    await processChat(agent.id, read, sources, BOOT);
    const s = openSuggestions()[0]!;
    const w = answerSuggestion(s.id, "yes", sources, agent.id)!.work!;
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
  test("a chat in no work never reaches the model", async () => {
    say("m1", "decide nothing tracked", BOOT + 1);
    await processChat(agent.id, read, sources, BOOT);
    expect(calls).toBe(0);
  });
});
