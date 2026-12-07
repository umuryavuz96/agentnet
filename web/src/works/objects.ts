// Pure rules of the Objects tab (design board SidekickObjects, 6 Dec): which parts light for a selection, where the function steps
// sit, the elbow path of a line, the hue of an object, the rows of the narrow list and the words of a field's hover. No Vue and no
// requests. Wire shapes are the server's (src/net/works/objectTypes.ts), imported as types, never retyped.
import type { ObjElement, ObjField, ObjPanel, ObjScreen, ObjStep, ObjectsAnswer } from "../../../src/net/works/objectTypes";

export type { ObjElement, ObjField, ObjPanel, ObjScreen, ObjStep, ObjectsAnswer };

/** Colour is the object, style is the kind: blue, violet, green, pink, then teal and orange. */
export const HUES = ["#5b9bff", "#a78bfa", "#34d399", "#f472b6", "#2dd4bf", "#fb923c"] as const;
export const hueOf = (s: Pick<ObjScreen, "objects">, objectId: string) => HUES[Math.max(0, s.objects.findIndex((o) => o.id === objectId)) % HUES.length]!;
/** The object of a "object.field" path. */
export const objOf = (path: string) => path.slice(0, path.indexOf("."));

export type Selection = { kind: "el"; label: string } | { kind: "field"; path: string } | null;
export interface Lit { els: Set<string>; fields: Set<string> }
/** What a selection lights: an element lights its fields and step; a field lights every element it feeds, back through each step. */
export function litOf(s: Pick<ObjScreen, "elements">, sel: Selection): Lit | null {
  if (!sel) return null;
  if (sel.kind === "el") {
    const e = s.elements.find((x) => x.label === sel.label);
    return { els: new Set([sel.label]), fields: new Set(e?.fields ?? []) };
  }
  return { els: new Set(s.elements.filter((x) => x.fields.includes(sel.path)).map((x) => x.label)), fields: new Set([sel.path]) };
}

/** Wanted centres pushed apart to at least `gap` (less when they do not fit), kept inside [min, max], order kept. */
export function spread(ys: readonly number[], gap: number, min: number, max: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y), out = new Array<number>(ys.length);
  const g = order.length > 1 ? Math.min(gap, (max - min) / (order.length - 1)) : gap;
  let last = -Infinity;
  for (const o of order) { last = Math.max(o.y, min, last + g); out[o.i] = last; }
  // past the bottom: walk back up from the end, each centre at least one gap above the next
  let next = Infinity;
  for (const o of [...order].reverse()) { next = Math.min(out[o.i]!, max, next - g); out[o.i] = next; }
  return out;
}

/** An elbow on the grid: across to the channel, down or up, across to the end, with rounded corners. */
export function elbow(x1: number, y1: number, x2: number, y2: number, cx: number, r = 6): string {
  const f = (n: number) => Math.round(n * 10) / 10;
  if (Math.abs(y2 - y1) < 1) return `M${f(x1)} ${f(y1)}H${f(x2)}`;
  const k = Math.min(r, Math.abs(y2 - y1) / 2, Math.abs(cx - x1), Math.abs(x2 - cx)), dy = y2 > y1 ? 1 : -1, dx1 = cx >= x1 ? 1 : -1, dx2 = x2 >= cx ? 1 : -1;
  return `M${f(x1)} ${f(y1)}H${f(cx - dx1 * k)}Q${f(cx)} ${f(y1)} ${f(cx)} ${f(y1 + dy * k)}V${f(y2 - dy * k)}Q${f(cx)} ${f(y2)} ${f(cx + dx2 * k)} ${f(y2)}H${f(x2)}`;
}

/** "orderTotal() → formatPrice()": call order as given, innermost first. */
export const chainOf = (via: readonly ObjStep[]) => via.map((v) => `${v.fn}()`).join(" → ");
/** The step a chain shows its file at: the innermost function. */
export const stepAt = (via: readonly ObjStep[]) => via[0]?.at ?? null;

/** The narrow panel's plain list: element, field path, function. No lines. */
export function listRows(s: Pick<ObjScreen, "elements">): { label: string; name: string; path: string; fn: string; kind: ObjElement["kind"] }[] {
  return s.elements.filter((e) => e.kind !== "unknown").map((e) => ({
    label: e.label, name: e.shown ?? (e.text || e.name), kind: e.kind,
    path: e.kind === "static" ? "no object" : e.kind === "pending" ? "not known yet" : e.fields.join(", "),
    fn: e.kind === "static" ? (e.at ?? "") : e.kind === "pending" ? (e.reading ? `reading ${e.reading}` : "working out") : chainOf(e.via),
  }));
}

/** The use mark of a field row: ×2 feeds two elements, ref joins another object, – is unused. */
export const useMark = (f: Pick<ObjField, "uses" | "ref">) => (f.uses.length ? `×${f.uses.length}` : f.ref ? "ref" : "–");

/** Where a field comes from, for its hover: the object's call, then what it feeds and through which functions. */
export function fieldTip(s: Pick<ObjScreen, "elements">, o: Pick<ObjPanel, "id" | "label" | "source" | "call">, f: Pick<ObjField, "key" | "type" | "value" | "uses" | "ref">): string {
  const path = `${o.id}.${f.key}`, lines = [`${path} (${f.type || "value"}) = ${f.value}`, `${o.label} from ${o.call ?? o.source}`];
  if (f.ref) lines.push(`joins ${f.ref}`);
  for (const e of s.elements.filter((x) => x.fields.includes(path))) lines.push(`${e.label} ${e.shown ?? e.name}: ${e.via.length ? `through ${chainOf(e.via)}${stepAt(e.via) ? ` at ${stepAt(e.via)}` : ""}` : "shown as is"}`);
  if (!f.uses.length && !f.ref) lines.push("not on this screen");
  return lines.join("\n");
}

/** The two counts of the bar: "10 of 14 elements mapped", "10 of 21 fields used". */
export const countLines = (c: ObjScreen["counts"]) => [`${c.mapped} of ${c.elements} elements mapped`, `${c.used} of ${c.fields} fields used`];
/** Past two objects, only one panel is open; lines to a folded panel end on its header. */
export const folds = (n: number) => n > 2;
