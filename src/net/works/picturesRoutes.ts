// The picture routes of a work (docs/plans/sidekick-plan.md 1.4, job 3). Panel auth; writes are panel writes (mount.ts).
// GET    /agentnet-panel/works/:id/pictures                 the Frames level: frames with counts, no boxes
// POST   /agentnet-panel/works/:id/pictures                 an image body: a pasted screenshot, marked by the vision call;
//                                                           JSON {track: [pid], state}: the owner tracks, suggests back or removes frames
// GET    /agentnet-panel/works/:id/pictures/offers          the Add frames sheet: every known frame with its group and why
// GET    /agentnet-panel/works/:id/pictures/:pid            the Frame level: one frame with its boxes and what changed
// GET    /agentnet-panel/works/:id/pictures/:pid/image      ?version (required) &width (168 or 528) or the full picture
// GET    .../pictures/:pid/pair/before|after                the before and after picture of the frame
// POST   /agentnet-panel/works/:id/pictures/:pid/compare    job 3: read the frame again from its source; answers the frame
// POST   /agentnet-panel/works/:id/pictures/:pid/mark       "Mark again": a new vision marking; the owner's boxes stay
// POST   /agentnet-panel/works/:id/pictures/:pid/boxes      the owner adds a box {x, y, w, h, name?, kind?}
// PATCH  /agentnet-panel/works/:id/pictures/:pid/boxes/:key the owner moves, resizes, confirms ("right") or leaves out a box
// POST   /agentnet-panel/works/:id/pictures/:pid/capture    "Capture the app screen": asks the attached agent; 409 when none
// PUT    .../boxes/:key/match                               job 4
import type { Hono } from "hono";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { problem, type Env } from "../../core/http";
import { IMAGE_MAX, sniff } from "../chatImages";
import { SOURCES, sourceIO, sourcesFor } from "../sources/index";
import type { BoxKind, DesignNode, OwnerPatch } from "./boxes";
import { BOX_KINDS } from "./boxes";
import { askCapture, attachedAgent, noteFrames } from "./designNotes";
import { markingEnds, markingStarts } from "./marking";
import { emitWork } from "./status";
import {
  addOwnerBox, compareFrame, editBox, frameView, imageFile, latestVersion, markAgain, noteRead, offersOf, overview, pairFile, pictureById, pictureNote, putVersion, setMembership, unmarkedFrames, versionOf, type Membership,
} from "./pictures";
import { workById } from "./store";
import { markPicture } from "./vision";

/** The least time between two reads for a frame that still has no stored picture. */
export const RECHECK_MS = 10 * 60_000;
const checked = new Map<number, number>(); // picture id -> last source read

type Vision = typeof markPicture;
let mark: Vision = markPicture;
/** Tests swap the vision call. */
export const setMarker = (f: Vision | null) => { mark = f ?? markPicture; };

function changed(workId: number) {
  const w = workById(workId);
  if (w) emitWork(workId, ["pictures"], sourcesFor(w.project));
}

/** Reads a frame from its source again; a new version is stored when the tree changed. False when the source cannot be read. */
export async function recheck(workId: number, pid: number, now = Date.now()): Promise<boolean> {
  const p = pictureById(pid), src = p && SOURCES.find((s) => s.id === p.source);
  if (!p || !src?.frame) return false;
  checked.set(pid, now);
  try {
    const c = await src.frame({ sourceId: p.sourceId, name: p.name, order: p.order, w: 0, h: 0, ...(p.page ? { page: p.page } : {}) }, sourceIO(src));
    const r = putVersion({ workId, source: p.source, sourceId: p.sourceId, role: p.role, name: p.name, ...(p.page ? { page: p.page } : {}), order: p.order },
      { tree: c.tree as DesignNode | null, image: c.image, ...(c.sourceVersion ? { sourceVersion: c.sourceVersion } : {}) }, { now });
    noteRead(workId, null, now);
    if (r.isNew) { changed(workId); noteFrames(workId, [pid], "changed"); }
    return true;
  } catch (e) { noteRead(workId, e instanceof Error ? e.message : String(e), now); return false; }
}

const flights = new Set<Promise<unknown>>();
const track = (p: Promise<unknown>) => { const done = () => { flights.delete(p); }; flights.add(p); p.then(done, done); };
/** Resolves when no marking call is in flight (tests, and a clean stop). */
export const idleMarking = async () => { while (flights.size) await Promise.all([...flights]); };

/** At boot: marks every frame a restart left unmarked, one call after the other, in the background. Each queued frame reads
 *  "marking" from now on. Answers how many frames it queued. */
