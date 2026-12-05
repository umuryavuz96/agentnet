import { describe, expect, test } from "bun:test";
import { bgShown, bgVisible, BG_KEEP_MS, BG_STALE_MS } from "./bg";
import type { BgRow } from "./net";
import { BG_STALE_MS as SERVER_STALE_MS } from "../../src/net/store";
const row = (o: Partial<BgRow>): BgRow => ({ id: "x", kind: "shell", label: "l", state: "running", startedAt: 0, endedAt: null, ...o });
describe("bg rows", () => {
  test("the service stops counting a row as busy at the same age the card calls it stale", () => {
    expect(SERVER_STALE_MS).toBe(BG_STALE_MS);
  });
  test("running past an hour is stale, fresh is running", () => {
    expect(bgShown(row({}), BG_STALE_MS - 1)).toBe("running");
    expect(bgShown(row({}), BG_STALE_MS + 1)).toBe("stale");
    expect(bgShown(row({ state: "done", endedAt: 5 }), BG_STALE_MS * 2)).toBe("done");
  });
  test("a row the session still reports counts from its last report", () => {
    expect(bgShown(row({ seenAt: BG_STALE_MS }), BG_STALE_MS + 1)).toBe("running");
    expect(bgVisible([row({ seenAt: BG_STALE_MS })], BG_STALE_MS + BG_KEEP_MS + 1)).toHaveLength(1);
  });
  test("a shell still running 10 hours after its last report stays on the map as stale (root's wait loop, 5 Dec)", () => {
    const ten = 10 * 60 * 60_000;
    expect(bgShown(row({}), ten)).toBe("stale");
    expect(bgVisible([row({})], ten)).toHaveLength(1);
  });
  test("finished rows leave after 2 min, a running row never leaves without an end signal", () => {
    expect(bgVisible([row({ state: "done", endedAt: 0 })], BG_KEEP_MS - 1)).toHaveLength(1);
    expect(bgVisible([row({ state: "done", endedAt: 0 })], BG_KEEP_MS + 1)).toHaveLength(0);
    expect(bgVisible([row({})], BG_STALE_MS + 1)).toHaveLength(1);
    expect(bgVisible([row({})], BG_STALE_MS + BG_KEEP_MS + 1)).toHaveLength(1);
  });
});
