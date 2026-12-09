// work_draft link: an agent links design frames and a code plan to a tracked work with one call (owner, 4 Dec: "make sure to add
// their designs to sidekick as well"). A frame is a link an enabled source's anchor rule knows (that source reads it, as on the
// owner's Yes), or an image file on this machine (stored like a pasted screenshot). The plan is the same graph work_plan takes.
// The answer says what the Design and Code tabs now show, and what the whole panel draws (panelShows.ts). Nothing here names a product: the anchor rules decide what a link is.
import { createHash } from "node:crypto";
import { basename, extname } from "node:path";
import { db } from "../../core/db";
import { sourceIO, sourcesFor } from "../sources/index";
import type { AnchorItem } from "../sources/types";
import { flowReport, parsePlan, savePlan, latestPlan } from "./graph";
import { COPY_SHOWS, panelShows, type PanelShows } from "./panelShows";
import { boxesOf, latestVersion, overview, pictureById, putVersion, savePair, saveFlows, setMembership } from "./pictures";
import { oneLine, readImage } from "./pairs";
import { markVision } from "./picturesRoutes";
import { noteFrames } from "./designNotes";
import { linkObjects } from "./objects";
import { Refused, emitWork } from "./status";
import { addAnchor, workById, workFolder } from "./store";

/** How long the call waits for the source reads; a read still running then shows as `reading`. */
export const LINK_WAIT_MS = 25_000;
const MAX_FRAMES = 20;
const MAX_LABEL = 80, MAX_PLACE = 60;
const FILE_SOURCE = "screen";

export interface LinkAnswer {
  work: number; shows?: PanelShows;
  design?: { frames: { id: number; name: string; state: string }[]; added: number; removed: number; reading: string[]; failed: { frame: string; why: string }[];
    /** picture files with the same bytes as another one: they are one frame */ merged: Merged[]; flows?: FlowResult; pairs?: PairResult; shows: string };
  code?: { rev: number; approved: boolean; dropped?: { name: unknown; entry: unknown }[]; shows: string };
  objects?: ReturnType<typeof linkObjects>;
  next: string;
}
interface Who { id: string; name: string; project?: string | null }
interface Merged { frame: string; same_as: string }
interface FlowResult { saved: number; dropped: { flow: number; why: string }[] }
/** The image files of one call by content, so a second file with the same bytes is named, not lost. */
interface PairResult { saved: number; dropped: { pair: number; why: string }[] }
interface Seen { files: Map<string, string>; merged: Merged[] }

const list = (v: unknown, path: string): string[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string" && typeof x !== "number")) throw new Refused(`${path}: a list of links, "<file>/<node>" keys, node ids, image paths or frame ids`, 400);
  if (v.length > MAX_FRAMES) throw new Refused(`${path}: at most ${MAX_FRAMES}`, 400);
  return v.map((x) => String(x).trim()).filter(Boolean);
};
const fileId = (bytes: Uint8Array) => `file-${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}`;

/** The anchor hit of one string over the enabled sources, as work_draft track finds a key. */
function hitOf(text: string, who: Who, project: string | null) {
  const item: AnchorItem = { id: `link-${Date.now()}`, kind: "owner", text, ts: Date.now() };
  const agent = { id: who.id, name: who.name, project, branch: null };
  for (const src of sourcesFor(project)) {
    if (!src.attached) continue;
    for (const rule of src.anchors) {
      let hits; try { hits = rule.find(item, agent); } catch { continue; }
      if (hits[0]) return { src, kind: rule.kind, hit: hits[0] };
    }
  }
  return null;
}
/** The prefix the work's frames and the call's other links share ("<file>" of "<file>/<node>"), when there is exactly one: a bare
 *  node id is read under it. */
function onePrefix(workId: number, also: readonly string[] = []): string | null {
  const ps = new Set([...overview(workId).frames.map((f) => f.sourceId), ...also].filter((s) => s.includes("/")).map((s) => s.slice(0, s.indexOf("/"))));
  return ps.size === 1 ? [...ps][0]! : null;
}
const looksLikePath = (s: string) => s.startsWith("/") || s.startsWith("~");

