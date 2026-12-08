import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { useDatabase } from "../../core/db";
import type { Env } from "../../core/http";
import { setReadDoor } from "../sources/index";
import { decodePng } from "./png";
import { saveFlows, setPicturesRoot } from "./pictures";
import { picturesRoutes, setMarker } from "./picturesRoutes";
import { fixtureDoor } from "./sourceRead";
import { designSource } from "../sources/design";
import { sourceIO } from "../sources/index";
import { createWork } from "./store";

const FIX = join(import.meta.dir, "../../../test/fixtures/design");
const root = mkdtempSync(join(tmpdir(), "sk-routes-"));
const app = new Hono<Env>();
picturesRoutes(app);
beforeAll(() => { setPicturesRoot(root); });
afterAll(() => { setPicturesRoot(null); setReadDoor(null); setMarker(null); rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { useDatabase(new Database(":memory:")); setReadDoor(fixtureDoor(FIX)); });

const get = (p: string) => app.request(p);
const send = (p: string, method: string, body: unknown) => app.request(p, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("picture routes", () => {
  test("unknown work: 404", async () => {
    expect((await get("/agentnet-panel/works/999999/pictures")).status).toBe(404);
  });
  test("page link: suggested frames, Track all, thumbnails of 168, one frame with boxes", async () => {
    const w = createWork("Auth", null);
    await designSource.attached!(w.id, { kind: "design-node", source: "design", label: "x", target: { file: "SAMPLEFILE", node: "0:1" } }, sourceIO(designSource));
    let o = await (await get(`/agentnet-panel/works/${w.id}/pictures`)).json() as { frames: { id: number; thumbUrl: string }[]; suggested: number; tracked: number; percent: null };
    expect([o.suggested, o.tracked, o.percent]).toEqual([6, 0, null]);
    o = await (await send(`/agentnet-panel/works/${w.id}/pictures`, "POST", { track: o.frames.map((f) => f.id), state: "tracked" })).json() as typeof o;
    expect(o.tracked).toBe(6);
    const thumb = await get(o.frames[0]!.thumbUrl.replace("/v1/panel/", "/agentnet-panel/"));
    expect(thumb.headers.get("content-type")).toBe("image/png");
    expect(decodePng(new Uint8Array(await thumb.arrayBuffer()))!.w).toBe(168);
    const f = await (await get(`/agentnet-panel/works/${w.id}/pictures/${o.frames[0]!.id}`)).json() as { boxes: unknown[]; percent: null; boxOrigin: string };
    expect(f.boxes.length).toBeGreaterThan(5);
    expect(f.percent).toBeNull();
    expect(f.boxOrigin).toBe("tree");
    // the wire never carries a path of this machine
    const raw = await (await get(`/agentnet-panel/works/${w.id}/pictures/${o.frames[0]!.id}`)).text();
    expect(raw).not.toContain(root);
    expect(raw).not.toContain("\"file\"");
  });
  test("pasted screenshot: vision boxes, owner edits, Mark again keeps them", async () => {
    setMarker(async () => [{ x: 24, y: 700, w: 342, h: 52, kind: "button", name: "Continue", confidence: 0.9 }, { x: 24, y: 224, w: 342, h: 32, kind: "text", name: "Title", confidence: 0.3 }]);
    const w = createWork("Paste", null);
    const png = readFileSync(join(FIX, "SAMPLEFILE/12-1.png"));
    const r = await app.request(`/agentnet-panel/works/${w.id}/pictures`, { method: "POST", headers: { "content-type": "image/png" }, body: png });
    const pid = ((await r.json()) as { picture: { id: number } }).picture.id;
    await Bun.sleep(5);
    let f = await (await get(`/agentnet-panel/works/${w.id}/pictures/${pid}`)).json() as { boxes: { key: string; uncertain: boolean; origin: string }[]; uncertain: number; boxOrigin: string };
    expect([f.boxes.length, f.uncertain, f.boxOrigin]).toEqual([2, 1, "vision"]);
    const unsure = f.boxes.find((b) => b.uncertain)!;
    expect((await send(`/agentnet-panel/works/${w.id}/pictures/${pid}/boxes/${encodeURIComponent(unsure.key)}`, "PATCH", { right: true })).status).toBe(200);
    expect((await send(`/agentnet-panel/works/${w.id}/pictures/${pid}/boxes`, "POST", { x: 130, y: 772, w: 130, h: 16, name: "Forgot", kind: "text" })).status).toBe(200);
    f = await (await send(`/agentnet-panel/works/${w.id}/pictures/${pid}/mark`, "POST", {})).json() as typeof f;
    expect(f.boxes.length).toBe(3);
    expect(f.uncertain).toBe(0);
    expect(f.boxes.filter((b) => b.origin === "owner").length).toBe(2);
  });
  test("a tree box cannot be moved; Mark again on a tree frame is refused", async () => {
    const w = createWork("Login", null);
    await designSource.attached!(w.id, { kind: "design-node", source: "design", label: "x", target: { file: "SAMPLEFILE", node: "12:1" } }, sourceIO(designSource));
    const o = await (await get(`/agentnet-panel/works/${w.id}/pictures`)).json() as { frames: { id: number }[] };
    const pid = o.frames[0]!.id, f = await (await get(`/agentnet-panel/works/${w.id}/pictures/${pid}`)).json() as { boxes: { key: string }[] };
    expect((await send(`/agentnet-panel/works/${w.id}/pictures/${pid}/boxes/${encodeURIComponent(f.boxes[0]!.key)}`, "PATCH", { x: 3 })).status).toBe(409);
    expect((await send(`/agentnet-panel/works/${w.id}/pictures/${pid}/mark`, "POST", {})).status).toBe(409);
  });
  test("the overview carries the arrows with the box rect of the newest version; a removed frame takes its arrows", async () => {
    const w = createWork("Flow", null);
    for (const node of ["12:1", "12:2"]) await designSource.attached!(w.id, { kind: "design-node", source: "design", label: "x", target: { file: "SAMPLEFILE", node } }, sourceIO(designSource), { track: true });
    const url = `/agentnet-panel/works/${w.id}/pictures`;
    type O = { frames: { id: number }[]; flows: { from: number; to: number; label: string; box: { key: string; rect: Record<string, number> } | null }[] };
    let o = await (await get(url)).json() as O;
    expect(o.flows).toEqual([]);
    expect((o.frames[0] as unknown as { marks: unknown[] }).marks.length).toBeGreaterThan(5); // the Flow node draws them
    const [one, two] = o.frames.map((f) => f.id);
    const box = (await (await get(`${url}/${one}`)).json() as { boxes: { key: string; x: number; y: number; w: number; h: number }[] }).boxes[1]!;
    saveFlows(w.id, [{ from: one!, to: two!, box: box.key, label: "Tap" }, { from: two!, to: one!, box: null, label: "" }], "agent");
    o = await (await get(url)).json() as O;
    expect(o.flows).toEqual([{ from: one!, to: two!, label: "Tap", box: { key: box.key, rect: { x: box.x, y: box.y, w: box.w, h: box.h } } }, { from: two!, to: one!, label: "", box: null }]);
    o = await (await send(url, "POST", { track: [two], state: "removed" })).json() as O;
    expect(o.flows).toEqual([]);
  });
  test("the frame answer carries this frame's own links: the box, the target's number, name and per cent, or the outside place", async () => {
    const w = createWork("Goes to", null);
    for (const node of ["12:1", "12:2"]) await designSource.attached!(w.id, { kind: "design-node", source: "design", label: "x", target: { file: "SAMPLEFILE", node } }, sourceIO(designSource), { track: true });
    const url = `/agentnet-panel/works/${w.id}/pictures`;
    type L = { box: string | null; to: number | null; number: number | null; name: string; percent: number | null };
    const o = await (await get(url)).json() as { frames: { id: number; name: string }[] };
    const [one, two] = o.frames;
    const frame = async (id: number) => await (await get(`${url}/${id}`)).json() as { boxes: { key: string }[]; links: L[] };
    expect((await frame(one!.id)).links).toEqual([]);
    const box = (await frame(one!.id)).boxes[1]!;
    saveFlows(w.id, [{ from: one!.id, to: two!.id, box: box.key, label: "Tap" }, { from: two!.id, to: one!.id, box: null, label: "" }, { from: one!.id, to: null, toName: "Sign up", box: null, label: "" }], "agent");
    expect((await frame(one!.id)).links).toEqual([
      { box: box.key, to: two!.id, number: 2, name: two!.name, percent: null },
      { box: null, to: null, number: null, name: "Sign up", percent: null },
    ]);
    expect((await frame(two!.id)).links).toEqual([{ box: null, to: one!.id, number: 1, name: one!.name, percent: null }]);
  });
  test("each mark of a small print carries its state; nothing is compared yet", async () => {
    const w = createWork("Marks", null);
    await designSource.attached!(w.id, { kind: "design-node", source: "design", label: "x", target: { file: "SAMPLEFILE", node: "12:1" } }, sourceIO(designSource), { track: true });
    const o = await (await get(`/agentnet-panel/works/${w.id}/pictures`)).json() as { frames: { marks: { state: string }[]; counts: { unchecked: number } }[] };
    const f = o.frames[0]!;
    expect(f.marks.map((m) => m.state)).toEqual(Array(f.counts.unchecked).fill("unchecked"));
  });
});
