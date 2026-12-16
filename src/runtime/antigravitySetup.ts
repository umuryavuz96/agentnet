// AGENT-1262 B3: the writer that puts a SetupBundle into an Antigravity agent's own home (design 3.3 and 12.1). The home is the agent's HOME (agentHome.ts), so the
// owner's `~/.gemini` and `~/.agents` are shut by construction (live proof: PROBE-1262-Antigravity.md). Everything here lives under `<home>/.gemini`:
// `config/skills/<name>`, `config/mcp_config.json`, `config/rules/agentnet-setup-<n>.md`, `config/hooks.json`, `antigravity-cli/settings.json` (permissions).
// Only agentnet's own keys and files are replaced; the agentnet MCP entry and the trusted-workspace list of the adapter stay. No secret value is written.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { configDir, HOOK_NAME as BRIDGE_HOOK, settingsFile } from "./antigravityConfig";
import { MATCHER_EVENTS } from "../net/hook-templates";
import { emptyApplied, type McpEntry, type SetupBundle, type SetupPart, type SetupReport } from "./setup";

type Json = Record<string, any>;
export interface SetupPaths { bun: string; /** the plugin/bridge folder */ bridge: string; /** the hook shim (`hook.ts <provider> run -- <command>`) is built: setup hooks are written. Not built yet (B5): they are reported dropped. */ shim?: boolean }
/** The hook name of the setup in hooks.json: apart from the bridge's own hook, which keeps its workspace file. */
export const SETUP_HOOK = `${BRIDGE_HOOK}-setup`;
/** What the CLI still shows beyond the bundle and the home cannot shut it (live, PROBE-1262-Antigravity.md). Project level: the repo the agent works in. */
export const AGY_VISIBLE: readonly string[] = [
  "start-folder .agents/skills (shown in /skills; no CLI switch found)",
  "start-folder .agents/mcp_config.json servers (shown in /mcp; no CLI switch found)",
  "8 built-in skills (mounted from the CLI itself) and the built-in tools",
  "machine-level admin_settings.json, if an administrator sets one (none on this machine)",
];
const RULE_MAX = 23_000; // under the 24,000 bytes the CLI reads from one rules file, with room for the header

const readJson = (f: string): Json => { try { const j = JSON.parse(readFileSync(f, "utf8")); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch { return {}; } };
const put = (f: string, j: Json): string => { mkdirSync(join(f, ".."), { recursive: true, mode: 0o700 }); writeFileSync(f, JSON.stringify(j, null, 2) + "\n", { mode: 0o600 }); return f; };
const dq = (s: string): string => `"${s.replace(/(["\\`])/g, "\\$1")}"`; // $ stays: the shell expands ${VAR} from the start env

// ---------- permissions (2.5) ----------
const WRITE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
/** One Claude rule as an agy rule, or null when agy has no equal. `Bash(x y:*)`, `Bash(x y *)` and `Bash(x y)` are the command prefix `x y`. */
function ruleOf(rule: string): string | null {
  const m = /^([A-Za-z0-9_]+)(?:\((.*)\))?$/.exec(rule.trim());
  if (!m) return null;
  const [, tool, arg] = m as unknown as [string, string, string | undefined];
  if (tool.startsWith("mcp__")) { const [srv, ...t] = tool.slice(5).split("__"); return srv ? `mcp(${srv}/${t.length ? t.join("__") : "*"})` : null; }
  if (arg === undefined || arg === "") return null;
  if (tool === "Bash") { const c = arg.replace(/(:\*|\s\*)$/, "").trim(); return c && !c.includes("*") ? `command(${c})` : null; }
  if (tool === "Read") return `read_file(${arg})`;
  if (WRITE_TOOLS.has(tool)) return `write_file(${arg})`;
  if (tool === "WebFetch" && arg.startsWith("domain:")) return `read_url(${arg.slice(7)})`;
  return null;
}
/** The agy rules of a bundle's permissions, per kind, and the rules agy cannot carry. */
export function permissionRules(p: SetupBundle["permissions"]): { map: Record<"allow" | "ask" | "deny", string[]>; dropped: string[] } {
  const map = { allow: [] as string[], ask: [] as string[], deny: [] as string[] }, dropped: string[] = [];
  for (const k of ["allow", "ask", "deny"] as const) for (const r of p[k]) { const a = ruleOf(r); if (!a) dropped.push(`${k} ${r}`); else if (!map[k].includes(a)) map[k].push(a); }
  return { map, dropped };
}

