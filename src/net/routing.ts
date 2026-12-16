import { providerSnapshot } from "./providerSnapshot";
import { tierModels } from "./rankModels";
// Agent model routing: reads model-routing.json and shows the current usage mode. The mode itself is worked out in one place,
// scripts/pick-model.sh (--mode-json): the pace ratio H per usage window. usageModeLater() below only asks it. Nothing here spawns agents.
import { EFFORTS } from "../core/efforts";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { dir } from "../core/config";
import { planWindows, readUsage, type Reading, type UsageWindow } from "../runtime/claudeUsage";
import { SIZES, type Size } from "../runtime/types";

export type Mode = "normal" | "careful" | "eco" | "reserve";
export type WindowUse = UsageWindow;
export type WindowKey = "five_hour" | "seven_day";
export const WINDOW_KEYS: WindowKey[] = ["five_hour", "seven_day"];
export interface LimitOverride { limit: number; until: number; why: string }
/** The stop line per window: heavy work stops when that window's used % reaches its own line. */
export interface StopLines { five_hour: number; seven_day: number; source: "config" | "override"; override: LimitOverride | null }
/** One window's pace ratio H = (stop - used%) / (stop x hours_left / window_hours); 1 = exactly on pace to reach the stop line at the reset.
 *  `h` is null when the window has no reset time (nothing to judge). carefulAt/ecoAt: the used % where this window turns careful/eco at this moment. */
export interface WindowPace { key: WindowKey; pct: number; hoursLeft: number | null; stop: number; h: number | null; mode: Mode; carefulAt: number | null; ecoAt: number | null }
/** One hour band: jobs up to max_hours run on this tier and effort; the last band has no limit. */
export interface HourBand { max_hours: number | null; tier: Size; effort: string }
export interface ModeInfo { mode: Mode; /** the priority whose limits apply now (careful mode has its own) and its hour bands; `limits`: the bands of every priority */ priority: string; bands: HourBand[]; limits: Record<string, HourBand[]>; basePct: number; usagePct: number; windows: WindowUse[]; paces: WindowPace[]; cuts: { careful: number; eco: number }; source: string; override: boolean; stop: StopLines; stoppedBy: WindowKey | null;
  /** The used % where each mode starts now for the week (its own pace and stop line); they move up as the week runs out. */
  thresholds: { careful: number; eco: number; reserve: number } }

export const SCRIPTS = () => process.env.AGENTNET_SCRIPTS_DIR ?? join(import.meta.dir, "..", "..", "scripts");
export const CONFIG_PATH = () => process.env.AGENTNET_ROUTING_FILE ?? process.env.MODEL_ROUTING_FILE ?? join(dir("config"), "model-routing.json");
const OVERRIDE = () => process.env.USAGE_OVERRIDE_FILE ?? join(homedir(), ".claude", "hooks", "state", "usage-override");
/** A temporary stop line for both windows, {limit, until, why}; ignored once `until` has passed. */
export const LIMIT_FILE = () => process.env.AGENTNET_USAGE_LIMIT_FILE ?? join(homedir(), ".claude", "hooks", "state", "usage-limit.json");
export const LINE_MIN = 50, LINE_MAX = 99, LINE_DEFAULT = 95;

type Cfg = Record<string, any>;
const V = (x: any) => (x && typeof x === "object" && "value" in x ? x.value : x);
/** The default config that ships with agentnet (config/model-routing.json, the same file pick-model.sh starts from). */
export function shippedRouting(): Cfg { return (shipped ??= JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "config", "model-routing.json"), "utf8"))) as Cfg; }
let shipped: Cfg | null = null;
/** The config as the picker reads it (pick-model.sh `merge`): the shipped file gives the keys, the user's file gives the values.
 *  A key the shipped file does not hold is not read, so a file from an older version works as it is; a role row the user added is kept. */
