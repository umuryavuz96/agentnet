// Claude Code hooks (the "hooks" of agentnet's base settings, $AGENTNET_HOME/claude/base/settings.json): list them with a plain description, switch one on or off, and
// show how the ones that keep a log have been doing. Claude Code has no per-hook "disabled" flag, so a hook that is
// switched off is taken out of settings.json and parked in the data folder (hooks-disabled.json); switching it on puts it back.
// Every write: back up settings.json first, change only the "hooks" key, validate the result, write atomically, and
// restore the backup if anything looks wrong. "Roll back" puts the newest backup back.
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, statSync, unlinkSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createHash } from "node:crypto";
import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { homedir } from "node:os";
import { ROOT, dir } from "../core/config";
import { allowOwnerPath, assertInHome } from "../core/paths";
import { problem, type Env } from "../core/http";
import { rootOnly } from "../core/access";
import { seenOf } from "../runtime/hookRuns";
import { EVENTS, HookInputError, MATCHER_EVENTS, templates, validateHook, type HookSpec, type HookTemplate } from "./hook-templates";
import { topicKind, type TopicStart } from "./topics";

export interface RawHook { type?: string; command?: string; timeout?: number; [k: string]: unknown }
interface Group { matcher?: string; hooks: RawHook[]; [k: string]: unknown }
type Settings = { hooks?: Record<string, Group[]>; [k: string]: unknown };
interface Parked { id: string; event: string; matcher: string | null; groupIndex: number; hookIndex: number; hook: RawHook; at: number }

export interface HookRun { at: number; ms: number | null; ok: boolean; text: string }
export interface HookInfo {
  id: string; event: string; matcher: string | null; command: string; script: string; timeout: number | null; enabled: boolean;
  /** where the hook lives: agentnet's base settings, the user's settings file, or an enabled plugin (read only) */
  source: "agentnet" | "user" | "plugin"; plugin: string | null; readOnly: boolean;
  name: string; about: string; log: string | null; runs: number; failures: number; avgMs: number | null; p95Ms: number | null; lastAt: number | null; recent: HookRun[];
}

/** The file the Hooks page edits: agentnet's own base settings in its home. CLAUDE_SETTINGS_FILE (owner-chosen) overrides it. */
/** The director folder's project settings: where agentnet's default hooks live. Nothing of agentnet's goes into the user's ~/.claude. */
export const directorSettings = () => join(ROOT, "director", ".claude", "settings.json");
/** The settings file agentnet's hooks page edits. An older install whose base the import filled keeps its base file; every other machine uses the director folder. */
export const SETTINGS = () => allowOwnerPath("CLAUDE_SETTINGS_FILE") ?? (existsSync(join(ROOT, "claude", "base", ".complete")) ? join(ROOT, "claude", "base", "settings.json") : directorSettings());
/** The user's own Claude Code settings. Its hooks are listed and can be switched off and on (backup first, same safe write). */
const userHome = () => process.env.HOME || homedir();
const USER_SETTINGS = () => join(userHome(), ".claude", "settings.json");
/** Which settings file a hook lives in: agentnet's own base settings, or the user's ~/.claude/settings.json. */
export type Scope = "agentnet" | "user";
/** A user-scope hook id carries a "u" prefix so the same command in both files never collides. */
const scopeOfId = (id: string): Scope => (id.startsWith("u") ? "user" : "agentnet");
const userScopeOn = () => USER_SETTINGS() !== SETTINGS();
const fileOf = (s: Scope) => (s === "user" ? USER_SETTINGS() : SETTINGS());
const PARKED_DIR = () => allowOwnerPath("AGENTNET_HOOKS_DATA") ?? allowOwnerPath("HOOKS_DATA_DIR") ?? dir("data");
const PARKED = (s: Scope = "agentnet") => join(PARKED_DIR(), s === "user" ? "hooks-disabled-user.json" : "hooks-disabled.json");
/** The owner asked the Hooks page to edit the user settings file: that one file and its backups/temp siblings are allowed outside agentnet's folder. */
function guard(p: string, what: string, s: Scope) {
  if (s === "user" && dirname(p) === dirname(USER_SETTINGS()) && basename(p).startsWith("settings.json")) return;
  assertInHome(p, what);
}
const LOGS = () => process.env.AGENTNET_HOOK_LOGS ?? process.env.HOOK_LOG_DIR ?? dir("logs");
const KEEP_BACKUPS = 12;

/** One catalogue entry: plain words for a hook, found by a regex over its command; `log` + `script` say which JSONL log it keeps. */
export interface CatalogEntry { match: RegExp; name: string; about: string; log?: string; script?: string }
const CATALOG_FILE = () => process.env.AGENTNET_HOOK_CATALOG ?? join(dir("config"), "hook-catalog.json");
let catCache: { file: string; mtime: number; list: CatalogEntry[] } | null = null;
/** The catalogue from `$AGENTNET_HOME/config/hook-catalog.json`: a JSON array of { match, name, about, log?, script? } where `match` is a
 *  regex source. A missing or broken file gives an empty catalogue, and every hook then gets a generic line built from its event. */