// ---------- rules ----------
const cut = (s: string, max: number): string[] => { const out: string[] = []; let rest = s; while (rest) { let n = Math.min(rest.length, max); while (Buffer.byteLength(rest.slice(0, n)) > max) n--; out.push(rest.slice(0, n)); rest = rest.slice(n); } return out; };
/** The rule text in pieces of at most `max` bytes, cut at blank lines where it can. */
export function splitRules(text: string, max: number): string[] {
  const out: string[] = []; let cur = "";
  for (const para of text.split(/\n{2,}/).flatMap((p) => (Buffer.byteLength(p) > max ? cut(p, max) : [p]))) {
    const next = cur ? `${cur}\n\n${para}` : para;
    if (Buffer.byteLength(next) <= max) cur = next; else { if (cur) out.push(cur); cur = para; }
  }
  if (cur) out.push(cur);
  return out;
}

// ---------- MCP servers ----------
/** One server as an mcp_config.json entry, or the reason it cannot be written. agy 1.5.31 does not expand `$VAR`: an entry that names one goes through `sh -c`, which does. */
function serverOf(e: McpEntry, p: SetupPaths): Json | string {
  if (e.url || e.type === "http") {
    if (!e.url) return "an http server with no url";
    if (e.headers && Object.keys(e.headers).length) return "header values are never written to a file (a value can be a secret); use headersHelper";
    if (e.headersHelper) return { command: p.bun, args: [join(p.bridge, "mcp-http.ts"), "--url", e.url, "--token-helper", e.headersHelper], disabled: false };
    return { url: e.url, disabled: false };
  }
  if (!e.command) return "a server with no command";
  const env = e.env ?? {}, shellEnv = Object.entries(env).filter(([, v]) => v.includes("${")), plain = Object.fromEntries(Object.entries(env).filter(([, v]) => !v.includes("${")));
  const args = e.args ?? [];
  if (!shellEnv.length && ![e.command, ...args].some((a) => a.includes("${"))) return { command: e.command, args, ...(Object.keys(plain).length ? { env: plain } : {}), disabled: false };
  const script = `${shellEnv.map(([k, v]) => `export ${k}=${dq(v)}; `).join("")}exec ${[e.command, ...args].map(dq).join(" ")}`;
  return { command: "sh", args: ["-c", script], ...(Object.keys(plain).length ? { env: plain } : {}), disabled: false };
}

// ---------- hooks ----------
/** Claude event to agy event. A missing name has no equal in agy. */
const EVENT: Record<string, string> = { SessionStart: "SessionStart", PreToolUse: "PreToolUse", PostToolUse: "PostToolUse", Stop: "Stop", UserPromptSubmit: "PreInvocation" };
const GROUPED = new Set(MATCHER_EVENTS); // the tool events carry a matcher group

