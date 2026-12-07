import { describe, expect, test } from "bun:test";
import { elbow, fieldTip, hueOf, HUES, listRows, litOf, spread, useMark, chainOf, type ObjElement } from "./objects";

const el = (label: string, p: Partial<ObjElement> = {}): ObjElement => ({ box: label, label, name: label, text: "", boxKind: "text", rect: { x: 0, y: 0, w: 10, h: 10 }, kind: "direct", shown: null, at: null, fields: [], via: [], how: "read", reading: null, verdict: null, ...p });
const screen = {
  objects: [{ id: "order" }, { id: "customer" }],
  elements: [
    el("e1", { fields: ["order.subtotal_cents", "order.currency"], kind: "via", via: [{ fn: "formatPrice", at: "src/format/price.ts:18", does: null }], shown: "€185.00" }),
    el("e2", { fields: ["order.total_cents", "order.currency"], kind: "via", via: [{ fn: "orderTotal", at: "src/order/total.ts:9", does: null }, { fn: "formatPrice", at: "src/format/price.ts:18", does: null }] }),
    el("e3", { fields: ["customer.name"], shown: "Maya" }),
    el("s1", { kind: "static", at: "Cart.tsx:41" }),
    el("e4", { kind: "pending", reading: "total.ts" }),
    el("e5", { kind: "unknown" }),
  ],
};

describe("objects tab rules", () => {
  test("an element lights its fields; a field lights every element it feeds", () => {
    expect(litOf(screen, null)).toBeNull();
    const a = litOf(screen, { kind: "el", label: "e1" })!;
    expect([...a.els]).toEqual(["e1"]);
    expect([...a.fields]).toEqual(["order.subtotal_cents", "order.currency"]);
    const b = litOf(screen, { kind: "field", path: "order.currency" })!;
    expect([...b.els]).toEqual(["e1", "e2"]);
  });
  test("steps are pushed apart and kept in the column", () => {
    expect(spread([10, 12, 100], 40, 0, 1000)).toEqual([10, 50, 100]);
    expect(spread([990, 995], 40, 0, 1000)).toEqual([960, 1000]);
    expect(spread([50, 20], 40, 0, 1000)).toEqual([60, 20]);
    // a run that hits the bottom keeps its gaps up to the top; too many for the column: the gap shrinks to fit
    expect(spread([10, 11, 12], 40, 0, 60)).toEqual([0, 30, 60]);
    expect(spread([5, 6, 200], 40, 0, 1000)).toEqual([5, 45, 200]);
  });
  test("an elbow runs across, down at the channel, across; a flat line is one stroke", () => {
    expect(elbow(0, 10, 100, 10, 50)).toBe("M0 10H100");
    const d = elbow(0, 10, 100, 60, 50, 6);
    expect(d.startsWith("M0 10H44Q50 10 50 16V54Q50 60 56 60H100")).toBe(true);
  });
  test("the narrow list: element, field path, function; boxes in no list are left out", () => {
    const r = listRows(screen);
    expect(r.map((x) => x.label)).toEqual(["e1", "e2", "e3", "s1", "e4"]);
    expect(r[1]).toMatchObject({ path: "order.total_cents, order.currency", fn: "orderTotal() → formatPrice()" });
    expect(r[3]).toMatchObject({ path: "no object", fn: "Cart.tsx:41" });
    expect(r[4]).toMatchObject({ path: "not known yet", fn: "reading total.ts" });
  });
  test("a field's hover says where it comes from and what it feeds", () => {
    const t = fieldTip(screen, { id: "order", label: "Order", source: "GET /api/orders/:id", call: "GET /api/orders/ord_1" }, { key: "currency", type: "enum", value: "EUR", uses: ["e1", "e2"], ref: null });
    expect(t).toContain("Order from GET /api/orders/ord_1");
    expect(t).toContain("e2 e2: through orderTotal() → formatPrice() at src/order/total.ts:9");
    expect(useMark({ uses: ["e1", "e2"], ref: null })).toBe("×2");
    expect(useMark({ uses: [], ref: "customer.id" })).toBe("ref");
    expect(useMark({ uses: [], ref: null })).toBe("–");
    expect(chainOf([])).toBe("");
    expect(hueOf(screen, "customer")).toBe(HUES[1]);
  });
});
