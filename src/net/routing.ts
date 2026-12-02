// Agent model routing: reads model-routing.json and works out the current usage mode the way the model picker script does,
// so the Routing page can show it. The mode is a read of the live Claude usage windows; nothing here spawns agents.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { dir } from "../core/config";
import { planWindows, readUsage, type Reading, type UsageWindow } from "./claudeUsage";

export type Mode = "normal" | "careful" | "eco" | "reserve";
export type WindowUse = UsageWindow;
export type WindowKey = "five_hour" | "seven_day";
export const WINDOW_KEYS: WindowKey[] = ["five_hour", "seven_day"];
export interface LimitOverride { limit: number; until: number; why: string }
/** The stop line per window: heavy work stops when that window's used % reaches its own line. */
export interface StopLines { five_hour: number; seven_day: number; source: "config" | "override"; override: LimitOverride | null }
export interface ModeInfo { mode: Mode; basePct: number; usagePct: number; windows: WindowUse[]; pace: string | null; source: string; override: boolean; stop: StopLines; stoppedBy: WindowKey | null; thresholds: { careful: number; eco: number; reserve: number } }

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
export function readConfig(): Cfg | null { try { return migrate(JSON.parse(readFileSync(CONFIG_PATH(), "utf8"))); } catch { return null; } }
const clampLine = (x: unknown) => { const n = Math.round(Number(x)); return Number.isFinite(n) ? Math.min(LINE_MAX, Math.max(LINE_MIN, n)) : LINE_DEFAULT; };
const lineNode = (value: number, w: WindowKey) => ({ value, type: "int", min: LINE_MIN, max: LINE_MAX,
  description: `Usage % of the ${w === "five_hour" ? "5-hour" : "weekly"} window where heavy work stops` });
