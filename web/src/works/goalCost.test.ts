import { expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { costLabel } = await import("./goals");
test("costLabel", () => { expect(costLabel(null)).toBeNull(); expect(costLabel(0)).toBe("$0.00"); expect(costLabel(0.004)).toBe("<$0.01"); expect(costLabel(12.345)).toBe("$12.35"); });
