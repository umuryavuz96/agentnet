import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-extract-"));
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../../core/db");
// the service loads routes.ts first; its modules import each other, so a test that enters at another file loads it first too
await import("../routes");
await import("./drafts"); // registers the work_drafts table, as the service does; status.ts reads it
const { setLightCall, usageToday } = await import("../lightModel");
const { extractChat, buildSystem, BATCH_ITEMS } = await import("./extract");
const { createWork, currentItems } = await import("./store");
const { chatSource } = await import("../sources/chat");
import type { LightCall } from "../lightModel";
import type { AnchorItem, Source } from "../sources/types";

const chat = JSON.parse(readFileSync(join(import.meta.dir, "fixtures/chat-20.json"), "utf8")) as AnchorItem[];

/** The recorded answer for the fixture chat: what a good model returns for each message, given the batch it sees. */
const RECORDED: Record<string, { kind: string; text: string; quote: string; state?: string; answers?: string }> = {
  m05: { kind: "decision", text: "Drop the password field; one-time codes only", quote: "drop the password field" },
  m08: { kind: "question", text: "What colour should the primary button be?", quote: "What colour should the primary button be?", state: "open" },
  m11: { kind: "decision", text: "Error text sits inline under the field, no toast", quote: "the error text must sit under the field" },
  m14: { kind: "question", text: "How long should the code stay valid?", quote: "How long should the code stay valid?", state: "open" },
  m17: { kind: "question", text: "Button colour: primary-500", quote: "Use primary-500 for the button", state: "answered", answers: "What colour" },
};
const RECORDED_DECISION_M17 = { kind: "decision", text: "The primary button uses primary-500", quote: "Use primary-500 for the button" };
const recorded: LightCall = async (a) => {
  const ids = [...a.input.matchAll(/^\[(m\d\d)\]/gm)].map((m) => m[1]!);
  const out: unknown[] = [];
  for (const id of ids) {
    const r = RECORDED[id]; if (!r) continue;
    const replaces = r.answers ? Number(new RegExp(`^#(\\d+) question open: ${r.answers}`, "m").exec(a.input)?.[1]) : undefined;
    out.push({ kind: r.kind, text: r.text, from: id, quote: r.quote, ...(r.state ? { state: r.state } : {}), ...(replaces ? { replaces } : {}) });
    if (id === "m17") out.push({ ...RECORDED_DECISION_M17, from: id });
  }
  return { text: "```json\n" + JSON.stringify({ items: out }) + "\n```", tokens: 1000 + ids.length };
};
const agent = "a-1";
const sources: Source[] = [chatSource];

beforeEach(() => { useDatabase(new Database(":memory:")); setLightCall(recorded); });
afterAll(() => setLightCall(null));

const summary = (wid: number) => {
  const cur = currentItems(wid);
  return { decisions: cur.filter((i) => i.kind === "decision").length, questions: cur.filter((i) => i.kind === "question").map((i) => i.state).sort() };
};

