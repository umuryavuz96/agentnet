import { afterAll, describe, expect, test } from "bun:test";
// the service loads routes.ts first; its modules import each other, so a test that enters at another file loads it first too
import "./routes";
import { CUT_TTL, GO_TURN_WAIT, cutLately, cutTurn, ownerCancel, ownerCapable, ownerHas, ownerHeld, ownerRelease, ownerPush, ownerReady, ownerReset, ownerTake, ownerTakeCut, setOwnerAbortable, setOwnerBusy, setOwnerCapable, setOwnerSteers, setOwnerTurns, setOwnerWaker } from "./ownerPlugin";
import { pollOpened } from "./liveness";

const routesWaker = setOwnerWaker(() => {}); afterAll(() => { setOwnerWaker(routesWaker); }); // the routes tests run in this process too

describe("owner queue", () => {
  test("push wakes the poll; take empties (at most once)", () => {
    ownerReset(); setOwnerCapable("a-1", true); const woke: string[] = []; setOwnerWaker((n) => woke.push(n));
    ownerPush("a-1", { nonce: "n", text: "t", at: 1 }); ownerPush("a-1", { nonce: null, text: "u", at: 2 });
    expect(woke).toEqual(["a-1", "a-1"]); expect(ownerReady("a-1")).toBe(true);
    expect(ownerTake("a-1").map((i) => i.text)).toEqual(["t", "u"]); expect(ownerTake("a-1")).toEqual([]);
    expect(ownerReady("a-1")).toBe(false);
  });
  test("held until a plugin that can take it says hello; sends without a nonce are never merged", () => {
    ownerReset(); setOwnerWaker(() => {});
    ownerPush("a-1", { nonce: null, text: "t", at: 1 }); ownerPush("a-1", { nonce: null, text: "t", at: 2 });
    expect(ownerCapable("a-1")).toBe(false); expect(ownerReady("a-1")).toBe(false); expect(ownerTake("a-1")).toEqual([]);
    expect(ownerHas("a-1")).toBe(true);
    setOwnerCapable("a-1", true);
    expect(ownerCapable("a-1")).toBe(true); expect(ownerTake("a-1")).toHaveLength(2);
  });
});

describe("held while the turn runs", () => {
  test("a busy agent's items wait in the service: not takeable, not ready, listed as held", () => {
    ownerReset(); setOwnerWaker(() => {}); setOwnerCapable("h-1", true); let busy = true; const was = setOwnerBusy(() => busy);
    ownerPush("h-1", { nonce: "a", text: "1", at: 1 }); ownerPush("h-1", { nonce: "b", text: "2", at: 2 });
    expect(ownerReady("h-1")).toBe(false); expect(ownerTake("h-1")).toEqual([]); expect(ownerHeld("h-1").map((i) => i.nonce)).toEqual(["a", "b"]);
    busy = false; // the turn ended: all go, in the order sent
    expect(ownerHeld("h-1")).toEqual([]); expect(ownerReady("h-1")).toBe(true); expect(ownerTake("h-1").map((i) => i.text)).toEqual(["1", "2"]);
    setOwnerBusy(was);
  });
  test("cancel removes one held item for good; release lets one go at once", () => {
    ownerReset(); const woke: string[] = []; setOwnerWaker((n) => woke.push(n)); setOwnerCapable("h-2", true); const was = setOwnerBusy(() => true);
    for (const n of ["a", "b", "c"]) ownerPush("h-2", { nonce: n, text: n, at: 1 });
    expect(ownerCancel("h-2", "a")).toBe(true); expect(ownerCancel("h-2", "a")).toBe(false); expect(ownerCancel("h-2", "zz")).toBe(false);
    woke.length = 0; expect(ownerRelease("h-2", "c")).toBe(true); expect(woke).toEqual(["h-2"]);
    expect(ownerHeld("h-2").map((i) => i.nonce)).toEqual(["b"]);
    expect(ownerTake("h-2").map((i) => i.nonce)).toEqual(["c"]); // only the released one
    expect(ownerCancel("h-2", "c")).toBe(false); // handed over: it cannot be taken back
    expect(ownerHeld("h-2").map((i) => i.nonce)).toEqual(["b"]);
    setOwnerBusy(was);
  });
  test("Send now lets only its row go: the others stay held through the gap after the cut and the turn that answers it", () => {
    // Live 2026-12-03: B taken 12:40:36.693, cut turn ended 36.766, A taken 37.101 while idle, B's turn began 37.305.
    ownerReset(); setOwnerWaker(() => {}); setOwnerCapable("h-3", true); let busy = true, turns = 1; const was = setOwnerBusy(() => busy), wasT = setOwnerTurns(() => turns);
    ownerPush("h-3", { nonce: "a", text: "A", at: 1 }); ownerPush("h-3", { nonce: "b", text: "B", at: 2 });
    expect(ownerRelease("h-3", "b")).toBe(true);
    expect(ownerTake("h-3").map((i) => i.nonce)).toEqual(["b"]);
    busy = false; // the cut turn ended; B's turn has not begun
    expect(ownerTake("h-3")).toEqual([]); expect(ownerReady("h-3")).toBe(false);
    expect(ownerHeld("h-3").map((i) => i.nonce)).toEqual(["a"]); // still above the composer, with its buttons
    busy = true; turns = 2; // B's turn runs
    expect(ownerTake("h-3")).toEqual([]); expect(ownerHeld("h-3").map((i) => i.nonce)).toEqual(["a"]);
    busy = false; // B answered: A goes now
    expect(ownerHeld("h-3")).toEqual([]); expect(ownerTake("h-3").map((i) => i.nonce)).toEqual(["a"]);
    setOwnerBusy(was); setOwnerTurns(wasT);
  });
  test("in the gap a held row can still be cancelled or sent now; a Send now whose turn never starts frees the rest", () => {
    ownerReset(); setOwnerWaker(() => {}); setOwnerCapable("h-4", true); let busy = true; const was = setOwnerBusy(() => busy);
    for (const n of ["a", "b", "c"]) ownerPush("h-4", { nonce: n, text: n, at: 1 });
    ownerRelease("h-4", "c"); expect(ownerTake("h-4").map((i) => i.nonce)).toEqual(["c"]);
    busy = false;
    expect(ownerCancel("h-4", "a")).toBe(true);
    expect(ownerRelease("h-4", "b")).toBe(true); expect(ownerTake("h-4").map((i) => i.nonce)).toEqual(["b"]);
    ownerPush("h-4", { nonce: "d", text: "d", at: 2 }); // typed in the gap: held too
    expect(ownerTake("h-4")).toEqual([]);
    expect(ownerTake("h-4", Date.now() + GO_TURN_WAIT + 1).map((i) => i.nonce)).toEqual(["d"]); // no turn came: nothing waits forever
    setOwnerBusy(was);
  });
  test("a host that steers (owner-steer): the owner's words go into the running turn at once, nothing waits for its end", () => {
    // The owner, 17 Dec 2026: a message waited for the whole turn, where a line typed in the terminal reaches the model in the turn.
    ownerReset(); setOwnerWaker(() => {}); setOwnerCapable("h-5", true); setOwnerSteers("h-5", true); const was = setOwnerBusy(() => true), wasT = setOwnerTurns(() => 1);
    ownerPush("h-5", { nonce: "a", text: "A", at: 1 }); ownerPush("h-5", { nonce: "b", text: "B", at: 2 });
    expect(ownerHeld("h-5")).toEqual([]); // no queue above the composer: nothing is held back
    expect(ownerHas("h-5")).toBe(true);
    expect(ownerTake("h-5").map((i) => i.nonce)).toEqual(["a", "b"]); // both leave while the turn runs
    ownerPush("h-5", { nonce: "c", text: "C", at: 3 });
    expect(ownerTake("h-5").map((i) => i.nonce)).toEqual(["c"]);
    // a host that cannot steer keeps the hold: its rows wait for the turn's end, and Send now lets one go
    setOwnerSteers("h-5", false); ownerPush("h-5", { nonce: "d", text: "D", at: 4 });
    expect(ownerHeld("h-5").map((i) => i.nonce)).toEqual(["d"]); expect(ownerTake("h-5")).toEqual([]);
    setOwnerBusy(was); setOwnerTurns(wasT);
  });
});

