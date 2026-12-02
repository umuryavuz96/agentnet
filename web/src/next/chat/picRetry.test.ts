import { describe, expect, test } from "bun:test";
import { RETRY_MAX, retryDelay, retrySrc } from "./picRetry";

describe("a picture that answered 404 is asked for again", () => {
  test("every retry has its own address, so the browser does not reuse the failed one", () => {
    expect(retrySrc("/x/image?path=%2Fa.jpg", 0)).toBe("/x/image?path=%2Fa.jpg");
    expect(retrySrc("/x/image?path=%2Fa.jpg", 2)).toBe("/x/image?path=%2Fa.jpg&r=2");
  });
  test("waits grow, and after RETRY_MAX tries it stops (null)", () => {
    const waits = Array.from({ length: RETRY_MAX }, (_, i) => retryDelay(i));
    expect(waits.every((w, i) => w !== null && w > 0 && (i === 0 || w! > waits[i - 1]!))).toBe(true);
    expect(retryDelay(RETRY_MAX)).toBeNull();
  });
});
