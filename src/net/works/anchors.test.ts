import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-anchors-"));
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../../core/db");
const { scanAnchors, askTrack, answerSuggestion } = await import("./anchors");
const { onWorksEvent } = await import("./events");
await import("./drafts"); // a work head reads the drafts table
const { chatsOf, listWorks, openSuggestions } = await import("./store");
import type { AnchorAgent, AnchorItem, Source } from "../sources/types";

const KEY = /\b[A-Z][A-Z0-9]{1,9}-[1-9]\d{0,6}\b/g;
const toy: Source = { id: "toy", anchors: [{ kind: "ticket", find: (i) => [...i.text.matchAll(KEY)].map((m) => ({ key: m[0], label: m[0] })) }], kinds: [] };
const agentA: AnchorAgent = { id: "id-a", name: "a", project: null, branch: null };
const agentB: AnchorAgent = { id: "id-b", name: "b", project: null, branch: null };
const msg = (id: string, text: string): AnchorItem => ({ id, kind: "owner", text, ts: 1 });
const rows = () => (db().query("SELECT count(*) AS n FROM work_suggestions").get() as { n: number }).n;

const ask = (key = "ABC-123", title = "Fix the login") => askTrack({ agent: "a", source: "toy", kind: "ticket", key, label: key, title });

let events: { type: string }[] = [];
beforeEach(() => { useDatabase(new Database(":memory:")); events = []; });
onWorksEvent((e) => events.push(e));

describe("anchors", () => {
  // AGENT-995: the app suggests nothing by itself
  test("a new key in a chat writes no row, sends no event and makes no work", () => {
    expect(scanAnchors(agentA, [msg("m1", "please look at ABC-123")], [toy]).attached).toEqual([]);
    expect(rows()).toBe(0);
    expect(events).toEqual([]);
    expect(listWorks()).toEqual([]);
  });
  test("an agent's request makes one open row with its title; a second request makes no second row", () => {
    expect([ask()!.title, ask()]).toEqual(["Fix the login", null]);
    expect(openSuggestions().map((s) => [s.key, s.title])).toEqual([["ABC-123", "Fix the login"]]);
    expect(events.map((e) => e.type)).toEqual(["work-suggest"]);
  });
  test("a row of the old key scan is not shown, and a request for its key shows it", () => {
    openSuggestions();
    db().run("INSERT INTO work_suggestions (agent, source, kind, key, item, label, state, at) VALUES ('a', 'toy', 'ticket', 'ABC-123', 'm1', 'ABC-123', 'open', 1)");
    expect(openSuggestions()).toEqual([]);
    ask();
    expect([openSuggestions().length, rows()]).toEqual([1, 1]);
  });
  test("No mutes the key in that chat; Undo opens it again", () => {
    const s = ask()!;
    expect(answerSuggestion(s.id, "no", [toy])!.state).toBe("no");
    expect(ask()).toBeNull();
    expect(listWorks()).toEqual([]);
    expect(answerSuggestion(s.id, "undo", [toy])!.state).toBe("open");
  });
  test("Yes makes exactly one work with the title, anchors the key and attaches the chat; a second Yes changes nothing", () => {
    const s = ask()!;
    const a = answerSuggestion(s.id, "yes", [toy])!;
    expect(a.state).toBe("yes");
    expect(a.work!.title).toBe("Fix the login");
    answerSuggestion(s.id, "yes", [toy]);
    expect(listWorks().length).toBe(1);
    expect(chatsOf(a.work!.id).map((c) => c.agent)).toEqual(["a"]);
  });
  test("a known key in another chat joins the same work with no row", () => {
    const w = answerSuggestion(ask()!.id, "yes", [toy])!.work!;
    events = [];
    expect(scanAnchors(agentB, [msg("m9", "status of ABC-123?")], [toy]).attached).toEqual([w.id]);
    expect(rows()).toBe(1);
    expect(chatsOf(w.id).map((c) => c.agent).sort()).toEqual(["a", "b"]);
    expect(events.map((e) => e.type)).toEqual(["work"]);
  });
  test("Yes calls the source's attached hook with the new work and the anchor's ref", async () => {
    const seen: [number, string][] = [];
    const src: Source = { ...toy, attached: async (wid, ref) => { seen.push([wid, ref.label]); } };
    const w = answerSuggestion(ask()!.id, "yes", [src])!.work!;
    await Bun.sleep(0);
    expect(seen).toEqual([[w.id, "ABC-123"]]);
  });
});

// AGENT-995: the agent's way to ask is op track {ask: true}
test("requestTrack writes the row with the agent's title and makes no work", async () => {
  const { requestTrack } = await import("./drafts");
  expect(requestTrack({ id: "id-a", name: "a", project: null }, { op: "track", ask: true, title: "Fix the login", key: "ABC-9" })).toEqual({ asked: true, label: "ABC-9" });
  expect(openSuggestions().map((s) => [s.label, s.title])).toEqual([["ABC-9", "Fix the login"]]);
  expect(listWorks()).toEqual([]);
});
