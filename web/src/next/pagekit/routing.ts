// Routing as data (agentnet-mac Sources/Screens/Admin/RoutingScreen.swift, old pages/Routing.vue): the picks with the
// band their score asked for, the mode ladder, and the rules form. GET/PUT v1/panel/routing.
import { lists } from "../../lists";
import { pickCounts } from "../../pickCounts";

export interface Field { path: string; group: string; label: string; hint?: string; type: "int" | "float" | "bool" | "enum" | "string[]" | "bands"; value: any; min?: number; max?: number; options?: string[]; locked?: string }
export interface Band { max_score: number | null; model: string; effort: string }
export interface Win { key: string; pct: number; resetsAt: number | null; hours: number }
export type ModeName = "normal" | "careful" | "eco" | "reserve";
/** One window's pace ratio H = (stop - used%) / (stop x hours left / window hours); 1 = exactly on pace to reach the stop line at the reset. null: no reset time to judge. */
export interface Pace { key: string; pct: number; hoursLeft: number | null; stop: number; h: number | null; mode: ModeName; carefulAt: number | null; ecoAt: number | null }
export interface Mode { mode: ModeName; usagePct: number; windows: Win[]; paces: Pace[]; cuts: { careful: number; eco: number }; source: string; override: boolean; thresholds: { careful: number; eco: number; reserve: number }; stop?: { five_hour: number; seven_day: number; source: "config" | "override" } }
/** `override`: "<routed> -> <explicit>" when an explicit model replaced the routed one. */
export interface Decision { ts: string; agent: string; job: string; mode: string; usage: number | null; model: string; routed?: string | null; override?: string | null; effort: string; score: number | null; reason: string; status: string; warnings: string[] }
export interface Routing { models: string[]; efforts: string[]; fields: Field[]; mode: Mode; decisions: Decision[]; backups: string[]; error: string | null }
export interface Compact { default: string; roles: Record<string, string>; min: string; max: string }

export const MODE_NOTE: Record<string, string> = { normal: "Full rubric: every agent gets the model its score says.", careful: "One effort level lower; Fable falls back to Opus unless asked for.", eco: "Builders max Sonnet, light roles Haiku, one team of at most three agents.", reserve: "No new heavy work. Chat and light checks only." };

const value = (r: Routing, path: string) => r.fields.find((f) => f.path === path)?.value;
export const bandList = (r: Routing) => (value(r, "bands") ?? []) as Band[];
export const bandIndex = (bands: Band[], score: number | null) => (score == null ? -1 : bands.findIndex((b) => b.max_score === null || score <= b.max_score));
/** Eco is the only mode with a model ceiling, read from the saved rules. */
export const ceiling = (r: Routing) => (r.mode.mode === "eco" ? { model: String(value(r, "usage.modes.eco.builder_max_model") ?? "sonnet"), effort: String(value(r, "usage.modes.eco.max_effort") ?? "medium") } : null);

export interface Pick { id: string; d: Decision; band: Band | null; changed: boolean; owner: boolean; tag: string }
export function picks(r: Routing, limit = 30): Pick[] {
  const bands = bandList(r);
  return r.decisions.slice(0, limit).map((d, i) => {
    const band = bands[bandIndex(bands, d.score)] ?? null, owner = /explicit:/.test(d.reason);
    const changed = !!band && (band.model !== d.model || band.effort !== d.effort);
    const lower = !!band && lists.models.indexOf(d.model) < lists.models.indexOf(band.model);
    const floor = /role:[\w-]+>=(\w+)/.exec(d.reason)?.[1];
    const tag = owner ? `owner asked ${d.model}` : changed ? (floor === d.model ? `role floor ${floor}` : `${d.mode} ${lower ? "capped" : "lowered effort"}`) : "";
    return { id: `${d.ts}:${d.agent}:${i}`, d, band, changed, owner, tag };
  });
}
export { pickCounts };
/** "2 picks bypassed routing with an explicit model": root sees when it skips the router. */
export function bypassText(list: Pick[]) {
  const n = list.filter((p) => p.d.override).length;
  return n ? `${n} pick${n === 1 ? "" : "s"} bypassed routing with an explicit model` : "";
}

