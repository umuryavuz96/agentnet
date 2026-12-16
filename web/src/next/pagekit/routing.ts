// Routing as data (agentnet-mac Sources/Screens/Admin/RoutingScreen.swift, old pages/Routing.vue): the picks with the
// band their hours asked for, the mode ladder, and the rules form. GET/PUT v1/panel/routing.
import { lists } from "../../lists";
import { pickCounts } from "../../pickCounts";
import { SIZES } from "../../../../src/runtime/types";

export interface Field { path: string; group: string; label: string; hint?: string; type: "int" | "float" | "bool" | "enum" | "string[]"; value: any; min?: number; max?: number; options?: string[]; locked?: string }
/** One range of job hours and the model and effort it asks for; the service works the ranges out (the picker's --mode-json). */
export interface Band { max_hours: number | null; tier: string; effort: string }
export interface Win { key: string; pct: number; resetsAt: number | null; hours: number }
export type ModeName = "normal" | "careful" | "eco" | "reserve";
/** One window's pace ratio H = (stop - used%) / (stop x hours left / window hours); 1 = exactly on pace to reach the stop line at the reset. null: no reset time to judge. */
export interface Pace { key: string; pct: number; hoursLeft: number | null; stop: number; h: number | null; mode: ModeName; carefulAt: number | null; ecoAt: number | null }
export interface Mode { mode: ModeName; usagePct: number; windows: Win[]; paces: Pace[]; cuts: { careful: number; eco: number }; source: string; override: boolean; thresholds: { careful: number; eco: number; reserve: number }; priority?: string; bands?: Band[]; limits?: Record<string, Band[]>; stop?: { five_hour: number; seven_day: number; source: "config" | "override" } }
/** `override`: "<routed> -> <explicit>" when an explicit model replaced the routed one. */
export interface Decision { ts: string; agent: string; job: string; mode: string; usage: number | null; model: string; tier?: string | null; provider?: string | null; from?: string | null; routed?: string | null; override?: string | null; effort: string; hours: number | null; pct?: number | null; priority?: string | null; pieces?: Piece[]; like?: string[]; time_band?: string; reason: string; status: string; warnings: string[] }
/** One step of the brief as the reader estimated it, with its place among the public tasks. */
export interface Piece { n: number; text?: string; minutes: number; time_band?: string; pct?: number; like?: string[] }
/** The router's own words for what a mode caps (the routing config names these families, not the adapter's catalog). */
export const MODE_CAPS = { careful: "Effort drops one level and the top tier falls back to big unless asked for.", eco: "Builders run on the medium tier at most, light roles on small, one job team of up to 3 agents." };
export interface Routing { tierModels?: Record<string, { provider: string; model: string }[]>; models: string[]; efforts: string[]; fields: Field[]; mode: Mode; decisions: Decision[]; backups: string[]; error: string | null }
export interface Compact { default: string; roles: Record<string, string>; min: string; max: string }

export const MODE_NOTE: Record<string, string> = { normal: "Every agent gets the model its hours ask for.", careful: "One effort level lower, and the limits of the careful priority.", eco: "Builders max medium, light roles small, one team of at most three agents.", reserve: "No new heavy work. Chat and light checks only." };

const value = (r: Routing, path: string) => r.fields.find((f) => f.path === path)?.value;
export const bandList = (r: Routing) => r.mode.bands ?? [];
export const bandIndex = (bands: Band[], hours: number | null) => (hours == null ? -1 : bands.findIndex((b) => b.max_hours === null || hours <= b.max_hours));
/** Hours as the page writes them: "0.96 h". */
export const hoursOf = (h: number | null | undefined) => (h == null ? "n/a" : `${h} h`);
/** Eco is the only mode with a model ceiling, read from the saved rules. */
export const ceiling = (r: Routing) => (r.mode.mode === "eco" ? { model: String(value(r, "usage.modes.eco.builder_max_model") ?? "medium"), effort: String(value(r, "usage.modes.eco.max_effort") ?? "medium") } : null);