async function addOne(workId: number, s: string, who: Who, project: string | null, keys: readonly string[], seen: Seen): Promise<{ ok: true } | { ok: false; why: string }> {
  if (looksLikePath(s)) {
    const b = readImage(s);
    if (typeof b === "string") return { ok: false, why: b };
    const frames = overview(workId).frames, name = basename(s, extname(s)), sourceId = fileId(b);
    const has = frames.find((f) => f.sourceId === sourceId), first = seen.files.get(sourceId) ?? (has && has.name !== name ? has.name : null);
    if (first !== null && first !== s) seen.merged.push({ frame: s, same_as: first });
    seen.files.set(sourceId, first ?? s);
    // one frame per content, and it keeps its first name
    const { picture } = putVersion({ workId, source: FILE_SOURCE, sourceId, name: has?.name ?? name, order: has?.order ?? frames.length }, { tree: null, image: b });
    setMembership(workId, picture.id, "tracked", "agent");
    void markVision(workId, picture.id);
    return { ok: true };
  }
  let h = hitOf(s, who, project);
  if (!h) { const p = onePrefix(workId, keys); if (p) h = hitOf(`${p}/${s}`, who, project); }
  if (!h) return { ok: false, why: "no enabled source knows this link; give a design link, \"<file>/<node>\", or an image path" };
  const ref = { kind: h.kind, source: h.src.id, target: { key: h.hit.key, ...(h.hit.target ?? {}) }, label: h.hit.label };
  const r = (await h.src.attached!(workId, ref, sourceIO(h.src), { track: true })) ?? { pictures: [], error: null };
  if (r.error && !r.pictures.length) return { ok: false, why: r.error };
  // the anchor (the work chip's label) only for a link that gave frames: a failed link leaves the work as it was
  addAnchor({ workId, source: h.src.id, kind: h.kind, key: h.hit.key, ref, at: Date.now() });
  return { ok: true };
}

/** The picture ids a remove string names: a frame id, a link or key its source id is, or an image file's bytes. */
function idsOf(workId: number, s: string, who: Who, project: string | null): number[] {
  const frames = overview(workId).frames;
  if (/^\d+$/.test(s)) return frames.filter((f) => f.id === Number(s)).map((f) => f.id);
  if (looksLikePath(s)) { const b = readImage(s); return typeof b === "string" ? [] : frames.filter((f) => f.sourceId === fileId(b)).map((f) => f.id); }
  const h = hitOf(s, who, project) ?? (onePrefix(workId) ? hitOf(`${onePrefix(workId)}/${s}`, who, project) : null);
  if (!h) return [];
  // a frame's source id is its key; a page key names every frame on that page
  const key = h.hit.key, i = key.indexOf("/"), scope = key.slice(0, i + 1), node = key.slice(i + 1);
  return frames.filter((f) => f.sourceId === key || (i > 0 && f.sourceId.startsWith(scope) && f.page?.id === node)).map((f) => f.id);
}

/** design.flows: `from` names one tracked frame, in any form design.remove takes; so does `to`, else its text is a place outside
 *  the work. A path or an id that matches nothing is a mistake, not a place. The good arrows replace the work's whole list. */
function linkFlows(workId: number, flows: unknown[], who: Who, project: string | null): FlowResult {
  const tracked = new Set(overview(workId).frames.filter((f) => f.membership.state === "tracked").map((f) => f.id));
  const good: Parameters<typeof saveFlows>[1] = [], dropped: FlowResult["dropped"] = [];
  const textOf = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
  const idsFor = (s: string) => (s ? idsOf(workId, s, who, project).filter((id) => tracked.has(id)) : []);
  const wrong = (side: string, ids: number[]) => `${side} names ${ids.length ? "more than one frame" : "no tracked frame"}`;
  const check = (x: unknown): Parameters<typeof saveFlows>[1][number] | string => {
    if (!x || typeof x !== "object") return "a flow is {from, to, box?, label?}";
    const f = x as { from?: unknown; to?: unknown; box?: unknown; label?: unknown };
    const froms = idsFor(textOf(f.from));
    if (froms.length !== 1) return wrong("from", froms);
    const from = froms[0]!, name = textOf(f.to), tos = idsFor(name);
    if (tos.length > 1 || (!tos.length && (!name || looksLikePath(name) || /^\d+$/.test(name)))) return wrong("to", tos);
    const to = tos[0] ?? null;
    if (to === null && name.length > MAX_PLACE) return `an outside place is a name of at most ${MAX_PLACE} characters`;
    if (from === to) return "from and to are the same frame";
    const box = f.box === undefined || f.box === null ? null : String(f.box), v = latestVersion(from);
    if (box !== null && !(v && boxesOf(from, v.id).some((b) => b.key === box))) return "box is not a box key of the from frame";
    const label = f.label === undefined || f.label === null ? "" : typeof f.label === "string" ? f.label.trim() : null;
    if (label === null || label.length > MAX_LABEL) return `label is text of at most ${MAX_LABEL} characters`;
    return { from, to, ...(to === null ? { toName: name } : {}), box, label };
  };
  flows.forEach((x, i) => { const r = check(x); if (typeof r === "string") dropped.push({ flow: i, why: r }); else good.push(r); });
  saveFlows(workId, good, who.name);
  return { saved: good.length, dropped };
}