/** Ladder rows, top band first: the score range, whether the mode's ceiling strikes it, and how many picks fell in it. */
export function ladder(r: Routing, list: Pick[]) {
  const bands = bandList(r), c = ceiling(r);
  const above = (b: Band) => !!c && (lists.models.indexOf(b.model) > lists.models.indexOf(c.model) || (b.model === c.model && lists.efforts.indexOf(b.effort) > lists.efforts.indexOf(c.effort)));
  return bands.map((b, i) => {
    const lo = i === 0 ? null : (bands[i - 1].max_score ?? 0) + 1;
    const range = b.max_score === null ? `${lo ?? 0} +` : lo === null ? `up to ${b.max_score}` : lo === b.max_score ? `${lo}` : `${lo} to ${b.max_score}`;
    return { range, model: b.model, effort: b.effort, struck: above(b), n: list.filter((p) => bandIndex(bands, p.d.score) === i).length };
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

/** Score sum rebuilt from the log line ("scope4 nov2 risk1 mobile-dev+1 expect:normal") and the saved point steps. */
export function scoreRows(r: Routing, d: Decision): { label: string; value: string }[] {
  const n = (re: RegExp) => { const m = d.reason.match(re); return m ? Number(m[1]) : null; };
  const signed = (v: number) => (v >= 0 ? "+" : "−") + Math.abs(v);
  const scope = n(/scope(\d)/), nov = n(/nov(\d)/), risk = n(/risk(\d)/), role = d.reason.match(/\b([a-z][a-z0-9-]*)([+-]\d+)\b/), ex = d.reason.match(/expect:(\w+)/)?.[1];
  const rows: { label: string; value: string }[] = [];
  const step = (p: string, def: number) => Number(value(r, p) ?? def);
  if (scope != null) rows.push({ label: `Scope ${scope} (files and systems)`, value: signed((scope - 1) * step("points.scope_step", 1)) });
  if (nov != null) rows.push({ label: `Novelty ${nov}`, value: signed((nov - 1) * step("points.novelty_step", 2)) });
  if (risk != null) rows.push({ label: `Risk ${risk}`, value: signed(risk * step("points.risk_step", 2)) });
  if (role) rows.push({ label: `Role ${role[1]}`, value: signed(Number(role[2])) });
  if (ex) rows.push({ label: `Expectation: ${ex}`, value: signed(step("expect." + ex, 0)) });
  return rows;
}
export function modeRule(d: Decision) {
  const at = d.usage != null ? ` at ${Math.round(d.usage)}%` : "";
  if (d.mode === "normal") return `Normal mode${at}: the score picks the model as it is.`;
  const note = MODE_NOTE[d.mode] ?? "";
  return `${d.mode.charAt(0).toUpperCase() + d.mode.slice(1)} mode${at}: ${note.charAt(0).toLowerCase()}${note.slice(1)}`;
}

// ---------- rules form ----------
const ORDER = ["Scoring", "Risk floors", "Expectation points", "Expectation words", "Roles", "Score bands", "Usage modes"];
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
/** A new band goes before the open top band, two points above the one before it. */
export function addBand(bands: Band[]): Band[] {
  const l = [...bands], last = l.pop()!, prev = l.at(-1)?.max_score ?? 0;
  return [...l, { max_score: prev + 2, model: last.model, effort: last.effort }, last];
}
/** Roles group: one row per role (path roles.<role>.<points|writes|light>), columns in a fixed order. */
export function roleRows(fields: Field[]) {
  const m = new Map<string, Field[]>();
  for (const f of fields) { const r = f.path.split(".")[1] ?? f.path; (m.get(r) ?? m.set(r, []).get(r)!).push(f); }
  const at = (f: Field) => ["points", "writes", "light", "min_model"].findIndex((k) => f.path.endsWith(k));
  return [...m.entries()].map(([role, l]) => ({ role, hint: l.find((f) => f.hint)?.hint, fields: l.sort((a, b) => at(a) - at(b)) }));
}
const PLAIN: Record<string, string> = {
  "points.scope_step": "Per scope step", "points.novelty_step": "Per novelty step", "points.risk_step": "Per risk level",
  "expect.low": "Quick or cheap ask", "expect.normal": "No signal", "expect.high": "Quality or important ask",
  "expect_keywords.high": "Words that mean high", "expect_keywords.low": "Words that mean low", bands: "Bands",
  "floors.risk_sonnet_high": "Sonnet/high from risk level", "floors.risk_opus": "Opus from risk level",
  "usage.window": "Window that drives the mode", "usage.stale_hours": "Ignore readings older than (hours)",
  "usage.modes.careful.below_h": "Careful when H is under (pace ratio H)", "usage.modes.careful.effort_drop": "Careful: effort levels dropped", "usage.modes.careful.opus_min_score": "Careful: Opus from score", "usage.modes.careful.allow_fable": "Careful: allow Fable",
  "usage.modes.eco.below_h": "Eco when H is under (pace ratio H)", "usage.modes.eco.builder_max_model": "Eco: max model for writers", "usage.modes.eco.light_model": "Eco: model for light roles", "usage.modes.eco.max_effort": "Eco: max effort", "usage.modes.eco.max_active_teams": "Eco: max active teams", "usage.modes.eco.max_agents_per_team": "Eco: max agents per team",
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
    return { n: c.model, small: `${c.effort} effort`, foot: `Builders up to ${c.model}, light roles ${value(r, "usage.modes.eco.light_model") ?? "haiku"}, ${word(teams)} team${teams === 1 ? "" : "s"} of ${word(size)}` };
  }
  if (m === "careful") { const drop = Number(value(r, "usage.modes.careful.effort_drop") ?? 1); return { n: `−${drop}`, small: `effort level${drop === 1 ? "" : "s"}`, foot: MODE_NOTE.careful! }; }
  if (m === "reserve") return { n: "Stopped", small: "heavy work", foot: MODE_NOTE.reserve! };
  return { n: "None", small: "no ceiling", foot: MODE_NOTE.normal! };
}
export const pickKind = (p: Pick): "owner" | "mode" | "kept" => (p.owner ? "owner" : p.changed ? "mode" : "kept");
export const pickWord = (p: Pick) => (p.owner ? "You asked" : p.changed ? upper(p.tag) : "Kept its band");
/** One line when every listed pick's score asked for the same model and effort. */
export function askedText(list: Pick[]) {
  const a = list[0]?.band;
  return a && list.length > 1 && list.every((p) => p.band?.model === a.model && p.band.effort === a.effort) ? `Every pick asked for ${a.model} ${a.effort}` : "";
}
const low = (bands: Band[], i: number) => (i === 0 ? 0 : (bands[i - 1]!.max_score ?? 0) + 1);
/** The scores that ask for each model: "up to 1", "2 to 6", "13 +". */
export function modelRanges(bands: Band[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of lists.models) {
    const at = bands.map((b, i) => (b.model === m ? i : -1)).filter((i) => i >= 0);
    if (!at.length) continue;
    const first = at[0]!, hi = bands[at.at(-1)!]!.max_score;
    out[m] = hi === null ? `${low(bands, first)} +` : first === 0 ? `up to ${hi}` : `${low(bands, first)} to ${hi}`;
  }
  return out;
}
/** Score to model as steps, in the chart's 403 x 250 box: the saved bands, the mode's capped line, where recent picks fell. */
export function stepChart(r: Routing, list: Pick[]) {
  const bands = bandList(r), n = bands.length, rows = ladder(r, list).slice().reverse();
  const X0 = 164, X1 = 389, TOP = 32.7, BOT = 199.3;
  if (!n) return null;
  const end = low(bands, n - 1) + 2, x = (s: number) => Math.round((X0 + (Math.min(end, Math.max(0, s)) / end) * (X1 - X0)) * 10) / 10;
  const y = (i: number) => Math.round((n === 1 ? BOT : BOT - (i * (BOT - TOP)) / (n - 1)) * 10) / 10;
  const path = (at: (i: number) => number) => bands.map((_, i) => `${i ? "L" : "M"}${x(low(bands, i))} ${at(i)} L${i === n - 1 ? X1 : x(low(bands, i + 1))} ${at(i)}`).join(" ");
  let top = -1; rows.forEach((row, i) => { if (!row.struck) top = i; });
  const capped = ceiling(r) && top >= 0 && rows.some((row) => row.struck);
  const scores = list.map((p) => p.d.score).filter((s): s is number => s != null);
  return {
    rows: rows.map((row, i) => ({ ...row, y: y(i) })),
    normal: path(y),
    capped: capped ? path((i) => y(Math.min(i, top)) + 3) : null,
    cappedY: capped ? y(top) : null,
    ticks: bands.map((_, i) => ({ x: x(low(bands, i)), label: i === 0 ? "score 0" : i === n - 1 ? `${low(bands, i)} +` : String(low(bands, i)) })),
    shade: scores.length ? { x: x(Math.min(...scores)), w: Math.max(8, x(Math.max(...scores) + 1) - x(Math.min(...scores))) } : null,
  };
}
/** The last picks oldest to newest in a 621 x 250 box, one row per model. */
export function dotChart(list: Pick[], count = 20) {
  const shown = list.slice(0, count).reverse(), X0 = 136, X1 = 593;
  const rowY = (model: string) => 191 - Math.max(0, lists.models.indexOf(model)) * 50;
  const dots = shown.map((p, i) => ({ p, x: Math.round((shown.length < 2 ? (X0 + X1) / 2 : X0 + (i * (X1 - X0)) / (shown.length - 1)) * 10) / 10, y: rowY(p.d.model) }));
  const marks = [...new Set([0, 1, 2, 3].map((k) => Math.round((k * (dots.length - 1)) / 3)))].filter((i) => i >= 0 && i < dots.length);
  return { dots, line: dots.map((d, i) => `${i ? "L" : "M"}${d.x} ${d.y}`).join(" "), marks: marks.map((i, k) => ({ ...dots[i]!, anchor: k === 0 ? "start" : k === marks.length - 1 ? "end" : "middle" })), rowY };
}
