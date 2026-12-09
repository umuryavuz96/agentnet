// Pictures of a work and their boxes, with versions (docs/plans/sidekick-plan.md 2 and 3). A picture is one frame of a work, kept
// under one id for every version; a version is a hash of its node tree (or of its bytes when there is no tree). Old versions and
// their boxes stay, so an old reference still resolves. Job 3 has no compare: every box is unchecked and no per cent exists.
// Names no product: a source hands a tree and a picture; the vision path hands rectangles.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { dir } from "../../core/config";
import { db } from "../../core/db";
import { sniff } from "../imageType";
import { applyOwnerEdit, diffBoxes, treeHash, treeToBoxes, UNCERTAIN, type Box, type BoxKind, type DesignNode, type Marked, type OwnerPatch, type Rect, type VisionBox } from "./boxes";
import type { BoxView, Counts, FrameOffer, FrameSummary, FrameView, Membership, OfferGroup, Overview, Page, Picture, Version, FlowArrow, FrameLink, FramePair } from "./pictureTypes";
export type { BoxView, Counts, FlowArrow, FrameLink, FrameOffer, FrameSummary, FrameView, Membership, Overview, Page, Picture, Version } from "./pictureTypes";
import { markingOf, type Marking } from "./marking";
import { addWorksDdl, addWorksMigration } from "./schema";
import type { Ref } from "./model";
import { cropPng, decodePng, encodePng, resizePng } from "./png";
import type { RefKindDef } from "./refs";
import { addItem, ensureSchema, itemsOf } from "./store";
import { registerTabCount, registerTabRows } from "./views";

export const PICTURE_DDL = [
  `CREATE TABLE IF NOT EXISTS work_pictures (id INTEGER PRIMARY KEY AUTOINCREMENT, work_id INTEGER NOT NULL, source TEXT NOT NULL, source_id TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'design',
     name TEXT NOT NULL, page_json TEXT, ord INTEGER NOT NULL DEFAULT 0, links_json TEXT, at INTEGER NOT NULL, title TEXT, UNIQUE (work_id, source, source_id, role))`,
  `CREATE TABLE IF NOT EXISTS work_picture_versions (picture_id INTEGER NOT NULL, version_id TEXT NOT NULL, at INTEGER NOT NULL, source_version TEXT, w INTEGER NOT NULL, h INTEGER NOT NULL,
     file TEXT, tree_file TEXT, box_origin TEXT NOT NULL, PRIMARY KEY (picture_id, version_id))`,
  `CREATE TABLE IF NOT EXISTS work_boxes (picture_id INTEGER NOT NULL, version_id TEXT NOT NULL, key TEXT NOT NULL, node_id TEXT, parent_key TEXT, x INTEGER NOT NULL, y INTEGER NOT NULL,
     w INTEGER NOT NULL, h INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL, confidence REAL NOT NULL DEFAULT 1,
     ignored INTEGER NOT NULL DEFAULT 0, ord INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (picture_id, version_id, key))`,
  `CREATE TABLE IF NOT EXISTS work_design_flows (work_id INTEGER NOT NULL, ord INTEGER NOT NULL, from_picture INTEGER NOT NULL, to_picture INTEGER, to_name TEXT, box_key TEXT, label TEXT NOT NULL DEFAULT '',
     by TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (work_id, ord))`,
  // the version whose marks the owner's Frame level shows until "Compare again"; no row: the version before the latest
  `CREATE TABLE IF NOT EXISTS work_picture_base (picture_id INTEGER PRIMARY KEY, version_id TEXT NOT NULL)`,
  // the app before and after a UI change, shown on the frame; the frame's own picture and boxes never change for it
  `CREATE TABLE IF NOT EXISTS work_picture_pairs (picture_id INTEGER PRIMARY KEY, before_file TEXT NOT NULL, after_file TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '',
     by TEXT NOT NULL, agent_id TEXT NOT NULL, job_id INTEGER, at INTEGER NOT NULL)`,
];
addWorksDdl(...PICTURE_DDL);
// the screen's short description from its marking (AGENT-998)
addWorksMigration((d) => { if (!(d.query("PRAGMA table_info(work_pictures)").all() as { name: string }[]).some((c) => c.name === "title")) d.run("ALTER TABLE work_pictures ADD COLUMN title TEXT"); });

/** The two widths made once per version: the grid print and the strip / flow node. The overview never loads a full picture. */
export const THUMB_WIDTHS = [168, 528] as const;
export const FRAME_KIND = "design-frame";


