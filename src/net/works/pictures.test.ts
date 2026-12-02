import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useDatabase } from "../../core/db";
import { createWork } from "./store";
import { decodePng, encodePng, type Raster } from "./png";
import { parseMetadata } from "./boxes";
import {
  addOwnerBox, boxesOf, setPicturesRoot, cropFile, editBox, frameView, imageFile, latestVersion, markAgain, overview, PICTURE_REF_KINDS, putVersion, setMembership, versionsOf,
} from "./pictures";

const root = mkdtempSync(join(tmpdir(), "sk-pictures-"));
setPicturesRoot(root);
afterAll(() => { setPicturesRoot(null); rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { useDatabase(new Database(":memory:")); });

/** A 390 x 844 PNG: white, with a black block where the "Continue" button is. */
function png(w = 390, h = 844, block = { x: 24, y: 700, w: 342, h: 52 }): Uint8Array {
  const data = new Uint8Array(w * h * 4).fill(255);
  for (let y = block.y; y < block.y + block.h; y++) for (let x = block.x; x < block.x + block.w; x++) data.set([0, 0, 0, 255], (y * w + x) * 4);
  return encodePng({ w, h, data } as Raster);
}
const XML = (title = "Welcome back", btnY = 700) => `<frame id="12:1" name="Login" x="0" y="0" width="390" height="844">
  <text id="12:2" name="Title" x="24" y="80" width="200" height="32">${title}</text>
  <rounded-rectangle id="12:5" name="Continue button" x="24" y="${btnY}" width="342" height="52" />
  <text id="12:6" name="Hint" x="24" y="760" width="300" height="18">Forgot</text>
</frame>`;
const FRAME = (workId: number) => ({ workId, source: "design", sourceId: "FILE/12:1", name: "Login", page: { id: "0:1", name: "Auth", order: 0 }, order: 0 });

describe("versions", () => {
  test("a tree frame stores one version, its picture, thumbnails and one box per text node", () => {
    const w = createWork("Login", null);
    const r = putVersion(FRAME(w.id), { tree: parseMetadata(XML())!, image: png() });
    expect(r.isNew).toBe(true);
    expect(r.version.w).toBe(390);
    const boxes = boxesOf(r.picture.id, r.version.id);
    expect(boxes.filter((b) => b.kind === "text").length).toBe(2);
    expect(existsSync(imageFile(r.picture.id, r.version.id, undefined)!)).toBe(true);
    const thumb = decodePng(readFileSync(imageFile(r.picture.id, r.version.id, 168)!))!;
    expect(thumb.w).toBe(168);
  });
  test("the same tree again is no new version; a changed tree is, and the old one stays", () => {
    const w = createWork("Login", null);
    const a = putVersion(FRAME(w.id), { tree: parseMetadata(XML())!, image: png() }, { now: 1000 });
    const same = putVersion(FRAME(w.id), { tree: parseMetadata(XML())!, image: png() }, { now: 2000 });
    expect(same.isNew).toBe(false);
    expect(same.version.id).toBe(a.version.id);
    const b = putVersion(FRAME(w.id), { tree: parseMetadata(XML("Hello", 690))!, image: png() }, { now: 3000 });
    expect(b.isNew).toBe(true);
    expect(b.picture.id).toBe(a.picture.id);
    expect(versionsOf(a.picture.id).map((v) => v.id)).toEqual([a.version.id, b.version.id]);
    expect(boxesOf(a.picture.id, a.version.id).length).toBe(3); // old boxes stay
    const v = frameView(w.id, a.picture.id)!;
    expect(v.change).toMatchObject({ changed: 2, gone: 0, added: 0, noticedAt: 3000, sinceAt: 1000 });
    expect(v.boxes.filter((x) => x.changed).map((x) => x.nodeId).sort()).toEqual(["12:2", "12:5"]);
  });
});

describe("not compared: no per cent anywhere", () => {
  test("overview and frame give null per cent and all boxes unchecked", () => {
    const w = createWork("Login", null);
    const r = putVersion(FRAME(w.id), { tree: parseMetadata(XML())!, image: png() });
    setMembership(w.id, r.picture.id, "tracked", "owner");
    const o = overview(w.id);
    expect(o.percent).toBeNull();
    expect(o.frames).toHaveLength(1);
    expect(o.frames[0]).toMatchObject({ percent: null, compared: null, boxOrigin: "tree", membership: { state: "tracked" } });
    expect(o.frames[0]!.counts).toEqual({ match: 0, differ: 0, missing: 0, unchecked: 3, extra: 0, ignored: 0 });
    expect(o.frames[0]!.thumbUrl).toContain("width=168");
    expect(frameView(w.id, r.picture.id)!.percent).toBeNull();
  });
  test("suggested frames are listed with their state; removed frames leave the overview", () => {
    const w = createWork("Login", null);
    const a = putVersion(FRAME(w.id), { tree: parseMetadata(XML())!, image: png() });
    const b = putVersion({ ...FRAME(w.id), sourceId: "FILE/12:9", name: "Signup", order: 1 }, { tree: null, image: png() });
    setMembership(w.id, a.picture.id, "suggested", "source");
    setMembership(w.id, b.picture.id, "suggested", "source");
    expect(overview(w.id).suggested).toBe(2);
    expect(overview(w.id).tracked).toBe(0);
    setMembership(w.id, a.picture.id, "tracked", "owner");
    setMembership(w.id, b.picture.id, "removed", "owner");
    const o = overview(w.id);
    expect(o.frames.map((f) => f.name)).toEqual(["Login"]);
    expect(o.tracked).toBe(1);
  });
});

describe("vision boxes and the owner's edits", () => {
  const vision = [
    { x: 20, y: 695, w: 350, h: 60, kind: "button" as const, name: "Continue", confidence: 0.9 },
    { x: 20, y: 75, w: 210, h: 40, kind: "text" as const, name: "Title", confidence: 0.4 },
  ];
  test("a pasted screenshot gets vision boxes; low confidence is uncertain", () => {
    const w = createWork("Paste", null);
    const r = putVersion({ workId: w.id, source: "screen", sourceId: "paste-1", name: "Screenshot", order: 0 }, { tree: null, image: png(), vision });
    const v = frameView(w.id, r.picture.id)!;
    expect(v.boxOrigin).toBe("vision");
    expect(v.uncertain).toBe(1);
    expect(v.boxes.every((b) => b.origin === "vision")).toBe(true);
  });
  test("an edited, added or settled box survives Mark again; vision boxes on top of it are dropped", () => {
    const w = createWork("Paste", null);
    const r = putVersion({ workId: w.id, source: "screen", sourceId: "paste-1", name: "Screenshot", order: 0 }, { tree: null, image: png(), vision });
    const [btn, title] = boxesOf(r.picture.id, r.version.id);
    const moved = editBox(r.picture.id, btn!.key, { x: 24, y: 700, w: 342, h: 52 })!;
    expect(moved).toMatchObject({ origin: "owner", x: 24, confidence: 1 });
    editBox(r.picture.id, title!.key, { ignored: true });
    const added = addOwnerBox(r.picture.id, { x: 24, y: 760, w: 300, h: 18 }, { name: "Hint", kind: "text" })!;
    markAgain(r.picture.id, [...vision, { x: 300, y: 10, w: 80, h: 30, kind: "image", name: "Logo", confidence: 0.95 }]);
    const after = boxesOf(r.picture.id, r.version.id);
    expect(after.find((b) => b.key === btn!.key)).toMatchObject({ x: 24, origin: "owner" });
    expect(after.find((b) => b.key === title!.key)).toMatchObject({ ignored: true, origin: "owner" });
    expect(after.find((b) => b.key === added.key)).toBeTruthy();
    expect(after.filter((b) => b.origin === "vision").map((b) => b.name)).toEqual(["Logo"]);
  });
  test("a tree box cannot be moved (exact), but it can be left out", () => {
    const w = createWork("Login", null);
    const r = putVersion(FRAME(w.id), { tree: parseMetadata(XML())!, image: png() });
    const b = boxesOf(r.picture.id, r.version.id)[0]!;
    expect(editBox(r.picture.id, b.key, { x: 5 })).toBeNull();
    expect(editBox(r.picture.id, b.key, { ignored: true })!.ignored).toBe(true);
  });
});

describe("references: crops and old versions", () => {
  test("a design-node ref crops its own version and says when the design changed since", async () => {
    const w = createWork("Login", null);
    const a = putVersion(FRAME(w.id), { tree: parseMetadata(XML())!, image: png() }, { now: 1000 });
    const btn = boxesOf(a.picture.id, a.version.id).find((b) => b.nodeId === "12:5")!;
    const kind = PICTURE_REF_KINDS.find((k) => k.id === "design-node")!;
    const ref = { id: "abcdefabcdef", kind: "design-node", source: "design", label: "Login › Continue button",
      target: { work: String(w.id), picture: String(a.picture.id), key: btn.key, node: "12:5" },
      selector: { type: "rect" as const, x: btn.x, y: btn.y, w: btn.w, h: btn.h, of: { w: 390, h: 844 } }, version: { id: a.version.id, at: 1000 } };
    const path = (await kind.makeCrop!(ref))!;
    const crop = decodePng(readFileSync(path))!;
    expect([crop.w, crop.h]).toEqual([342, 52]);
    expect(crop.data[0]).toBe(0); // the black button, not white page
    let res = await kind.resolve!(ref);
    expect(res.current).toEqual({ versionId: a.version.id, rect: { x: 24, y: 700, w: 342, h: 52 }, changed: false });
    putVersion(FRAME(w.id), { tree: parseMetadata(XML("Welcome back", 690))!, image: png() }, { now: 2000 });
    res = await kind.resolve!(ref);
    expect(res.current!.changed).toBe(true);
    expect(res.current!.rect).toEqual({ x: 24, y: 690, w: 342, h: 52 });
    expect(res.picture).toBe(path); // the old crop stays
  });
  test("a crop ref is a rectangle of the picture, clamped", () => {
    const w = createWork("Login", null);
    const a = putVersion(FRAME(w.id), { tree: null, image: png() });
    const p = cropFile(a.picture.id, a.version.id, { x: 380, y: 840, w: 50, h: 50 })!;
    expect(decodePng(readFileSync(p))!.w).toBe(10);
    expect(latestVersion(a.picture.id)!.id).toBe(a.version.id);
  });
});
