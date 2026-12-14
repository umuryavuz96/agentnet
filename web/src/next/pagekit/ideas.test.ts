import { describe, expect, test } from "bun:test";
import { giveConnection, giveIdea, ideaRows, ideasOf, readyConnection, serviceCardsOf, takeConnection, toGive } from "./ideas";
import { changes, connRowsOf, draftOf, viewOf } from "./standing";

const item = (id: string, label: string) => ({ id, label, about: `${label} line`, category: "work", maker: "M", url: `https://${id}.example/mcp`, auth: "oauth" as const, words: [], logo: false });
const items = [item("mail", "Mail"), item("cal", "Calendar"), item("notes", "Notes"), item("draw", "Draw")];
const curated = {
  picks: [], goesWith: {},
  uses: [{ id: "inbox", label: "Answer my mail", about: "Mail and the calendar", items: ["mail", "cal", "gone"] }, { id: "empty", label: "Nothing", about: "", items: ["gone"] }],
  sets: [{ id: "office", label: "Office", about: "The office set", items: ["mail", "cal", "notes"] }, { id: "one", label: "One", about: "", items: ["draw"] }],
};

describe("the cards and the ideas", () => {
  test("own services first, then the page's extra cards, then the rest of the list; an own one keeps the list's line", () => {
    const cards = serviceCardsOf([{ id: "mail", label: "My mail", from: "own", url: "https://mail.example/mcp", auth: "oauth" }, { id: "mine", label: "Mine", from: "own", url: null, browser: { start: "https://x" } as never }, { id: "cal", label: "Calendar", from: "catalog", url: "u" }], items,
      [{ id: "-site", label: "Another site", about: "", category: "own", words: [], group: "top" }]);
    expect(cards.map((c) => [c.id, c.group])).toEqual([["mail", "top"], ["mine", "top"], ["-site", "top"], ["cal", "list"], ["notes", "list"], ["draw", "list"]]);
    expect(cards[0]).toMatchObject({ label: "My mail", about: "Mail line" });
    expect(cards[1]).toMatchObject({ about: "A browser" });
  });
  test("a use needs one card, a set two; an id the list lacks goes", () => {
    const { uses, sets } = ideasOf(curated, serviceCardsOf([], items));
    expect(uses.map((u) => [u.id, u.kind, u.cards.map((c) => c.id)])).toEqual([["inbox", "use", ["mail", "cal"]]]);
    expect(sets.map((s) => [s.id, s.kind, s.cards.map((c) => c.id)])).toEqual([["office", "set", ["mail", "cal", "notes"]]]);
    expect(ideasOf(null, items as never)).toEqual({ uses: [], sets: [] });
  });
});

describe("an idea in the setup window", () => {
  const list = [
    { name: "mail-old", service: "mail", state: "ready", added: 1 }, { name: "mail-2", service: "mail", state: "ready", added: 2 },
    { name: "cal", service: "cal", state: "new", added: 3 }, { name: "notes", service: "notes", state: "ready", added: 4 },
  ];
  const cards = serviceCardsOf([], items).filter((c) => ["mail", "cal", "notes", "draw"].includes(c.id));
  const setup = (own: Record<string, unknown> = {}, eff: unknown[] = []) => viewOf({ version: "1", own, text: {}, agents: [], effective: { connections: eff } });

  test("the newest ready connection is the one an idea gives", () => {
    expect(readyConnection("mail", list)).toBe("mail-2");
    expect(readyConnection("cal", list)).toBeNull();
  });
  test("each service says its state and whether the agent gets it", () => {
    const v = setup({}, [{ name: "notes", grant: "all", from: "identity" }]), d = draftOf(v);
    const rows = ideaRows(cards, list, connRowsOf("agent", v.effective.connections, d), "agent");
    expect(rows.map((r) => [r.card.id, r.state, r.connection, r.on, r.grant, r.fixed])).toEqual([
      ["mail", "connected", "mail-2", false, null, ""], ["cal", "waiting", null, false, null, ""], ["notes", "connected", "notes", true, "all", ""], ["draw", "none", null, false, null, ""]]);
    expect(toGive(rows)).toBe(1);
  });
  test("one click gives every connected service read only; nothing is saved, the draft holds it", () => {
    const v = setup(), d = draftOf(v);
    const conns = () => connRowsOf("agent", v.effective.connections, d);
    expect(giveIdea(d, ideaRows(cards, list, conns(), "agent"), conns())).toBe(2);
    expect(d.own.connections).toEqual({ "mail-2": "read", notes: "read" });
    expect(toGive(ideaRows(cards, list, conns(), "agent"))).toBe(0);
    expect(changes(v, d)).toEqual({ set: { connections: { "mail-2": "read", notes: "read" } } });
    // each can be taken off again
    takeConnection(d, "notes", conns(), "agent");
    expect(d.own.connections).toEqual({ "mail-2": "read" });
  });
  test("what the identity gives is switched off by an agent and on again; an identity cannot take off what the base gives", () => {
    const v = setup({}, [{ name: "notes", grant: "read", from: "identity" }]), d = draftOf(v);
    const conns = () => connRowsOf("agent", v.effective.connections, d);
    takeConnection(d, "notes", conns(), "agent");
    expect(d.own.off).toEqual({ connections: ["notes"] });
    expect(ideaRows(cards, list, conns(), "agent").find((r) => r.card.id === "notes")!.on).toBe(false);
    giveConnection(d, "notes", conns());
    expect(d.own.off).toBeUndefined();
    expect(d.own.connections).toBeUndefined();
    const b = setup({}, [{ name: "notes", grant: "read", from: "base" }]);
    const rows = ideaRows(cards, list, connRowsOf("identity", b.effective.connections, draftOf(b)), "identity");
    expect(rows.find((r) => r.card.id === "notes")!.fixed).toBe("The base gives it");
  });
});