/** Old configs carry one reserve.min_pct for the higher window: copy it to both windows (in memory; a save writes the new shape). */
export function migrate(cfg: Cfg): Cfg {
  // Role model floors (the owner's rule: design and creative work on Fable) live in the shipped default. Filled once where missing; a saved value, "" included, stays.
  const roles = cfg?.roles;
  if (roles && typeof roles === "object") {
    for (const [name, def] of Object.entries(shippedRouting().roles as Record<string, Cfg>)) {
      if (!def.min_model) continue;
      if (roles[name] === undefined) roles[name] = structuredClone(def);
      else if (roles[name] && typeof roles[name] === "object" && !("min_model" in roles[name])) roles[name].min_model = def.min_model;
    }
  }
  const modes = cfg?.usage?.modes; if (!modes || typeof modes !== "object") return cfg;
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

export function usageMode(cfg: Cfg | null = readConfig(), now = Date.now() / 1000): ModeInfo {
  const U = cfg?.usage ?? {}, M = U.modes ?? {};
  const stop = stopLines(cfg, now);
  const th = { careful: V(M.careful?.min_pct) ?? 60, eco: V(M.eco?.min_pct) ?? 80, reserve: Math.min(stop.five_hour, stop.seven_day) };
  const { windows: ws, source } = currentUsage(now, cfg);
  const pick = V(U.window) ?? "max";
  const sel = pick === "max" ? ws : ws.filter((w) => w.key === pick);
  const usage = Math.max(0, ...sel.map((w) => w.pct));
  const order: Mode[] = ["normal", "careful", "eco", "reserve"];
  // Each window stops at its own line, whichever window drives the softer modes.
  const stoppedBy = (ws.find((w) => w.pct >= stop[w.key as WindowKey])?.key as WindowKey | undefined) ?? null;
  let mode: Mode = stoppedBy ? "reserve" : usage >= th.eco ? "eco" : usage >= th.careful ? "careful" : "normal";
  const base = usage; let pace: string | null = null;
  const pc = U.pace ?? {};
  if ((V(pc.enabled) ?? true) && mode !== "reserve") {
    for (const w of ws) {
      if (!w.resetsAt) continue;
      const elapsed = 1 - (Number(w.resetsAt) - now) / (w.hours * 3600);
      if (elapsed >= (V(pc.min_elapsed) ?? 0.25) && w.pct / elapsed >= (V(pc.projected_pct) ?? 110)) {
        const nm = order[Math.min(order.indexOf(mode) + 1, 2)];
        if (nm !== mode) { pace = `${w.key === "seven_day" ? "week" : "5 h"} ${Math.round(w.pct)}% used after ${Math.round(elapsed * 100)}% of the window: on pace for ${Math.round(w.pct / elapsed)}%`; mode = nm; }
        break;
      }
    }
  }
  let override = false;
  try { override = existsSync(OVERRIDE()) && now - (statSync(OVERRIDE()).mtimeMs / 1000) < 7200; } catch { /* none */ }
  return { mode, basePct: base, usagePct: usage, windows: ws, pace, source, override, stop, stoppedBy, thresholds: th };
}

// ---------- the settings form: every tunable of model-routing.json, validated, saved safely ----------
import { appendFileSync, copyFileSync, mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import type { Hono } from "hono";
import { problem, type Env } from "../core/http";
import { rootOnly } from "../core/access";

export const MODELS = ["haiku", "sonnet", "opus", "fable"], EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const ecoModel = (key: "light_model" | "builder_max_model", cfg: Cfg | null) => { const v = V(cfg?.usage?.modes?.eco?.[key]); return MODELS.includes(v) ? v as string : V(shippedRouting().usage.modes.eco[key]) as string; };
/** The model for light work (usage.modes.eco.light_model): background helpers that call a model use it instead of naming one. */
export const lightModel = (cfg: Cfg | null = readConfig()) => ecoModel("light_model", cfg);
/** The model that builders run on (usage.modes.eco.builder_max_model): the baseline the Scores page compares costs against. */
export const builderModel = (cfg: Cfg | null = readConfig()) => ecoModel("builder_max_model", cfg);
export interface Field { path: string; group: string; label: string; hint?: string; type: "int" | "float" | "bool" | "enum" | "string[]" | "bands"; value: any; min?: number; max?: number; options?: string[]; locked?: string }
const GROUPS: Record<string, string> = { points: "Scoring", expect: "Expectation points", expect_keywords: "Expectation words", roles: "Roles", bands: "Score bands", floors: "Risk floors", usage: "Usage modes" };
const LOG = () => process.env.AGENTNET_ROUTING_LOG ?? process.env.MODEL_ROUTING_LOG ?? join(dir("logs"), "model-routing.jsonl");

export function fieldsOf(cfg: Cfg): Field[] {
  const out: Field[] = [];
  const walk = (o: any, path: string[]) => {
    if (!o || typeof o !== "object" || Array.isArray(o)) return;
    const top = path[0];
    if (top === "roles" && path.length === 2) {
      const r = path[1];
      out.push({ path: `roles.${r}.points`, group: GROUPS.roles, label: `${r}: points`, hint: o.description, type: "int", value: o.points, min: -5, max: 5 });
      out.push({ path: `roles.${r}.writes`, group: GROUPS.roles, label: `${r}: writes code`, type: "bool", value: o.writes });
      out.push({ path: `roles.${r}.light`, group: GROUPS.roles, label: `${r}: light role`, type: "bool", value: o.light });
      out.push({ path: `roles.${r}.min_model`, group: GROUPS.roles, label: `${r}: at least model`, hint: "Always at least this model unless the owner names one; empty = the score decides", type: "enum", value: o.min_model ?? "", options: ["", ...MODELS] });
      return;
    }
    if ("type" in o && "value" in o) {
      const p = path.join(".");
      out.push({ path: p, group: GROUPS[top] ?? top, label: path.slice(path[0] === "usage" ? 1 : 0).join(" › ").replace(/_/g, " "), hint: o.description, type: o.type === "band[]" ? "bands" : o.type, value: o.value, min: o.min, max: o.max, options: o.options });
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
    case "bands": {
      if (!Array.isArray(v) || !v.length || v.length > 8) return "1 to 8 bands";
      for (let i = 0; i < v.length; i++) {
        const b = v[i] as { max_score: unknown; model: unknown; effort: unknown }, last = i === v.length - 1;
        if (!MODELS.includes(b.model as string) || !EFFORTS.includes(b.effort as string)) return "a known model and effort per band";
        if (last ? b.max_score !== null : typeof b.max_score !== "number" || !Number.isFinite(b.max_score)) return last ? "the last band has no limit" : "a score limit per band";
        if (i && !last && (b.max_score as number) <= ((v[i - 1] as { max_score: number }).max_score)) return "limits that go up";
      }
      return null;
    }
  }
  if (typeof v === "number") { if (f.min !== undefined && v < f.min) return `at least ${f.min}`; if (f.max !== undefined && v > f.max) return `at most ${f.max}`; }
  return null;
}

const setPath = (cfg: any, path: string, v: unknown) => {
  const parts = path.split("."), last = parts.pop()!; let o = cfg;
  for (const k of parts) { o = o?.[k]; if (!o) return false; }
  if (path.startsWith("roles.")) { if (!(last in o) && last !== "min_model") return false; o[last] = v; return true; }
  const node = o[last];
  if (node && typeof node === "object" && !Array.isArray(node) && "value" in node) { node.value = v; return true; }
  return false;
};

/** The whole config must still make sense: careful before eco, each stop line 50-99. */
export function checkWhole(cfg: Cfg): string | null {
  const M = cfg.usage?.modes ?? {}, c = V(M.careful?.min_pct), e = V(M.eco?.min_pct);
  for (const w of WINDOW_KEYS) { const r = V(M.reserve?.[w]); if (!Number.isInteger(r) || r < LINE_MIN || r > LINE_MAX) return `Stop lines must be ${LINE_MIN}-${LINE_MAX}%`; }
  if (!(c < e)) return "Usage modes must go up: careful < eco";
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
  writeFileSync(t, JSON.stringify(cfg, null, 2));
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
export interface Decision { ts: string; agent: string; job: string; mode: string; usage: number | null; model: string; routed: string | null; override: string | null; effort: string; score: number | null; reason: string; status: string; warnings: string[] }
const OVERRIDE_RE = /^explicit model overrode routing: (.+)$/;
export function decisions(limit = 30): Decision[] {
  try {
    return readFileSync(LOG(), "utf8").split("\n").filter(Boolean).slice(-limit).reverse().map((l) => { try { const j = JSON.parse(l); return { ts: j.ts, agent: j.agent ?? "", job: j.job ?? "", mode: j.mode ?? "", usage: j.usage ?? null, model: j.model ?? "", routed: j.routed ?? null, override: (j.warnings ?? []).map((w: string) => OVERRIDE_RE.exec(w)?.[1]).find(Boolean) ?? null, effort: j.effort ?? "", score: j.score ?? null, reason: j.reason ?? "", status: j.status ?? "", warnings: j.warnings ?? [] }; } catch { return null; } }).filter((x): x is Decision => !!x);
  } catch { return []; }
}

const payload = () => { const cfg = readConfig(); return { models: MODELS, efforts: EFFORTS, fields: cfg ? fieldsOf(cfg) : [], mode: usageMode(cfg), decisions: decisions(), backups: backupsOf(), error: cfg ? null : "model-routing.json is missing or broken" }; };
export function routingRoutes(api: Hono<Env>) {
  api.get("/agent-routing", (c) => c.json(payload()));
  api.put("/agent-routing", rootOnly, async (c) => {
    const body = await c.req.json().catch(() => ({})) as { changes?: Record<string, unknown> };
    if (!body.changes || typeof body.changes !== "object") return problem(c, 400, "Bad Request", "changes needed");
    try { saveChanges(body.changes, String(c.get("auth") ?? "root")); return c.json(payload()); } catch (e) { return problem(c, 400, "Bad Request", String((e as Error).message)); }
  });
  // The owner's stop line per usage window. Root and the owner's panel only, reads included.
  api.get("/usage/stop-lines", rootOnly, (c) => c.json(stopPayload()));
  api.put("/usage/stop-lines", rootOnly, async (c) => {
    const b = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    const keys = b && typeof b === "object" ? Object.keys(b) : [];
    if (!keys.length || keys.some((k) => !WINDOW_KEYS.includes(k as WindowKey))) return problem(c, 400, "Bad Request", "send five_hour and/or seven_day");
    for (const k of keys) { const v = b![k]; if (!Number.isInteger(v) || (v as number) < LINE_MIN || (v as number) > LINE_MAX) return problem(c, 400, "Bad Request", `${k}: a whole number ${LINE_MIN}-${LINE_MAX}`); }
    try { saveChanges(Object.fromEntries(keys.map((k) => [`usage.modes.reserve.${k}`, b![k]])), String(c.get("auth") ?? "root")); return c.json(stopPayload()); }
    catch (e) { return problem(c, 400, "Bad Request", String((e as Error).message)); }
  });
}

/** What the stop-line controls show: the saved lines, the live ones (an override wins), the windows and the bounds.
 *  A window without a current reading is left out of `windows`; `accountError` says why and `readAt` how old the last one is. */
export function stopPayload(now = Date.now() / 1000) {
  const cfg = readConfig(), m = usageMode(cfg, now), acct = currentUsage(now, cfg), plan = planWindows(acct);
  const missing = plan.filter((k) => !acct.windows.some((w) => w.key === k)).map((k) => (k === "five_hour" ? "5-hour" : "weekly"));
  const accountError = acct.reason ?? (missing.length ? `The last reading has no ${missing.join(" or ")} window: Claude Code did not send it, or it has reset.` : null);
  return { saved: savedLines(cfg), lines: m.stop, windows: m.windows, stoppedBy: m.stoppedBy, source: m.source, plan: acct.plan, planWindows: plan, accountError, readAt: acct.readAt,
    min: LINE_MIN, max: LINE_MAX, error: cfg ? null : "model-routing.json is missing or broken" };
}