const TIERS: readonly string[] = SIZES; // one source: src/runtime/types.ts
export const finalText = (d: Decision) => d.provider && d.model ? `${d.provider}/${d.model}` : "unknown";
export interface Pick { id: string; d: Decision; band: Band | null; changed: boolean; owner: boolean; tag: string }
export function picks(r: Routing, limit = 30): Pick[] {
  return r.decisions.slice(0, limit).map((d, i) => {
    const bands = r.mode.limits?.[d.priority ?? ""] ?? bandList(r); // the limits of the priority that pick ran under
    const band = bands[bandIndex(bands, d.hours)] ?? null, owner = /explicit:/.test(d.reason);
    const changed = !!band && (band.tier !== d.tier || band.effort !== d.effort);
    const lower = !!band && TIERS.indexOf(d.tier ?? "") < TIERS.indexOf(band.tier);
    const tag = owner ? `owner asked ${finalText(d)}` : changed ? (/floor:risk/.test(d.reason) && !lower ? "risk floor" : `${d.mode} ${lower ? "capped" : "lowered effort"}`) : "";
    return { id: `${d.ts}:${d.agent}:${i}`, d, band, changed, owner, tag };
  });
}
export { pickCounts };
/** "2 picks bypassed routing with an explicit model": root sees when it skips the router. */
export function bypassText(list: Pick[]) {
  const n = list.filter((p) => p.d.override).length;
  return n ? `${n} pick${n === 1 ? "" : "s"} bypassed routing with an explicit model` : "";
}

/** Ladder rows, top band first: the range of hours, whether the mode's ceiling strikes it, and how many picks fell in it. */
export function ladder(r: Routing, list: Pick[]) {
  const bands = bandList(r), c = ceiling(r);
  const above = (b: Band) => !!c && (TIERS.indexOf(b.tier) > TIERS.indexOf(c.model) || (b.tier === c.model && lists.efforts.indexOf(b.effort) > lists.efforts.indexOf(c.effort)));
  return bands.map((b, i) => {
    const lo = i === 0 ? null : bands[i - 1]!.max_hours;
    const range = b.max_hours === null ? `${lo ?? 0} h +` : lo === null ? `up to ${b.max_hours} h` : `${lo} to ${b.max_hours} h`;
    return { range, model: b.tier, effort: b.effort, struck: above(b), n: list.filter((p) => bandIndex(bands, p.d.hours) === i).length };
  }).reverse();
}
/** The four steps of the mode track for the week: where each starts now (they move up as the week runs out) and how wide it is. */
export function modeSteps(m: Mode) {
  const t = m.thresholds, edge = [0, t.careful, t.eco, t.reserve, 100], used = m.paces?.find((p) => p.key === "seven_day")?.pct ?? m.usagePct;
  return (["normal", "careful", "eco", "reserve"] as const).map((k, i) => ({ k, from: edge[i], w: Math.max(1, edge[i + 1] - edge[i]), fill: Math.min(1, Math.max(0, (used - edge[i]) / Math.max(1, edge[i + 1] - edge[i]))) }));
}
/** H as the page writes it: two decimals, "n/a" without a reset time, "10+" when there is room to spare. */
export const hText = (h: number | null) => (h == null ? "n/a" : h >= 10 ? "10+" : h.toFixed(2));
const hoursText = (h: number | null) => (h == null ? "no reset time" : h >= 48 ? `${(h / 24).toFixed(1)} days left` : `${h.toFixed(1)} h left`);
/** One row per window for the pace line: H, how much is used, the time left, and the mode that window asks for. */
export const paceRows = (m: Mode) => (m.paces ?? []).map((p) => ({ key: p.key, name: windowName(p.key), h: hText(p.h), used: `${Math.round(p.pct)}% used`, left: hoursText(p.hoursLeft), mode: p.mode }));
/** "careful below 1.0, eco below 0.8" */
export const cutText = (m: Mode) => `careful below ${m.cuts?.careful ?? 1}, eco below ${m.cuts?.eco ?? 0.8}`;
export const windowName = (k: string) => (k === "seven_day" ? "Week" : k === "five_hour" ? "5 hours" : k);

/** The job's size as the reader gave it: one row per step of the brief, its minutes and its place among the public tasks. */
export interface SizeRow { label: string; value: string; place: string; like: string[] }
const placeOf = (band?: string, pct?: number | null) => [band, pct != null ? `larger than ${pct}% of the public tasks` : ""].filter(Boolean).join(" · ");
export function sizeRows(d: Decision): SizeRow[] {
  return (d.pieces ?? []).map((p) => ({ label: `Step ${p.n}${p.text ? `: ${p.text}` : ""}`, value: `${Math.round(p.minutes)} min`, place: placeOf(p.time_band, p.pct), like: (p.like ?? []).slice(0, 2) }));
}
/** The whole job as one row: its hours, time band, percentile and 2 public tasks of about its size. */
export const jobRow = (d: Decision): SizeRow => ({ label: "Job", value: hoursOf(d.hours), place: placeOf(d.time_band, d.pct), like: (d.like ?? []).slice(0, 2) });
export function modeRule(d: Decision) {
  const at = d.usage != null ? ` at ${Math.round(d.usage)}%` : "";
  if (d.mode === "normal") return `Normal mode${at}: the hours pick the model as it is.`;
  const note = MODE_NOTE[d.mode] ?? "";
  return `${d.mode.charAt(0).toUpperCase() + d.mode.slice(1)} mode${at}: ${note.charAt(0).toLowerCase()}${note.slice(1)}`;
}

