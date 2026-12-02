import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { useDatabase } from "../../core/db";
import { setLightCall, usageToday } from "../lightModel";
import { markPicture, VISION_SYSTEM } from "./vision";

const PNG = join(import.meta.dir, "../../../test/fixtures/design/SAMPLEFILE/12-1.png");
afterAll(() => setLightCall(null));
beforeEach(() => useDatabase(new Database(":memory:")));

describe("vision marking", () => {
  test("asks once with the picture, snaps loose boxes to the button's edges, logs tokens", async () => {
    let asked: { image?: string; system: string } | null = null;
    // the Continue button is at 24,700 342x52 on a 390x844 picture: answer it loose by a few pixels
    setLightCall(async (a) => { asked = a; return { text: '```json\n{"boxes":[{"x":55,"y":825,"w":885,"h":66,"kind":"button","name":"Continue","confidence":0.9}]}\n```', tokens: 1234 }; });
    const boxes = (await markPicture(PNG, 7))!;
    expect(asked!.image).toBe(PNG);
    expect(asked!.system).toBe(VISION_SYSTEM);
    expect(boxes).toHaveLength(1);
    const b = boxes[0]!;
    expect(Math.abs(b.x - 24)).toBeLessThanOrEqual(1);
    expect(Math.abs(b.y - 700)).toBeLessThanOrEqual(1);
    expect(Math.abs(b.x + b.w - 366)).toBeLessThanOrEqual(1);
    expect(usageToday("works-vision")).toMatchObject({ tokens: 1234, calls: 1 });
  });
  test("a failed call is null and still counted", async () => {
    setLightCall(async () => null);
    expect(await markPicture(PNG)).toBeNull();
    expect(usageToday("works-vision")).toMatchObject({ calls: 1, tokens: 0 });
  });
});
