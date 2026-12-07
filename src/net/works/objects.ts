// The Objects tab's data (design board SidekickObjects, 6 Dec): for one design frame, the agent says which backend object field
// each marked element shows, directly or through functions (file:line). It comes with work_draft link {objects}; the viewer reads
// it back with element labels, use counts and counts. Box keys are the Design tab's marking: a box in no list is "not known yet".
// One mapping per frame: a new one replaces the one before, and the owner's checks of the one before go with it.
// Nothing here names a product or a language: fields, functions and calls are the agent's text.
import type { Hono } from "hono";
import { db } from "../../core/db";
import { problem, type Env } from "../../core/http";
import { sourcesFor } from "../sources/index";
import type { ElementKind, ObjElement, ObjPanel, ObjScreen, ObjStep, ObjectsAnswer, Verdict } from "./objectTypes";
import { frameView, overview, pictureById } from "./pictures";
import type { BoxView } from "./pictureTypes";
import { addWorksDdl } from "./schema";
import { Refused, emitWork } from "./status";
import { ensureSchema, workById, workFolder } from "./store";
import { registerTabCount, registerTabRows } from "./views";

export type * from "./objectTypes";

export const OBJECTS_DDL = [
  "CREATE TABLE IF NOT EXISTS work_objects (id INTEGER PRIMARY KEY AUTOINCREMENT, work_id INTEGER NOT NULL, picture_id INTEGER NOT NULL, json TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS work_objects_pic ON work_objects (work_id, picture_id, id)",
  "CREATE TABLE IF NOT EXISTS work_object_checks (mapping_id INTEGER NOT NULL, box TEXT NOT NULL, verdict TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (mapping_id, box))",
];
addWorksDdl(...OBJECTS_DDL);

// ---------- the mapping as the agent sends it, checked ----------
interface InField { key: string; type: string; value: string }
interface InObject { id: string; label: string; source: string; call: string | null; status: string | null; fields: InField[] }
interface InMap { box: string; shown: string | null; at: string | null; fields: string[]; via: ObjStep[]; how: "read" | "guessed" }
export interface Mapping {
  frame: number; build: string | null; objects: InObject[]; maps: InMap[];
  static: { box: string; at: string | null }[]; pending: { box: string; reading: string | null }[]; refs: { from: string; to: string }[];
}
export interface MapError { path: string; rule: string; message: string }

const MAX_OBJECTS = 12, MAX_FIELDS = 80, MAX_LIST = 400, MAX_VIA = 8;
const ID = /^[A-Za-z_$][\w$-]{0,59}$/;
const txt = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : typeof v === "number" || typeof v === "boolean" ? String(v) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/[_-]+/g, " ");