// ---------- rules form ----------
const ORDER = ["Job size", "Risk floors", "Roles", "Usage modes"];
export function groups(fields: Field[]): [string, Field[]][] {
  const m = new Map<string, Field[]>();
  for (const f of fields) (m.get(f.group) ?? m.set(f.group, []).get(f.group)!).push(f);
  const at = (g: string) => (ORDER.indexOf(g) + 99) % 99;
  return [...m.entries()].sort((a, b) => at(a[0]) - at(b[0]));
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export type Draft = Record<string, any>;
/** The paths whose draft differs from the saved value. */
export const dirty = (r: Routing, draft: Draft) => Object.keys(draft).filter((p) => !same(draft[p], value(r, p)));
export const changes = (r: Routing, draft: Draft): Draft => Object.fromEntries(dirty(r, draft).map((p) => [p, draft[p]]));
export const clamp = (f: { type: Field["type"]; min?: number; max?: number }, n: number) => Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, f.type === "int" ? Math.round(n) : Math.round(n * 100) / 100));
/** Roles group: one row per role (path roles.<role>.light). */
export function roleRows(fields: Field[]) {
  const m = new Map<string, Field[]>();
  for (const f of fields) { const r = f.path.split(".")[1] ?? f.path; (m.get(r) ?? m.set(r, []).get(r)!).push(f); }
  return [...m.entries()].map(([role, l]) => ({ role, hint: l.find((f) => f.hint)?.hint, fields: l }));
}
const PLAIN: Record<string, string> = {
  "complexity.priority": "Priority", "complexity.reader": "Model that reads the brief", "complexity.timeout_s": "Reader time limit (seconds)",
  "floors.risk_sonnet_high": "Sonnet/high from risk level", "floors.risk_opus": "Opus from risk level",
  "usage.window": "Window that drives the mode", "usage.stale_hours": "Ignore readings older than (hours)",
  "usage.modes.careful.below_h": "Careful when H is under (pace ratio H)", "usage.modes.careful.effort_drop": "Careful: effort levels dropped", "usage.modes.careful.priority": "Careful: priority",
  "usage.modes.eco.below_h": "Eco when H is under (pace ratio H)", "usage.modes.eco.builder_max_model": "Eco: max model for other roles", "usage.modes.eco.light_model": "Eco: model for light roles", "usage.modes.eco.max_effort": "Eco: max effort", "usage.modes.eco.max_active_teams": "Eco: max active teams", "usage.modes.eco.max_agents_per_team": "Eco: max agents per team",
  "usage.modes.reserve.five_hour": "5-hour window stops at (%)", "usage.modes.reserve.seven_day": "Weekly window stops at (%)",
};
export const fieldLabel = (f: { path: string; label: string }) => PLAIN[f.path] ?? f.label;

// ---------- compact window (GET/PUT v1/panel/compact) ----------
export interface CompactDraft { def: number; roles: { role: string; k: number }[] }
export const compactDraft = (c: Compact): CompactDraft => ({ def: Number.parseInt(c.default, 10), roles: Object.entries(c.roles).map(([role, v]) => ({ role, k: Number.parseInt(v, 10) })) });
export const compactDirty = (c: Compact | null, d: CompactDraft | null) => !!c && !!d && !same({ def: d.def, roles: d.roles.filter((r) => r.role.trim()) }, compactDraft(c));
export const compactBody = (d: CompactDraft) => ({ default: d.def + "k", roles: Object.fromEntries(d.roles.filter((r) => r.role.trim()).map((r) => [r.role.trim().toLowerCase(), r.k + "k"])) });
export const clampK = (c: Compact, n: number) => Math.min(Number.parseInt(c.max, 10), Math.max(Number.parseInt(c.min, 10), Math.round(Number.isFinite(n) ? n : 300)));

