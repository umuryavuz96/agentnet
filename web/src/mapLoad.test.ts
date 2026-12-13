import { expect, test } from "bun:test";
import { mapLoad } from "./mapLoad";

const at = (o: Partial<Parameters<typeof mapLoad>[0]>) => mapLoad({ everLive: true, connected: true, count: 3, waiting: false, waited: 500, ...o });

test("before the first stream frame the map shows its loading state", () => {
  expect(at({ everLive: false })).toBe("loading");
  expect(at({ everLive: false, waited: 16_000 })).toBe("slow");
  expect(at({ everLive: false, waited: 31_000 })).toBe("down");
});

test("after the first frame the loading state stays until the map has drawn (the blank map after a reload, G956)", () => {
  expect(at({ waiting: true })).toBe("loading");
  expect(at({ waiting: true, waited: 16_000 })).toBe("slow");
  expect(at({ waiting: false })).toBe("none");
});

test("no agents is the empty state, also while the map would wait; offline wins over both", () => {
  expect(at({ count: 0, waiting: true })).toBe("empty");
  expect(at({ connected: false, waiting: true })).toBe("offline");
});