describe("extract", () => {
  test("the fixture chat gives 3 decisions and 2 questions, one answered, the same three times", async () => {
    const runs = [];
    for (let n = 0; n < 3; n++) {
      useDatabase(new Database(":memory:"));
      const w = createWork("ABC-123", null);
      await extractChat(w.id, agent, chat, sources);
      runs.push(summary(w.id));
    }
    expect(runs[0]).toEqual({ decisions: 3, questions: ["answered", "open"] });
    expect(runs[1]).toEqual(runs[0]); expect(runs[2]).toEqual(runs[0]);
  });
  test("every line cites its chat message; no item has a null ref", async () => {
    const w = createWork("ABC-123", null);
    await extractChat(w.id, agent, chat, sources);
    for (const i of currentItems(w.id)) { expect(i.ref.source).toBe("chat"); expect(i.ref.target).toEqual({ agent, item: expect.stringMatching(/^m\d\d$/) }); }
    expect((db().query("SELECT count(*) AS n FROM work_items WHERE ref_json IS NULL").get() as { n: number }).n).toBe(0);
  });
  test("calls go in batches of at most 8 items and each writes one ledger row with its tokens", async () => {
    const w = createWork("ABC-123", null);
    const r = await extractChat(w.id, agent, chat, sources);
    expect(BATCH_ITEMS).toBe(8);
    expect(r.calls).toBe(3);
    expect(usageToday("works-")).toMatchObject({ calls: 3, tokens: 3000 + 20 });
  });
  test("bad JSON is dropped and nothing is stored; the ledger marks the call", async () => {
    setLightCall(async () => ({ text: "not json {", tokens: 50 }));
    const w = createWork("ABC-123", null);
    const r = await extractChat(w.id, agent, chat.slice(0, 4), sources);
    expect(currentItems(w.id)).toEqual([]);
    expect(r.dropped).toBe(1);
    expect(usageToday("works-").tokens).toBe(50);
  });
  test("an item naming a message id outside the batch, an unknown kind or a bad state is dropped", async () => {
    setLightCall(async () => ({ text: JSON.stringify({ items: [
      { kind: "decision", text: "ok", from: "m01" },
      { kind: "decision", text: "outside", from: "m99" },
      { kind: "nonsense", text: "x", from: "m01" },
      { kind: "question", text: "q", from: "m01", state: "weird" },
    ] }), tokens: 10 }));
    const w = createWork("ABC-123", null);
    const r = await extractChat(w.id, agent, chat.slice(0, 2), sources);
    expect(currentItems(w.id).map((i) => i.text)).toEqual(["ok"]);
    expect(r.dropped).toBe(3);
  });
  test("a state on a kind with no states, or explicit nulls, is noise: the line is kept; each drop names its reason", async () => {
    setLightCall(async () => ({ text: JSON.stringify({ items: [
      { kind: "decision", text: "kept with stray state", from: "m01", state: "open" },
      { kind: "decision", text: "kept with nulls", from: "m01", state: null, replaces: null },
      { kind: "decision", text: "outside", from: "m99" },
    ] }), tokens: 10 }));
    const w = createWork("ABC-123", null);
    const r = await extractChat(w.id, agent, chat.slice(0, 2), sources);
    expect(currentItems(w.id).map((i) => [i.text, i.state])).toEqual([["kept with stray state", null], ["kept with nulls", null]]);
    expect(r.reasons).toEqual(["message m99 not in the batch"]);
  });
  test("a toy source added only here shows in the prompt and its line lands, with no core change", async () => {
    const toy: Source = { id: "toy", anchors: [], kinds: [{ id: "copy-change", label: "Copy", meaning: "an old text that becomes a new text", schema: { type: "object", required: ["from", "to"], properties: { from: { type: "string" }, to: { type: "string" } } } }] };
    expect(buildSystem([chatSource, toy])).toContain("copy-change: an old text that becomes a new text");
    setLightCall(async () => ({ text: JSON.stringify({ items: [{ kind: "copy-change", text: "Sign in -> Log in", from: "m01", data: { from: "Sign in", to: "Log in" } }, { kind: "copy-change", text: "no data", from: "m01", data: { from: 3 } }] }), tokens: 10 }));
    const w = createWork("ABC-123", null);
    await extractChat(w.id, agent, chat.slice(0, 1), [chatSource, toy]);
    expect(currentItems(w.id).map((i) => [i.kind, i.data])).toEqual([["copy-change", { from: "Sign in", to: "Log in" }]]);
  });
  test("an open question from the owner's own message is dropped; the owner's message may still answer one", async () => {
    setLightCall(async () => ({ text: JSON.stringify({ items: [
      { kind: "question", text: "owner asks the agent", from: "m01", state: "open" },
      { kind: "question", text: "agent asks the owner", from: "m02", state: "open" },
    ] }), tokens: 10 }));
    const w = createWork("ABC-123", null);
    const r = await extractChat(w.id, agent, chat.slice(0, 2), sources);
    expect(currentItems(w.id).map((i) => i.text)).toEqual(["agent asks the owner"]);
    expect(r.reasons).toEqual(["an open question comes from the agent, not the owner"]);
    const open = currentItems(w.id)[0]!;
    setLightCall(async () => ({ text: JSON.stringify({ items: [{ kind: "question", text: "answered", from: "m03", state: "answered", replaces: open.id }] }), tokens: 10 }));
    await extractChat(w.id, agent, chat.slice(2, 3), sources);
    expect(currentItems(w.id).map((i) => [i.text, i.state])).toEqual([["answered", "answered"]]);
  });
  test("a read that stores nothing leaves the work's revision: every extract write names its writer in an item", async () => {
    const w = createWork("ABC-123", null);
    const rev = () => (db().query("SELECT rev FROM works WHERE id = ?").get(w.id) as { rev: number }).rev;
    setLightCall(async () => ({ text: '{"items":[]}', tokens: 1 }));
    const before = rev();
    await extractChat(w.id, agent, chat, sources);
    expect(rev()).toBe(before);
    setLightCall(recorded);
    await extractChat(w.id, agent, chat, sources);
    expect(rev()).toBe(before + 1);
    expect(currentItems(w.id).length).toBeGreaterThan(0);
  });
  test("a failed model call stores nothing and is counted in the ledger as failed", async () => {
    setLightCall(async () => null);
    const w = createWork("ABC-123", null);
    const r = await extractChat(w.id, agent, chat.slice(0, 3), sources);
    expect(r.ok).toBe(false);
    expect(usageToday("works-").lastFailAt).not.toBeNull();
  });
});

describe("work scope", () => {
  test("work scoped prompt", async () => {
    let sys = "";
    setLightCall(async (a) => { sys = a.system; return { text: '{"items":[]}', tokens: 1 }; });
    const w = createWork("Benchmark of the light models", null);
    await extractChat(w.id, agent, chat.slice(0, 3), sources);
    expect(sys).toContain("Benchmark of the light models");
    expect(sys).toContain("Only list lines about this work");
  });
  test("label is speaker", async () => {
    setLightCall(recorded);
    const w = createWork("Login", null);
    await extractChat(w.id, agent, chat, sources);
    const items = currentItems(w.id);
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) {
      expect(i.ref.label).not.toBe(i.text);
      const m = chat.find((x) => x.id === (i.ref.target as { item: string }).item)!;
      expect(i.ref.label).toMatch(m.kind === "owner" ? /^you · \d\d:\d\d$/ : new RegExp(`^${agent} · \\d\\d:\\d\\d$`));
    }
  });
});