export function catalog(): CatalogEntry[] {
  const file = CATALOG_FILE();
  let mtime = 0; try { mtime = statSync(file).mtimeMs; } catch { catCache = null; return []; }
  if (catCache && catCache.file === file && catCache.mtime === mtime) return catCache.list;
  let list: CatalogEntry[] = [];
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (Array.isArray(raw)) for (const e of raw as Record<string, unknown>[]) {
      if (typeof e?.match !== "string" || typeof e.name !== "string" || typeof e.about !== "string") continue;
      try { list.push({ match: new RegExp(e.match), name: e.name, about: e.about, log: typeof e.log === "string" ? e.log : undefined, script: typeof e.script === "string" ? e.script : undefined }); } catch { /* bad regex: skip the entry */ }
    }
  } catch { list = []; }
  catCache = { file, mtime, list };
  return list;
}
const EVENT_ABOUT: Record<string, string> = {
  SessionStart: "Runs when a session starts or resumes.", SessionEnd: "Runs when a session ends.", Stop: "Runs when Claude finishes a turn.",
  StopFailure: "Runs when a turn ends in an error.", SubagentStop: "Runs when a sub-agent finishes.", PreCompact: "Runs before the context is compacted.", UserPromptSubmit: "Runs on every prompt you send, before Claude sees it.",
  PreToolUse: "Runs before a tool call and may block it.", PostToolUse: "Runs after a tool call.", Notification: "Runs when Claude raises a notification.", PermissionRequest: "Runs when Claude asks for permission.",
};