export function readConfig(): Cfg | null { try { return overlay(structuredClone(shippedRouting()), migrate(JSON.parse(readFileSync(CONFIG_PATH(), "utf8")))); } catch { return null; } }
const isNode = (x: any) => !!x && typeof x === "object" && !Array.isArray(x);
const ROLE_ROW = () => Object.keys(Object.values(shippedRouting().roles as Record<string, Cfg>)[0]!);
function overlay(base: Cfg, over: Cfg, kind: "" | "table" | "row" = ""): Cfg {
  for (const [k, b] of Object.entries(base)) {
    const o = over?.[k]; if (o === undefined) continue;
    if (isNode(b) && "value" in b) b.value = V(o);
    else if (isNode(b) && isNode(o)) overlay(b, o, kind === "table" ? "row" : k === "roles" ? "table" : "");
    else if (kind === "row" && typeof o === typeof b) base[k] = o;
  }
  if (kind === "table") for (const [name, r] of Object.entries(over)) if (!(name in base) && isNode(r)) base[name] = Object.fromEntries(ROLE_ROW().filter((f) => f in (r as Cfg)).map((f) => [f, (r as Cfg)[f]]));
  return base;
}
/** What a save writes: only the values that differ from the shipped file, so a later version's defaults reach every key the user did not change. */
function changed(base: Cfg, cfg: Cfg): Cfg {
  const out: Cfg = {};
  for (const [k, v] of Object.entries(cfg)) {
    const b = base?.[k];
    if (isNode(v) && "value" in v) { if (JSON.stringify(v.value) !== JSON.stringify(V(b))) out[k] = { value: v.value }; }
    else if (isNode(v)) { const c = changed(isNode(b) ? b : {}, v); if (Object.keys(c).length) out[k] = c; }
    else if (b === undefined || (JSON.stringify(v) !== JSON.stringify(b) && k !== "version" && k !== "description")) out[k] = v;
  }
  return out;
}
const clampLine = (x: unknown) => { const n = Math.round(Number(x)); return Number.isFinite(n) ? Math.min(LINE_MAX, Math.max(LINE_MIN, n)) : LINE_DEFAULT; };
/** The two H cuts: careful when a window's H is under careful.below_h, eco under eco.below_h. */
const cutNode = (m: "careful" | "eco") => structuredClone(shippedRouting().usage.modes[m].below_h);
const lineNode = (value: number, w: WindowKey) => ({ value, type: "int", min: LINE_MIN, max: LINE_MAX,
  description: `Usage % of the ${w === "five_hour" ? "5-hour" : "weekly"} window where heavy work stops` });