/** A mapping as sent (one screen), checked against the frame's live boxes. Errors name the path that is wrong. */
export function parseMapping(workId: number, v: unknown): Mapping | MapError[] {
  const errs: MapError[] = [], err = (path: string, rule: string, message: string) => { errs.push({ path, rule, message: `${path}: ${message}` }); };
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const scr = (o.screen && typeof o.screen === "object" ? o.screen : {}) as Record<string, unknown>;
  const frame = Number(scr.frame), pic = Number.isInteger(frame) ? pictureById(frame) : null;
  if (!pic || pic.workId !== workId) { err("screen.frame", "frame", "the id of a frame on this work (op get lists them)"); return errs; }
  const view = frameView(workId, frame)!, live = new Set(view.boxes.filter((b) => !b.ignored).map((b) => b.key));
  const box = (val: unknown, path: string) => { const k = txt(val, 300); if (!k || !live.has(k)) err(path, "box", "the key of a live box of this frame (op get lists them)"); return k ?? ""; };

  const objects: InObject[] = [];
  const rawObjects = arr(o.objects);
  if (!rawObjects.length) err("objects", "required", "a non-empty list of objects");
  if (rawObjects.length > MAX_OBJECTS) err("objects", "max", `at most ${MAX_OBJECTS}`);
  rawObjects.slice(0, MAX_OBJECTS).forEach((x, i) => {
    const r = (x ?? {}) as Record<string, unknown>, p = `objects[${i}]`, id = txt(r.id, 60);
    if (!id || !ID.test(id)) err(`${p}.id`, "id", "a short name, letters, digits, _ or -");
    else if (objects.some((y) => y.id === id)) err(`${p}.id`, "unique", `${id} twice`);
    const source = txt(r.source, 200);
    if (!source) err(`${p}.source`, "required", "where the object comes from, e.g. an API call");
    const fields: InField[] = [], rf = arr(r.fields);
    if (!rf.length) err(`${p}.fields`, "required", "a non-empty list of {key, type, value}");
    if (rf.length > MAX_FIELDS) err(`${p}.fields`, "max", `at most ${MAX_FIELDS}`);
    rf.slice(0, MAX_FIELDS).forEach((f, j) => {
      const q = (f ?? {}) as Record<string, unknown>, key = txt(q.key, 80);
      if (!key || !ID.test(key)) err(`${p}.fields[${j}].key`, "id", "a field name");
      else if (fields.some((y) => y.key === key)) err(`${p}.fields[${j}].key`, "unique", `${key} twice`);
      else fields.push({ key, type: txt(q.type, 40) ?? "", value: txt(q.value, 200) ?? "" });
    });
    if (id && ID.test(id)) objects.push({ id, label: txt(r.label, 60) ?? cap(id), source: source ?? "", call: txt(r.call, 200), status: txt(r.status, 60), fields });
  });
  const known = new Set(objects.flatMap((x) => x.fields.map((f) => `${x.id}.${f.key}`)));
  const path = (val: unknown, p: string) => { const s = txt(val, 140); if (!s || !known.has(s)) err(p, "field", "\"object.field\" of a field in objects"); return s ?? ""; };

  const listOf = (k: string) => { const l = arr(o[k]); if (l.length > MAX_LIST) err(k, "max", `at most ${MAX_LIST}`); return l.slice(0, MAX_LIST); };
  const used = new Set<string>(), once = (k: string, p: string) => { if (k && used.has(k)) err(p, "unique", "this box is in the mapping twice"); used.add(k); };
  const maps: InMap[] = listOf("maps").map((x, i) => {
    const r = (x ?? {}) as Record<string, unknown>, p = `maps[${i}]`, b = box(r.box, `${p}.box`);
    once(b, `${p}.box`);
    const fs = arr(r.fields);
    if (!fs.length) err(`${p}.fields`, "required", "a non-empty list of \"object.field\"");
    const via = arr(r.via).slice(0, MAX_VIA).map((s, j) => {
      const q = (s && typeof s === "object" ? s : { fn: s }) as Record<string, unknown>, fn = txt(q.fn, 120);
      if (!fn) err(`${p}.via[${j}].fn`, "required", "the function name");
      return { fn: fn ?? "", at: txt(q.at, 200), does: txt(q.does, 200) };
    });
    return { box: b, shown: txt(r.shown, 200), at: txt(r.at, 200), fields: fs.map((f, j) => path(f, `${p}.fields[${j}]`)), via, how: r.how === "guessed" ? "guessed" as const : "read" as const };
  });
  const stat = listOf("static").map((x, i) => {
    const r = (x && typeof x === "object" ? x : { box: x }) as Record<string, unknown>, b = box(r.box, `static[${i}].box`);
    once(b, `static[${i}].box`);
    return { box: b, at: txt(r.at, 200) };
  });
  const pending = listOf("pending").map((x, i) => {
    const r = (x && typeof x === "object" ? x : { box: x }) as Record<string, unknown>, b = box(r.box, `pending[${i}].box`);
    once(b, `pending[${i}].box`);
    return { box: b, reading: txt(r.reading, 120) };
  });
  const refs = listOf("refs").map((x, i) => {
    const r = (x ?? {}) as Record<string, unknown>;
    return { from: path(r.from, `refs[${i}].from`), to: path(r.to, `refs[${i}].to`) };
  });
  if (errs.length) return errs;
  return { frame, build: txt(scr.build, 60), objects, maps, static: stat, pending, refs };
}