interface PicRow { title: string | null; id: number; work_id: number; source: string; source_id: string; role: string; name: string; page_json: string | null; ord: number; at: number }
interface VerRow { picture_id: number; version_id: string; at: number; source_version: string | null; w: number; h: number; file: string | null; tree_file: string | null; box_origin: Version["boxOrigin"] }
interface BoxRow { key: string; node_id: string | null; parent_key: string | null; x: number; y: number; w: number; h: number; kind: string; name: string; text: string; origin: Box["origin"]; confidence: number; ignored: number }
const picOf = (r: PicRow): Picture => ({ id: r.id, workId: r.work_id, source: r.source, sourceId: r.source_id, role: r.role, name: r.name, page: r.page_json ? JSON.parse(r.page_json) : null, order: r.ord, at: r.at, ...(r.title ? { title: r.title } : {}) });
const verOf = (r: VerRow): Version => ({ id: r.version_id, pictureId: r.picture_id, at: r.at, sourceVersion: r.source_version, w: r.w, h: r.h, file: r.file, treeFile: r.tree_file, boxOrigin: r.box_origin });
const boxOf = (r: BoxRow): Box => ({ key: r.key, nodeId: r.node_id, parentKey: r.parent_key, x: r.x, y: r.y, w: r.w, h: r.h, kind: r.kind as BoxKind, name: r.name, text: r.text, origin: r.origin, confidence: r.confidence, ignored: !!r.ignored });

let root: string | null = null;
/** Tests keep pictures in a temp folder; null puts the data folder back. */
export const setPicturesRoot = (r: string | null) => { root = r; };
const folder = (pid: number) => join(root ?? dir("data"), "work-pictures", String(pid));
const overlapShare = (a: Rect, b: Rect) => {
  const iw = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), ih = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return iw > 0 && ih > 0 ? (iw * ih) / Math.min(a.w * a.h, b.w * b.h) : 0;
};

export const pictureById = (pid: number): Picture | null => { ensureSchema(); const r = db().query("SELECT * FROM work_pictures WHERE id = ?").get(pid) as PicRow | null; return r ? picOf(r) : null; };
export const versionsOf = (pid: number): Version[] => (ensureSchema(), (db().query("SELECT * FROM work_picture_versions WHERE picture_id = ? ORDER BY at, rowid").all(pid) as VerRow[]).map(verOf));
export const versionOf = (pid: number, vid: string): Version | null => { ensureSchema(); const r = db().query("SELECT * FROM work_picture_versions WHERE picture_id = ? AND version_id = ?").get(pid, vid) as VerRow | null; return r ? verOf(r) : null; };
export const latestVersion = (pid: number): Version | null => versionsOf(pid).at(-1) ?? null;
export const boxesOf = (pid: number, vid: string): Box[] => (ensureSchema(), (db().query("SELECT * FROM work_boxes WHERE picture_id = ? AND version_id = ? ORDER BY ord, rowid").all(pid, vid) as BoxRow[]).map(boxOf));

