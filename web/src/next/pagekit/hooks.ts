// Hooks as data (agentnet-mac Sources/Screens/Admin/HooksScreen.swift, old pages/Hooks.vue and pages/HookAddSheet.vue):
// one row per hook, not per settings entry, so a hook set on several events is one row.
export interface Run { at: number; ms: number | null; ok: boolean; text: string }
export interface HookInfo { id: string; source: "agentnet" | "user" | "plugin"; plugin: string | null; readOnly: boolean; event: string; matcher: string | null; command: string; script: string; timeout: number | null; enabled: boolean; name: string; about: string; log: string | null; runs: number; failures: number; avgMs: number | null; p95Ms: number | null; lastAt: number | null; recent: Run[] }
export interface HooksData { hooks: HookInfo[]; backups: string[]; error?: string }
export interface HookGroup { key: string; source: HookInfo["source"]; plugin: string | null; readOnly: boolean; name: string; about: string; events: string[]; entries: HookInfo[]; timeout: number | null; enabled: boolean; logged: boolean; runs: number; failures: number; avgMs: number | null; p95Ms: number | null; lastAt: number | null }
export interface Template { id: string; name: string; about: string; category: string; event: string; matcher: string | null; command: string; timeout: number; risk: "blocks" | "writes" | "network" | "read-only"; requirements: string[]; source: { name: string; url: string }; starter: boolean; own: boolean; state: "available" | "installed" | "switched-off"; missing: string[] }

export const EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PermissionRequest", "PostToolUse", "Notification", "Stop", "StopFailure", "SubagentStop", "PreCompact", "SessionEnd"];
export const MATCHER_EVENTS = ["PreToolUse", "PostToolUse", "PermissionRequest"];
export const RISK_COST: Record<Template["risk"], string> = { blocks: "Can stop Claude's tool calls or prompts. Cannot change files.", writes: "Writes to files on this machine.", network: "Talks to the network.", "read-only": "Only reads. Changes nothing." };
const rank = (e: string) => { const i = EVENTS.indexOf(e); return i < 0 ? 99 : i; };