// ---------- store ----------
interface Row { id: number; picture_id: number; json: string; by: string; at: number }
export function saveMapping(workId: number, m: Mapping, by: string, now = Date.now()): number {
  ensureSchema();
  return Number(db().run("INSERT INTO work_objects (work_id, picture_id, json, by, at) VALUES (?, ?, ?, ?, ?)", [workId, m.frame, JSON.stringify(m), by, now]).lastInsertRowid);
}
const latest = (workId: number, pid: number) =>
  db().query("SELECT * FROM work_objects WHERE work_id = ? AND picture_id = ? ORDER BY id DESC LIMIT 1").get(workId, pid) as Row | null;

// ---------- the answer the viewer reads ----------
const ELEMENT = (b: BoxView) => !b.ignored && b.kind !== "group";
/** Top to bottom, then left to right; rows within a few pixels count as one (the Design tab's reading order). */
const reading = <T extends { x: number; y: number }>(l: T[]) => [...l].sort((a, b) => (Math.abs(a.y - b.y) <= 4 ? a.x - b.x : a.y - b.y));

export function screenOf(workId: number, pid: number, row: Row): ObjScreen | null {
  const v = frameView(workId, pid);
  if (!v) return null;
  const m = JSON.parse(row.json) as Mapping;
  const checks = new Map((db().query("SELECT box, verdict FROM work_object_checks WHERE mapping_id = ?").all(row.id) as { box: string; verdict: Verdict }[]).map((c) => [c.box, c.verdict]));
  const maps = new Map(m.maps.map((x) => [x.box, x])), stat = new Map(m.static.map((x) => [x.box, x])), pend = new Map(m.pending.map((x) => [x.box, x]));
  const named = new Set([...maps.keys(), ...stat.keys(), ...pend.keys()]);
  const boxes = reading(v.boxes.filter((b) => !b.ignored && (ELEMENT(b) || named.has(b.key))));
  let e = 0, s = 0;
  const elements: ObjElement[] = boxes.map((b) => {
    const mp = maps.get(b.key), st = stat.get(b.key), pe = pend.get(b.key);
    const kind: ElementKind = mp ? (mp.via.length ? "via" : "direct") : st ? "static" : pe ? "pending" : "unknown";
    return {
      box: b.key, label: kind === "static" ? `s${++s}` : `e${++e}`, name: b.name, text: b.text ?? "", boxKind: b.kind, rect: { x: b.x, y: b.y, w: b.w, h: b.h }, kind,
      shown: mp?.shown ?? null, at: mp?.at ?? st?.at ?? null, fields: mp?.fields ?? [], via: mp?.via ?? [], how: mp ? mp.how : null, reading: pe?.reading ?? null, verdict: checks.get(b.key) ?? null,
    };
  });
  const refOf = new Map(m.refs.map((r) => [r.from, r.to]));
  const objects: ObjPanel[] = m.objects.map((o) => ({
    id: o.id, label: o.label, source: o.source, call: o.call, status: o.status,
    fields: o.fields.map((f) => { const p = `${o.id}.${f.key}`; return { ...f, uses: elements.filter((x) => x.fields.includes(p)).map((x) => x.label), ref: refOf.get(p) ?? null }; }),
  }));
  const fields = objects.flatMap((o) => o.fields);
  return {
    frame: pid, name: v.picture.name, imageUrl: v.imageUrl, size: { w: v.version.w, h: v.version.h }, build: m.build, by: row.by, at: row.at, objects, elements, refs: m.refs,
    counts: { elements: elements.length, mapped: elements.filter((x) => x.kind === "direct" || x.kind === "via").length, fields: fields.length, used: fields.filter((f) => f.uses.length).length, unknown: elements.filter((x) => x.kind === "pending" || x.kind === "unknown").length },
  };
}