/** Write the bundle into the agent home `home`. Returns what was applied, what was dropped and what stays visible. Safe to run at every start. */
export function applyAntigravitySetup(home: string, b: SetupBundle, p: SetupPaths): SetupReport {
  const applied = emptyApplied(), dropped: SetupReport["dropped"] = [], files: string[] = [], drop = (part: SetupPart, item: string, why: string) => dropped.push({ part, item, why });
  const cfg = configDir(home);

  // skills: the folder of `config/skills` is the agent's own; a folder the bundle does not name goes
  const skills = { ...b.skills, ...b.lifted.skills }, sdir = join(cfg, "skills");
  mkdirSync(sdir, { recursive: true, mode: 0o700 });
  for (const n of existsSync(sdir) ? readdirSync(sdir) : []) if (!(n in skills)) rmSync(join(sdir, n), { recursive: true, force: true });
  for (const [n, from] of Object.entries(skills)) {
    if (!existsSync(join(from, "SKILL.md"))) { drop("skills", n, `no SKILL.md in ${from}`); continue; }
    rmSync(join(sdir, n), { recursive: true, force: true });
    cpSync(from, join(sdir, n), { recursive: true, dereference: true });
    applied.skills.push(n); files.push(join(sdir, n));
  }

  // mcpServers: agentnet's own entry stays; every other entry is the bundle's
  const mcp = join(cfg, "mcp_config.json"), old = readJson(mcp), servers: Json = {};
  if (old.mcpServers?.agentnet) servers.agentnet = old.mcpServers.agentnet;
  for (const [n, e] of Object.entries({ ...b.mcpServers, ...b.lifted.mcpServers })) {
    if (n === "agentnet") continue;
    const r = serverOf(e, p);
    if (typeof r === "string") drop("mcpServers", n, r); else { servers[n] = r; applied.mcpServers.push(n); }
  }
  files.push(put(mcp, { ...old, mcpServers: servers }));

  // rules: files of ours, each under the limit of one rules file
  const rdir = join(cfg, "rules");
  for (const n of existsSync(rdir) ? readdirSync(rdir) : []) if (/^agentnet-setup-\d+\.md$/.test(n)) rmSync(join(rdir, n), { force: true });
  splitRules(b.rules.text.trim(), RULE_MAX).forEach((t, i) => {
    const f = join(rdir, `agentnet-setup-${i + 1}.md`); mkdirSync(rdir, { recursive: true, mode: 0o700 });
    writeFileSync(f, `---\ntrigger: always_on\n---\n${t}\n`, { mode: 0o600 }); files.push(f); applied.rules.push(`agentnet-setup-${i + 1}.md`);
  });

  // permissions: the `permissions` key of the CLI settings is ours; the trusted workspaces beside it stay
  const { map, dropped: noRule } = permissionRules(b.permissions);
  for (const r of noRule) drop("permissions", r, "no equal rule in agy (command, file, URL and MCP rules only)");
  const sf = settingsFile(home);
  files.push(put(sf, { ...readJson(sf), permissions: map }));
  for (const k of ["allow", "ask", "deny"] as const) applied.permissions.push(...map[k].map((r) => `${k} ${r}`));

  // hooks: through the shim only (agy sends its own payload); the bridge's own hooks stay in the workspace file
  const hf = join(cfg, "hooks.json"), hooks: Json = {};
  for (const [ev, groups] of Object.entries(b.hooks)) {
    const to = EVENT[ev];
    if (!to) { drop("hooks", ev, "no equal event in agy (no SessionEnd, PreCompact or Notification)"); continue; }
    if (!p.shim) { drop("hooks", ev, "the hook shim (plugin/bridge `run` mode, AGENT-1262 B5) is not built yet"); continue; }
    const handler = (h: { command?: string; timeout?: number }) => ({ type: "command", command: `${p.bun} ${join(p.bridge, "hook.ts")} antigravity run -- ${h.command}`, timeout: h.timeout ?? 30 });
    const ok = groups.map((g) => ({ matcher: g.matcher ?? "*", hooks: g.hooks.filter((h) => h.type === "command" && h.command).map(handler) })).filter((g) => g.hooks.length);
    if (!ok.length) continue;
    hooks[to] = GROUPED.has(to) ? ok : ok.flatMap((g) => g.hooks);
    applied.hooks.push(to === ev ? ev : `${ev} as ${to}`);
    if (to !== ev) drop("hooks", ev, `approximate: ${to} runs before every model call, not once per prompt`);
  }
  const hj = readJson(hf);
  if (Object.keys(hooks).length) { files.push(put(hf, { ...hj, [SETUP_HOOK]: { enabled: true, ...hooks } })); }
  else if (hj[SETUP_HOOK]) { delete hj[SETUP_HOOK]; files.push(put(hf, hj)); }

  // plugins are lifted into the rows above; what could not be lifted is named
  for (const d of b.droppedAtBuild) drop(d.startsWith("plugin ") ? "plugins" : "hooks", d, d.startsWith("plugin ") ? "the plugin's commands and agents have no equal in agy" : "not a command hook");
  return { applied, dropped, files, visible: [...AGY_VISIBLE] };
}