/** The router picks a tier, never a provider's model: rankModels.ts turns it into a model of a connected provider (AGENT-1289). */
export const TIERS: readonly Size[] = SIZES;
/** The old config keys and values (model aliases) and the tier each one means. Also the deprecated `model=` of the picker line, removed in AGENT-1289 job 4. */
export const OLD_TIER: Record<string, Size> = { haiku: "small", sonnet: "medium", opus: "big", fable: "top" };
const tierOf = (x: unknown) => (typeof x === "string" && x in OLD_TIER ? OLD_TIER[x] : x);
/** A file keyed by the old aliases: the keys of cost and fail_rate, default.model and the eco caps become tiers (pick-model.sh migrate_tiers does the same). */
function migrateTiers(cfg: Cfg): void {
  const node = (parent: any, k: string, fn: (x: any) => any) => {
    if (!isNode(parent) || !(k in parent)) return;
    if (isNode(parent[k]) && "value" in parent[k]) parent[k].value = fn(parent[k].value); else parent[k] = fn(parent[k]);
  };
  const cx = cfg?.complexity;
  for (const k of ["cost", "fail_rate"]) node(cx, k, (d) => (isNode(d) ? Object.fromEntries(Object.entries(d).map(([m, v]) => [tierOf(m), v])) : d));
  node(cx, "default", (d) => { if (!isNode(d) || !("model" in d)) return d; const { model, ...rest } = d; return { ...rest, tier: tierOf(d.tier ?? model) }; });
  for (const k of ["builder_max_model", "light_model"]) node(cfg?.usage?.modes?.eco, k, tierOf);
}
/** Old configs carry one reserve.min_pct for the higher window: copy it to both windows (in memory; a save writes the new shape). Old alias keys become tiers. */
export function migrate(cfg: Cfg): Cfg {
  if (isNode(cfg)) migrateTiers(cfg);
  const modes = cfg?.usage?.modes; if (!modes || typeof modes !== "object") return cfg;
  // The fixed careful/eco % lines and the pace projection are gone: the H cuts replace them (a saved cut stays).
  delete cfg.usage.pace;
  for (const m of ["careful", "eco"] as const) { const n = (modes[m] ??= {}); delete n.min_pct; n.below_h ??= cutNode(m); }
  const r = (modes.reserve ??= {}), old = V(r.min_pct);
  for (const w of WINDOW_KEYS) {
    if (r[w] && typeof r[w] === "object" && "value" in r[w]) { r[w] = { ...lineNode(0, w), ...r[w], value: clampLine(r[w].value), min: LINE_MIN, max: LINE_MAX }; continue; }
    r[w] = lineNode(old === undefined ? LINE_DEFAULT : clampLine(old), w);
  }
  delete r.min_pct;
  return cfg;
}
/** The temporary override file when it exists and has not expired. */
export function limitOverride(now = Date.now() / 1000): LimitOverride | null {
  const o = j(LIMIT_FILE());
  if (!o || !(Number(o.until) > now) || !Number.isFinite(Number(o.limit))) return null;
  return { limit: clampLine(o.limit), until: Number(o.until), why: typeof o.why === "string" ? o.why : "" };
}
/** The lines saved in the config, without the override. */
export function savedLines(cfg: Cfg | null): Record<WindowKey, number> {
  const r = migrate(cfg ? structuredClone(cfg) : { usage: { modes: {} } }).usage?.modes?.reserve ?? {};
  return { five_hour: clampLine(V(r.five_hour)), seven_day: clampLine(V(r.seven_day)) };
}
export function stopLines(cfg: Cfg | null = readConfig(), now = Date.now() / 1000): StopLines {
  const o = limitOverride(now);
  if (o) return { five_hour: o.limit, seven_day: o.limit, source: "override", override: o };
  return { ...savedLines(cfg), source: "config", override: null };
}
const j = (f: string) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };

/** The usage windows as they stand now, with the config's age limit (usage.stale_hours, default 3). */
export const currentUsage = (now = Date.now() / 1000, cfg: Cfg | null = readConfig()): Reading => readUsage(now, V(cfg?.usage?.stale_hours) ?? 3);

/** How long one picker run answers the same question. */
const MODE_CACHE_MS = 3000;
let last: { key: string; at: number; out: Promise<string | null> } | null = null;
/** The usage mode: asks pick-model.sh --mode-json, the one place H is worked out (the picker prints the same numbers in its audit line).
 *  It holds no loop. Callers with the same config, stop lines and usage share one run for a few seconds; a change of any of them asks again. */
