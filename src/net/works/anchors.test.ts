import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-anchors-"));
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../../core/db");
const { scanAnchors, answerSuggestion } = await import("./anchors");
const { onWorksEvent } = await import("./events");
const { chatsOf, listWorks, openSuggestions } = await import("./store");
const { ticketsSource } = await import("../sources/tickets");
const { planeSource } = await import("../sources/plane");
const { linksReset, linkPosted, linkReady, linkTake, setLinkCapable, setLinkWaker } = await import("../linkCards");
const { pollOpened } = await import("../liveness");
const { setSiteHosts, setSiteKeys } = await import("../../../plugin/hooks/providers");
import type { AnchorAgent, AnchorItem, Source } from "../sources/types";

const KEY = /\b[A-Z][A-Z0-9]{1,9}-[1-9]\d{0,6}\b/g;
const toy: Source = { id: "toy", anchors: [{ kind: "ticket", find: (i) => [...i.text.matchAll(KEY)].map((m) => ({ key: m[0], label: m[0] })) }], kinds: [] };
const agentA: AnchorAgent = { id: "id-a", name: "a", project: null, branch: null };
const agentB: AnchorAgent = { id: "id-b", name: "b", project: null, branch: null };
const msg = (id: string, text: string): AnchorItem => ({ id, kind: "owner", text, ts: 1 });
const rows = () => (db().query("SELECT count(*) AS n FROM work_suggestions").get() as { n: number }).n;

let events: { type: string }[] = [];
beforeEach(() => { useDatabase(new Database(":memory:")); events = []; });
onWorksEvent((e) => events.push(e));

describe("anchors", () => {
  test("a new key makes one open suggestion row and a work-suggest event, and no work", () => {
    const r = scanAnchors(agentA, [msg("m1", "please look at ABC-123")], [toy]);
    expect(r.suggested.map((s) => [s.key, s.item, s.state])).toEqual([["ABC-123", "m1", "open"]]);
    expect(events.map((e) => e.type)).toEqual(["work-suggest"]);
    expect(listWorks()).toEqual([]);
  });
  test("the same key again in the same chat makes no second row", () => {
    scanAnchors(agentA, [msg("m1", "ABC-123")], [toy]);
    scanAnchors(agentA, [msg("m2", "ABC-123 again")], [toy]);
    expect(rows()).toBe(1);
  });
  test("No mutes the key in that chat; Undo opens it again", () => {
    const s = scanAnchors(agentA, [msg("m1", "ABC-123")], [toy]).suggested[0]!;
    expect(answerSuggestion(s.id, "no", [toy])!.state).toBe("no");
    expect(scanAnchors(agentA, [msg("m2", "ABC-123")], [toy]).suggested).toEqual([]);
    expect(rows()).toBe(1);
    expect(listWorks()).toEqual([]);
    expect(answerSuggestion(s.id, "undo", [toy])!.state).toBe("open");
  });
  test("Yes makes exactly one work, anchors the key and attaches the chat; a second Yes changes nothing", () => {
    const s = scanAnchors(agentA, [msg("m1", "ABC-123")], [toy]).suggested[0]!;
    const a = answerSuggestion(s.id, "yes", [toy])!;
    expect(a.state).toBe("yes");
    expect(a.work!.title).toBe("ABC-123");
    answerSuggestion(s.id, "yes", [toy]);
    expect(listWorks().length).toBe(1);
    expect(chatsOf(a.work!.id).map((c) => c.agent)).toEqual(["a"]);
  });
  test("a known key in another chat joins the same work with no row", () => {
    const s = scanAnchors(agentA, [msg("m1", "ABC-123")], [toy]).suggested[0]!;
    const w = answerSuggestion(s.id, "yes", [toy])!.work!;
    events = [];
    const r = scanAnchors(agentB, [msg("m9", "status of ABC-123?")], [toy]);
    expect(r.suggested).toEqual([]);
    expect(r.attached).toEqual([w.id]);
    expect(rows()).toBe(1);
    expect(chatsOf(w.id).map((c) => c.agent).sort()).toEqual(["a", "b"]);
    expect(events.map((e) => e.type)).toEqual(["work"]);
  });
  test("Yes calls the source's attached hook with the new work and the anchor's ref", async () => {
    const seen: [number, string][] = [];
    const src: Source = { ...toy, attached: async (wid, ref) => { seen.push([wid, ref.label]); } };
    const s = scanAnchors(agentA, [msg("m1", "ABC-123")], [src]).suggested[0]!;
    const w = answerSuggestion(s.id, "yes", [src])!.work!;
    await Bun.sleep(0);
    expect(seen).toEqual([[w.id, "ABC-123"]]);
  });
});

