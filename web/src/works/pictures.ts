// Pure rules of the Design tab (web side): which level opens, how prints group by page, which box is under the pointer, the
// tab order of boxes, the list by kind and the words of the notices. No Vue and no requests. Wire shapes are the server's
// (src/net/works/pictureTypes.ts), imported as types, never retyped.
import type { BoxView, FlowArrow, FrameLink, FrameOffer, FrameSummary, FrameView, OfferGroup, Overview, Page } from "../../../src/net/works/pictureTypes";
import type { RefMake } from "../../../src/net/works/api";

export type { BoxView, FrameLink, FrameOffer, FrameSummary, FrameView, Overview, Page };
export type OverviewAnswer = Overview & { note: string | null };
/** `captureBy`: the agent a "Capture the app screen" asks; null when none is attached. */
export type FrameAnswer = FrameView & { note: string | null; captureBy: string | null };
export interface Rect { x: number; y: number; w: number; h: number }

/** The level a work opens on: one tracked frame opens that frame, more open the grid; none is the empty state. */
export function openLevel(o: Pick<Overview, "tracked" | "frames">): { level: "frames" | "frame" | "empty"; frame: number | null } {
  const tracked = o.frames.filter((f) => f.membership.state === "tracked");
  if (tracked.length === 1 && o.frames.length === 1) return { level: "frame", frame: tracked[0]!.id };
  return o.frames.length ? { level: "frames", frame: null } : { level: "empty", frame: null };
}

export interface PageGroup { page: Page | null; frames: FrameSummary[]; number: Map<number, number> }
/** Prints grouped by the design file's page, in page order; a two-digit number per frame across the whole work. */
export function groupFrames(frames: readonly FrameSummary[]): PageGroup[] {
  const groups = new Map<string, PageGroup>(), number = new Map<number, number>();
  frames.forEach((f, i) => number.set(f.id, i + 1));
  for (const f of frames) {
    const k = f.page?.id ?? "";
    (groups.get(k) ?? groups.set(k, { page: f.page, frames: [], number }).get(k)!).frames.push(f);
  }
  return [...groups.values()];
}
export const two = (n: number) => String(n).padStart(2, "0");

/** The frames suggested by one page link, waiting for "Track all" or "Choose". */
export function pendingSuggestion(frames: readonly FrameSummary[]): { count: number; reason: string; ids: number[] } | null {
  const s = frames.filter((f) => f.membership.state === "suggested");
  return s.length ? { count: s.length, reason: s[0]!.membership.reason ?? `${s.length} frames suggested`, ids: s.map((f) => f.id) } : null;
}

const inside = (b: Rect, x: number, y: number) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
/** The smallest box under a point (picture pixels); with `out` steps, its parents outward (the modifier key). Left-out boxes are not hit. */
export function boxAt<T extends Rect & { key: string; parentKey: string | null; ignored: boolean }>(boxes: readonly T[], x: number, y: number, out = 0): T | null {
  const hits = boxes.filter((b) => !b.ignored && inside(b, x, y)).sort((a, b) => a.w * a.h - b.w * b.h);
  let b = hits[0] ?? null;
  for (let i = 0; i < out && b?.parentKey; i++) b = boxes.find((p) => p.key === b!.parentKey) ?? b;
  return b;
}
/** Tab order: top to bottom, then left to right, rows within a few pixels counting as one. */
export function readingOrder<T extends Rect>(boxes: readonly T[], tolerance = 4): T[] {
  return [...boxes].sort((a, b) => (Math.abs(a.y - b.y) <= tolerance ? a.x - b.x : a.y - b.y));
}

const KINDS = ["text", "button", "field", "image", "group"] as const;
const KIND_LABEL: Record<string, string> = { text: "Text", button: "Buttons", field: "Fields", image: "Images", group: "Groups" };
/** The list of a frame that was not compared: by kind, a fixed order, empty kinds left out; left-out boxes last, apart. */
export function byKind(boxes: readonly BoxView[]): { kind: string; label: string; boxes: BoxView[]; uncertain: number }[] {
  const live = boxes.filter((b) => !b.ignored);
  const kinds = [...KINDS, ...new Set(live.map((b) => b.kind).filter((k) => !(KINDS as readonly string[]).includes(k)))];
  return kinds.map((kind) => {
    const list = readingOrder(live.filter((b) => b.kind === kind));
    return { kind, label: KIND_LABEL[kind] ?? kind, boxes: list, uncertain: list.filter((b) => b.uncertain).length };
  }).filter((g) => g.boxes.length);
}