export async function usageModeLater(cfg: Cfg | null = readConfig(), now = Date.now() / 1000): Promise<ModeInfo> {
  const q = modeQuestion(cfg, now);
  if (!last || last.key !== q.key || Math.abs(now * 1000 - last.at) >= MODE_CACHE_MS) {
    const run = { key: q.key, at: now * 1000, out: runLater(q.cmd, { env: q.env }).then((r) => (r.code === 0 ? r.out : null)) };
    last = run;
    void run.out.then((out) => { if (out === null && last === run) last = null; }); // a failed run is not kept
  }
  return q.answer(await last.out);
}
/** The picker command for the usage now, and what its output means. */
function modeQuestion(cfg: Cfg | null, now: number): { key: string; cmd: string[]; env: Record<string, string | undefined>; answer: (out: string | null) => ModeInfo } {
  const stop = stopLines(cfg, now);
  const { windows: ws, source } = currentUsage(now, cfg);
  const cuts = { careful: Number(V(cfg?.usage?.modes?.careful?.below_h) ?? V(shippedRouting().usage.modes.careful.below_h)), eco: Number(V(cfg?.usage?.modes?.eco?.below_h) ?? V(shippedRouting().usage.modes.eco.below_h)) };
  // A window with no reset time passes no hours left: the picker judges no pace for it.
  const arg = ws.map((w) => `${w.key}=${w.pct}${w.resetsAt ? `/${Math.max(0, (w.resetsAt - now) / 3600)}` : ""}`).join(",");
  const answer = (out: string | null): ModeInfo => {
  let r: { mode: Mode; windows: WindowPace[]; cuts: ModeInfo["cuts"]; stoppedBy: WindowKey | null; usage: number; priority: string; bands: HourBand[]; limits: Record<string, HourBand[]> } | null = null;
  try { if (out !== null) r = JSON.parse(out); } catch { /* the picker is missing or broken: the mode stays normal, never an error on the page */ }
  const paces = r?.windows ?? [];
  // Where the week turns careful/eco now: H = cut at used = stop x (1 - cut x hours_left / 168). No reset time: no pace line, so only the stop line is left.
  const wk = paces.find((w) => w.key === "seven_day"), share = wk ? (wk.hoursLeft == null ? 0 : wk.hoursLeft / 168) : 1;
  const at = (m: "careful" | "eco") => Math.round(Math.max(0, stop.seven_day * (1 - (r?.cuts ?? cuts)[m] * share)) * 10) / 10;
  let override = false;
  try { override = existsSync(OVERRIDE()) && now - (statSync(OVERRIDE()).mtimeMs / 1000) < 7200; } catch { /* none */ }
  return { mode: r?.mode ?? "normal", priority: r?.priority ?? "", bands: r?.bands ?? [], limits: r?.limits ?? {}, basePct: r?.usage ?? 0, usagePct: r?.usage ?? 0, windows: ws, paces, cuts: r?.cuts ?? cuts, source, override, stop, stoppedBy: r?.stoppedBy ?? null,
    thresholds: { careful: at("careful"), eco: at("eco"), reserve: Math.min(stop.five_hour, stop.seven_day) } };
  };
  // Not the hours left: they change every second, and the cache time covers them.
  const key = JSON.stringify([SCRIPTS(), CONFIG_PATH(), LIMIT_FILE(), cfg, stop, ws.map((w) => [w.key, w.pct, w.resetsAt])]);
  return { key, cmd: ["bash", join(SCRIPTS(), "pick-model.sh"), "--mode-json", ...(ws.length ? ["--windows", arg] : ["--usage", "0"])],
    env: { ...process.env, MODEL_ROUTING_FILE: CONFIG_PATH(), AGENTNET_USAGE_LIMIT_FILE: LIMIT_FILE() }, answer };
}

