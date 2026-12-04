import { describe, expect, test } from "bun:test";
import { applyOwnerEdit, diffBoxes, groupByKind, parseMetadata, parseVision, snapRect, treeHash, treeToBoxes, tallFrame, type Box } from "./boxes";

// A recorded-shape answer of a design connector's metadata tool: sparse XML, ids like "12:34", absolute rectangles.
const XML = `<frame id="12:1" name="Login" x="0" y="0" width="390" height="844">
  <text id="12:2" name="Title" x="24" y="80" width="200" height="32">Welcome back</text>
  <instance id="12:3" name="Field / Email" x="24" y="160" width="342" height="48">
    <text id="12:4" name="Label" x="36" y="172" width="80" height="20">Email</text>
  </instance>
  <rounded-rectangle id="12:5" name="Continue button" x="24" y="700" width="342" height="52" />
  <text id="12:6" name="Hint" x="24" y="760" width="300" height="18">Forgot &amp; reset</text>
  <vector id="12:7" name="Divider" x="24" y="690" width="342" height="1" />
</frame>`;

describe("metadata parser", () => {
  test("reads the tree with ids, types, names, rects and text", () => {
    const t = parseMetadata(XML)!;
    expect(t).toMatchObject({ id: "12:1", type: "frame", name: "Login", w: 390, h: 844 });
    expect(t.children.map((c) => c.id)).toEqual(["12:2", "12:3", "12:5", "12:6", "12:7"]);
    expect(t.children[0]).toMatchObject({ type: "text", text: "Welcome back", x: 24, y: 80 });
    expect(t.children[1]!.children[0]).toMatchObject({ id: "12:4", text: "Email" });
    expect(t.children[3]!.text).toBe("Forgot & reset");
  });
  test("garbage gives null, not a throw", () => {
    expect(parseMetadata("not xml")).toBeNull();
    expect(parseMetadata("")).toBeNull();
  });
});

describe("tree to boxes", () => {
  const tree = parseMetadata(XML)!;
  test("one box per text, instance, button-like shape and image; not per vector line", () => {
    const boxes = treeToBoxes(tree, { w: 390, h: 844 }, "p1");
    const texts = boxes.filter((b) => b.kind === "text");
    expect(texts.length).toBe(3); // equals the count of text nodes in the tree
    expect(boxes.map((b) => b.nodeId)).not.toContain("12:7");
    expect(boxes.find((b) => b.nodeId === "12:5")!.kind).toBe("button");
    expect(boxes.find((b) => b.nodeId === "12:3")!.kind).toBe("field");
  });
  test("nesting: parentKey names the enclosing box; keys are picture:node", () => {
    const boxes = treeToBoxes(tree, { w: 390, h: 844 }, "p1");
    const label = boxes.find((b) => b.nodeId === "12:4")!;
    expect(label.key).toBe("p1:12:4");
    expect(label.parentKey).toBe("p1:12:3");
    expect(label.origin).toBe("tree");
  });
  test("rectangles scale to the exported picture and are relative to the root frame", () => {
    const t = parseMetadata(`<frame id="1:1" name="F" x="100" y="200" width="100" height="50"><text id="1:2" name="T" x="110" y="210" width="40" height="10">Hi</text></frame>`)!;
    const b = treeToBoxes(t, { w: 200, h: 100 }, "p")[0]!; // picture is 2x
    expect(b).toMatchObject({ x: 20, y: 20, w: 80, h: 20 });
  });
  test("no live element is lost: every box is inside the picture", () => {
    for (const b of treeToBoxes(tree, { w: 390, h: 844 }, "p1")) {
      expect(b.x).toBeGreaterThanOrEqual(0); expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(390); expect(b.y + b.h).toBeLessThanOrEqual(844);
    }
  });
});