// ---------- the picks view's tiles and charts (canvas "Routing") ----------
const word = (n: number) => ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] ?? String(n);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** What the mode lets an agent run at most, from the saved rules. */
export function ceilingTile(r: Routing): { n: string; small: string; foot: string } {
  const m = r.mode.mode, c = ceiling(r);
  if (c) {
    const teams = Number(value(r, "usage.modes.eco.max_active_teams") ?? 1), size = Number(value(r, "usage.modes.eco.max_agents_per_team") ?? 3);
    return { n: c.model, small: `${c.effort} effort`, foot: `Builders up to ${c.model}, light roles ${value(r, "usage.modes.eco.light_model") ?? "small"}, ${word(teams)} team${teams === 1 ? "" : "s"} of ${word(size)}` };
  }
  if (m === "careful") { const drop = Number(value(r, "usage.modes.careful.effort_drop") ?? 1); return { n: `−${drop}`, small: `effort level${drop === 1 ? "" : "s"}`, foot: MODE_NOTE.careful! }; }
  if (m === "reserve") return { n: "Stopped", small: "heavy work", foot: MODE_NOTE.reserve! };
  return { n: "None", small: "no ceiling", foot: MODE_NOTE.normal! };
}
export const pickKind = (p: Pick): "owner" | "mode" | "kept" => (p.owner ? "owner" : p.changed ? "mode" : "kept");
export const pickWord = (p: Pick) => (p.owner ? "You asked" : p.changed ? upper(p.tag) : "Kept its band");
/** One line when every listed pick's hours asked for the same model and effort. */
export function askedText(list: Pick[]) {
  const a = list[0]?.band;
  return a && list.length > 1 && list.every((p) => p.band?.tier === a.tier && p.band.effort === a.effort) ? `Every pick asked for ${a.tier} ${a.effort}` : "";
}
const low = (bands: Band[], i: number) => (i === 0 ? 0 : bands[i - 1]!.max_hours ?? 0);
/** The hours that ask for each model: "up to 0.96 h", "0.96 to 2.86 h", "2.86 h +". */
export function modelRanges(bands: Band[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of TIERS) {
    const at = bands.map((b, i) => (b.tier === m ? i : -1)).filter((i) => i >= 0);
    if (!at.length) continue;
    const first = at[0]!, hi = bands[at.at(-1)!]!.max_hours;
    out[m] = hi === null ? `${low(bands, first)} h +` : first === 0 ? `up to ${hi} h` : `${low(bands, first)} to ${hi} h`;
  }
  return out;
}
/** Hours to model as steps, in the chart's 403 x 250 box: the limits, the mode's capped line, where recent picks fell. */
export function stepChart(r: Routing, list: Pick[]) {
  const bands = bandList(r), n = bands.length, rows = ladder(r, list).slice().reverse();
  const X0 = 164, X1 = 389, TOP = 32.7, BOT = 199.3;
  if (!n) return null;
  const end = (low(bands, n - 1) || 1) * 1.25, x = (h: number) => Math.round((X0 + (Math.min(end, Math.max(0, h)) / end) * (X1 - X0)) * 10) / 10;
  const y = (i: number) => Math.round((n === 1 ? BOT : BOT - (i * (BOT - TOP)) / (n - 1)) * 10) / 10;
  const path = (at: (i: number) => number) => bands.map((_, i) => `${i ? "L" : "M"}${x(low(bands, i))} ${at(i)} L${i === n - 1 ? X1 : x(low(bands, i + 1))} ${at(i)}`).join(" ");
  let top = -1; rows.forEach((row, i) => { if (!row.struck) top = i; });
  const capped = ceiling(r) && top >= 0 && rows.some((row) => row.struck);
  const hours = list.map((p) => p.d.hours).filter((h): h is number => h != null);
  return {
    rows: rows.map((row, i) => ({ ...row, y: y(i) })),
    normal: path(y),
    capped: capped ? path((i) => y(Math.min(i, top)) + 3) : null,
    cappedY: capped ? y(top) : null,
    ticks: bands.map((_, i) => ({ x: x(low(bands, i)), label: i === 0 ? "0 h" : i === n - 1 ? `${low(bands, i)} +` : String(low(bands, i)) })).reduce<{ x: number; label: string }[]>((out, t) => (!out.length || t.x - out.at(-1)!.x >= 28 ? [...out, t] : out), []),
    shade: hours.length ? { x: x(Math.min(...hours)), w: Math.max(8, x(Math.max(...hours)) - x(Math.min(...hours))) } : null,
  };
}
/** The last picks oldest to newest in a 621 x 250 box, one row per model. */
export function dotChart(list: Pick[], count = 20) {
  const shown = list.slice(0, count).reverse(), X0 = 178, X1 = 593;
  const rowY = (model: string) => 191 - Math.max(0, TIERS.indexOf(model)) * 50;
  const dots = shown.map((p, i) => ({ p, x: Math.round((shown.length < 2 ? (X0 + X1) / 2 : X0 + (i * (X1 - X0)) / (shown.length - 1)) * 10) / 10, y: rowY(p.d.tier ?? "") }));
  const marks = [...new Set([0, 1, 2, 3].map((k) => Math.round((k * (dots.length - 1)) / 3)))].filter((i) => i >= 0 && i < dots.length);
  return { dots, line: dots.map((d, i) => `${i ? "L" : "M"}${d.x} ${d.y}`).join(" "), marks: marks.map((i, k) => ({ ...dots[i]!, anchor: k === 0 ? "start" : k === marks.length - 1 ? "end" : "middle" })), rowY };
}