// ---------- the settings form: every tunable of model-routing.json, validated, saved safely ----------
import { runLater } from "../core/run";
import { appendFileSync, copyFileSync, mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import type { Hono } from "hono";
import { problem, type Env } from "../core/http";
import { rootOnly } from "../core/access";

/** The model aliases an agent definition may name (agent-import, the web lists). Not the router's list: that is TIERS. */
export const MODELS = Object.keys(OLD_TIER);
export { EFFORTS };
const ecoTier = (key: "light_model" | "builder_max_model", cfg: Cfg | null): Size => { const v = V(cfg?.usage?.modes?.eco?.[key]); return TIERS.includes(v) ? v : V(shippedRouting().usage.modes.eco[key]); };
const aliasOf = (t: Size) => Object.keys(OLD_TIER).find((m) => OLD_TIER[m] === t)!;
/** The eco caps as tiers: light roles and the highest tier of other roles on a provider in eco mode. */
export const ecoTiers = (cfg: Cfg | null = readConfig()) => ({ light: ecoTier("light_model", cfg), builder: ecoTier("builder_max_model", cfg) });
/** The model for light work (usage.modes.eco.light_model): background helpers that call a model use it instead of naming one.
 *  Still an alias of the default provider's CLI until those helpers take a suggestion (AGENT-1289 job 4). */
export const lightModel = (cfg: Cfg | null = readConfig()) => aliasOf(ecoTier("light_model", cfg));
/** The model that builders run on (usage.modes.eco.builder_max_model): the baseline the Scores page compares costs against. */
export const builderModel = (cfg: Cfg | null = readConfig()) => aliasOf(ecoTier("builder_max_model", cfg));
/** The owner's provider order (provider_order): kinds first to last; empty when unset. */
export const providerOrder = (cfg: Cfg | null = readConfig()): string[] => { const v = V(cfg?.provider_order); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; };
/** The owner's size cap per account plan (plan_max_size, "plan=size" words): plan (lower case) to the largest size it may run. */
export const planCaps = (cfg: Cfg | null = readConfig()): Record<string, Size> => {
  const v = V(cfg?.plan_max_size), out: Record<string, Size> = {};
  if (Array.isArray(v)) for (const w of v) { const [plan, size] = String(w).split("=").map((x) => x.trim().toLowerCase()); if (plan && TIERS.includes(size as Size)) out[plan] = size as Size; }
  return out;
};
export interface Field { path: string; group: string; label: string; hint?: string; type: "int" | "float" | "bool" | "enum" | "string[]"; value: any; min?: number; max?: number; options?: string[]; locked?: string }
const GROUPS: Record<string, string> = { complexity: "Job size", roles: "Roles", floors: "Risk floors", usage: "Usage modes", provider_order: "Providers", plan_max_size: "Providers" };
export const LOG = () => process.env.AGENTNET_ROUTING_LOG ?? process.env.MODEL_ROUTING_LOG ?? join(dir("logs"), "model-routing.jsonl");

export function fieldsOf(cfg: Cfg): Field[] {
  const out: Field[] = [];
  const walk = (o: any, path: string[]) => {
    if (!o || typeof o !== "object" || Array.isArray(o)) return;
    const top = path[0];
    if (top === "roles" && path.length === 2) {
      const r = path[1];
      out.push({ path: `roles.${r}.light`, group: GROUPS.roles, label: `${r}: light role`, hint: o.description, type: "bool", value: o.light });
      return;
    }
    if ("type" in o && "value" in o) {
      const p = path.join(".");
      out.push({ path: p, group: GROUPS[top] ?? top, label: path.slice(path[0] === "usage" ? 1 : 0).join(" › ").replace(/_/g, " "), hint: o.description, type: o.type, value: o.value, min: o.min, max: o.max, options: o.options });
      return;
    }
    for (const [k, v] of Object.entries(o)) if (!(path.length === 0 && (k === "version" || k === "description"))) walk(v, [...path, k]);
  };
  walk(cfg, []);
  return out;
}

export function checkValue(f: Field, v: unknown): string | null {
  switch (f.type) {
    case "int": if (!Number.isInteger(v)) return "whole number"; break;
    case "float": if (typeof v !== "number" || !Number.isFinite(v)) return "number"; break;
    case "bool": return typeof v === "boolean" ? null : "on or off";
    case "enum": return f.options?.includes(v as string) ? null : `one of ${f.options?.join(", ")}`;
    case "string[]": return Array.isArray(v) && v.length <= 40 && v.every((x) => typeof x === "string" && x.trim() && x.length <= 40) ? null : "a list of short words";
  }
  if (typeof v === "number") { if (f.min !== undefined && v < f.min) return `at least ${f.min}`; if (f.max !== undefined && v > f.max) return `at most ${f.max}`; }
  return null;
}

const setPath = (cfg: any, path: string, v: unknown) => {
  const parts = path.split("."), last = parts.pop()!; let o = cfg;
  for (const k of parts) { o = o?.[k]; if (!o) return false; }
  if (path.startsWith("roles.")) { if (!(last in o)) return false; o[last] = v; return true; }
  const node = o[last];
  if (node && typeof node === "object" && !Array.isArray(node) && "value" in node) { node.value = v; return true; }
  return false;
};

/** The whole config must still make sense: the eco cut under the careful cut, each stop line 50-99. */
export function checkWhole(cfg: Cfg): string | null {
  const M = cfg.usage?.modes ?? {}, c = V(M.careful?.below_h), e = V(M.eco?.below_h);
  for (const w of WINDOW_KEYS) { const r = V(M.reserve?.[w]); if (!Number.isInteger(r) || r < LINE_MIN || r > LINE_MAX) return `Stop lines must be ${LINE_MIN}-${LINE_MAX}%`; }
  if (!(e < c)) return "Pace cuts must go down: eco cut < careful cut";
  return null;
}

const backupsOf = () => { const f = CONFIG_PATH(), pre = basename(f) + ".bak-agentnet-"; return existsSync(dirname(f)) ? readdirSync(dirname(f)).filter((n) => n.startsWith(pre)).sort() : []; };

/** Apply {path: value} changes, check them all, back the file up, write atomically. Throws with a plain message. */
export function saveChanges(changes: Record<string, unknown>, by = "root"): Cfg {
  const cfg = readConfig(); if (!cfg) throw new Error("model-routing.json is missing or broken");
  const fields = new Map(fieldsOf(cfg).map((f) => [f.path, f]));
  const errs: string[] = [];
  for (const [path, v] of Object.entries(changes)) {
    const f = fields.get(path);
    if (!f) { errs.push(`${path}: not a setting`); continue; }
    const bad = checkValue(f, v);
    if (bad) { errs.push(`${f.label}: needs ${bad}`); continue; }
    if (!setPath(cfg, path, v)) errs.push(`${path}: not a setting`);
  }
  const whole = errs.length ? null : checkWhole(cfg);
  if (errs.length || whole) throw new Error(errs[0] ?? whole!);
  const before = readConfig() ?? {}, get = (o: Cfg, p: string) => { const n = p.split(".").reduce((x: any, k) => x?.[k], o); return V(n); };
  const f = CONFIG_PATH(), b = `${f}.bak-agentnet-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 17)}`;
  copyFileSync(f, b);
  for (const old of backupsOf().slice(0, -10)) try { unlinkSync(join(dirname(f), old)); } catch { /* ignore */ }
  const t = f + ".tmp-agentnet";
  writeFileSync(t, JSON.stringify(changed(shippedRouting(), cfg), null, 2));
  JSON.parse(readFileSync(t, "utf8"));
  renameSync(t, f);
  logChange(Object.fromEntries(Object.keys(changes).map((p) => [p, { from: get(before, p) ?? null, to: get(cfg, p) }])), by);
  return cfg;
}

const SETTINGS_LOG = () => process.env.AGENTNET_SETTINGS_LOG ?? join(dir("logs"), "settings-changes.jsonl");
function logChange(changes: Record<string, { from: unknown; to: unknown }>, by: string) {
  try { mkdirSync(dirname(SETTINGS_LOG()), { recursive: true }); appendFileSync(SETTINGS_LOG(), JSON.stringify({ ts: new Date().toISOString(), file: "model-routing.json", by, changes }) + "\n"); } catch { /* logging never blocks a save */ }
}

/** `routed`: the model routing chose before an explicit one; `override`: "<routed> -> <explicit>" when the explicit model replaced it. */
export interface Decision { ts: string; agent: string; job: string; mode: string; usage: number | null; model: string; tier: string | null; from: string | null; /** the provider and account the spawn ran on, when the log row has them */ provider: string | null; account: string | null; routed: string | null; override: string | null; effort: string; /** the job's estimated hours and its percentile among public tasks; null when the reader failed (and on a pick from before the hours decided) */ hours: number | null; pct: number | null; priority: string | null;
  /** the steps the reader estimated: minutes add up to the hours */ pieces: { n: number; text: string; minutes: number; time_band?: string; pct?: number; like?: string[] }[]; like: string[]; time_band: string | null; reason: string; status: string; warnings: string[] }
/** Record the launched result without rewriting concurrent picker rows. */
export function recordFinal(pickId: string, final: { provider: string; model: string; account: string; from: string; tier: string | null; effort: string | null }) {
  try { mkdirSync(dirname(LOG()), { recursive: true }); appendFileSync(LOG() + ".final", JSON.stringify({ pick_id: pickId, final }) + "\n"); } catch { /* a missing log never blocks a launch */ }
}
const OVERRIDE_RE = /^explicit model overrode routing: (.+)$/;
export function decisions(limit = 30): Decision[] {
  try {
    const rows = readFileSync(LOG(), "utf8").split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
    let updates: any[] = [];
    try { updates = readFileSync(LOG() + ".final", "utf8").split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }); } catch { /* older logs have no final records */ }
    const finals = new Map(updates.filter((x) => x.pick_id && x.final).map((x) => [x.pick_id, x.final]));
    return rows.slice(-limit).reverse().map((j) => {
      const final = finals.get(j.id) as any;
      return { ts: j.ts, agent: j.agent ?? "", job: j.job ?? "", mode: j.mode ?? "", usage: j.usage ?? null, model: final?.model ?? "", provider: final?.provider ?? null, account: final?.account ?? null, tier: final?.tier ?? j.tier ?? null, from: final?.from ?? null, routed: j.routed ?? null, override: (j.warnings ?? []).map((w: string) => OVERRIDE_RE.exec(w)?.[1]).find(Boolean) ?? null, effort: final?.effort ?? j.effort ?? "", hours: j.hours ?? null, pct: j.pct ?? null, priority: j.inputs?.priority ?? null, pieces: Array.isArray(j.pieces) ? j.pieces : [], like: Array.isArray(j.like) ? j.like : [], time_band: j.time_band ?? null, reason: j.reason ?? "", status: j.status ?? "", warnings: j.warnings ?? [] };
    });
  } catch { return []; }
}

