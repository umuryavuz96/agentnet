// Sidekick's state is the address (docs/plans/sidekick-architecture.md 6.1) and an agent's new work follows owner Q1.
import { beforeEach, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { route } = await import("../router");
const S = await import("./store");
const P = await import("./panel");
const { toastMsg, runToastAction } = await import("../ui/api");

const head = (id: number, agent: string, extra: Record<string, unknown> = {}) => ({ id, kind: "tickets", title: "D" + id, agent, chats: [{ agent }], status: "open", statusBy: "agent", statusReason: null, statusAt: 1, rev: 1, parent: null, needsOwner: false, chip: { label: "D" + id, questions: 0, percent: null }, run: null, ...extra }) as never;
const ev = (h: { id: number; rev: number; chip: unknown }) => ({ id: h.id, rev: h.rev, changed: ["created"], chip: h.chip, head: h }) as never;
beforeEach(() => { S.resetWorks(); S.works.enabled = true; route.value = { page: "agents", query: { chat: "alpha" } }; });

test("open writes work=<id> into the address, a switch replaces it, dismiss removes it and keeps the rest", () => {
  P.openWork(4);
  expect([route.value.query.work, P.shownWork.value, P.focus.want]).toEqual(["4", 4, true]);
  P.openWork(P.QUESTIONS);
  expect([P.shownKey.value, P.shownWork.value]).toEqual(["questions", null]);
  P.dismiss();
  expect([P.shownKey.value, route.value.query.chat]).toEqual([null, "alpha"]);
});
test("another page opens Sidekick on that page", () => {
  route.value = { page: "usage", query: {} };
  P.openWork(6); expect([route.value.page, P.shownWork.value]).toEqual(["usage", 6]);
});
test("Q1: an agent's new work takes an empty panel in its own chat, without moving focus", () => {
  S.applyWorkEvent(ev(head(1, "alpha")));
  expect([P.shownWork.value, P.focus.want, S.works.fresh]).toEqual([1, false, []]);
});
test("Q1: it never takes the panel from another chat's work, nor from a chat not on screen: it gets the new dot", () => {
  S.putHead(head(1, "beta")); P.openWork(1);
  S.applyWorkEvent(ev(head(2, "alpha")));
  expect([P.shownWork.value, S.works.fresh]).toEqual([1, [2]]);
  P.dismiss();
  S.applyWorkEvent(ev(head(3, "gamma")));
  expect([P.shownKey.value, S.works.fresh]).toEqual([null, [2, 3]]);
  P.openWork(2); // opening it clears its dot
  expect(S.works.fresh).toEqual([3]);
});
test("Q1: a live work of the same chat on screen is being read: a second new draft does not take it, it gets the dot", () => {
  S.putHead(head(9, "alpha", { kind: "review", status: "open" })); P.openWork(9);
  S.applyWorkEvent(ev(head(20, "alpha", { kind: "checklist", status: "waiting" })));
  expect([P.shownWork.value, S.works.fresh]).toEqual([9, [20]]);
});
test("Q1: the new draft takes over from its own parent, or from an ended draft of the same chat", () => {
  S.putHead(head(5, "alpha")); P.openWork(5);
  S.applyWorkEvent(ev(head(6, "alpha", { parent: 5 })));
  expect([P.shownWork.value, S.works.fresh]).toEqual([6, []]);
  S.putHead(head(6, "alpha", { status: "closed", rev: 2 }));
  S.applyWorkEvent(ev(head(7, "alpha")));
  expect(P.shownWork.value).toBe(7);
});
test("Q1: the owner's Questions view is kept; a list read never opens anything", async () => {
  P.openWork(P.QUESTIONS);
  S.applyWorkEvent(ev(head(4, "alpha")));
  expect([P.shownKey.value, S.works.fresh]).toEqual(["questions", [4]]);
  P.dismiss(); S.resetWorks(); S.works.enabled = true;
  await S.loadWorks((async () => ({ works: [], heads: [head(9, "alpha")] })) as never);
  expect([P.shownKey.value, S.works.fresh]).toEqual([null, []]);
});
test("home address", () => {
  P.toggleHome();
  expect([route.value.query.work, P.shownKey.value]).toEqual(["home", "home"]);
  P.toggleHome();
  expect(P.shownKey.value).toBeNull();
  P.openWork(7); P.toggleHome();
  expect(P.shownKey.value).toBeNull();
  P.openWork(P.QUESTIONS); P.toggleHome();
  expect(P.shownKey.value).toBeNull();
  P.toggleHome(); P.openWork(8); P.openWork(P.HOME);
  expect([P.shownKey.value, P.shownWork.value]).toEqual(["home", null]);
});

// AGENT-1075: the agent ends its draft outside the panel ("Withdrawn by the agent"): the pane that shows it closes
const moved = (h: { id: number; rev: number; chip: unknown }) => ({ id: h.id, rev: h.rev, changed: ["status"], chip: h.chip, head: h }) as never;
const withdrawn = (id: number) => head(id, "alpha", { kind: "review", status: "closed", statusBy: "agent", rev: 2 });
test("a draft the agent withdraws closes the pane, and the toast's Show opens it again", () => {
  S.putHead(head(31, "alpha", { kind: "review", status: "waiting" })); P.openWork(31);
  S.applyWorkEvent(moved(withdrawn(31)));
  expect([P.shownKey.value, route.value.query.chat, toastMsg.text]).toEqual([null, "alpha", "Draft withdrawn by the agent"]);
  runToastAction();
  expect(P.shownWork.value).toBe(31);
  S.applyWorkEvent(moved(head(31, "alpha", { kind: "review", status: "closed", statusBy: "agent", rev: 3 }))); // already ended: it stays
  expect(P.shownWork.value).toBe(31);
});
test("the list read after a hidden tab closes the pane too", async () => {
  S.putHead(head(32, "alpha", { kind: "review" })); P.openWork(32);
  await S.loadWorks((async () => ({ works: [], heads: [withdrawn(32)] })) as never);
  expect(P.shownKey.value).toBeNull();
});
test("a route answer's guess first, then the service's head: the pane still closes", () => {
  S.putHead(head(33, "alpha", { kind: "review" })); P.openWork(33);
  S.putHead(withdrawn(33), true);
  S.applyWorkEvent(moved(withdrawn(33)));
  expect(P.shownKey.value).toBeNull();
});
test("the pane stays: another work on screen, the owner's own Discard, the agent's Done on the owner's button", () => {
  S.putHead(head(34, "alpha")); S.putHead(head(35, "alpha")); P.openWork(34);
  S.applyWorkEvent(moved(withdrawn(35)));
  expect(P.shownWork.value).toBe(34);
  S.putHead(head(34, "alpha", { status: "closed", statusBy: "agent", rev: 2 }), true); // the guess of a Discard keeps the old statusBy
  S.applyWorkEvent(moved(head(34, "alpha", { status: "closed", statusBy: "owner", rev: 2 })));
  expect(P.shownWork.value).toBe(34);
  S.putHead(head(36, "alpha", { status: "acting", statusBy: "owner" })); P.openWork(36);
  S.applyWorkEvent(moved(head(36, "alpha", { status: "done", rev: 2 })));
  expect(P.shownWork.value).toBe(36);
});