describe("ending the turn through the plugin", () => {
  test("only a polling plugin that can abort takes a cut; the poll takes it once", () => {
    ownerReset(); const woke: string[] = []; setOwnerWaker((n) => woke.push(n));
    setOwnerCapable("c-1", true); pollOpened("c-1#1");
    expect(cutTurn("c-1", "c-1#1", "t1")).toBe(false); // an older plugin: owner chat, no abort
    setOwnerAbortable("c-1", true);
    expect(cutTurn("c-1", "never-polled", "t1")).toBe(false);
    expect(ownerReady("c-1")).toBe(false); expect(cutLately("c-1")).toBe(false);
    expect(cutTurn("c-1", "c-1#1", "t1")).toBe(true);
    expect(woke).toEqual(["c-1"]); expect(ownerReady("c-1")).toBe(true); expect(cutLately("c-1")).toBe(true);
    expect(ownerTakeCut("c-1")).toBe("t1"); expect(ownerTakeCut("c-1")).toBeNull(); expect(ownerReady("c-1")).toBe(false);
  });
  test("a cut the plugin did not fetch in time is dropped, so it never ends a later turn", () => {
    ownerReset(); setOwnerWaker(() => {}); setOwnerCapable("c-2", true); setOwnerAbortable("c-2", true); pollOpened("c-2#1");
    cutTurn("c-2", "c-2#1", "");
    expect(ownerTakeCut("c-2", Date.now() + CUT_TTL + 1)).toBeNull();
  });
});

test("a steering host whose turn runs: a handed message is on its way in (the page shows it queued), not held and not cancellable", () => {
  const O = require("./ownerPlugin") as typeof import("./ownerPlugin");
  const was = O.setOwnerBusy(() => true);
  try {
    O.setOwnerCapable("enters-a", true); O.setOwnerSteers("enters-a", true);
    O.ownerPush("enters-a", { nonce: "n1", text: "skip the docs", at: 1 });
    expect(O.ownerEnters("enters-a")).toBe(true);
    expect(O.ownerIsHeld("enters-a", "n1")).toBe(false);
    expect(O.ownerCancel("enters-a", "n1")).toBe(false);
    O.setOwnerCapable("holds-b", true); O.setOwnerSteers("holds-b", false);
    expect(O.ownerEnters("holds-b")).toBe(false); // a host that does not steer holds it for the turn's end, as before
  } finally { O.setOwnerBusy(was); }
});