function writeBoxes(pid: number, vid: string, boxes: Box[]) {
  db().run("DELETE FROM work_boxes WHERE picture_id = ? AND version_id = ?", [pid, vid]);
  const q = db().query("INSERT INTO work_boxes (picture_id, version_id, key, node_id, parent_key, x, y, w, h, kind, name, text, origin, confidence, ignored, ord) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  boxes.forEach((b, i) => q.run(pid, vid, b.key, b.nodeId, b.parentKey, b.x, b.y, b.w, b.h, b.kind, b.name, b.text ?? "", b.origin, b.confidence ?? 1, b.ignored ? 1 : 0, i));
}

const newKey = (pid: number) => `${pid}:b${randomBytes(4).toString("hex")}`;
/** What a box of this kind shows as text. The model gives the visible text as the name, so a text, button or field box carries it as text too
 *  (a tree box has its text layer); an image or a group has none. */
const SHOWS_TEXT: ReadonlySet<BoxKind> = new Set(["text", "button", "field"]);
/** Vision boxes for a picture: a box that overlaps an earlier vision box by more than half keeps that box's key; one that lies on an
 *  owner box is dropped (the owner's box wins). */
function visionBoxes(pid: number, vision: VisionBox[], before: Box[]): Box[] {
  const owner = before.filter((b) => b.origin === "owner"), old = before.filter((b) => b.origin === "vision"), used = new Set<string>();
  const out: Box[] = [];
  for (const v of vision) {
    if (owner.some((o) => overlapShare(o, v) > 0.5)) continue;
    const prev = old.find((o) => !used.has(o.key) && overlapShare(o, v) > 0.5);
    const key = prev?.key ?? newKey(pid);
    used.add(key);
    out.push({ key, nodeId: null, parentKey: null, x: v.x, y: v.y, w: v.w, h: v.h, kind: v.kind, name: v.name, text: SHOWS_TEXT.has(v.kind) ? v.name : "", origin: "vision", confidence: v.confidence, ignored: false });
  }
  return [...owner, ...out];
}

export interface FrameIn { workId: number; source: string; sourceId: string; role?: string; name: string; page?: Page; order?: number }
export interface FrameContent { tree: DesignNode | null; image: Uint8Array | null; sourceVersion?: string; vision?: VisionBox[] }

/** The owner's say over the marks of `from` on the boxes of `into`: a box the owner added, moved or said is right stays as it is
 *  (a marked box under it goes), and a box left out stays left out. */
function keepOwner(from: Box[], into: Box[]): Box[] {
  const owner = from.filter((b) => b.origin === "owner"), keys = new Set(owner.map((b) => b.key)), left = new Map(from.map((b) => [b.key, b.ignored]));
  const rest = into.filter((b) => !keys.has(b.key) && !(b.origin === "vision" && owner.some((o) => overlapShare(o, b) > 0.5)));
  return [...owner, ...rest.map((b) => (left.has(b.key) ? { ...b, ignored: left.get(b.key)! } : b))];
}

const storedBase = (pid: number) => (db().query("SELECT version_id FROM work_picture_base WHERE picture_id = ?").get(pid) as { version_id: string } | null)?.version_id ?? null;
const setBase = (pid: number, vid: string) => db().run("INSERT INTO work_picture_base (picture_id, version_id) VALUES (?, ?) ON CONFLICT (picture_id) DO UPDATE SET version_id = excluded.version_id", [pid, vid]);
/** A new latest version: the marks on screen stay those of `prev`, unless an older base already waits for the owner. */
const keepBase = (pid: number, prev: string) => db().run("INSERT OR IGNORE INTO work_picture_base (picture_id, version_id) VALUES (?, ?)", [pid, prev]);

/** Writes a version's picture and its thumbnails; null when the bytes are not a picture. */
function writePicture(d: string, vid: string, image: Uint8Array | null, raster: ReturnType<typeof decodePng>): string | null {
  const kind = image ? sniff(image) : null;
  if (!image || !kind) return null;
  mkdirSync(d, { recursive: true });
  const file = join(d, `${vid}.${kind}`);
  writeFileSync(file, image, { mode: 0o600 });
  if (raster) for (const tw of THUMB_WIDTHS) writeFileSync(join(d, `${vid}.w${tw}.png`), encodePng(resizePng(raster, tw)), { mode: 0o600 });
  return file;
}

/** A version stored without a picture takes the one a later read gives; its tree boxes are scaled to it. */
function fillPicture(v: Version, c: FrameContent): Version {
  const raster = c.image ? decodePng(c.image) : null;
  const file = v.file ? null : writePicture(folder(v.pictureId), v.id, c.image, raster);
  if (!file) return v;
  const w = raster?.w ?? v.w, h = raster?.h ?? v.h;
  db().run("UPDATE work_picture_versions SET file = ?, w = ?, h = ? WHERE picture_id = ? AND version_id = ?", [file, w, h, v.pictureId, v.id]);
  if (c.tree) writeBoxes(v.pictureId, v.id, keepOwner(boxesOf(v.pictureId, v.id), treeToBoxes(c.tree, { w, h }, String(v.pictureId))));
  return versionOf(v.pictureId, v.id)!;
}

/** Stores what a source read for one frame. A version that is already the latest changes nothing (but takes a picture it lacked); a new one writes the picture,
 *  its thumbnails, the tree and the boxes, and keeps the owner's boxes of the version before. */
export function putVersion(f: FrameIn, c: FrameContent, opts: { now?: number } = {}): { picture: Picture; version: Version; isNew: boolean } {
  ensureSchema();
  const now = opts.now ?? Date.now(), role = f.role ?? "design";
  db().run(`INSERT INTO work_pictures (work_id, source, source_id, role, name, page_json, ord, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (work_id, source, source_id, role) DO UPDATE SET name = excluded.name, page_json = excluded.page_json, ord = excluded.ord`,
    [f.workId, f.source, f.sourceId, role, f.name, f.page ? JSON.stringify(f.page) : null, f.order ?? 0, now]);
  const picture = picOf(db().query("SELECT * FROM work_pictures WHERE work_id = ? AND source = ? AND source_id = ? AND role = ?").get(f.workId, f.source, f.sourceId, role) as PicRow);
  const vid = c.tree ? treeHash(c.tree) : createHash("sha256").update(c.image ?? new Uint8Array()).digest("hex").slice(0, 16);
  const prev = latestVersion(picture.id);
  if (prev?.id === vid) return { picture, version: fillPicture(prev, c), isNew: false };
  const old = versionOf(picture.id, vid);
  if (old) { // back to a version seen before: make it the latest again
    if (prev) keepBase(picture.id, prev.id);
    db().run("UPDATE work_picture_versions SET at = ? WHERE picture_id = ? AND version_id = ?", [now, picture.id, vid]);
    return { picture, version: versionOf(picture.id, vid)!, isNew: true };
  }
  const d = folder(picture.id);
  mkdirSync(d, { recursive: true });
  const raster = c.image ? decodePng(c.image) : null;
  const w = raster?.w ?? c.tree?.w ?? 0, h = raster?.h ?? c.tree?.h ?? 0;
  const file = writePicture(d, vid, c.image, raster);
  let treeFile: string | null = null;
  if (c.tree) { treeFile = join(d, `${vid}.tree.json`); writeFileSync(treeFile, JSON.stringify(c.tree), { mode: 0o600 }); }
  const before = prev ? boxesOf(picture.id, prev.id) : [];
  const origin: Version["boxOrigin"] = c.tree ? "tree" : c.vision ? "vision" : "owner";
  const boxes = c.tree ? keepOwner(before, treeToBoxes(c.tree, { w, h }, String(picture.id))) : c.vision ? visionBoxes(picture.id, c.vision, before) : before.filter((b) => b.origin === "owner");
  if (prev) keepBase(picture.id, prev.id);
  db().run("INSERT INTO work_picture_versions (picture_id, version_id, at, source_version, w, h, file, tree_file, box_origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [picture.id, vid, now, c.sourceVersion ?? null, w, h, file, treeFile, origin]);
  writeBoxes(picture.id, vid, boxes);
  return { picture, version: versionOf(picture.id, vid)!, isNew: true };
}

/** "Mark again" on a picture marked from a picture: new vision boxes for the latest version; the owner's boxes stay as they are. */
export function markAgain(pid: number, vision: Marked): Box[] | null {
  const v = latestVersion(pid);
  if (!v) return null;
  if (vision.screen) db().run("UPDATE work_pictures SET title = ? WHERE id = ?", [vision.screen, pid]);
  const boxes = visionBoxes(pid, vision, boxesOf(pid, v.id));
  writeBoxes(pid, v.id, boxes);
  db().run("UPDATE work_picture_versions SET box_origin = 'vision' WHERE picture_id = ? AND version_id = ? AND box_origin = 'owner'", [pid, v.id]);
  return boxes;
}

/** Tracked frames whose latest picture has no tree and was never marked: a restart ended the marking call, or the call failed. */
export function unmarkedFrames(): { workId: number; pid: number }[] {
  ensureSchema();
  const members = new Map<number, ReturnType<typeof membershipOf>>();
  return (db().query("SELECT id, work_id FROM work_pictures WHERE role = 'design' ORDER BY id").all() as { id: number; work_id: number }[]).flatMap((r) => {
    const v = latestVersion(r.id);
    if (!v?.file || v.treeFile || v.boxOrigin !== "owner") return [];
    const m = members.get(r.work_id) ?? membershipOf(r.work_id);
    members.set(r.work_id, m);
    return m.get(r.id)?.state === "tracked" ? [{ workId: r.work_id, pid: r.id }] : [];
  });
}

/** "Compare again": the marks move on to the latest version, with the owner's say from the marks on screen. */
export function compareFrame(pid: number): void {
  const v = latestVersion(pid);
  if (!v) return;
  const was = baseVersion(pid);
  if (was && was.id !== v.id) writeBoxes(pid, v.id, keepOwner(boxesOf(pid, was.id), boxesOf(pid, v.id)));
  setBase(pid, v.id);
}

/** The owner moves, resizes, renames, confirms or leaves out a box of the version on screen. A tree box is exact: it can only be left
 *  out or confirmed, never moved. Null when there is no such box or the edit is not allowed. */
export function editBox(pid: number, key: string, patch: OwnerPatch): Box | null {
  const v = shownVersion(pid);
  if (!v) return null;
  const boxes = boxesOf(pid, v.id), i = boxes.findIndex((b) => b.key === key);
  if (i < 0) return null;
  const b = boxes[i]!;
  const moves = (["x", "y", "w", "h", "name"] as const).some((k) => patch[k] !== undefined);
  if (b.origin === "tree") {
    if (moves) return null;
    if (patch.ignored !== undefined) b.ignored = patch.ignored;
    boxes[i] = b;
  } else boxes[i] = applyOwnerEdit(b, patch, { w: v.w, h: v.h });
  writeBoxes(pid, v.id, boxes);
  return boxes[i]!;
}
export function addOwnerBox(pid: number, r: Rect, meta: { name?: string; kind?: BoxKind } = {}): Box | null {
  const v = shownVersion(pid);
  if (!v || !(r.w > 0 && r.h > 0)) return null;
  const box = applyOwnerEdit({ key: newKey(pid), nodeId: null, parentKey: null, x: 0, y: 0, w: 1, h: 1, kind: meta.kind ?? "group", name: meta.name ?? "", text: "", origin: "owner", confidence: 1, ignored: false },
    { x: r.x, y: r.y, w: r.w, h: r.h, ...(meta.name !== undefined ? { name: meta.name } : {}) }, { w: v.w, h: v.h });
  writeBoxes(pid, v.id, [...boxesOf(pid, v.id), box]);
  return box;
}

/** The stored picture of a version, or one of its thumbnails. */
export function imageFile(pid: number, vid: string, width?: number): string | null {
  const v = versionOf(pid, vid);
  if (!v?.file) return null;
  if (!width) return v.file;
  const tw = THUMB_WIDTHS.find((t) => t >= width) ?? THUMB_WIDTHS.at(-1)!, p = join(folder(pid), `${vid}.w${tw}.png`);
  return existsSync(p) ? p : v.file;
}
/** Cuts a rectangle out of a version's picture and keeps it; the path, or null when the picture is not a PNG or the rect misses it. */
export function cropFile(pid: number, vid: string, r: Rect): string | null {
  const v = versionOf(pid, vid);
  if (!v?.file) return null;
  const raster = decodePng(readFileSync(v.file)), cut = raster && cropPng(raster, r);
  if (!cut) return null;
  const d = join(folder(pid), "crops");
  mkdirSync(d, { recursive: true });
  const p = join(d, `${vid}-${Math.round(r.x)}-${Math.round(r.y)}-${Math.round(r.w)}-${Math.round(r.h)}.png`);
  if (!existsSync(p)) writeFileSync(p, encodePng(cut), { mode: 0o600 });
  return p;
}

// ---------- before and after: one pair per frame, the newest wins ----------
export interface PairIn { before?: Uint8Array | null; after: Uint8Array; summary: string; by: string; agentId: string; jobId: number | null }
interface PairRow { before_file: string; after_file: string; summary: string; by: string; at: number }
const pairRow = (pid: number) => (ensureSchema(), db().query("SELECT before_file, after_file, summary, by, at FROM work_picture_pairs WHERE picture_id = ?").get(pid) as PairRow | null);
/** Stores the pair of a frame; with no `before` it is the frame's picture. Returns why not, or null. */
export function savePair(pid: number, p: PairIn, now = Date.now()): string | null {
  const v = latestVersion(pid), before = p.before ?? (v?.file ? new Uint8Array(readFileSync(v.file)) : null);
  if (!before) return "the frame has no picture to be the before";
  if (Buffer.from(before).equals(p.after)) return "after is the same picture as before";
  const d = folder(pid);
  mkdirSync(d, { recursive: true });
  const [b, a] = [before, p.after].map((bytes) => {
    const file = join(d, `pair-${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}.${sniff(bytes)}`);
    writeFileSync(file, bytes, { mode: 0o600 });
    return file;
  });
  db().run("INSERT OR REPLACE INTO work_picture_pairs (picture_id, before_file, after_file, summary, by, agent_id, job_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [pid, b!, a!, p.summary, p.by, p.agentId, p.jobId, now]);
  return null;
}
export const pairFile = (pid: number, side: "before" | "after"): string | null => pairRow(pid)?.[`${side}_file`] ?? null;
/** The pairs of this job that have no summary yet take one; the works whose frames changed. */
export function summarizePairs(agentId: string, jobId: number, summary: string): number[] {
  ensureSchema();
  const where = "agent_id = ? AND job_id = ? AND summary = ''";
  const works = (db().query(`SELECT DISTINCT work_id FROM work_pictures WHERE id IN (SELECT picture_id FROM work_picture_pairs WHERE ${where})`).all(agentId, jobId) as { work_id: number }[]).map((r) => r.work_id);
  db().run(`UPDATE work_picture_pairs SET summary = ? WHERE ${where}`, [summary, agentId, jobId]);
  return works;
}
function pairView(workId: number, pid: number): FramePair | null {
  const r = pairRow(pid);
  if (!r) return null;
  const u = (side: "before" | "after", file: string) => `${base(workId, pid)}/pair/${side}?v=${basename(file)}`;
  return { beforeUrl: u("before", r.before_file), afterUrl: u("after", r.after_file), summary: r.summary, by: r.by, at: r.at };
}

// ---------- source reads: the last failure of a work's design reads, for the footer line ----------
const reads = new Map<number, { note: string | null; at: number; okAt: number | null }>();
/** A read of a work's source ended: null when it worked, else why not (the frames keep their last picture and boxes). */
export function noteRead(workId: number, failure: string | null, now = Date.now()) {
  const was = reads.get(workId);
  reads.set(workId, failure ? { note: failure, at: now, okAt: was?.okAt ?? null } : { note: null, at: now, okAt: now });
}
/** One footer line when the design source could not be read, with the time of the last good read; else null. */
export function pictureNote(workId: number): string | null {
  const r = reads.get(workId);
  if (!r?.note) return null;
  const t = r.okAt ? ` Pictures are from ${new Date(r.okAt).toTimeString().slice(0, 5)}.` : "";
  const why = r.note.startsWith("source not reachable: ") ? `Design source not reachable: ${r.note.slice(22)}` : r.note.charAt(0).toUpperCase() + r.note.slice(1);
  return `${why}.${t}`;
}

// ---------- membership (items of kind design-frame, append-only) ----------
export function setMembership(workId: number, pid: number, state: Membership, by: "owner" | "source" | "agent", ref?: Ref, reason?: string) {
  const p = pictureById(pid);
  if (!p) return;
  addItem(workId, { kind: FRAME_KIND, text: p.name, state, by: by === "source" ? "source" : by, data: { picture: pid, ...(reason ? { reason } : {}) },
    ref: ref ?? { kind: "design-node", source: p.source, target: { work: String(workId), picture: String(pid) }, label: p.name } });
}
/** The last membership line per picture. `since` is the first line of the run of that state (when and by whom it joined or
 *  left); `said` is the last reason any line gave. */
export function membershipOf(workId: number) {
  const m = new Map<number, { state: Membership; by: string; reason: string | null; at: number; since: { at: number; by: string }; said: string | null }>();
  for (const i of itemsOf(workId)) if (i.kind === FRAME_KIND && typeof i.data.picture === "number") {
    const was = m.get(i.data.picture), state = i.state as Membership, reason = typeof i.data.reason === "string" ? i.data.reason : null;
    m.set(i.data.picture, { state, by: i.by, reason, at: i.at, since: was?.state === state ? was.since : { at: i.at, by: i.by }, said: reason ?? was?.said ?? null });
  }
  return m;
}

// ---------- the app flow: arrows between frames ----------
/** Replaces the work's whole arrow list (work_draft link design.flows; the caller checked every end). */
export function saveFlows(workId: number, flows: { from: number; to: number | null; toName?: string; box: string | null; label: string }[], by: string, now = Date.now()) {
  ensureSchema();
  db().transaction(() => {
    db().run("DELETE FROM work_design_flows WHERE work_id = ?", [workId]);
    const q = db().query("INSERT INTO work_design_flows (work_id, ord, from_picture, to_picture, to_name, box_key, label, by, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    flows.forEach((f, i) => q.run(workId, i, f.from, f.to, f.toName ?? null, f.box, f.label, by, now));
  })();
}
/** The arrows whose frame ends the tab shows; a box that the newest version no longer has is null. */
function flowsOf(workId: number, shown: ReadonlySet<number>): FlowArrow[] {
  const rows = db().query("SELECT from_picture, to_picture, to_name, box_key, label FROM work_design_flows WHERE work_id = ? ORDER BY ord").all(workId) as { from_picture: number; to_picture: number | null; to_name: string | null; box_key: string | null; label: string }[];
  return rows.filter((r) => shown.has(r.from_picture) && (r.to_picture === null || shown.has(r.to_picture))).map((r) => {
    const v = r.box_key ? latestVersion(r.from_picture) : null, b = v ? boxesOf(r.from_picture, v.id).find((x) => x.key === r.box_key) : undefined;
    return { from: r.from_picture, to: r.to_picture, ...(r.to_picture === null ? { toName: r.to_name ?? "" } : {}), label: r.label, box: b ? { key: b.key, rect: { x: b.x, y: b.y, w: b.w, h: b.h } } : null };
  });
}

/** The links that leave one frame, each with its target's number, name and per cent. A frame number is its place in the overview. */
function linksOf(workId: number, pid: number): FrameLink[] {
  ensureSchema();
  if (!db().query("SELECT 1 FROM work_design_flows WHERE work_id = ? AND from_picture = ?").get(workId, pid)) return []; // most frames: no overview to read
  const { frames, flows } = overview(workId);
  return flows.filter((l) => l.from === pid).map((l) => {
    const i = frames.findIndex((f) => f.id === l.to), t = frames[i];
    return { box: l.box?.key ?? null, to: l.to, number: t ? i + 1 : null, name: t?.name ?? l.toName ?? "", percent: t?.percent ?? null };
  });
}

// ---------- what the panel reads ----------
const countsOf = (boxes: Box[]): Counts => ({ match: 0, differ: 0, missing: 0, unchecked: boxes.filter((b) => !b.ignored).length, extra: 0, ignored: boxes.filter((b) => b.ignored).length });
/** match / (match + differ + missing + unchecked); null while nothing was compared (job 3: always). */
export const percentOf = (c: Counts): number | null => (c.match + c.differ + c.missing === 0 ? null : Math.round((100 * c.match) / (c.match + c.differ + c.missing + c.unchecked)));
const base = (workId: number, pid: number) => `/v1/panel/works/${workId}/pictures/${pid}`;


/** The version the marks were read from: the stored base, else the version before the latest. */
function baseVersion(pid: number): Version | null {
  ensureSchema();
  const id = storedBase(pid);
  return (id ? versionOf(pid, id) : null) ?? versionsOf(pid).at(-2) ?? null;
}
/** What the design changed since the base. The owner's boxes and the left-out ones are no design change. */
function changeOf(pid: number) {
  const now = latestVersion(pid), was = baseVersion(pid);
  if (!now || !was || was.id === now.id) return null;
  const before = boxesOf(pid, was.id), after = boxesOf(pid, now.id), d = diffBoxes(before, after);
  const mine = new Set([...before, ...after].filter((b) => b.origin === "owner" || b.ignored).map((b) => b.key));
  const changed = d.changed.filter((b) => !mine.has(b.key)), gone = d.gone.filter((b) => !mine.has(b.key)), added = d.added.filter((b) => !mine.has(b.key));
  return { changed: changed.length, gone: gone.length, added: added.length, noticedAt: now.at, sinceAt: was.at, base: was, keys: new Set(changed.map((b) => b.key)), goneBoxes: gone };
}
/** The version the owner's Frame level shows: the base while a change waits for "Compare again", else the latest. */
export function shownVersion(pid: number): Version | null {
  const c = changeOf(pid);
  return c && c.changed + c.gone + c.added > 0 ? c.base : latestVersion(pid);
}

const designPictures = (workId: number): Picture[] => (db().query("SELECT * FROM work_pictures WHERE work_id = ? AND role = 'design' ORDER BY ord, id").all(workId) as PicRow[]).map(picOf);
/** The order of the frames, and so their numbers: by page, then the source's order. */
const inOrder = (a: Pick<Picture, "page" | "order" | "id">, b: Pick<Picture, "page" | "order" | "id">) => (a.page?.order ?? 0) - (b.page?.order ?? 0) || a.order - b.order || a.id - b.id;

const readOf = (m: Marking[]) => ({ n: m.filter((x) => x === "marked").length, of: m.length, failed: m.filter((x) => x === "failed").length });
/** The Frames level: every tracked and suggested frame of a work, with its counts; no boxes. */
export function overview(workId: number): Overview {
  ensureSchema();
  const member = membershipOf(workId), frames: FrameSummary[] = [];
  let removed = 0;
  for (const p of designPictures(workId)) {
    const m = member.get(p.id), v = latestVersion(p.id);
    if (m?.state === "removed" && v) removed++;
    if (!m || m.state === "removed" || !v) continue;
    const boxes = boxesOf(p.id, v.id), counts = countsOf(boxes), ch = changeOf(p.id), u = `${base(workId, p.id)}/image?version=${v.id}`;
    frames.push({
      id: p.id, sourceId: p.sourceId, name: p.name, ...(p.title ? { title: p.title } : {}), page: p.page, order: p.order, size: { w: v.w, h: v.h }, thumbUrl: `${u}&width=168`, stripUrl: `${u}&width=528`, imageUrl: u,
      version: { id: v.id, at: v.at }, compared: null, stale: false, changedCount: ch ? ch.changed + ch.gone + ch.added : 0, counts, percent: percentOf(counts),
      membership: { state: m.state, by: m.by, reason: m.reason }, appScreen: null, boxOrigin: v.boxOrigin, links: [],
      marks: boxes.filter((b) => !b.ignored).map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h, state: "unchecked" })), // no compare yet (countsOf says the same)
    });
  }
  frames.sort(inOrder);
  const tracked = frames.filter((f) => f.membership.state === "tracked");
  const counts = tracked.reduce<Counts>((s, f) => ({ match: s.match + f.counts.match, differ: s.differ + f.counts.differ, missing: s.missing + f.counts.missing, unchecked: s.unchecked + f.counts.unchecked, extra: s.extra + f.counts.extra, ignored: s.ignored + f.counts.ignored }),
    { match: 0, differ: 0, missing: 0, unchecked: 0, extra: 0, ignored: 0 });
  const pages = [...new Map(frames.filter((f) => f.page).map((f) => [f.page!.id, f.page!])).values()].sort((a, b) => a.order - b.order);
  return { flows: flowsOf(workId, new Set(frames.map((f) => f.id))), frames, counts, percent: percentOf(counts), compared: { n: 0, of: tracked.length }, pages, hasLinks: false, tracked: tracked.length, suggested: frames.length - tracked.length, removed, read: readOf(tracked.map((f) => markingOf(f.id))) };
}

const hm = (t: number) => new Date(t).toTimeString().slice(0, 5);
/** A page belongs to one design file: the part of a source id before its last "/". */
const pageKey = (p: Picture) => (p.page ? `${p.source}/${p.sourceId.slice(0, p.sourceId.lastIndexOf("/"))}/${p.page.id}` : null);

/** The Add frames sheet: every frame the work knows (tracked, suggested or removed), each with its group and why it is there. */
export function offersOf(workId: number): FrameOffer[] {
  ensureSchema();
  const member = membershipOf(workId), name = new Map<number, string>(), number = new Map<number, number>();
  const rows = designPictures(workId).sort(inOrder).flatMap((p) => {
    const m = member.get(p.id), v = latestVersion(p.id);
    if (!m || !v) return [];
    name.set(p.id, p.name);
    if (m.state !== "removed") number.set(p.id, number.size + 1);
    return [{ p, m, v }];
  });
  const tracked = rows.filter((r) => r.m.state === "tracked"), ids = new Set(tracked.map((r) => r.p.id)), pages = new Set(tracked.flatMap((r) => pageKey(r.p) ?? []));
  const from = new Map<number, number>(); // untracked frame -> the first tracked frame that links to it
  for (const l of db().query("SELECT from_picture, to_picture FROM work_design_flows WHERE work_id = ? ORDER BY ord").all(workId) as { from_picture: number; to_picture: number | null }[])
    if (l.to_picture !== null && ids.has(l.from_picture) && !from.has(l.to_picture)) from.set(l.to_picture, l.from_picture);
  return rows.map(({ p, m, v }) => {
    const src = from.get(p.id), key = pageKey(p);
    const [group, why]: [OfferGroup, string] = m.state === "tracked" ? ["in", `${m.since.by === "owner" ? "ticked by you, " : ""}${hm(m.since.at)}`]
      : src !== undefined ? ["link", `from ${String(number.get(src)).padStart(2, "0")} ${name.get(src)}`]
      : key && pages.has(key) ? ["page", `page ${p.page!.name}`]
      : ["suggested", m.said ?? `removed ${hm(m.since.at)}`];
    const no = number.get(p.id);
    return { id: p.id, name: p.name, page: p.page, size: { w: v.w, h: v.h }, thumbUrl: `${base(workId, p.id)}/image?version=${v.id}&width=168`, boxOrigin: v.boxOrigin,
      ...(no ? { number: no } : {}), state: m.state, group, why, at: m.since.at, by: m.since.by };
  });
}

// the Design tab shows the per cent of the tracked frames once something was compared
registerTabCount("design", (workId) => { const p = overview(workId).percent; return p === null ? null : { count: `${p}%` }; });
// a work whose frames were all removed keeps the tab: the sheet brings them back
registerTabRows("design", (workId) => { const o = overview(workId); return o.frames.length + o.removed; });

/** One frame with its boxes, what changed since the base, and how many are uncertain. An agent reads the latest version. With
 *  `shown` (the owner's Frame level) a waiting change keeps the base's picture and marks; the removed ones are in `gone`. */
export function frameView(workId: number, pid: number, opts: { shown?: boolean } = {}): FrameView | null {
  const p = pictureById(pid), v = p && p.workId === workId ? (opts.shown ? shownVersion(pid) : latestVersion(pid)) : null;
  if (!p || !v) return null;
  const ch = changeOf(pid), all = boxesOf(pid, v.id), removed = new Set(ch?.goneBoxes.map((b) => b.key));
  const boxes = all.filter((b) => !removed.has(b.key));
  const views: BoxView[] = boxes.map((b) => ({ ...b, changed: !!ch?.keys.has(b.key), state: b.ignored ? "ignored" : "unchecked", uncertain: b.origin === "vision" && b.confidence < UNCERTAIN && !b.ignored }));
  const counts = countsOf(all), { file: _f, treeFile: _t, ...version } = v;
  return {
    picture: p, version, imageUrl: `${base(workId, pid)}/image?version=${v.id}`, boxes: views, gone: ch?.goneBoxes ?? [], counts, percent: percentOf(counts), boxOrigin: v.boxOrigin,
    uncertain: views.filter((b) => b.uncertain).length, change: ch ? { changed: ch.changed, gone: ch.gone, added: ch.added, noticedAt: ch.noticedAt, sinceAt: ch.sinceAt } : null,
    links: linksOf(workId, pid), pair: pairView(workId, pid),
  };
}

// ---------- references: design-node (a box) and crop (a dragged rectangle) ----------
const rectOfRef = (ref: Ref): Rect | null => (ref.selector?.type === "rect" ? { x: ref.selector.x, y: ref.selector.y, w: ref.selector.w, h: ref.selector.h } : null);
async function resolvePictureRef(ref: Ref) {
  const pid = Number(ref.target.picture), vid = ref.version?.id, p = pictureById(pid), v = vid ? versionOf(pid, vid) : null;
  if (!p || !v) return { available: false, reason: "the picture is gone" };
  const rect = rectOfRef(ref), crop = rect ? cropFile(pid, v.id, rect) : null, now = latestVersion(pid)!;
  let current: { versionId: string; rect: Rect | null; changed: boolean };
  if (ref.kind === "design-node" && ref.target.key) {
    const was = boxesOf(pid, v.id).find((b) => b.key === ref.target.key), is = boxesOf(pid, now.id).find((b) => b.key === ref.target.key);
    current = { versionId: now.id, rect: is ? { x: is.x, y: is.y, w: is.w, h: is.h } : null, changed: now.id !== v.id && (!is || !was || is.x !== was.x || is.y !== was.y || is.w !== was.w || is.h !== was.h || is.text !== was.text) };
  } else current = { versionId: now.id, rect, changed: now.id !== v.id };
  return { available: true, title: ref.label, picture: crop ?? undefined, status: current.changed ? (current.rect ? "from an older version" : "removed from the design") : undefined, current };
}
/** The frame a picture ref points at (name and picture path of the ref's version) and, for a box, its name, kind and text. */
function pictureDetails(ref: Ref): Record<string, unknown> {
  const pid = Number(ref.target.picture), p = pictureById(pid), vid = ref.version?.id ?? latestVersion(pid)?.id;
  if (!p || !vid) return {};
  const b = ref.target.key ? boxesOf(pid, vid).find((x) => x.key === ref.target.key) : undefined;
  return { frame: { id: p.id, name: p.name, picture: imageFile(pid, vid) }, ...(b ? { box: { key: b.key, name: b.name, kind: b.kind, text: b.text } } : {}) };
}
const makePictureCrop = async (r: Ref) => { const x = rectOfRef(r); return x && r.version ? cropFile(Number(r.target.picture), r.version.id, x) : null; };
export const PICTURE_REF_KINDS: RefKindDef[] = [
  { id: "design-node", tag: "Design", resolve: resolvePictureRef, fallbackLabel: (r) => r.label, makeCrop: makePictureCrop, details: pictureDetails },
  { id: "crop", tag: "Area", resolve: resolvePictureRef, fallbackLabel: (r) => r.label, makeCrop: makePictureCrop, details: pictureDetails },
];