/** design.pairs: the app before and after a change, on one tracked frame (named as design.remove takes it). */
function linkPairs(workId: number, pairs: unknown[], who: Who, project: string | null): PairResult {
  const tracked = new Set(overview(workId).frames.filter((f) => f.membership.state === "tracked").map((f) => f.id));
  const out: PairResult = { saved: 0, dropped: [] };
  const check = (x: unknown): string | null => {
    const p = (x && typeof x === "object" ? x : {}) as { frame?: unknown; before?: unknown; after?: unknown; summary?: unknown };
    const ids = p.frame ? idsOf(workId, String(p.frame).trim(), who, project).filter((id) => tracked.has(id)) : [];
    if (ids.length !== 1) return `frame names ${ids.length ? "more than one frame" : "no tracked frame"}`;
    const after = readImage(String(p.after ?? ""));
    if (typeof after === "string") return `after: ${after}`;
    const before = p.before ? readImage(String(p.before)) : null;
    if (typeof before === "string") return `before: ${before}`;
    return savePair(ids[0]!, { before, after, summary: oneLine(p.summary), by: who.name, agentId: who.id, jobId: null });
  };
  pairs.forEach((x, i) => { const why = check(x); if (why) out.dropped.push({ pair: i, why }); else out.saved++; });
  return out;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
function designShows(workId: number): NonNullable<LinkAnswer["design"]>["frames"] {
  return overview(workId).frames.map((f) => ({ id: f.id, name: f.name, state: f.membership.state }));
}
export function designLine(workId: number, reading: number): string {
  const o = overview(workId);
  if (!o.frames.length && !reading) return "Design tab: no frame yet";
  const parts = [`${plural(o.tracked, "frame")} tracked`];
  if (o.suggested) parts.push(`${o.suggested} suggested for the owner`);
  if (reading) parts.push(`${reading} still reading`);
  parts.push(o.compared.n ? `${o.compared.n} of ${o.compared.of} compared` : "none compared with the app yet");
  if (o.flows.length) parts.push(`${plural(o.flows.length, "arrow")} between ${plural(new Set(o.flows.flatMap((f) => [f.from, f.to ?? f.toName])).size, "screen")}`);
  return `Design tab: ${parts.join(", ")}`;
}

/** work_draft {op: "link", id, design?: {add?, remove?, flows?, pairs?}, plan?, objects?}. Only an agent whose chat is attached to the work may link. */
export async function linkWork(who: Who, b: Record<string, unknown>, wait = LINK_WAIT_MS): Promise<LinkAnswer> {
  const w = workById(Number(b.id));
  if (!w) throw new Refused("no such work", 404);
  if (!db().query("SELECT 1 FROM work_chats WHERE work_id = ? AND agent_id = ?").get(w.id, who.id)) throw new Refused("your chat is not attached to this work: track it first (op track)", 403);
  const d = (b.design && typeof b.design === "object" ? b.design : {}) as Record<string, unknown>;
  const add = list(d.add, "design.add"), remove = list(d.remove, "design.remove");
  if (d.flows !== undefined && !Array.isArray(d.flows)) throw new Refused("design.flows: a list of {from, to, box?, label?}", 400);
  const flows = d.flows as unknown[] | undefined;
  if (d.pairs !== undefined && (!Array.isArray(d.pairs) || d.pairs.length > MAX_FRAMES)) throw new Refused(`design.pairs: a list of at most ${MAX_FRAMES} {frame, after, before?, summary?}`, 400);
  const pairs = d.pairs as unknown[] | undefined;
  if (!add.length && !remove.length && !flows && !pairs && b.plan === undefined && b.objects === undefined) throw new Refused("link: give design.add, design.remove, design.flows, design.pairs, plan or objects", 400);
  const plan = b.plan === undefined ? null : parsePlan(b.plan);
  if (typeof plan === "string") throw new Refused(`plan: ${plan.replace(/^graph\./, "")}`, 400);
  const project = workFolder(w.id) ?? w.project ?? who.project ?? null, out: LinkAnswer = { work: w.id, next: "" };

  if (add.length || remove.length || flows || pairs) {
    let removed = 0;
    const gone: number[] = [];
    for (const s of remove) for (const pid of idsOf(w.id, s, who, project)) { if (pictureById(pid)?.workId === w.id) { setMembership(w.id, pid, "removed", "agent"); gone.push(pid); removed++; } }
    noteFrames(w.id, gone, "removed", who.id);
    const failed: { frame: string; why: string }[] = [], reading: string[] = [], before = overview(w.id).tracked, had = new Set(overview(w.id).frames.map((f) => f.id));
    const keys = add.filter((s) => !looksLikePath(s)).map((s) => hitOf(s, who, project)?.hit.key).filter((k): k is string => !!k);
    const seen: Seen = { files: new Map(), merged: [] };
    const runs = add.map((s) => ({ s, done: false, p: addOne(w.id, s, who, project, keys, seen) }));
    runs.forEach((r) => r.p.then((x) => { r.done = true; if (!x.ok) failed.push({ frame: r.s, why: x.why }); }, (e) => { r.done = true; failed.push({ frame: r.s, why: String(e?.message ?? e) }); }));
    await Promise.race([Promise.allSettled(runs.map((r) => r.p)), new Promise((ok) => setTimeout(ok, wait))]);
    await Promise.resolve();
    for (const r of runs) if (!r.done) reading.push(r.s);
    failed.sort((a, z) => add.indexOf(a.frame) - add.indexOf(z.frame));
    out.design = { frames: designShows(w.id), added: Math.max(0, overview(w.id).tracked - before), removed, reading, failed, merged: seen.merged, shows: "" };
    // after add and remove, so one call can bring the screens and join them
    if (flows) out.design.flows = linkFlows(w.id, flows, who, project);
    if (pairs) out.design.pairs = linkPairs(w.id, pairs, who, project);
    out.design.shows = designLine(w.id, reading.length);
    emitWork(w.id, ["pictures"], sourcesFor(project));
    // another agent attached to the work hears it; the caller is the actor and does not
    noteFrames(w.id, overview(w.id).frames.filter((f) => !had.has(f.id)).map((f) => f.id), "added", who.id);
  }
  if (plan) {
    const rev = savePlan(w.id, plan, who.name), row = latestPlan(w.id)!;
    const planFlows = flowReport(w.id, b.plan, plan);
    out.code = { rev, approved: !!row.approvedAt, ...(planFlows?.dropped ? { dropped: planFlows.dropped } : {}), shows: `Code tab: plan rev ${rev} with ${plural(plan.nodes.length, "part")}; the owner sees "Waiting for your OK" and an Approve plan button. Code after the approval${planFlows ? `. Flows: ${planFlows.shows}` : ""}` };
    emitWork(w.id, ["graph"], sourcesFor(project));
  }
  // the Objects tab: each element of a frame mapped to the object field behind it; checked against the frames as they are now
  if (b.objects !== undefined) out.objects = linkObjects(w.id, b.objects, who.name);
  out.shows = panelShows(w.id);
  out.next = `${out.design?.failed.length ? "Tell the owner which frames failed and why, in one line. Reply with one line, not the frame list." : "Reply with one line. Do not paste the frames or the plan."} ${COPY_SHOWS}`;
  return out;
}