describe("version hash", () => {
  const hash = (xml: string) => treeHash(parseMetadata(xml)!);
  test("same tree, same hash; whitespace and attribute order do not matter", () => {
    expect(hash(XML)).toBe(hash(XML.replace(/\n\s*/g, "")));
    expect(hash(XML)).toBe(hash(XML.replace('x="24" y="80"', 'y="80" x="24"')));
  });
  test("a moved node changes the hash and exactly one box differs", () => {
    const moved = XML.replace('x="24" y="80"', 'x="24" y="96"');
    expect(hash(moved)).not.toBe(hash(XML));
    const a = treeToBoxes(parseMetadata(XML)!, { w: 390, h: 844 }, "p"), b = treeToBoxes(parseMetadata(moved)!, { w: 390, h: 844 }, "p");
    const d = diffBoxes(a, b);
    expect(d.changed.map((x) => x.key)).toEqual(["p:12:2"]);
    expect(d.gone).toEqual([]); expect(d.added).toEqual([]);
  });
  test("a changed text, a removed node and a new node are told apart", () => {
    const next = XML.replace("Welcome back", "Hello").replace(/<vector[^>]*\/>/, "").replace("</frame>", `<text id="12:9" name="New" x="1" y="1" width="10" height="10">x</text></frame>`);
    const d = diffBoxes(treeToBoxes(parseMetadata(XML)!, { w: 390, h: 844 }, "p"), treeToBoxes(parseMetadata(next)!, { w: 390, h: 844 }, "p"));
    expect(d.changed.map((x) => x.key)).toEqual(["p:12:2"]);
    expect(d.added.map((x) => x.key)).toEqual(["p:12:9"]);
    expect(d.gone).toEqual([]); // the vector was never a box
  });
  test("a box key stays the same across versions", () => {
    const a = treeToBoxes(parseMetadata(XML)!, { w: 390, h: 844 }, "p"), b = treeToBoxes(parseMetadata(XML.replace("Email", "Mail"))!, { w: 390, h: 844 }, "p");
    expect(a.map((x) => x.key)).toEqual(b.map((x) => x.key));
  });
});

describe("vision answer", () => {
  test("rectangles on a 0..1000 grid become pixel boxes with kind, name and confidence", () => {
    const out = parseVision(JSON.stringify({ boxes: [{ x: 100, y: 200, w: 500, h: 100, kind: "button", name: "Save", confidence: 0.9 }] }), { w: 400, h: 800 });
    expect(out).toEqual([{ x: 40, y: 160, w: 200, h: 80, kind: "button", name: "Save", confidence: 0.9 }]);
  });
  test("accepts a fenced answer and drops bad rows, unknown kinds become group", () => {
    const text = "```json\n" + JSON.stringify({ boxes: [{ x: 0, y: 0, w: 100, h: 100, kind: "weird", name: "A", confidence: 1 }, { x: -5, y: 0, w: 0, h: 10, kind: "text", name: "B" }, { x: 950, y: 950, w: 400, h: 400, kind: "text", name: "C", confidence: 0.4 }, "x"] }) + "\n```";
    const out = parseVision(text, { w: 1000, h: 1000 });
    expect(out.map((b) => b.name)).toEqual(["A", "C"]);
    expect(out[0]!.kind).toBe("group");
    expect(out[1]).toMatchObject({ x: 950, w: 50, h: 50 }); // clamped into the picture
  });
  test("overlap above half drops the weaker box", () => {
    const out = parseVision(JSON.stringify({ boxes: [{ x: 0, y: 0, w: 500, h: 500, kind: "text", name: "A", confidence: 0.9 }, { x: 10, y: 10, w: 500, h: 500, kind: "text", name: "B", confidence: 0.5 }, { x: 600, y: 600, w: 100, h: 100, kind: "image", name: "C", confidence: 0.8 }] }), { w: 1000, h: 1000 });
    expect(out.map((b) => b.name)).toEqual(["A", "C"]);
  });
  test("not JSON gives an empty list", () => {
    expect(parseVision("sorry, I cannot", { w: 10, h: 10 })).toEqual([]);
  });
});

