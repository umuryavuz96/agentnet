// A work joined to the director's chat only gets what is linked to it (docs/plans/sidekick-architecture.md 15.3 gives the
// same rule to jobs: an explicit link, never matching words). The director's chat carries every topic of the owner, so a
// message is read for a work when it names the work, names an agent of a joined job or an anchor key of the work, sits in
// the same turn as such a message, or answers the message of an open line. A chat of a joined job is read in full.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-scope-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../core/db");
const st = await import("../store");
const { setLightCall } = await import("../lightModel");
const { processChat } = await import("./tick");
const { attachChat, addItem, createWork, currentItems, addAnchor } = await import("./store");
const { joinJob } = await import("./workJobs");
const { chatSource } = await import("../sources/chat");
import type { AnchorAgent, AnchorItem, Source } from "../sources/types";

const sources: Source[] = [chatSource];
const BOOT = 1_000;
const dir: AnchorAgent = { id: "root#1", name: "root", project: null, branch: null };
let items: AnchorItem[] = [], who: AnchorAgent = dir, calls = 0;
const read = () => ({ agent: who, items });
const say = (id: string, text: string, kind: AnchorItem["kind"] = "owner") => items.push({ id, kind, text, ts: BOOT + 10 + items.length });
const filed = (wid: number) => currentItems(wid).filter((i) => i.by === "extract").map((i) => i.text);
const spawn = (a: AnchorAgent, director: boolean) => { st.emit({ agent: a.id, type: "AgentSpawned", data: { id: a.id, name: a.name, ...(director ? { director: true } : {}) }, source: "spawn", ts: BOOT }); st.flush(); };

beforeEach(() => {
  useDatabase(new Database(":memory:")); st._reset(); items = []; who = dir; calls = 0;
  spawn(dir, true);
  // the model files every owner line "decide X" as a decision, whatever the topic: the gate is what keeps the other topics out
  setLightCall(async (a) => { calls++; const ids = [...a.input.matchAll(/^\[(m\d+)\] owner: decide (.*)$/gm)]; return { text: JSON.stringify({ items: ids.map((m) => ({ kind: "decision", text: m[2], from: m[1] })) }), tokens: 1 }; });
});
afterAll(() => setLightCall(null));

const joined = () => { const w = createWork("Benchmark", null); attachChat(w.id, dir.id, dir.name, null, BOOT); return w; };

describe("a work joined to the director's chat", () => {
  test("a message on another topic is not filed; a message that names the work is", async () => {
    const w = joined();
    say("m1", "decide the router cascades from the cheap model");
    say("m2", `decide W${w.id} stays open`);
    await processChat(dir.id, read, sources, BOOT);
    expect(filed(w.id)).toEqual([`W${w.id} stays open`]);
  });
  test("a message of the same turn as a message that names the work is filed too", async () => {
    const w = joined();
    say("m1", "decide ship the manual");
    say("m2", `W${w.id} gets the manual run`, "assistant");
    say("m3", "decide a new topic after the turn");
    say("m4", "an answer on that topic", "assistant");
    await processChat(dir.id, read, sources, BOOT);
    expect(filed(w.id)).toEqual(["ship the manual"]);
  });
  test("an agent of a joined job and an anchor key of the work link a message", async () => {
    const w = joined();
    joinJob(w.id, "bench#1", "bench-r4", 1, "cited", BOOT);
    addAnchor({ workId: w.id, source: "toy", kind: "ticket", key: "ABC-12", ref: { kind: "url", source: "toy", target: {}, label: "ABC-12" }, at: BOOT });
    say("m1", "decide ask @bench-r4 for the third run");
    say("m2", "decide ABC-12 gets the release note");
    say("m3", "decide bench-r44 is another agent");
    say("m4", "decide the router lab comes first");
    await processChat(dir.id, read, sources, BOOT);
    expect(filed(w.id)).toEqual(["ask @bench-r4 for the third run", "ABC-12 gets the release note"]);
  });
  test("the owner's answer to the message of an open line is filed", async () => {
    const w = joined();
    say("m1", "Run the third bench on Sonnet?", "assistant");
    addItem(w.id, { kind: "question", text: "Run the third bench on Sonnet?", ref: { kind: "msg", source: "chat", target: { agent: "root", item: "m1" }, label: "root · 00:00" }, by: "extract", state: "open", at: BOOT + 10 });
    say("m2", "decide yes, run it");
    say("m3", "decide that was all");
    say("m4", "decide the router lab comes first");
    await processChat(dir.id, read, sources, BOOT);
    expect(filed(w.id)).toEqual(["yes, run it"]);
  });
  test("a message that was skipped is not read again at the next tick", async () => {
    const w = joined();
    say("m1", "decide the router cascades from the cheap model");
    await processChat(dir.id, read, sources, BOOT);
    const before = calls;
    await processChat(dir.id, read, sources, BOOT);
    expect(calls).toBe(before);
    expect(filed(w.id)).toEqual([]);
  });
  test("the chat of an agent whose job joined the work is read in full", async () => {
    const w = createWork("Benchmark", null);
    who = { id: "bench#1", name: "bench-r4", project: null, branch: null };
    spawn(who, false);
    attachChat(w.id, who.id, who.name, null, BOOT);
    joinJob(w.id, who.id, who.name, 1, "cited", BOOT);
    say("m1", "decide anything the job says");
    await processChat(who.id, read, sources, BOOT);
    expect(filed(w.id)).toEqual(["anything the job says"]);
  });
});
