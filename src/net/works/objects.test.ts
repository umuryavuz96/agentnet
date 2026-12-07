// The Objects tab's data: the agent maps each marked element of a design frame to the backend object field it shows, directly or
// through functions (file:line), with work_draft op link {objects}. The viewer reads the mapping back with element labels and counts.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-objects-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../core/db");
const { createAgent } = await import("../routes");
const { worksRoutes } = await import("./routes");
const { setReadDoor } = await import("../sources/index");
const { fixtureDoor } = await import("./sourceRead");
const { frameView, overview, setPicturesRoot } = await import("./pictures");
const { setMarker } = await import("./picturesRoutes");
const { onWorksEvent: onWorks } = await import("./events");
const st = await import("../store");
import type { Env } from "../../core/http";
import type { ObjectsAnswer } from "./objects";

const FIX = join(import.meta.dir, "../../../test/fixtures/design");
const pics = mkdtempSync(join(tmpdir(), "an-objects-pics-"));
setPicturesRoot(pics);
setMarker(async () => []);
afterAll(() => { setPicturesRoot(null); setReadDoor(null); setMarker(null); rmSync(pics, { recursive: true, force: true }); });

const app = new Hono<Env>(); const api = new Hono<Env>(); worksRoutes(api); app.route("/api/v1", api);
const req = (path: string, init?: RequestInit) => app.request("/api/v1" + path, init);
const json = (method: string, body: unknown, token?: string) => ({ method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const URL1 = "https://www.figma.com/design/SAMPLEFILE/App?node-id=12-1";

let agent: { id: string; token: string };
const tool = (b: unknown, token = agent.token) => req("/agentnet/works/draft", json("POST", b, token));
beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); setReadDoor(fixtureDoor(FIX)); agent = createAgent({ name: "director", by: "t" }); });

/** A tracked work with one linked frame; its live boxes in reading order. */
async function setup() {
  const id = (await (await tool({ op: "track", title: "Order page" })).json() as { id: number }).id;
  await tool({ op: "link", id, design: { add: [URL1] } });
  const frame = overview(id).frames[0]!;
  const boxes = frameView(id, frame.id)!.boxes.filter((b) => !b.ignored && b.kind !== "group");
  return { id, frame: frame.id, boxes };
}
const mapping = (frame: number, a: string, b: string, c: string) => ({
  screen: { frame, build: "a41c9e2" },
  objects: [
    { id: "order", label: "Order", source: "GET /api/orders/:id", call: "GET /api/orders/ord_1", fields: [
      { key: "subtotal_cents", type: "int", value: "18500" }, { key: "currency", type: "enum", value: "EUR" }, { key: "customer_id", type: "ref", value: "cus_1" }, { key: "note", type: "string?", value: "null" }] },
    { id: "customer", source: "GET /api/customers/:id", fields: [{ key: "id", type: "string", value: "cus_1" }, { key: "name", type: "string", value: "Maya" }] },
  ],
  maps: [
    { box: a, shown: "€185.00", at: "OrderSummary.tsx:60", fields: ["order.subtotal_cents", "order.currency"], via: [{ fn: "formatPrice", at: "src/format/price.ts:18", does: "turned 18500 into €185.00" }], how: "read" },
    { box: b, shown: "Maya", fields: ["customer.name"] },
  ],
  static: [{ box: c, at: "OrderSummary.tsx:80" }],
  refs: [{ from: "order.customer_id", to: "customer.id" }],
});
const read = async (id: number) => (await (await req(`/agentnet-panel/works/${id}/objects`)).json()) as ObjectsAnswer;