const payload = async () => { const cfg = readConfig(); return { models: MODELS, tiers: TIERS, tierModels: tierModels(providerSnapshot()), efforts: EFFORTS, fields: cfg ? fieldsOf(cfg) : [], mode: await usageModeLater(cfg), decisions: decisions(), backups: backupsOf(), error: cfg ? null : "model-routing.json is missing or broken" }; };
export function routingRoutes(api: Hono<Env>) {
  api.get("/agent-routing", async (c) => c.json(await payload()));
  api.put("/agent-routing", rootOnly, async (c) => {
    const body = await c.req.json().catch(() => ({})) as { changes?: Record<string, unknown> };
    if (!body.changes || typeof body.changes !== "object") return problem(c, 400, "Bad Request", "changes needed");
    try { saveChanges(body.changes, String(c.get("auth") ?? "root")); return c.json(await payload()); } catch (e) { return problem(c, 400, "Bad Request", String((e as Error).message)); }
  });
  // The owner's stop line per usage window. Root and the owner's panel only, reads included.
  api.get("/usage/stop-lines", rootOnly, async (c) => c.json(await stopPayload()));
  api.put("/usage/stop-lines", rootOnly, async (c) => {
    const b = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    const keys = b && typeof b === "object" ? Object.keys(b) : [];
    if (!keys.length || keys.some((k) => !WINDOW_KEYS.includes(k as WindowKey))) return problem(c, 400, "Bad Request", "send five_hour and/or seven_day");
    for (const k of keys) { const v = b![k]; if (!Number.isInteger(v) || (v as number) < LINE_MIN || (v as number) > LINE_MAX) return problem(c, 400, "Bad Request", `${k}: a whole number ${LINE_MIN}-${LINE_MAX}`); }
    try { saveChanges(Object.fromEntries(keys.map((k) => [`usage.modes.reserve.${k}`, b![k]])), String(c.get("auth") ?? "root")); return c.json(await stopPayload()); }
    catch (e) { return problem(c, 400, "Bad Request", String((e as Error).message)); }
  });
}

/** What the stop-line controls show: the saved lines, the live ones (an override wins), the windows and the bounds.
 *  A window without a current reading is left out of `windows`; `accountError` says why and `readAt` how old the last one is. */
export async function stopPayload(now = Date.now() / 1000) {
  const cfg = readConfig(), m = await usageModeLater(cfg, now), acct = currentUsage(now, cfg), plan = planWindows(acct);
  const missing = plan.filter((k) => !acct.windows.some((w) => w.key === k)).map((k) => (k === "five_hour" ? "5-hour" : "weekly"));
  const accountError = acct.reason ?? (missing.length ? `The last reading has no ${missing.join(" or ")} window: Claude Code did not send it, or it has reset.` : null);
  return { saved: savedLines(cfg), lines: m.stop, windows: m.windows, stoppedBy: m.stoppedBy, source: m.source, plan: acct.plan, planWindows: plan, accountError, readAt: acct.readAt,
    min: LINE_MIN, max: LINE_MAX, error: cfg ? null : "model-routing.json is missing or broken" };
}