export function objectsAnswer(workId: number): ObjectsAnswer {
  ensureSchema();
  const out: ObjectsAnswer = { screens: [], unmapped: [] };
  for (const f of overview(workId).frames.filter((x) => x.membership.state === "tracked")) {
    const row = latest(workId, f.id), s = row ? screenOf(workId, f.id, row) : null;
    if (s) out.screens.push(s); else out.unmapped.push({ frame: f.id, name: f.name });
  }
  return out;
}

// the Objects tab shows how many elements are not known yet, over every mapped screen
registerTabCount("objects", (workId) => { const n = objectsAnswer(workId).screens.reduce((t, s) => t + s.counts.unknown, 0); return n ? { count: String(n) } : null; });
registerTabRows("objects", (workId) => objectsAnswer(workId).screens.length);

/** work_draft link {objects}: one screen or a list of them. All are checked before any is stored. */
export function linkObjects(workId: number, v: unknown, by: string): { screens: { frame: number; mapped: number; of: number }[]; shows: string } {
  const list = Array.isArray(v) ? v : [v];
  if (!list.length || list.length > 20) throw new Refused("objects: one screen mapping or a list of at most 20", 400);
  const parsed = list.map((x) => parseMapping(workId, x));
  const errors = parsed.flatMap((p, i) => (Array.isArray(p) ? p.map((e) => (list.length > 1 ? { ...e, path: `objects[${i}].${e.path}`, message: `objects[${i}].${e.message}` } : { ...e, path: `objects.${e.path}`, message: `objects.${e.message}` })) : []));
  if (errors.length) throw new Refused(errors.slice(0, 3).map((e) => e.message).join("; "), 400, { errors });
  for (const m of parsed as Mapping[]) saveMapping(workId, m, by);
  emitWork(workId, ["objects"], sourcesFor(workFolder(workId)));
  const a = objectsAnswer(workId), mine = new Set((parsed as Mapping[]).map((m) => m.frame));
  const screens = a.screens.filter((s) => mine.has(s.frame)).map((s) => ({ frame: s.frame, mapped: s.counts.mapped, of: s.counts.elements }));
  const shows = `Objects tab: ${a.screens.filter((s) => mine.has(s.frame)).map((s) => `${s.counts.mapped} of ${s.counts.elements} elements mapped on ${s.name}${s.counts.unknown ? `, ${s.counts.unknown} not known yet` : ""}`).join("; ")}`;
  return { screens, shows };
}

// ---------- routes (panel) ----------
export function objectsRoutes(api: Hono<Env>) {
  const P = "/agentnet-panel/works/:id{[0-9]+}/objects";
  api.get(P, (c) => {
    const w = workById(Number(c.req.param("id")));
    return w ? c.json(objectsAnswer(w.id)) : problem(c, 404, "Not Found", "no such work");
  });
  // the owner's check of one element: "Looks right" or "Mark as wrong"; a new mapping of the frame starts without checks
  api.post(`${P}/check`, async (c) => {
    const w = workById(Number(c.req.param("id")));
    if (!w) return problem(c, 404, "Not Found", "no such work");
    const b = (await c.req.json().catch(() => ({}))) as { frame?: unknown; box?: unknown; verdict?: unknown };
    const row = latest(w.id, Number(b.frame));
    if (!row) return problem(c, 404, "Not Found", "this frame has no mapping");
    if (b.verdict !== "right" && b.verdict !== "wrong" && b.verdict !== null) return problem(c, 400, "Bad Request", "verdict is right, wrong or null");
    const box = String(b.box ?? "");
    if (b.verdict === null) db().run("DELETE FROM work_object_checks WHERE mapping_id = ? AND box = ?", [row.id, box]);
    else db().run("INSERT INTO work_object_checks (mapping_id, box, verdict, at) VALUES (?, ?, ?, ?) ON CONFLICT (mapping_id, box) DO UPDATE SET verdict = excluded.verdict, at = excluded.at", [row.id, box, b.verdict, Date.now()]);
    emitWork(w.id, ["objects"], sourcesFor(workFolder(w.id)));
    return c.json(objectsAnswer(w.id));
  });
}