describe("a key of a site the service can read", () => {
  const card = planeSource.card;
  beforeEach(() => {
    linksReset();
    setSiteHosts([{ host: "plane.example.com", provider: "plane" }]);
    setSiteKeys({ AGENT: "https://plane.example.com/acme/browse/" });
    planeSource.card = async (read) => (read.key === "AGENT-99999" ? false : { title: "A real ticket" });
  });
  afterAll(() => { planeSource.card = card; setSiteHosts([]); setSiteKeys({}); });
  test("no row when the lookup says missing; a row when the ticket exists", async () => {
    const r = scanAnchors(agentA, [msg("m1", "AGENT-99999 and AGENT-760")], [ticketsSource]);
    await r.later;
    expect(openSuggestions().map((s) => s.key)).toEqual(["AGENT-760"]);
    expect(events.map((e) => e.type)).toEqual(["work-suggest"]);
    // the kept answer is used at once
    await scanAnchors(agentB, [msg("m2", "AGENT-99999")], [ticketsSource]).later;
    expect(openSuggestions().map((s) => s.key)).toEqual(["AGENT-760"]);
  });
  test("a lookup that fails still writes the row", async () => {
    planeSource.card = async () => { throw new Error("the tracker answered 500"); };
    await scanAnchors(agentA, [msg("m1", "AGENT-761")], [ticketsSource]).later;
    expect(openSuggestions().map((s) => s.key)).toEqual(["AGENT-761"]);
  });
});

describe("a tracker link only an agent can read", () => {
  const LINK = "https://example.atlassian.net/browse/ABC-404";
  beforeEach(() => linksReset());
  /** A polling agent with the tracker's server that answers the ask with `card`. */
  function reader(card: unknown) {
    setLinkCapable("reader", "id-reader", true); linkPosted("reader", { servers: ["claude.ai Atlassian"] }); pollOpened("id-reader");
    const was = setLinkWaker(() => queueMicrotask(() => { if (linkReady("reader")) linkPosted("reader", { cards: linkTake("reader")!.map((url) => ({ url, card })) }); }));
    return () => { setLinkWaker(was); setLinkCapable("reader", "", false); };
  }
  const scan = async (text: string) => { await scanAnchors(agentA, [msg("m1", text)], [ticketsSource]).later; return openSuggestions().map((s) => s.key); };
  test("no row when the reader answers that the ticket is gone", async () => {
    const stop = reader(false);
    try { expect(await scan(`look at ${LINK}`)).toEqual([]); } finally { stop(); }
  });
  test("a row when the read fails in another way", async () => {
    const stop = reader(null);
    try { expect(await scan(`look at ${LINK}`)).toEqual(["ABC-404"]); } finally { stop(); }
  });
  test("a row when no agent can read it", async () => { expect(await scan(`look at ${LINK}`)).toEqual(["ABC-404"]); });
  test("a row for a bare key: it has no site to ask", async () => {
    const stop = reader(false);
    try { expect(await scan("look at ABC-404")).toEqual(["ABC-404"]); } finally { stop(); }
  });
});