export const hookId = (event: string, matcher: string | null, command: string) => createHash("sha1").update(`${event}\0${matcher ?? ""}\0${command}`).digest("hex").slice(0, 10);
/** Split a shell-ish command on spaces, honouring single and double quotes (quotes are dropped). */
const tokens = (cmd: string): string[] => [...cmd.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");
const ENV_WORD = /^[A-Za-z_][A-Za-z0-9_]*=/;
const INTERP = /^(node|bun|python3?|bash|sh)$|\/(python3?|node|bun|bash|sh)$/;
/** The script a hook command runs: the first token after the interpreter that looks like a path or a script file. Args after it never win. */
export const scriptOf = (cmd: string): string => {
  // leading `VAR=value` words are the environment of the command, not its script (AGENTNET_BIN="/x/bin/agentnet" python3 triage.py)
  const all = tokens(cmd.trim()); let i = 0;
  while (i < all.length - 1 && ENV_WORD.test(all[i]!)) {
    const q = /=(["'])(?!.*\1$)/.exec(all[i]!)?.[1]; // an open quote: the value has spaces, so it runs to the word that closes it
    i++;
    if (q) while (i < all.length - 1 && !all[i - 1]!.endsWith(q)) i++;
  }
  const w = all.slice(i).filter((x) => x && !INTERP.test(x));
  return w.find((x) => !x.startsWith("-") && (x.includes("/") || /\.(js|ts|py|sh|mjs|cjs)$/.test(x))) ?? w[w.length - 1] ?? cmd;
};

function readSettings(s: Scope = "agentnet"): { raw: string; json: Settings } {
  const f = fileOf(s);
  // The base settings start as "{}" (0600 in a 0700 folder) so the backup and install path work. The user's file is never created.
  if (!existsSync(f) && s === "agentnet") { assertInHome(f, "hook settings"); mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); writeFileSync(f, "{}\n", { mode: 0o600 }); }
  const raw = readFileSync(f, "utf8");
  return { raw, json: JSON.parse(raw) as Settings };
}
function readParked(s: Scope = "agentnet"): Parked[] { try { return JSON.parse(readFileSync(PARKED(s), "utf8")) as Parked[]; } catch { return []; } }
function writeParked(p: Parked[], s: Scope = "agentnet") { assertInHome(PARKED(s), "parked hooks"); mkdirSync(dirname(PARKED(s)), { recursive: true }); const t = PARKED(s) + ".tmp"; writeFileSync(t, JSON.stringify(p, null, 2)); renameSync(t, PARKED(s)); }

// ---------- logs ----------
interface LogLine { ts?: string; ms?: number; latency_ms?: number; err?: unknown; error?: unknown; dry?: boolean; test?: boolean; skip?: boolean; reason?: string; p?: string; ack?: string; route?: string; kind?: string; agent?: string }
export { readLog as readHookLog };
/** Stats for a hook with no log file of its own, from the runs the chat feed saw in Claude Code's transcripts (hookRuns.ts). A generic name is never pooled. */
const seenStats = (name: string): { runs: number; failures: number; avgMs: number | null; p95Ms: number | null; lastAt: number | null; recent: HookRun[] } | null => {
  if (name === "Custom hook") return null;
  const t = seenOf(name);
  return t ? { ...t, recent: [] } : null;
};
const logCache = new Map<string, { mtimeMs: number; size: number; lines: LogLine[] }>();
/** The last 400 lines of a hook log, parsed again only when the file changes. Callers must not change the array. */
function readLog(file: string): LogLine[] {
  const path = join(LOGS(), file);
  try {
    const { mtimeMs, size } = statSync(path), hit = logCache.get(path);
    if (hit?.mtimeMs === mtimeMs && hit.size === size) return hit.lines;
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean).slice(-400).map((l) => { try { return JSON.parse(l) as LogLine; } catch { return {}; } });
    logCache.set(path, { mtimeMs, size, lines });
    return lines;
  } catch { logCache.delete(path); return []; }
}
/** Logs hold "backend-1" (triage, auto-ack, usage-guard, pretrust) or "agentnet/backend-1" (task-guard); null when no agent. */
const agentOf = (a?: unknown) => (typeof a === "string" && a ? a.replace(/^agentnet\//, "") : null);
const when = (ts?: string) => { const t = ts ? Date.parse(ts) : NaN; return Number.isFinite(t) ? t : 0; };
export function logStats(file: string) {
  const lines = readLog(file).filter((l) => l.ts);
  const ms = lines.map((l) => l.ms ?? l.latency_ms).filter((x): x is number => typeof x === "number").sort((a, b) => a - b);
  const runs: HookRun[] = lines.slice(-6).reverse().map((l) => ({ at: when(l.ts), ms: l.ms ?? l.latency_ms ?? null, ok: !(l.err || l.error), text: String(l.ack ?? (l.route ? `${l.kind ?? ""} → ${l.route}` : l.p) ?? "").slice(0, 90) }));
  return {
    runs: lines.length, failures: lines.filter((l) => l.err || l.error).length,
    avgMs: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : null, p95Ms: ms.length ? ms[Math.min(ms.length - 1, Math.floor(ms.length * 0.95))] : null,
    lastAt: lines.length ? when(lines[lines.length - 1].ts) : null, recent: runs,
  };
}

// ---------- live: a hook that keeps a log "fires" whenever a line is appended to it (fs.watch, no timer) ----------
export interface HookFire { script: string; name: string; /** agentnet agent that fired it; null = a non-agentnet session (the main bot, you) */ agent: string | null; at: number; ms: number | null; ok: boolean; skipped?: boolean; reason?: string }
/** Hooks agentnet ships write these logs ($AGENTNET_HOME/logs). A fresh install has no hook-catalog.json, so without this
 *  table the panel's HOOKS section would stay "none yet" and the Hooks page would show no run stats for them. A catalogue entry for the same log wins. */
const SHIPPED_LOGS: Record<string, string> = { "agentnet-triage": "triage.jsonl", "agentnet-usage-guard": "usage-guard.jsonl", "agentnet-task-guard": "task-guard.jsonl" };
const shippedLog = (templateId?: string) => (templateId ? SHIPPED_LOGS[templateId] : undefined);
const logHooks = () => {
  const cat = catalog().filter((k) => k.log && k.script).map((k) => ({ file: k.log!, script: k.script!, name: k.name }));
  const have = new Set(catalog().filter((k) => k.log).map((k) => k.log));
  const own = templates().filter((t) => shippedLog(t.id) && !have.has(shippedLog(t.id))).map((t) => ({ file: shippedLog(t.id)!, script: t.id, name: t.name }));
  return [...cat, ...own];
};
const subs = new Set<(f: HookFire) => void>();
const offsets = new Map<string, number>();
let logWatch: FSWatcher | null = null;
function toFire(h: { script: string; name: string }, j: LogLine): HookFire {
  return { script: h.script, name: h.name, agent: agentOf(j.agent), at: when(j.ts) || Date.now(), ms: j.ms ?? j.latency_ms ?? null, ok: !(j.err || j.error),
    ...(j.skip ? { skipped: true, reason: String(j.reason ?? "").slice(0, 120) } : {}) };
}
/** Recent fires from every hook log, newest first. `agent` filters to one agentnet agent. Reads only the log tails, no watcher. */
export function recentFires(agent?: string, limit = 50): HookFire[] {
  const out: HookFire[] = [];
  for (const h of logHooks()) for (const j of readLog(h.file)) {
    if (!j.ts || j.dry || j.test) continue;
    if (agent && agentOf(j.agent) !== agent) continue;
    out.push(toFire(h, j));
  }
  return out.sort((a, b) => b.at - a.at).slice(0, Math.max(1, Math.min(200, limit)));
}
function readNew(h: { file: string; script: string; name: string }) {
  const path = join(LOGS(), h.file);
  let size = 0; try { size = statSync(path).size; } catch { return; }
  let off = offsets.get(path) ?? size;
  if (size < off) off = 0; // rotated
  if (size === off) { offsets.set(path, off); return; }
  const buf = Buffer.alloc(size - off), fd = openSync(path, "r");
  try { readSync(fd, buf, 0, buf.length, off); } finally { closeSync(fd); }
  const text = buf.toString("utf8"), end = text.lastIndexOf("\n") + 1; // only whole lines; the rest waits for its newline
  offsets.set(path, off + Buffer.byteLength(text.slice(0, end)));
  for (const l of text.slice(0, end).split("\n").filter(Boolean)) {
    let j: LogLine; try { j = JSON.parse(l) as LogLine; } catch { continue; }
    if (j.dry || j.test) continue; // dry-run / test lines (AUTO_ACK_DRY=1 …) are not real firings
    for (const s of subs) s(toFire(h, j)); // skipped = the hook ran and chose to do nothing: muted, no pulse
  }
}
function startLogWatch() {
  if (logWatch) return;
  for (const h of logHooks()) { try { offsets.set(join(LOGS(), h.file), statSync(join(LOGS(), h.file)).size); } catch { offsets.set(join(LOGS(), h.file), 0); } }
  try { logWatch = watch(LOGS(), { persistent: false }, (_e, name) => { for (const h of logHooks()) if (!name || name === h.file) readNew(h); }); logWatch.on("error", () => { logWatch = null; }); } catch { logWatch = null; }
}
/** Subscribe to hook firings; returns the unsubscribe function. The watcher runs only while someone listens. */
export function onHookFire(cb: (f: HookFire) => void): () => void {
  subs.add(cb); startLogWatch();
  return () => { subs.delete(cb); if (!subs.size) { logWatch?.close(); logWatch = null; offsets.clear(); } };
}

// ---------- list ----------
/** The shipped template a command belongs to. An own template also matches by its script's file name, so a hook added by an older
 *  install (another folder, another app version) still gets its name and log. */
const templateOf = (command: string) => {
  const all = templates(), tail = (c: string) => scriptOf(c).split("/").slice(-2).join("/"); // "hooks/triage.py"
  return all.find((t) => t.command === command) ?? all.find((t) => t.own && tail(t.command) === tail(command));
};
/** The one name every surface shows for a hook: its catalogue entry, else its shipped template, else a plugin's own name, else its script's file name. A one-line shell command is a custom hook. */
export function hookName(command: string, plugin: string | null = null): string {
  const hit = catalog().find((x) => x.match.test(command))?.name ?? templateOf(command)?.name;
  if (hit) return hit;
  if (/[;|&$<>(\n]/.test(command)) return plugin ?? "Custom hook";
  const file = basename(scriptOf(command)).replace(/["']/g, "");
  return !file || file.length > 48 ? plugin ?? "Custom hook" : file;
}
export function listHooks(): HookInfo[] {
  const out: HookInfo[] = [];
  const mk = (event: string, matcher: string | null, h: RawHook, enabled: boolean, source: HookInfo["source"] = "agentnet", plugin: string | null = null): HookInfo => {
    const command = String(h.command ?? ""), k = catalog().find((x) => x.match.test(command));
    // an inline shell command (a template or a custom one) has no script file: its template names it
    const tpl = k ? undefined : templateOf(command), inline = /[;|&$<>(\n]/.test(command);
    const script = tpl ? tpl.id : inline ? "custom-" + hookId(event, matcher, command) : basename(scriptOf(command));
    const log = k?.log ?? shippedLog(tpl?.id), nm = hookName(command, plugin), st = log ? logStats(log) : seenStats(nm);
    const hid = hookId(event, source === "plugin" ? plugin + "\0" + (matcher ?? "") : matcher, command), id = source === "user" ? "u" + hid : source === "plugin" ? "p" + hid : hid;
    return {
      id, source, plugin, readOnly: source === "plugin", event, matcher, command, script, timeout: typeof h.timeout === "number" ? h.timeout : null, enabled,
      name: nm, about: k?.about ?? tpl?.about ?? (plugin ? `From the ${plugin} plugin. ` : "") + (EVENT_ABOUT[event] ?? "A custom hook."), log: log ?? null,
      runs: st?.runs ?? 0, failures: st?.failures ?? 0, avgMs: st?.avgMs ?? null, p95Ms: st?.p95Ms ?? null, lastAt: st?.lastAt ?? null, recent: st?.recent ?? [],
    };
  };
  const add = (s: Scope, source: "agentnet" | "user") => {
    const { json } = readSettings(s);
    for (const [event, groups] of Object.entries(json.hooks ?? {})) for (const g of Array.isArray(groups) ? groups : []) for (const h of g.hooks ?? []) out.push(mk(event, g.matcher ?? null, h, true, source));
    for (const p of readParked(s)) out.push(mk(p.event, p.matcher, p.hook, false, source));
  };
  add("agentnet", "agentnet");
  if (userScopeOn()) { try { add("user", "user"); } catch { /* user file missing or unreadable: nothing to list */ } }
  for (const ph of pluginHooks()) out.push(mk(ph.event, ph.matcher, ph.hook, true, "plugin", ph.plugin));
  return out;
}

/** The hooks of every enabled plugin (enabledPlugins in the user settings), read from the plugin's hooks/hooks.json and the "hooks" of its plugin.json. Read only. */
function pluginHooks(): { plugin: string; event: string; matcher: string | null; hook: RawHook }[] {
  const out: { plugin: string; event: string; matcher: string | null; hook: RawHook }[] = [];
  const read = <T,>(f: string): T | null => { try { return JSON.parse(readFileSync(f, "utf8")) as T; } catch { return null; } };
  const user = read<{ enabledPlugins?: Record<string, boolean> }>(USER_SETTINGS());
  const inst = read<{ plugins?: Record<string, { scope?: string; installPath?: string }[]> }>(join(userHome(), ".claude", "plugins", "installed_plugins.json"));
  for (const [id, on] of Object.entries(user?.enabledPlugins ?? {})) {
    if (on !== true) continue;
    const entries = inst?.plugins?.[id] ?? [], root = (entries.find((e) => e.scope === "user") ?? entries[0])?.installPath;
    if (!root) continue;
    const name = id.split("@")[0], seen = new Set<string>();
    const files = [read<{ hooks?: unknown }>(join(root, "hooks", "hooks.json")), read<{ hooks?: unknown }>(join(root, ".claude-plugin", "plugin.json")), read<{ hooks?: unknown }>(join(root, "plugin.json"))];
    for (const f of files) {
      const hooks = f?.hooks;
      if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) continue;
      for (const [event, gs] of Object.entries(hooks as Record<string, Group[]>)) for (const g of Array.isArray(gs) ? gs : []) for (const h of g.hooks ?? []) {
        const key = event + "\0" + (g.matcher ?? "") + "\0" + String(h.command ?? "");
        if (seen.has(key)) continue; seen.add(key);
        out.push({ plugin: name, event, matcher: g.matcher ?? null, hook: h });
      }
    }
  }
  return out;
}

/** The hooks in the user's ~/.claude/settings.json, read only (null when the file is missing, unreadable or is the edited file). */
export function externalHooks(): { file: string; hooks: { event: string; matcher: string | null; command: string }[]; readOnly: true } | null {
  const f = USER_SETTINGS();
  if (f === SETTINGS() || !existsSync(f)) return null;
  try {
    const json = JSON.parse(readFileSync(f, "utf8")) as Settings;
    const hooks = Object.entries(json.hooks ?? {}).flatMap(([event, gs]) => (Array.isArray(gs) ? gs : []).flatMap((g) => (g.hooks ?? []).map((h) => ({ event, matcher: g.matcher ?? null, command: String(h.command ?? "") }))));
    return { file: "~/.claude/settings.json", hooks, readOnly: true };
  } catch { return null; }
}

// ---------- safe write ----------
export function backups(s: Scope = "agentnet"): string[] {
  const f = fileOf(s), d = dirname(f), pre = basename(f) + ".bak-agentnet-";
  return existsSync(d) ? readdirSync(d).filter((n) => n.startsWith(pre)).sort() .map((n) => join(d, n)) : [];
}
function backup(s: Scope = "agentnet"): string {
  const f = fileOf(s), b = `${f}.bak-agentnet-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 17)}`;
  guard(b, "hook settings backup", s);
  copyFileSync(f, b);
  for (const old of backups(s).slice(0, -KEEP_BACKUPS)) try { unlinkSync(old); } catch { /* ignore */ }
  return b;
}
/** Write `next` as the new settings, but only if it differs from `prev` in the "hooks" key alone. */
function commit(prev: Settings, next: Settings, sc: Scope = "agentnet"): string {
  const { hooks: _a, ...restPrev } = prev, { hooks: _b, ...restNext } = next;
  if (JSON.stringify(restPrev) !== JSON.stringify(restNext)) throw new Error("refusing to change anything but hooks");
  const f = fileOf(sc);
  guard(f, "hook settings", sc);
  const b = backup(sc), text = JSON.stringify(next, null, 2) + (readFileSync(f, "utf8").endsWith("\n") ? "\n" : "");
  try {
    const check = JSON.parse(text) as Settings;
    if (JSON.stringify({ ...check, hooks: 0 }) !== JSON.stringify({ ...prev, hooks: 0 })) throw new Error("validation failed");
    const t = f + ".tmp-agentnet";
    writeFileSync(t, text, { mode: statSync(f).mode & 0o777 });
    renameSync(t, f);
    JSON.parse(readFileSync(f, "utf8"));
  } catch (e) { copyFileSync(b, f); throw e; }
  return basename(b);
}

/** Switch one hook off (taken out of settings.json, parked) or on (put back where it was). Returns the new list. */
export function setHookEnabled(id: string, enabled: boolean): HookInfo[] {
  if (id.startsWith("p")) throw new Error("a plugin hook is read only: switch the plugin off instead");
  const sc = scopeOfId(id), raw = sc === "user" ? id.slice(1) : id;
  const { json } = readSettings(sc), prev = structuredClone(json), parked = readParked(sc);
  json.hooks ??= {};
  if (!enabled) {
    for (const [event, groups] of Object.entries(json.hooks)) {
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi], hi = (g.hooks ?? []).findIndex((h) => hookId(event, g.matcher ?? null, String(h.command ?? "")) === raw);
        if (hi < 0) continue;
        const [hook] = g.hooks.splice(hi, 1);
        parked.push({ id: raw, event, matcher: g.matcher ?? null, groupIndex: gi, hookIndex: hi, hook, at: Date.now() });
        if (!g.hooks.length) groups.splice(gi, 1);
        if (!groups.length) delete json.hooks[event];
        commit(prev, json, sc); writeParked(parked, sc);
        return listHooks();
      }
    }
    throw new Error("hook not found");
  }
  const pi = parked.findIndex((p) => p.id === raw);
  if (pi < 0) throw new Error("hook not found");
  const p = parked[pi];
  const groups = (json.hooks[p.event] ??= []);
  const near = groups[p.groupIndex];
  if (near && (near.matcher ?? null) === p.matcher) near.hooks.splice(Math.min(p.hookIndex, near.hooks.length), 0, p.hook);
  else { const g: Group = { hooks: [p.hook] }; if (p.matcher) g.matcher = p.matcher; groups.splice(Math.min(p.groupIndex, groups.length), 0, g); }
  parked.splice(pi, 1);
  commit(prev, json, sc); writeParked(parked, sc);
  return listHooks();
}

// ---------- add and remove ----------
export type TemplateState = "available" | "installed" | "switched-off";
const stateOf = (id: string, live: Set<string>, parked: Set<string>): TemplateState => (live.has(id) ? "installed" : parked.has(id) ? "switched-off" : "available");
function liveIds(json: Settings): Set<string> {
  return new Set(Object.entries(json.hooks ?? {}).flatMap(([e, gs]) => gs.flatMap((g) => (g.hooks ?? []).map((h) => hookId(e, g.matcher ?? null, String(h.command ?? ""))))));
}
/** The gallery: every template with its state here and the requirements this machine lacks. */
export function templateList(): (HookTemplate & { state: TemplateState; missing: string[] })[] {
  let live = new Set<string>(); try { live = liveIds(readSettings().json); } catch { /* no settings yet */ }
  const parked = new Set(readParked().map((p) => p.id));
  return templates().map((t) => ({ ...t, state: stateOf(hookId(t.event, t.matcher, t.command), live, parked), missing: t.requirements.filter((r) => !Bun.which(r)) }));
}
/** Add one hook (a template id or a custom spec). dryRun returns the settings fragment and writes nothing. A hook that is already
 *  there, on or switched off, is a 409: adding twice never makes a duplicate. */
export function installHook(input: { templateId?: unknown; custom?: unknown; dryRun?: unknown }): { id: string; fragment: Settings; backup: string | null } {
  let spec: HookSpec;
  if (typeof input.templateId === "string") {
    const t = templates().find((x) => x.id === input.templateId);
    if (!t) throw new HookInputError("unknown template", 404);
    spec = { event: t.event, matcher: t.matcher, command: t.command, timeout: t.timeout };
  } else if (input.custom && typeof input.custom === "object") spec = validateHook(input.custom as Record<string, unknown>);
  else throw new HookInputError("send templateId or custom");
  const id = hookId(spec.event, spec.matcher, spec.command);
  const hook: RawHook = { type: "command", command: spec.command, timeout: spec.timeout };
  const fragment: Settings = { hooks: { [spec.event]: [{ ...(spec.matcher ? { matcher: spec.matcher } : {}), hooks: [hook] }] } };
  const { json } = readSettings(), prev = structuredClone(json);
  if (liveIds(json).has(id) || readParked().some((p) => p.id === id)) throw new HookInputError("this hook is already added", 409);
  if (input.dryRun === true) return { id, fragment, backup: null };
  json.hooks ??= {};
  const groups = (json.hooks[spec.event] ??= []);
  const near = groups.find((g) => (g.matcher ?? null) === spec.matcher);
  if (near) (near.hooks ??= []).push(hook); else groups.push(fragment.hooks![spec.event][0]);
  return { id, fragment, backup: commit(prev, json) };
}
/** Add several templates in one write and one backup (default: the Starter set). Idempotent: a template that is already
 *  there (on or switched off) or whose requirements this machine lacks is skipped and listed with the reason. dryRun writes nothing. */
export function installSet(input: { ids?: unknown; dryRun?: unknown }): { added: string[]; skipped: { id: string; reason: string }[]; fragment: Settings; backup: string | null } {
  const all = templates();
  let ids: string[];
  if (input.ids === undefined) ids = all.filter((t) => t.starter).map((t) => t.id);
  else if (Array.isArray(input.ids) && input.ids.every((x) => typeof x === "string")) ids = [...new Set(input.ids as string[])];
  else throw new HookInputError("ids must be a list of template ids");
  if (!ids.length) throw new HookInputError("no templates to add");
  const { json } = readSettings(), prev = structuredClone(json), live = liveIds(json), parked = new Set(readParked().map((p) => p.id));
  const added: string[] = [], skipped: { id: string; reason: string }[] = [], fragment: Settings = { hooks: {} };
  json.hooks ??= {};
  for (const id of ids) {
    const t = all.find((x) => x.id === id);
    if (!t) throw new HookInputError(`unknown template: ${id}`, 404);
    const hid = hookId(t.event, t.matcher, t.command), missing = t.requirements.filter((r) => !Bun.which(r, { PATH: process.env.PATH ?? "" }));
    if (live.has(hid)) { skipped.push({ id, reason: "already installed" }); continue; }
    if (parked.has(hid)) { skipped.push({ id, reason: "installed, switched off" }); continue; }
    if (missing.length) { skipped.push({ id, reason: `needs ${missing.join(", ")}` }); continue; }
    const hook: RawHook = { type: "command", command: t.command, timeout: t.timeout };
    for (const target of [json.hooks, fragment.hooks!]) {
      const groups = (target[t.event] ??= []), near = groups.find((g) => (g.matcher ?? null) === t.matcher);
      if (near) (near.hooks ??= []).push({ ...hook }); else groups.push({ ...(t.matcher ? { matcher: t.matcher } : {}), hooks: [{ ...hook }] });
    }
    live.add(hid); added.push(id);
  }
  if (input.dryRun === true || !added.length) return { added, skipped, fragment, backup: null };
  return { added, skipped, fragment, backup: commit(prev, json) };
}
/** Remove a hook for good, whether it is on or switched off. */
export function uninstallHook(id: string): { backup: string | null } {
  const { json } = readSettings(), prev = structuredClone(json), parked = readParked();
  const pi = parked.findIndex((p) => p.id === id);
  let backup: string | null = null;
  for (const [event, groups] of Object.entries(json.hooks ?? {})) {
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi], hi = (g.hooks ?? []).findIndex((h) => hookId(event, g.matcher ?? null, String(h.command ?? "")) === id);
      if (hi < 0) continue;
      g.hooks.splice(hi, 1);
      if (!g.hooks.length) groups.splice(gi, 1);
      if (!groups.length) delete json.hooks![event];
      backup = commit(prev, json);
      if (pi >= 0) { parked.splice(pi, 1); writeParked(parked); }
      return { backup };
    }
  }
  if (pi < 0) throw new HookInputError("hook not found", 404);
  parked.splice(pi, 1); writeParked(parked);
  return { backup };
}

/** Put the newest backup back (and park nothing: the parked list is cleared because the backup is the truth). */
const stamp = (f: string) => f.slice(f.lastIndexOf(".bak-agentnet-"));
/** Backups of both settings files, oldest first by their timestamp. */
export function allBackups(): { sc: Scope; file: string }[] {
  const l = (["agentnet", ...(userScopeOn() ? ["user"] : [])] as Scope[]).flatMap((sc) => backups(sc).map((file) => ({ sc, file })));
  return l.sort((a, b) => stamp(a.file).localeCompare(stamp(b.file)));
}
export function rollback(): { restored: string } {
  const all = allBackups(), pick = all[all.length - 1], last = pick?.file, sc = pick?.sc ?? "agentnet";
  if (!last) throw new Error("no backup yet");
  const { json: prev } = readSettings(sc), restored = JSON.parse(readFileSync(last, "utf8")) as Settings;
  commit(prev, { ...prev, hooks: restored.hooks }, sc); // keeps every other key as it is now
  // hooks that came back are no longer parked; hooks that are missing from the restored file stay parked
  const live = new Set(Object.entries(restored.hooks ?? {}).flatMap(([e, gs]) => gs.flatMap((g) => (g.hooks ?? []).map((h) => hookId(e, g.matcher ?? null, String(h.command ?? ""))))));
  writeParked(readParked(sc).filter((p) => !live.has(p.id)), sc);
  return { restored: basename(last) };
}

/** One node per distinct hook script: the events it runs on, whether any of its entries is on, whether it keeps a log. */
export function hookNodes() {
  const by = new Map<string, { script: string; name: string; events: string[]; enabled: boolean; live: boolean }>();
  for (const h of listHooks()) {
    const n = by.get(h.script) ?? by.set(h.script, { script: h.script, name: h.name, events: [], enabled: false, live: false }).get(h.script)!;
    if (!n.events.includes(h.event)) n.events.push(h.event);
    n.enabled ||= h.enabled; n.live ||= !!h.log;
  }
  return [...by.values()];
}

/** The `hooks` topic of the panel stream (topics.ts): while on, each fire is a `hook-fire` frame. `sub` is the source of fires. */
export const hookFireTopic = (sub: typeof onHookFire = onHookFire): TopicStart => (_arg, ctx) => sub((f) => ctx.write("hook-fire", f as unknown as Record<string, unknown>));

export function hooksRoutes(api: Hono<Env>) {
  topicKind("hooks", hookFireTopic());
  api.get("/agent-hooks/nodes", (c) => { try { return c.json({ nodes: hookNodes() }); } catch { return c.json({ nodes: [] }); } });
  // Live: one "fire" event per line appended to a hook's log. The page reads the `hooks` topic of its panel stream instead; this stays for other readers.
  // ?agent=<name> only sends that agent's fires.
  api.get("/agent-hooks/stream", (c) => streamSSE(c, async (stream) => {
    const q: HookFire[] = [], only = c.req.query("agent") || null; let wake: (() => void) | null = null;
    const off = onHookFire((f) => { if (only && f.agent !== only) return; q.push(f); wake?.(); });
    stream.onAbort(() => { off(); wake?.(); });
    await stream.writeSSE({ event: "ready", data: "{}" });
    let beat = Date.now();
    while (!stream.aborted) {
      if (!q.length) await new Promise<void>((r) => { wake = r; setTimeout(r, 15_000); });
      wake = null;
      while (q.length) await stream.writeSSE({ event: "fire", data: JSON.stringify(q.shift()) });
      if (Date.now() - beat > 15_000) { beat = Date.now(); await stream.writeSSE({ event: "ping", data: "" }); }
    }
    off();
  }));
  // Past fires for the panel: GET /agent-hooks/fires?agent=backend-1&limit=50 -> { agent, fires: HookFire[] } (newest first).
  api.get("/agent-hooks/fires", rootOnly, (c) => c.json({ agent: c.req.query("agent") || null, fires: recentFires(c.req.query("agent") || undefined, Number(c.req.query("limit")) || 50) }));
  api.get("/agent-hooks/templates", rootOnly, (c) => c.json({ templates: templateList() }));
  const bad = (c: Parameters<typeof problem>[0], e: unknown) => e instanceof HookInputError ? problem(c, e.status, e.status === 409 ? "Conflict" : e.status === 404 ? "Not Found" : "Bad Request", e.message) : problem(c, 400, "Bad Request", String((e as Error).message));
  api.post("/agent-hooks/install", rootOnly, async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
    try { const r = installHook(body); return c.json({ installed: r.id, backup: r.backup, fragment: r.fragment, dryRun: body.dryRun === true, hooks: listHooks(), backups: allBackups().map((b) => basename(b.file)) }); } catch (e) { return bad(c, e); }
  });
  api.post("/agent-hooks/install-set", rootOnly, async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
    try { const r = installSet(body); return c.json({ ...r, dryRun: body.dryRun === true, hooks: listHooks(), backups: allBackups().map((b) => basename(b.file)) }); } catch (e) { return bad(c, e); }
  });
  api.delete("/agent-hooks/:id", rootOnly, (c) => { try { const r = uninstallHook(c.req.param("id")); return c.json({ backup: r.backup, hooks: listHooks(), backups: allBackups().map((b) => basename(b.file)) }); } catch (e) { return bad(c, e); } });
  api.get("/agent-hooks", (c) => { try { return c.json({ events: EVENTS, matcherEvents: MATCHER_EVENTS, hooks: listHooks(), backups: allBackups().map((b) => basename(b.file)), external: externalHooks() }); } catch (e) { return c.json({ events: EVENTS, matcherEvents: MATCHER_EVENTS, hooks: [], backups: [], external: externalHooks(), error: String((e as Error).message) }); } });
  api.post("/agent-hooks/:id/enabled", rootOnly, async (c) => {
    const body = await c.req.json().catch(() => ({})) as { enabled?: unknown };
    if (typeof body.enabled !== "boolean") return problem(c, 400, "Bad Request", "enabled must be true or false");
    try { return c.json({ hooks: setHookEnabled(c.req.param("id"), body.enabled), backups: allBackups().map((b) => basename(b.file)) }); } catch (e) { return problem(c, 400, "Bad Request", String((e as Error).message)); }
  });
  api.post("/agent-hooks/rollback", rootOnly, (c) => { try { const r = rollback(); return c.json({ ...r, hooks: listHooks(), backups: allBackups().map((b) => basename(b.file)) }); } catch (e) { return problem(c, 400, "Bad Request", String((e as Error).message)); } });
}