describe("edge snap", () => {
  // 100x60 gray picture, white, with a dark 40x20 block at (30,20)
  const w = 100, h = 60, g = new Uint8Array(w * h).fill(255);
  for (let y = 20; y < 40; y++) for (let x = 30; x < 70; x++) g[y * w + x] = 20;
  test("a loose rectangle snaps to the block's strong edges", () => {
    const s = snapRect(g, w, h, { x: 27, y: 17, w: 47, h: 26 });
    expect(s).toEqual({ x: 30, y: 20, w: 40, h: 20 });
  });
  test("with no edge inside the search band the rectangle stays", () => {
    const r = { x: 2, y: 2, w: 10, h: 10 };
    expect(snapRect(g, w, h, r)).toEqual(r);
  });
});

describe("owner edits", () => {
  const base: Box = { key: "v:1", nodeId: null, parentKey: null, x: 10, y: 10, w: 50, h: 20, kind: "text", name: "A", text: "", origin: "vision", confidence: 0.4, ignored: false };
  test("renaming a vision box keeps its text, which is its name, in step; a tree box text stays", () => {
    const v: Box = { ...base, name: "Sign in", text: "Sign in" };
    expect(applyOwnerEdit(v, { name: "Log in" })).toMatchObject({ name: "Log in", text: "Log in" });
    const t: Box = { ...v, origin: "tree", text: "Sign in", name: "Sign in" };
    expect(applyOwnerEdit(t, { name: "Title" }).text).toBe("Sign in");
    expect(applyOwnerEdit({ ...base, name: "Logo", text: "" }, { name: "Mark" }).text).toBe("");
  });
  test("move or resize makes the box the owner's and certain", () => {
    const e = applyOwnerEdit(base, { x: 12, w: 60 });
    expect(e).toMatchObject({ x: 12, w: 60, origin: "owner", confidence: 1 });
  });
  test("Not an element sets ignored; Box is right sets owner; rects clamp to the picture", () => {
    expect(applyOwnerEdit(base, { ignored: true }).ignored).toBe(true);
    expect(applyOwnerEdit(base, { right: true })).toMatchObject({ origin: "owner", confidence: 1 });
    expect(applyOwnerEdit(base, { x: 500, w: 900 }, { w: 100, h: 100 })).toMatchObject({ x: 99, w: 1 });
  });
  test("a tree box edited by the owner keeps its node id", () => {
    expect(applyOwnerEdit({ ...base, origin: "tree", nodeId: "1:2" }, { x: 11 })).toMatchObject({ origin: "owner", nodeId: "1:2" });
  });
});

describe("list grouping and shape", () => {
  test("not compared: group by kind in a fixed order", () => {
    const b = (kind: Box["kind"], key: string): Box => ({ key, nodeId: null, parentKey: null, x: 0, y: 0, w: 1, h: 1, kind, name: key, text: "", origin: "tree", confidence: 1, ignored: false });
    const g = groupByKind([b("image", "i"), b("text", "t1"), b("button", "b"), b("text", "t2"), b("field", "f")]);
    expect(g.map((x) => [x.kind, x.boxes.length])).toEqual([["text", 2], ["button", 1], ["field", 1], ["image", 1]]);
  });
  test("tall frames keep the picture on the left; wide ones stack", () => {
    expect(tallFrame({ w: 390, h: 844 })).toBe(true);
    expect(tallFrame({ w: 1440, h: 900 })).toBe(false);
  });
});

describe("snap keeps thin text lines", () => {
  test("an axis the snap would squash below 70 % keeps its loose sides", () => {
    // a 100x40 picture, white, with a 2 px dark glyph row at y 20: a loose text box 10..30 must not collapse onto it
    const w = 100, h = 40, gray = new Uint8Array(w * h).fill(255);
    for (let x = 10; x < 90; x++) { gray[20 * w + x] = 0; gray[21 * w + x] = 0; }
    const r = snapRect(gray, w, h, { x: 10, y: 14, w: 80, h: 14 });
    expect(r.h).toBe(14);
    expect(r.y).toBe(14);
  });
});
