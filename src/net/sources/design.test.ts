import "../director"; // load order: director first (windows <-> routes <-> director import cycle)
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useDatabase } from "../../core/db";
import { countText, parseMetadata } from "../works/boxes";
import { boxesOf, frameView, overview, pictureNote, setPicturesRoot } from "../works/pictures";
import { fixtureDoor, liveDoor, setSourceCapable, sourcePosted, sourceReadReset, sourceTake } from "../works/sourceRead";
import { createWork } from "../works/store";
import { designSource } from "./design";
import { setReadDoor, sourceIO } from "./index";
import { linkPosted, linksReset, setLinkCapable } from "../linkCards";
import { pollOpened } from "../liveness";

const FIX = join(import.meta.dir, "../../../test/fixtures/design");
const root = mkdtempSync(join(tmpdir(), "sk-design-"));
setPicturesRoot(root);
afterAll(() => { setPicturesRoot(null); setReadDoor(null); rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { useDatabase(new Database(":memory:")); setReadDoor(fixtureDoor(FIX)); });

const link = (node: string) => ({ kind: "design-node", source: "design", label: "Design frame", target: { file: "SAMPLEFILE", node } });

describe("anchors", () => {
  test("a design link in a chat line is an anchor keyed by file and node", () => {
    const hits = designSource.anchors[0]!.find({ id: "m1", kind: "owner", ts: 0, text: "build this https://www.figma.com/design/SAMPLEFILE/App?node-id=12-1 please" }, { id: "a", name: "x", project: null, branch: null });
    expect(hits).toEqual([{ key: "SAMPLEFILE/12:1", label: "Design frame", target: { file: "SAMPLEFILE", node: "12:1", url: "https://www.figma.com/design/SAMPLEFILE/App?node-id=12-1" } }]);
  });
});

describe("attached", () => {
  test("a link to one frame tracks it with a box over every text layer", async () => {
    const w = createWork("Login", null);
    await designSource.attached!(w.id, link("12:1"), sourceIO(designSource));
    const o = overview(w.id);
    expect(o.frames).toHaveLength(1);
    expect(o.frames[0]!.membership.state).toBe("tracked");
    const tree = parseMetadata(readFileSync(join(FIX, "SAMPLEFILE/12-1.xml"), "utf8"))!;
    const v = frameView(w.id, o.frames[0]!.id)!;
    expect(v.boxes.filter((b) => b.kind === "text").length).toBe(countText(tree));
    expect(v.version.w).toBe(390);
  });
  test("a link to a page suggests its six frames and tracks none", async () => {
    const w = createWork("Auth", null);
    await designSource.attached!(w.id, link("0:1"), sourceIO(designSource));
    const o = overview(w.id);
    expect(o.suggested).toBe(6);
    expect(o.tracked).toBe(0);
    expect(o.frames[0]!.membership.reason).toBe("6 frames on this page");
    expect(o.pages).toEqual([{ id: "0:1", name: "Auth flow", order: 0 }]);
  });
  test("with no reachable source the frame keeps its picture and boxes, and the note says why", async () => {
    const w = createWork("Login", null);
    await designSource.attached!(w.id, link("12:1"), sourceIO(designSource));
    const pid = overview(w.id).frames[0]!.id, before = boxesOf(pid, frameView(w.id, pid)!.version.id).length;
    setReadDoor(null);
    await designSource.attached!(w.id, link("12:1"), sourceIO(designSource));
    expect(boxesOf(pid, frameView(w.id, pid)!.version.id).length).toBe(before);
    expect(pictureNote(w.id)).toMatch(/^Design source not reachable: no running agent has the connector\. Pictures are from \d\d:\d\d\.$/);
  });
  test("a tool the provider entry does not list is refused", async () => {
    await expect(sourceIO(designSource).read("delete_file", {})).rejects.toThrow("tool not allowed");
  });
});

describe("live door", () => {
  test("the ask rides on a capable agent's poll; only that agent's answer settles it", async () => {
    linksReset(); sourceReadReset();
    setLinkCapable("bob", "id-bob", true);
    linkPosted("bob", { servers: ["claude.ai Figma"] });
    setSourceCapable("bob", true);
    pollOpened("id-bob");
    const p = liveDoor("figma", "get_metadata", { fileKey: "F", nodeId: "1:2" });
    const [ask] = sourceTake("bob")!;
    expect(ask).toMatchObject({ provider: "figma", tool: "get_metadata", args: { fileKey: "F", nodeId: "1:2" } });
    expect(sourcePosted("eve", { id: ask!.id, ok: true, result: "x" })).toBe(false);
    expect(sourcePosted("bob", { id: ask!.id, ok: true, result: "<frame/>" })).toBe(true);
    expect(await p).toBe("<frame/>");
    await expect(liveDoor("linear", "get_issue", {})).rejects.toThrow("source not reachable");
    linksReset(); sourceReadReset();
  });
});
