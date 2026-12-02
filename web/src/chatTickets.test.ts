import { describe, expect, test } from "bun:test";
import { createMessage, draftSummary, madeCount, parseTickets } from "./chatTickets";
import { parseFence } from "./chatBlocks";

const base = { type: "jira", project: "AGN", tickets: [{ title: "Fix rail", kind: "bug", points: 2 }] };
describe("parseTickets", () => {
  test("a ticket without a key is a draft", () => {
    const b = parseTickets(base)!;
    expect(b.state).toBe("draft");
    expect(b.tickets[0]!.kind).toBe("bug");
  });
  test("all keyed is created, an error is refused", () => {
    expect(parseTickets({ ...base, tickets: [{ title: "a", key: "agn-1" }] })!.state).toBe("created");
    const r = parseTickets({ ...base, tickets: [{ title: "a", key: "AGN-1" }, { title: "b", error: "needs component" }] })!;
    expect(r.state).toBe("refused");
    expect(madeCount(r.tickets)).toBe(1);
  });
  test("rejects bad input", () => {
    expect(parseTickets({ ...base, tickets: [] })).toBeNull();
    expect(parseTickets({ ...base, project: "" })).toBeNull();
    expect(parseTickets({ ...base, tickets: [{ kind: "bug" }] })).toBeNull();
    expect(parseTickets({ ...base, state: "created" })).toBeNull(); // created with no key
  });
  test("cuts and cleans fields", () => {
    const b = parseTickets({ ...base, tickets: [{ title: "x".repeat(500), kind: "weird", priority: "HIGH", labels: ["a", 3, ""], links: [{ rel: "Child of", key: "bad" }, { rel: "Relates to", key: "AGN-9" }] }] })!;
    expect(b.tickets[0]!.title.length).toBe(201);
    expect(b.tickets[0]!.kind).toBe("task");
    expect(b.tickets[0]!.priority).toBe("high");
    expect(b.tickets[0]!.labels).toEqual(["a", "3"]);
    expect(b.tickets[0]!.links).toEqual([{ rel: "Relates to", key: "AGN-9", title: undefined }]);
  });
  test("summary and message", () => {
    const ts = parseTickets({ ...base, tickets: [{ title: "a", points: 3 }, { title: "b", points: 1 }] })!.tickets;
    expect(draftSummary(ts)).toBe("2 stories, 4 points");
    expect(createMessage(ts)).toBe("Create 2 tickets in Jira: a; b");
  });
});
describe("through the fence", () => {
  test("a tickets fence is a block; an old jira fence reads as a tickets block of Jira", () => {
    expect(parseFence(JSON.stringify(base))?.[0]).toMatchObject({ type: "tickets", provider: "jira" });
    expect(parseFence(JSON.stringify({ ...base, type: "tickets", provider: "linear" }))?.[0]).toMatchObject({ type: "tickets", provider: "linear" });
    expect(parseFence(JSON.stringify({ ...base, type: "tickets" }))?.[0]).toMatchObject({ type: "tickets", provider: "jira" });
  });
});