/** What a screen reader says for a box: name, kind, state. */
export const spoken = (b: Pick<BoxView, "name" | "text" | "kind" | "ignored" | "uncertain" | "changed">) =>
  `${b.name || b.text || "Element"}, ${b.kind}: ${b.ignored ? "left out" : "not checked"}${b.uncertain ? ", uncertain" : ""}${b.changed ? ", changed" : ""}`;

const hm = (t: number) => new Date(t).toTimeString().slice(0, 5);
const n = (k: number, one: string, many = one + "s") => `${k} ${k === 1 ? one : many}`;
/** The line above a picture marked from a picture: how many boxes and how many are uncertain. Null for a tree. */
export function markedLine(f: Pick<FrameView, "boxOrigin" | "boxes" | "uncertain">): string | null {
  if (f.boxOrigin === "tree") return null;
  const live = f.boxes.filter((b) => !b.ignored).length;
  return `No design file. ${n(live, "box", "boxes")} ${live === 1 ? "was" : "were"} marked from the picture${f.uncertain ? `, ${f.uncertain} ${f.uncertain === 1 ? "is" : "are"} uncertain` : ""}.`;
}
/** The banner of a design that changed since the read of the marks (the owner's Flow board): the bold words and the line after
 *  them. A part that is 0 is left out; null when nothing changed. */
export const CHANGE_HEAD = "The design changed.";
export function changeLine(c: FrameView["change"]): string | null {
  if (!c || c.changed + c.gone + c.added === 0) return null;
  const was = (k: number, what: string) => `${k} ${k === 1 ? "was" : "were"} ${what}`;
  const parts = [c.changed ? `${n(c.changed, "element")} changed` : "", c.gone ? was(c.gone, "removed") : "", c.added ? was(c.added, "added") : ""].filter(Boolean);
  return `Noticed at ${hm(c.noticedAt)}: ${parts.join(", ")}. The marks here are from the read of ${hm(c.sinceAt)}.`;
}
/** The list head of a frame with no app screen. */
export const CAPTURE_WORDS = {
  none: "Not compared yet: no app screen is paired with this picture.",
  button: "Capture the app screen",
  nobody: "No agent is attached to this work.",
  asked: (agent: string) => `Asked ${agent} for the app screen`,
} as const;
/** The count under a frame that was not compared: elements, never a per cent. */
export const elementsLine = (count: number) => n(count, "element");
/** The elements of a frame: every box that is not left out. */
export const elementsOf = (c: Pick<FrameSummary["counts"], "match" | "differ" | "missing" | "unchecked">) => c.match + c.differ + c.missing + c.unchecked;

