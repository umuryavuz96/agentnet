import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-settle-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../core/db");
await import("./drafts"); // registers work_drafts: emitWork reads it
const { attachChat, addItem, createWork, currentItems, workView } = await import("./store");
const { settleWork, settleAll } = await import("./settle");
const { chatSource } = await import("../sources/chat");
import type { AnchorItem, Source } from "../sources/types";
import type { Ref } from "./model";

const sources: Source[] = [chatSource];
const T0 = 1_000_000;
let items: AnchorItem[] = [];
let liveIds: Set<string>;
const say = (id: string, kind: AnchorItem["kind"], text: string, ts: number) => items.push({ id, kind, text, ts });
const read = (id: string) => (liveIds.has(id) ? { agent: { id, name: id === "id-root" ? "root" : "other", project: null, branch: null }, items } : null);
const ref = (agent: string, item: string): Ref => ({ kind: "msg", source: "chat", target: { agent, item }, label: `${agent} · 10:00` });
const ask = (wid: number, item: string, text: string, state = "open", replaces: number | null = null, agent = "root") =>
  addItem(wid, { kind: "question", text, ref: ref(agent, item), by: "extract", state, replaces, at: items.find((i) => i.id === item)?.ts ?? T0 });
const open = (wid: number) => currentItems(wid).filter((i) => i.kind === "question" && i.state === "open");

beforeEach(() => {
  useDatabase(new Database(":memory:"));
  items = []; liveIds = new Set(["id-root"]);
});

describe("settle: a question closes by the chat's own rule", () => {
  test("the owner wrote after the question: it is no longer open", () => {
    const w = createWork("W", null);
    attachChat(w.id, "id-root", "root", null, T0);
    say("a1", "assistant", "Overlay or push-down?", T0 + 1);
    ask(w.id, "a1", "Overlay or push-down?");
    say("o1", "owner", "something else entirely", T0 + 5);
    expect(workView(w, sources).chip.questions).toBe(1);
    settleWork(w.id, read, sources);
    expect(open(w.id)).toEqual([]);
    expect(workView(w, sources).chip.questions).toBe(0);
  });
  test("the owner has not written since: the question stays open", () => {
    const w = createWork("W", null);
    attachChat(w.id, "id-root", "root", null, T0);
    say("o0", "owner", "start", T0);
    say("a1", "assistant", "Overlay or push-down?", T0 + 1);
    ask(w.id, "a1", "Overlay or push-down?");
    settleWork(w.id, read, sources);
    expect(open(w.id).map((i) => i.text)).toEqual(["Overlay or push-down?"]);
  });
  test("a line taken from the owner's own message is no question for the owner", () => {
    const w = createWork("W", null);
    attachChat(w.id, "id-root", "root", null, T0);
    say("o1", "owner", "Can any method give correct routing?", T0 + 1);
    ask(w.id, "o1", "Can any method give correct routing?");
    settleWork(w.id, read, sources);
    expect(open(w.id)).toEqual([]);
  });
  test("the asker is gone: its open questions stop counting", () => {
    const w = createWork("W", null);
    attachChat(w.id, "id-other", "other", null, T0);
    say("a1", "assistant", "Which port?", T0 + 1);
    ask(w.id, "a1", "Which port?", "open", null, "other");
    liveIds = new Set(); // id-other is not live
    settleWork(w.id, read, sources);
    expect(open(w.id)).toEqual([]);
  });
  test("an open line with an answered twin of the same words closes", () => {
    const w = createWork("W", null);
    attachChat(w.id, "id-root", "root", null, T0);
    say("o0", "owner", "start", T0);
    say("a1", "assistant", "Can any of the agentnet methods give correct model routing?", T0 + 1);
    say("a2", "assistant", "can any of the agentnet methods give correct model routing? ", T0 + 2);
    ask(w.id, "a1", "Can any of the agentnet methods give correct model routing?");
    ask(w.id, "a2", "can any of the agentnet methods give correct model routing? ", "answered");
    settleWork(w.id, read, sources);
    expect(open(w.id)).toEqual([]);
  });
  test("a closed line cites why, keeps the old line, and a second run changes nothing", () => {
    const w = createWork("W", null);
    attachChat(w.id, "id-root", "root", null, T0);
    say("a1", "assistant", "Q?", T0 + 1);
    const q = ask(w.id, "a1", "Q?");
    say("o1", "owner", "next", T0 + 5);
    settleWork(w.id, read, sources);
    const cur = currentItems(w.id).filter((i) => i.kind === "question");
    expect(cur).toHaveLength(1);
    expect(cur[0]!.state).toBe("closed");
    expect(cur[0]!.replaces).toBe(q.id);
    expect(cur[0]!.data.closedBy).toBe("owner-wrote");
    expect(cur[0]!.ref).toEqual(q.ref);
    const n = currentItems(w.id).length;
    settleWork(w.id, read, sources);
    expect(currentItems(w.id)).toHaveLength(n);
  });
  test("settleAll settles every work that has an open line and counts the lines it closed", () => {
    const a = createWork("A", null), b = createWork("B", null);
    attachChat(a.id, "id-root", "root", null, T0); attachChat(b.id, "id-root", "root", null, T0);
    say("a1", "assistant", "Q?", T0 + 1);
    ask(a.id, "a1", "Q?"); ask(b.id, "a1", "Q?");
    say("o1", "owner", "next", T0 + 5);
    expect(settleAll(read, () => sources)).toBe(2);
    expect(open(a.id)).toEqual([]); expect(open(b.id)).toEqual([]);
  });
});