export function resumeMarking(): number {
  const queue = unmarkedFrames();
  for (const f of queue) markingStarts(f.pid);
  track((async () => {
    for (const f of queue) {
      markingEnds(f.pid, true); // the queue's hold ends; markVision takes its own before any await
      await markVision(f.workId, f.pid).catch(() => false); // one broken frame does not stop the rest
    }
  })());
  return queue.length;
}

/** Marks a picture from its pixels (no tree) and stores the boxes; the owner's boxes stay. The frame says "marking" until this ends;
 *  no agent gets a message when it ends: the Design tab shows the progress, an agent reads it with op get. */
export function markVision(workId: number, pid: number): Promise<boolean> {
  const p = runMark(workId, pid);
  track(p);
  return p;
}
async function runMark(workId: number, pid: number): Promise<boolean> {
  const v = latestVersion(pid);
  if (!v?.file) return false;
  markingStarts(pid);
  const boxes = await mark(v.file, workId).catch(() => null);
  if (boxes) markAgain(pid, boxes); else noteRead(workId, "marking the picture failed, try Mark again");
  markingEnds(pid, !!boxes);
  changed(workId); // the Design tab reads the progress again; no message to an agent (AGENT-994)
  return !!boxes;
}

/** What the Frame level reads. `captureBy` is the agent a "Capture the app screen" would ask. */
const panelFrame = (workId: number, pid: number) => ({ ...frameView(workId, pid, { shown: true }), captureBy: attachedAgent(workId), note: pictureNote(workId) });

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export function picturesRoutes(api: Hono<Env>) {
  const P = "/agentnet-panel/works/:id{[0-9]+}/pictures";
  const work = (c: { req: { param(k: string): string } }) => workById(Number(c.req.param("id")));
  const pic = (c: { req: { param(k: string): string } }) => { const p = pictureById(Number(c.req.param("pid"))); return p && p.workId === Number(c.req.param("id")) ? p : null; };

  api.get(P, (c) => {
    const w = work(c);
    if (!w) return problem(c, 404, "Not Found", "agentnet: no such work");
    return c.json({ ...overview(w.id), note: pictureNote(w.id) });
  });

  api.get(`${P}/offers`, (c) => {
    const w = work(c);
    if (!w) return problem(c, 404, "Not Found", "agentnet: no such work");
    return c.json({ offers: offersOf(w.id) });
  });

  api.post(P, async (c) => {
    const w = work(c);
    if (!w) return problem(c, 404, "Not Found", "agentnet: no such work");
    const type = c.req.header("content-type") ?? "";
    if (type.startsWith("image/")) {
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      if (!bytes.length || bytes.length > IMAGE_MAX || !sniff(bytes)) return problem(c, 400, "Bad Request", "agentnet: a PNG, JPEG, GIF or WebP picture of at most 10 MB");
      const n = overview(w.id).frames.length;
      const { picture } = putVersion({ workId: w.id, source: "screen", sourceId: `paste-${randomBytes(6).toString("hex")}`, name: `Screenshot ${n + 1}`, order: n }, { tree: null, image: bytes });
      setMembership(w.id, picture.id, "tracked", "owner");
      changed(w.id);
      noteFrames(w.id, [picture.id], "added");
      void markVision(w.id, picture.id);
      return c.json(frameView(w.id, picture.id, { shown: true }));
    }
    const b = (await c.req.json().catch(() => ({}))) as { track?: unknown; state?: unknown };
    const state = (["tracked", "suggested", "removed"] as const).find((s) => s === b.state) ?? "tracked";
    const ids = Array.isArray(b.track) ? b.track.filter((x): x is number => typeof x === "number") : [];
    for (const pid of ids) if (pictureById(pid)?.workId === w.id) setMembership(w.id, pid, state as Membership, "owner");
    changed(w.id);
    noteFrames(w.id, ids, state);
    return c.json(overview(w.id));
  });

  api.get(`${P}/:pid{[0-9]+}`, async (c) => {
    const p = pic(c);
    if (!p) return problem(c, 404, "Not Found", "agentnet: no such picture");
    // a stored picture is drawn as it is (AGENT-996): only "compare again" reads the source for it
    if (!latestVersion(p.id)?.file && Date.now() - (checked.get(p.id) ?? 0) > RECHECK_MS) await recheck(p.workId, p.id);
    return c.json(panelFrame(p.workId, p.id));
  });

  api.get(`${P}/:pid{[0-9]+}/image`, (c) => {
    const p = pic(c), vid = c.req.query("version") ?? "", width = Number(c.req.query("width") ?? 0) || undefined;
    if (!p || !versionOf(p.id, vid)) return problem(c, 404, "Not Found", "agentnet: no such picture version");
    const file = imageFile(p.id, vid, width);
    if (!file) return problem(c, 404, "Not Found", "agentnet: this version has no picture");
    const bytes = readFileSync(file), kind = sniff(bytes);
    if (!kind) return problem(c, 404, "Not Found", "agentnet: not a picture");
    // a version never changes: the browser keeps it
    return c.body(bytes, 200, { "Content-Type": kind === "jpg" ? "image/jpeg" : `image/${kind}`, "Cache-Control": "private, max-age=31536000, immutable" });
  });

  api.get(`${P}/:pid{[0-9]+}/pair/:side{before|after}`, (c) => {
    const p = pic(c), file = p && pairFile(p.id, c.req.param("side") as "before" | "after");
    if (!file) return problem(c, 404, "Not Found", "agentnet: this frame has no such picture");
    const bytes = readFileSync(file), kind = sniff(bytes);
    if (!kind) return problem(c, 404, "Not Found", "agentnet: not a picture");
    // the URL names the file by its bytes (?v): the browser keeps it
    return c.body(bytes, 200, { "Content-Type": kind === "jpg" ? "image/jpeg" : `image/${kind}`, "Cache-Control": "private, max-age=31536000, immutable" });
  });

  api.post(`${P}/:pid{[0-9]+}/compare`, async (c) => {
    const p = pic(c);
    if (!p) return problem(c, 404, "Not Found", "agentnet: no such picture");
    await recheck(p.workId, p.id);
    compareFrame(p.id);
    changed(p.workId);
    return c.json(panelFrame(p.workId, p.id));
  });

  api.post(`${P}/:pid{[0-9]+}/mark`, async (c) => {
    const p = pic(c);
    if (!p) return problem(c, 404, "Not Found", "agentnet: no such picture");
    if (latestVersion(p.id)?.treeFile) return problem(c, 409, "Conflict", "agentnet: this frame has a node tree; its boxes are exact");
    await markVision(p.workId, p.id);
    return c.json(panelFrame(p.workId, p.id));
  });

  api.post(`${P}/:pid{[0-9]+}/capture`, (c) => {
    const p = pic(c), n = p ? overview(p.workId).frames.findIndex((f) => f.id === p.id) : -1;
    if (!p || n < 0) return problem(c, 404, "Not Found", "agentnet: no such picture");
    const agent = askCapture(p.workId, { number: n + 1, name: p.name });
    return agent ? c.json({ agent }) : problem(c, 409, "Conflict", "No agent is attached to this work.");
  });

  api.post(`${P}/:pid{[0-9]+}/boxes`, async (c) => {
    const p = pic(c), b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (!p) return problem(c, 404, "Not Found", "agentnet: no such picture");
    const r = { x: num(b.x), y: num(b.y), w: num(b.w), h: num(b.h) };
    if (r.x === undefined || r.y === undefined || r.w === undefined || r.h === undefined) return problem(c, 400, "Bad Request", "agentnet: x, y, w and h are numbers");
    const kind = BOX_KINDS.find((k) => k === b.kind) as BoxKind | undefined;
    const box = addOwnerBox(p.id, r as { x: number; y: number; w: number; h: number }, { ...(typeof b.name === "string" ? { name: b.name } : {}), ...(kind ? { kind } : {}) });
    if (!box) return problem(c, 400, "Bad Request", "agentnet: the box is empty");
    changed(p.workId);
    return c.json(box);
  });

  api.patch(`${P}/:pid{[0-9]+}/boxes/:key`, async (c) => {
    const p = pic(c), b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (!p) return problem(c, 404, "Not Found", "agentnet: no such picture");
    const patch: OwnerPatch = {};
    for (const k of ["x", "y", "w", "h"] as const) { const v = num(b[k]); if (v !== undefined) patch[k] = v; }
    if (typeof b.name === "string") patch.name = b.name;
    if (typeof b.ignored === "boolean") patch.ignored = b.ignored;
    if (b.right === true) patch.right = true;
    const box = editBox(p.id, c.req.param("key"), patch);
    if (!box) return problem(c, 409, "Conflict", "agentnet: no such box, or a box from the node tree cannot be moved");
    changed(p.workId);
    return c.json(box);
  });

  api.put(`${P}/:pid{[0-9]+}/boxes/:key/match`, (c) => problem(c, 501, "Not Implemented", "agentnet: matching comes with the app compare (job 4)"));
}