/** Picture pixels of a client point over an element showing the picture at its own aspect. */
export function toPicture(el: { left: number; top: number; width: number; height: number }, pic: { w: number; h: number }, cx: number, cy: number) {
  return { x: ((cx - el.left) / el.width) * pic.w, y: ((cy - el.top) / el.height) * pic.h };
}
/** A rectangle from two corners, clamped into the picture and rounded. */
export function rectFrom(a: { x: number; y: number }, b: { x: number; y: number }, pic: { w: number; h: number }): Rect {
  const x0 = Math.max(0, Math.min(a.x, b.x)), y0 = Math.max(0, Math.min(a.y, b.y)), x1 = Math.min(pic.w, Math.max(a.x, b.x)), y1 = Math.min(pic.h, Math.max(a.y, b.y));
  return { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
}
/** Percent placement of a box over its picture, so the overlay scales with the picture and never needs a resize listener. */
export const place = (b: Rect, pic: { w: number; h: number }) => ({ left: `${(100 * b.x) / pic.w}%`, top: `${(100 * b.y) / pic.h}%`, width: `${(100 * b.w) / pic.w}%`, height: `${(100 * b.h) / pic.h}%` });

const clip = (s: string, k = 48) => (s.length > k ? s.slice(0, k - 1).trimEnd() + "…" : s);
type FrameRef = Pick<FrameView, "picture" | "version">;
/** Refer in chat to one box: its key and node, the rect on its own version, so the crop is cut at make time (job 3, 3.4). */
export function boxRef(workId: number, f: FrameRef, b: Pick<BoxView, "key" | "nodeId" | "name" | "text" | "kind" | "x" | "y" | "w" | "h">): RefMake {
  const target: Record<string, string> = { work: String(workId), picture: String(f.picture.id), key: b.key, ...(b.nodeId ? { node: b.nodeId } : {}), ...(f.picture.sourceId ? { file: f.picture.sourceId } : {}) };
  return { kind: "design-node", source: "design", workId, target, selector: { type: "rect", x: b.x, y: b.y, w: b.w, h: b.h, of: { w: f.version.w, h: f.version.h } },
    version: { id: f.version.id, at: f.version.at }, label: clip(`${f.picture.name} › ${b.name || b.text || b.kind}`) };
}
/** Refer in chat to a whole screen: the box's reference with no box key and the whole picture as its rect (AGENT-998). */
export function frameRef(workId: number, f: { id: number; label: string; w: number; h: number; sourceId?: string; version: { id: string; at: number } }): RefMake {
  return { kind: "design-node", source: "design", workId, target: { work: String(workId), picture: String(f.id), ...(f.sourceId ? { file: f.sourceId } : {}) },
    selector: { type: "rect", x: 0, y: 0, w: f.w, h: f.h, of: { w: f.w, h: f.h } }, version: { id: f.version.id, at: f.version.at }, label: clip(f.label) };
}
/** Refer in chat to a dragged area of the picture. */
export function cropRef(workId: number, f: FrameRef, r: Rect): RefMake {
  return { kind: "crop", source: "design", workId, target: { work: String(workId), picture: String(f.picture.id) }, selector: { type: "rect", ...r, of: { w: f.version.w, h: f.version.h } },
    version: { id: f.version.id, at: f.version.at }, label: clip(`${f.picture.name} › area ${r.w}×${r.h}`) };
}

// ---------- the tiles of the Design tab (design page 10, S15-S17) ----------
export type MixCounts = Pick<FrameSummary["counts"], "match" | "differ" | "missing" | "unchecked">;
const MIX = [["match", "match"], ["differ", "differ"], ["missing", "not built"], ["unchecked", "not checked"]] as const;
export type MixKey = (typeof MIX)[number][0];
type MixCounted = { counts: MixCounts };
/** The parts of a compare bar in their order, with the legend's words; a part with none is left out. */
export function mixOf(c: MixCounts): { key: MixKey; label: string; n: number }[] {
  return MIX.map(([key, label]) => ({ key, label, n: c[key] })).filter((p) => p.n > 0);
}
/** The coverage row of both levels (the owner's board): the per cent (a dash before any compare), the line and the parts. `percent`
 *  is the server's, from element sums. With `frames` it is the row of all frames; without, of one frame. */
export function coverageOf(c: MixCounts, percent: number | null, frames?: { n: number; of: number }): { big: string; line: string; parts: ReturnType<typeof mixOf> } {
  const all = elementsOf(c), compared = frames && `${frames.n} of ${n(frames.of, "frame")} compared`;
  const line = percent === null
    ? `${n(all, "element")}, ${compared ?? "not compared yet"}`
    : frames ? `${c.match} of ${all} elements built and matching, ${compared}` : `${c.match} of ${all} built and matching`;
  return { big: percent === null ? "–" : `${percent} %`, line, parts: mixOf(c) };
}
/** A new set with the key turned over. */
export const flip = <T>(s: ReadonlySet<T>, k: T): Set<T> => { const out = new Set(s); if (!out.delete(k)) out.add(k); return out; };

// ---------- the Pages layout (the owner's Pages board) ----------
/** The right side of a page's heading: matching elements of all elements of its tracked frames. A sum of elements, never an average. */
export function pageSum(frames: readonly Pick<FrameSummary, "counts" | "membership">[]): { match: number; all: number } {
  return frames.filter((f) => f.membership.state === "tracked").reduce((s, f) => ({ match: s.match + f.counts.match, all: s.all + elementsOf(f.counts) }), { match: 0, all: 0 });
}
/** The note under a print: the design changed, no app screen yet (a design frame nobody compared), or where a suggested frame is linked from. */
export function noteOf(
  f: Pick<FrameSummary, "id" | "membership" | "changedCount" | "percent" | "appScreen" | "boxOrigin">,
  flows: readonly Pick<FlowArrow, "from" | "to">[], number: ReadonlyMap<number, number>,
): { text: string; warn: boolean } | null {
  if (f.membership.state === "suggested") {
    const from = flows.find((l) => l.to === f.id)?.from;
    return from === undefined ? null : { text: `linked from ${two(number.get(from)!)}`, warn: false };
  }
  if (f.changedCount) return { text: "design changed", warn: true };
  return f.boxOrigin === "tree" && f.percent === null && !f.appScreen ? { text: "no app screen yet", warn: false } : null;
}

// ---------- the layout of the frames level ----------
export type Layout = "pages" | "flow";
const chosen = new Map<number, Layout>();
/** Pages, unless the owner picked Flow for this work since the page loaded. */
export const layoutOf = (workId: number): Layout => chosen.get(workId) ?? "pages";
export const keepLayout = (workId: number, layout: Layout) => { chosen.set(workId, layout); };

// ---------- one frame: where its elements lead (the owner's Level 2 board) ----------
/** Shares of the picture's width: from this width a box holds its tag; and the room an outside tag needs beside a box. */
const TAG_HOLDS = 0.6, TAG_ROOM = 0.17;
export const tagSide = (b: Rect, pic: { w: number }): "in" | "out" => (b.w >= TAG_HOLDS * pic.w || pic.w - b.x - b.w < TAG_ROOM * pic.w ? "in" : "out");

export interface GoRow { box: string | null; to: number | null; source: string; number: string | null; target: string; right: string; label: string }
/** The rows of "Goes to". A link of the whole frame (or of a box this version has no more) names the frame as its source. */
export function goRows(links: readonly FrameLink[], boxes: readonly Pick<BoxView, "key" | "name" | "text" | "kind">[], frame: string): GoRow[] {
  return links.map((l) => {
    const b = l.box ? boxes.find((x) => x.key === l.box) : undefined, source = b ? b.name || b.text || b.kind : frame;
    const out = l.to === null, number = l.number === null ? null : two(l.number);
    return {
      box: b?.key ?? null, to: l.to, source, number, target: l.name,
      right: out ? "not in this work" : l.percent === null ? "–" : `${l.percent} %`,
      label: out ? `${source} goes to ${l.name}, a frame that is not in this work`
        : `${source} goes to ${number} ${l.name}, ${l.percent === null ? "not compared yet" : `${l.percent} percent built`}`,
    };
  });
}

// ---------- one frame: the strip of the work's frames (the owner's Level 2 board) ----------
/** The words beside the strip's current print, and the neighbors the arrows open. */
export function stripOf(frames: readonly (MixCounted & Pick<FrameSummary, "id" | "percent">)[], pid: number) {
  const at = frames.findIndex((f) => f.id === pid), f = frames[at];
  return { index: `${at + 1} of ${frames.length}`, pct: f ? coverageOf(f.counts, f.percent).big : "–", prev: frames[at - 1]?.id ?? null, next: frames[at + 1]?.id ?? null };
}
/** The picture of a small print: the strip file for a frame wider than tall, else the thumb. */
export const printPath = (f: Pick<FrameSummary, "size" | "stripUrl" | "thumbUrl">) => (f.size.w > f.size.h ? f.stripUrl : f.thumbUrl).replace(/^\//, "");

// ---------- the Add frames sheet (the owner's Add frames board) ----------
const OFFER_GROUPS: readonly [OfferGroup, string][] = [["in", "In this work"], ["link", "Linked from these frames"], ["page", "Same page in the design file"], ["suggested", "Suggested by a link"]];
export function offerGroups(offers: readonly FrameOffer[]): { key: OfferGroup; title: string; rows: FrameOffer[] }[] {
  return OFFER_GROUPS.map(([key, title]) => ({ key, title, rows: offers.filter((o) => o.group === key) })).filter((g) => g.rows.length);
}
/** What the ticks differ from the work: the ids to send, the words of the button and of the line beside it. */
export function sheetChange(offers: readonly FrameOffer[], ticks: ReadonlyMap<number, boolean>): { add: number[]; remove: number[]; button: string; line: string } {
  const add: number[] = [], remove: number[] = [];
  let here = 0;
  for (const o of offers) {
    const is = o.state === "tracked", will = ticks.get(o.id) ?? is;
    if (is) here++;
    if (will !== is) (will ? add : remove).push(o.id);
  }
  return { add, remove, button: add.length ? `Track ${n(add.length, "more frame")}` : "Save",
    line: [`${here} in this work`, add.length ? `${add.length} to add` : "", remove.length ? `${remove.length} to remove` : ""].filter(Boolean).join(", ") };
}
/** Where the offered frames come from: the pages of the design file, else screenshots. */
export function sourceLine(offers: readonly Pick<FrameOffer, "page" | "boxOrigin">[]): string {
  if (!offers.length) return "";
  if (!offers.some((o) => o.page || o.boxOrigin === "tree")) return "Screenshots";
  const pages = [...new Set(offers.flatMap((o) => o.page?.name ?? []))];
  return pages.length ? `${pages.join(", ")}, design file` : "Design file";
}
