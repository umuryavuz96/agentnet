import { describe, expect, test } from "bun:test";
import { finishLeft } from "./agent";
describe("the countdown of a finished agent", () => {
  test("it counts down in minutes and seconds from finishAt", () => {
    expect(finishLeft({ finishAt: 10_000 + 522_000 }, 10_000)).toBe("finishes in 8:42");
    expect(finishLeft({ finishAt: 10_000 + 600_000 }, 10_000)).toBe("finishes in 10:00");
    expect(finishLeft({ finishAt: 10_000 + 5_400_000 }, 10_000)).toBe("finishes in 90:00");
    expect(finishLeft({ finishAt: 10_000 + 1 }, 10_000)).toBe("finishes in 0:01");
  });
  test("it stops at 0:00 and shows nothing without a wait", () => {
    expect(finishLeft({ finishAt: 5_000 }, 10_000)).toBe("finishes in 0:00");
    expect(finishLeft({ finishAt: null }, 10_000)).toBeNull();
    expect(finishLeft({}, 10_000)).toBeNull(); expect(finishLeft(undefined, 10_000)).toBeNull();
  });
});