describe("work_draft link objects", () => {
  test("a mapping links elements to fields; the viewer reads it with labels, kinds and counts", async () => {
    const { id, frame, boxes } = await setup();
    expect(boxes.length).toBeGreaterThan(3);
    const [a, b, c] = boxes;
    const r = await tool({ op: "link", id, objects: mapping(frame, a!.key, b!.key, c!.key) });
    expect(r.status).toBe(200);
    const ans = await r.json() as { objects: { shows: string }; shows: { tabs: { id: string }[] } };
    expect(ans.objects.shows).toContain("2 of");
    expect(ans.shows.tabs.map((t) => t.id)).toContain("objects");

    const o = await read(id);
    expect(o.screens).toHaveLength(1);
    const s = o.screens[0]!;
    expect(s.frame).toBe(frame);
    expect(s.build).toBe("a41c9e2");
    expect(s.by).toBe("director");
    expect(s.objects.map((x) => x.id)).toEqual(["order", "customer"]);
    expect(s.objects[1]!.label).toBe("Customer");
    // every live non-group box is an element; labels in reading order, static ones with s
    const ea = s.elements.find((e) => e.box === a!.key)!, eb = s.elements.find((e) => e.box === b!.key)!, ec = s.elements.find((e) => e.box === c!.key)!;
    expect(ea.kind).toBe("via");
    expect(ea.fields).toEqual(["order.subtotal_cents", "order.currency"]);
    expect(ea.via).toEqual([{ fn: "formatPrice", at: "src/format/price.ts:18", does: "turned 18500 into €185.00" }]);
    expect(eb.kind).toBe("direct");
    expect(ec.kind).toBe("static");
    expect(ec.label).toMatch(/^s\d+$/);
    expect(ea.label).toMatch(/^e\d+$/);
    // a box in no list is not known yet
    expect(s.elements.filter((e) => e.kind === "unknown").length).toBe(boxes.length - 3);
    // field use counts: subtotal feeds one element, the ref field joins customer.id, note is unused
    const order = s.objects[0]!;
    expect(order.fields.find((f) => f.key === "subtotal_cents")!.uses).toEqual([ea.label]);
    expect(order.fields.find((f) => f.key === "customer_id")!.ref).toBe("customer.id");
    expect(order.fields.find((f) => f.key === "note")!.uses).toEqual([]);
    expect(s.counts).toEqual({ elements: boxes.length, mapped: 2, fields: 6, used: 3, unknown: boxes.length - 3 });
    expect(s.refs).toEqual([{ from: "order.customer_id", to: "customer.id" }]);
  });

  test("the call emits an objects change, so an open viewer reads again without a reload", async () => {
    const { id, frame, boxes } = await setup();
    const seen: string[][] = [];
    const off = onWorks((e) => { if (e.type === "work" && e.id === id) seen.push(e.changed); });
    await tool({ op: "link", id, objects: mapping(frame, boxes[0]!.key, boxes[1]!.key, boxes[2]!.key) });
    off();
    expect(seen.some((c) => c.includes("objects"))).toBe(true);
  });

  test("a new mapping for the same frame replaces the one before; pending boxes show as not known yet with what is read", async () => {
    const { id, frame, boxes } = await setup();
    await tool({ op: "link", id, objects: mapping(frame, boxes[0]!.key, boxes[1]!.key, boxes[2]!.key) });
    const m = mapping(frame, boxes[0]!.key, boxes[1]!.key, boxes[2]!.key);
    await tool({ op: "link", id, objects: { ...m, maps: m.maps.slice(0, 1), pending: [{ box: boxes[1]!.key, reading: "total.ts" }] } });
    const s = (await read(id)).screens[0]!;
    const e = s.elements.find((x) => x.box === boxes[1]!.key)!;
    expect(e.kind).toBe("pending");
    expect(e.reading).toBe("total.ts");
    expect(s.counts.mapped).toBe(1);
  });

  test("a wrong mapping is refused with the path that is wrong, and nothing is stored", async () => {
    const { id, frame, boxes } = await setup();
    const bad = async (o: unknown, want: string) => {
      const r = await tool({ op: "link", id, objects: o });
      expect(r.status).toBe(400);
      expect(JSON.stringify(await r.json())).toContain(want);
    };
    const m = mapping(frame, boxes[0]!.key, boxes[1]!.key, boxes[2]!.key);
    await bad({ ...m, screen: { frame: 99999 } }, "screen.frame");
    await bad({ ...m, maps: [{ box: "no-such-box", fields: ["order.currency"] }] }, "maps[0].box");
    await bad({ ...m, maps: [{ box: boxes[0]!.key, fields: ["order.nope"] }] }, "maps[0].fields[0]");
    await bad({ ...m, refs: [{ from: "order.currency", to: "shop.id" }] }, "refs[0].to");
    expect((await read(id)).screens).toEqual([]);
  });

  test("the Objects tab counts the elements not known yet; the viewer marks them right or wrong", async () => {
    const { id, frame, boxes } = await setup();
    await tool({ op: "link", id, objects: mapping(frame, boxes[0]!.key, boxes[1]!.key, boxes[2]!.key) });
    const w = await (await req(`/agentnet-panel/works/${id}`)).json() as { work: { tabs: { id: string; count?: string }[] } };
    expect(w.work.tabs.find((t) => t.id === "objects")?.count).toBe(String(boxes.length - 3));
    const r = await req(`/agentnet-panel/works/${id}/objects/check`, json("POST", { frame, box: boxes[0]!.key, verdict: "wrong" }));
    expect(r.status).toBe(200);
    const e = (await read(id)).screens[0]!.elements.find((x) => x.box === boxes[0]!.key)!;
    expect(e.verdict).toBe("wrong");
  });

  test("only an agent whose chat is attached may map; a work with no mapping reads as no screens", async () => {
    const { id, frame, boxes } = await setup();
    const other = createAgent({ name: "other", by: "t" });
    const r = await tool({ op: "link", id, objects: mapping(frame, boxes[0]!.key, boxes[1]!.key, boxes[2]!.key) }, other.token);
    expect(r.status).toBe(403);
    expect((await read(id)).screens).toEqual([]);
  });
});