/** One group per source and name and script. Order: failing first, then logged by last run, then the rest by name. */
export function groupHooks(hooks: readonly HookInfo[]): HookGroup[] {
  const m = new Map<string, HookInfo[]>();
  for (const h of hooks) { const k = [h.source, h.plugin ?? "", h.name, h.script].join("\u0000"); (m.get(k) ?? m.set(k, []).get(k)!).push(h); }
  const out: HookGroup[] = [...m.entries()].map(([key, es]) => {
    const first = es[0]!, timed = es.filter((h) => h.avgMs != null && h.runs), w = timed.reduce((a, h) => a + h.runs, 0);
    return {
      key, source: first.source, plugin: first.plugin, readOnly: first.readOnly, name: first.name, about: first.about, entries: es, timeout: first.timeout,
      events: [...new Set(es.map((h) => h.event))].sort((a, b) => rank(a) - rank(b)),
      enabled: es.every((h) => h.enabled), logged: es.some((h) => !!h.log || h.runs > 0),
      runs: es.reduce((a, h) => a + h.runs, 0), failures: es.reduce((a, h) => a + h.failures, 0),
      avgMs: w ? timed.reduce((a, h) => a + h.avgMs! * h.runs, 0) / w : null,
      p95Ms: es.some((h) => h.p95Ms != null) ? Math.max(...es.map((h) => h.p95Ms ?? 0)) : null,
      lastAt: es.reduce<number | null>((a, h) => (h.lastAt && (!a || h.lastAt > a) ? h.lastAt : a), null),
    };
  });
  const place = (g: HookGroup) => (g.failures ? 0 : g.logged ? 1 : 2);
  return out.sort((a, b) => place(a) - place(b) || (b.lastAt ?? 0) - (a.lastAt ?? 0) || a.name.localeCompare(b.name));
}
export const sourceText = (g: { source: HookInfo["source"]; plugin: string | null }) => (g.source === "plugin" ? `${g.plugin} plugin` : g.source === "user" ? "Your settings" : "agentnet");
export const msText = (n: number | null) => (n == null ? "–" : n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1)} s`);
export const runsOn = (g: HookGroup) => (g.events.length === 1 ? g.events[0]! : `${g.events.length} events`);
export const failedText = (g: HookGroup) => (g.logged ? `${g.failures} of ${g.runs}` : "none logged");
export const timeText = (g: HookGroup) => (g.p95Ms != null ? msText(g.p95Ms) + (g.avgMs != null ? ` · avg ${msText(g.avgMs)}` : "") + (g.timeout ? ` of ${g.timeout} s` : "") : g.runs ? "logged, no times" : "no log yet");
/** Prompt hooks run side by side, so a prompt waits for the slowest p95 among them. */
export function promptWait(groups: readonly HookGroup[]) {
  const prompt = groups.filter((g) => g.events.includes("UserPromptSubmit"));
  const slow = prompt.filter((g) => g.p95Ms != null).sort((a, b) => b.p95Ms! - a.p95Ms!)[0] ?? null;
  return { count: prompt.length, logged: prompt.filter((g) => g.logged).length, slow, limit: slow?.timeout ?? 30 };
}
/** Home folders shown as ~, so the page carries no user name. */
export const tilde = (s: string) => s.replace(/\/(?:Users|home)\/[^/\s"']+/g, "~");

export interface CustomHook { event: string; matcher: string; command: string; timeout: number }
/** The form's own errors; the server checks again. */
export function customErrors(c: CustomHook): Partial<Record<"command" | "matcher" | "timeout", string>> {
  const e: Partial<Record<"command" | "matcher" | "timeout", string>> = {};
  if (!c.command.trim()) e.command = "Command is empty."; else if (c.command.length > 4096) e.command = "Command is longer than 4096 characters.";
  if (MATCHER_EVENTS.includes(c.event) && c.matcher.trim()) { try { new RegExp(c.matcher.trim()); } catch { e.matcher = "That is not a valid regular expression."; } }
  if (!Number.isInteger(c.timeout) || c.timeout < 1 || c.timeout > 600) e.timeout = "Use a whole number from 1 to 600 seconds.";
  return e;
}
export const customBody = (c: CustomHook) => ({ custom: { event: c.event, matcher: MATCHER_EVENTS.includes(c.event) ? c.matcher.trim() || null : null, command: c.command, timeout: c.timeout } });

// The sectioned list (canvas "Hooks"): one section per moment a hook runs at; a hook on several kinds of moment is
// listed once under "On every event".
export type MomentId = "prompt" | "every" | "tool" | "session" | "other";
export interface HookRow { g: HookGroup; name: string; tags: string[] }
export interface HookSection { id: MomentId; title: string; rows: HookRow[] }
const MOMENT: Record<string, MomentId> = { UserPromptSubmit: "prompt", PreToolUse: "tool", PermissionRequest: "tool", PostToolUse: "tool", SessionStart: "session", Stop: "session", StopFailure: "session", SessionEnd: "session" };
const TAG: Record<string, string> = { PreToolUse: "Before", PermissionRequest: "Ask", PostToolUse: "After", SessionStart: "Start", Stop: "End", StopFailure: "End", SessionEnd: "End" };
const SECTIONS: [MomentId, string][] = [["prompt", "On every prompt"], ["every", "On every event"], ["tool", "Around tool calls"], ["session", "Session start and end"], ["other", "Other events"]];
/** A plugin's rows carry the event in their name ("x (Stop)"); the section already says it. */
export const hookName = (g: { name: string; source: HookInfo["source"] }) => (g.source === "plugin" ? g.name.replace(/ \([A-Za-z]+\)$/, "") : g.name);
/** Sections in the page's order, empty ones left out. Inside one: by event, plugins last, named hooks before bare file names. */
export function hookSections(groups: readonly HookGroup[]): HookSection[] {
  const rows = new Map<MomentId, HookRow[]>();
  for (const g of groups) {
    const moments = [...new Set(g.events.map((e) => MOMENT[e] ?? "other"))], id: MomentId = moments.length > 1 ? "every" : moments[0] ?? "other";
    const tags = id === "prompt" || id === "every" ? [] : [...new Set(g.events.map((e) => TAG[e] ?? e))];
    (rows.get(id) ?? rows.set(id, []).get(id)!).push({ g, name: hookName(g), tags });
  }
  const order = (r: HookRow) => [rank(r.g.events[0] ?? ""), r.g.source === "plugin" ? 1 : 0, /\.\w+$/.test(r.name) ? 1 : 0];
  return SECTIONS.filter(([id]) => rows.has(id)).map(([id, title]) => ({ id, title, rows: rows.get(id)!.sort((a, b) => { const x = order(a), y = order(b); return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!; }) }));
}
/** Failing hooks for the tile; copies of one hook with the same numbers (two settings files, one log) read as one line. */
export function failingList(groups: readonly HookGroup[]) {
  const m = new Map<string, { key: string; name: string; runs: number; failures: number; copies: number }>();
  for (const g of groups.filter((x) => x.failures > 0)) {
    const name = hookName(g), key = [name, g.failures, g.runs].join("\u0000"), had = m.get(key);
    if (had) had.copies++; else m.set(key, { key, name, runs: g.runs, failures: g.failures, copies: 1 });
  }
  return [...m.values()].sort((a, b) => b.failures - a.failures);
}
export const failingText = (f: { runs: number; failures: number; copies: number }) => `${f.failures} of ${f.runs} runs, ${Math.round((f.failures / f.runs) * 1000) / 10}%${f.copies === 2 ? ", in both copies" : f.copies > 2 ? `, in ${f.copies} copies` : ""}`;
