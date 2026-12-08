import { afterAll, beforeAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { useDatabase } from "../../core/db";
import type { Env } from "../../core/http";
import { setReadDoor } from "../sources/index";
import { decodePng } from "./png";
import { boxesOf, offersOf, putVersion, saveFlows, setMembership, setPicturesRoot, versionsOf } from "./pictures";
import { idleMarking, markVision, picturesRoutes, resumeMarking, setMarker } from "./picturesRoutes";
import { _resetMarking, markingOf } from "./marking";
import { fixtureDoor } from "./sourceRead";
import { designSource } from "../sources/design";
import { sourceIO } from "../sources/index";
import { createWork } from "./store";
import "./drafts"; // registers the work_drafts table: a work head reads it, and this file runs alone too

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
  test("boot: a never-marked tracked frame is marked, one call at a time; removed and marked frames get no call", async () => {
    _resetMarking();
    const w = createWork("Restart", null);
    const add = (n: string, state: "tracked" | "removed", vision?: []) => {
      const { picture } = putVersion({ workId: w.id, source: "screen", sourceId: n, name: n }, { tree: null, image: readFileSync(join(FIX, "SAMPLEFILE/12-1.png")), ...(vision ? { vision } : {}) });
      setMembership(w.id, picture.id, state, "owner");
      return picture.id;
    };
    const a = add("a", "tracked"), b = add("b", "tracked"), gone = add("gone", "removed"), done = add("done", "tracked", []);
    let calls = 0, running = 0, most = 0;
    setMarker(async () => {
      calls++; most = Math.max(most, ++running);
      await Bun.sleep(2);
      running--;
      return [{ x: 1, y: 1, w: 10, h: 10, kind: "button", name: "Go", confidence: 0.9 }];
    });
    expect(resumeMarking()).toBe(2);
    expect([markingOf(a), markingOf(b), markingOf(gone), markingOf(done)]).toEqual(["marking", "marking", "marked", "marked"]); // a queued frame never reads "marked" with 0 boxes
    await idleMarking();
    expect([calls, most]).toEqual([2, 1]);
    expect([a, b, gone, done].map((id) => boxesOf(id, versionsOf(id)[0]!.id).length)).toEqual([1, 1, 0, 0]);
    expect([markingOf(a), markingOf(b)]).toEqual(["marked", "marked"]);
    expect(resumeMarking()).toBe(0);
  });
  test("a restart stops a marking call mid-flight: the frame is marked once at boot, and a frame with no boxes never loops", async () => {
    _resetMarking();
    const w = createWork("Mid-flight", null);
    const { picture } = putVersion({ workId: w.id, source: "screen", sourceId: "mid", name: "mid" }, { tree: null, image: readFileSync(join(FIX, "SAMPLEFILE/12-1.png")) });
    const pid = picture.id;
    setMembership(w.id, pid, "tracked", "owner");
    let finishOld!: (v: null) => void;
    setMarker(() => new Promise<null>((resolve) => { finishOld = resolve; })); // the old call never resolves before the restart
    void markVision(w.id, pid); // no await: the server does not wait for it
    _resetMarking(); // the restart: the flight stays in `flights`, the pending call is lost
    let calls = 0;
    setMarker(async () => { calls++; return []; }); // a picture with no elements
    expect(resumeMarking()).toBe(1);
    for (let i = 0; i < 400 && markingOf(pid) !== "marked"; i++) await Bun.sleep(5); // idleMarking would wait on the old flight
    expect(calls).toBe(1);
    expect(markingOf(pid)).toBe("marked");
    expect(resumeMarking()).toBe(0);
    finishOld(null); // the old call ends now and must not write boxes
    await idleMarking();
    expect(boxesOf(pid, versionsOf(pid)[0]!.id).length).toBe(0);
  });
  test("unknown work: 404", async () => {
    expect((await get("/agentnet-panel/works/999999/pictures")).status).toBe(404);
  });
  /** A design source that counts its reads; `slow` is the time one connector read takes, `shot` false: no screenshot in the answer. */
  const counting = (o: { slow?: number; shot?: boolean } = {}) => {
    const reads: string[] = [], fix = fixtureDoor(FIX);
    setReadDoor(async (p, t, a) => {
      reads.push(t);
      await Bun.sleep(o.slow ?? 0);
      return t === "get_screenshot" && o.shot === false ? { content: [] } : fix(p, t, a);
    });
    return reads;
  };
  const addFrame = async () => {
    const w = createWork("Open", null);
    const r = await designSource.attached!(w.id, { kind: "design-node", source: "design", label: "x", target: { file: "SAMPLEFILE", node: "12:1" } }, sourceIO(designSource), { track: true });
    return { w, url: `/agentnet-panel/works/${w.id}/pictures/${r!.pictures[0]}` };
  };
  /** Opens a frame long after the last read of it, so that no recent read hides a new one. */
  const openLater = async (url: string, hours: number) => {
    setSystemTime(new Date(Date.now() + hours * 3_600_000));
    try {
      const at = performance.now();
      const f = await (await get(url)).json() as { imageUrl: string };
      return { ms: Math.round(performance.now() - at), image: await get(f.imageUrl.replace("/v1/panel/", "/agentnet-panel/")) };
    } finally { setSystemTime(); }
  };

  test("a frame with a stored picture opens with no source read", async () => {
    const { url } = await addFrame();
    const reads = counting({ slow: 300 });
    const o = await openLater(url, 1);
    console.log(`open of a stored frame: ${o.ms} ms, source reads: ${reads.join(", ") || "none"}`);
    expect(reads).toEqual([]);
    expect(o.image.status).toBe(200);
  });

  test("a frame with no stored picture gets one at its first open, and is not read again", async () => {
    counting({ shot: false });
    const { url } = await addFrame(); // the source gave the tree but no picture
    let reads = counting();
    expect((await openLater(url, 2)).image.status).toBe(200);
    expect(reads).toEqual(["get_metadata", "get_screenshot"]);
    reads = counting();
    expect((await openLater(url, 3)).image.status).toBe(200);
    expect(reads).toEqual([]);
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
  test("the offers of a work: in this work, linked from a tracked frame, the same page, suggested; each says why", async () => {
    const w = createWork("Offers", null), png = readFileSync(join(FIX, "SAMPLEFILE/12-1.png"));
    const page = { id: "0:1", name: "Sign in", order: 0 };
    const put = (name: string, order: number, onPage = true) => putVersion({ workId: w.id, source: "design", sourceId: `F/${name}`, name, order, ...(onPage ? { page } : {}) }, { tree: null, image: png }).picture.id;
    const [login, email, code, wrong, dark, signup] = ["Login", "Email", "Code", "Wrong", "Dark", "Signup"].map((n, i) => put(n, i));
    const lone = put("Lone", 9, false);
    setMembership(w.id, login!, "tracked", "agent");
    setMembership(w.id, email!, "tracked", "source");
    setMembership(w.id, code!, "tracked", "owner");
    for (const id of [wrong, dark, signup]) setMembership(w.id, id!, "suggested", "source", undefined, "7 frames on this page");
    setMembership(w.id, lone, "suggested", "source", undefined, "7 frames on this page");
    // a link from a tracked frame offers its target; a link from an untracked one does not
    saveFlows(w.id, [{ from: email!, to: wrong!, box: null, label: "" }, { from: dark!, to: signup!, box: null, label: "" }], "agent");
    const by = (n: string) => offersOf(w.id).find((o) => o.name === n)!;
    expect(Object.fromEntries(offersOf(w.id).map((o) => [o.name, o.group]))).toEqual({ Login: "in", Email: "in", Code: "in", Wrong: "link", Dark: "page", Signup: "page", Lone: "suggested" });
    expect(by("Login").why).toMatch(/^\d\d:\d\d$/);
    expect(by("Code").why).toMatch(/^ticked by you, \d\d:\d\d$/);
    expect(by("Wrong").why).toBe(`from ${String(by("Email").number).padStart(2, "0")} Email`);
    expect(by("Dark").why).toBe("page Sign in");
    expect(by("Lone").why).toBe("7 frames on this page");
    expect(by("Wrong").number).toBeGreaterThan(0);
    // a removed frame is offered again, with no number
    setMembership(w.id, wrong!, "removed", "owner");
    expect([by("Wrong").group, by("Wrong").state, by("Wrong").number]).toEqual(["link", "removed", undefined]);
    setMembership(w.id, lone, "removed", "owner");
    expect([by("Lone").group, by("Lone").why]).toEqual(["suggested", "7 frames on this page"]);
    // the join time is the first line of the run, not a later repeat
    const at = by("Login").at;
    await Bun.sleep(3);
    setMembership(w.id, login!, "tracked", "agent");
    expect(by("Login").at).toBe(at);
    const r = await (await get(`/agentnet-panel/works/${w.id}/pictures/offers`)).json() as { offers: { name: string }[] };
    expect(r.offers.length).toBe(7);
    expect((await get("/agentnet-panel/works/999999/pictures/offers")).status).toBe(404);
  });
  test("untick then tick keeps the frame's versions and boxes", async () => {
    const w = createWork("History", null);
    await designSource.attached!(w.id, { kind: "design-node", source: "design", label: "x", target: { file: "SAMPLEFILE", node: "12:1" } }, sourceIO(designSource), { track: true });
    const url = `/agentnet-panel/works/${w.id}/pictures`;
    const pid = offersOf(w.id)[0]!.id, versions = versionsOf(pid), boxes = boxesOf(pid, versions.at(-1)!.id);
    expect(boxes.length).toBeGreaterThan(5);
    let o = await (await send(url, "POST", { track: [pid], state: "removed" })).json() as { tracked: number; removed: number };
    expect([o.tracked, o.removed]).toEqual([0, 1]);
    expect(offersOf(w.id)[0]!.state).toBe("removed");
    o = await (await send(url, "POST", { track: [pid], state: "tracked" })).json() as typeof o;
    expect([o.tracked, o.removed]).toEqual([1, 0]);
    expect(versionsOf(pid)).toEqual(versions);
    expect(boxesOf(pid, versions.at(-1)!.id)).toEqual(boxes);
  });
});
