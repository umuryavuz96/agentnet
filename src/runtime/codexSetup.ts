// AGENT-1262 B1: the Codex writer of a SetupBundle (design 3.3, 12.1). The agent's own CODEX_HOME holds only the bundle:
//   - a generated plugin `agentnet-setup` (skills, MCP servers, hooks) in the marketplace the bridge install already makes;
//   - rules/agentnet.rules (prefix_rule per Bash rule), the rule text in `developer_instructions` (codexInstructions.ts) and the config.toml lines of setupToml.
// Sources outside the bundle are shut as 12.1 says (proof: PROBE-1262-Codex.md): ~/.codex by CODEX_HOME, ~/.agents/skills by the own HOME
// (agentHome.ts), the start folder's .codex/config.toml by an untrusted project, its .agents/skills by [[skills.config]], bundled skills by
// [skills.bundled]. What no switch shuts goes to SetupReport.visible. Nothing here reads a login or prints a secret value.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { TABLES } from "../../plugin/bridge/hook";
import { bridgeDir, providerDir } from "../core/layout";
import { connectionHeaderHelper } from "../core/connectionMcp";
import { HOST, PORT } from "../core/config";
import { codexBinary, type ConfigDeps } from "./codexConfig";
import { setInstructionBlock, trustPluginHooks } from "./bridgeInstall";
import { setInstructions } from "./codexInstructions";
import { emptyApplied, SETUP_PARTS, type McpEntry, type SetupBundle, type SetupHooks, type SetupReport } from "./setup";

export const SETUP_PLUGIN = "agentnet-setup";
export const SETUP_PLUGIN_ID = `${SETUP_PLUGIN}@agentnet-local`;
const REPO = resolve(import.meta.dir, "../..");
/** The events a Codex plugin fires: the keys of the Codex table of the bridge hook script. */
export const CODEX_EVENTS: readonly string[] = Object.keys(TABLES.codex.events);
const DOC_LIMIT = 32 * 1024;

/** The skill files of the start folder that Codex scans: `<d>/.agents/skills/<name>/SKILL.md` for the folder and each parent up to the git root. */
export function startFolderSkills(project: string): string[] {
  const out: string[] = [];
  let d = resolve(project);
  for (let i = 0; i < 12; i++) {
    const root = join(d, ".agents", "skills");
    try { for (const e of readdirSync(root)) { const f = join(root, e, "SKILL.md"); if (existsSync(f)) out.push(f); } } catch { /* no skills here */ }
    if (existsSync(join(d, ".git")) || dirname(d) === d) break;
    d = dirname(d);
  }
  return out;
}
/** `project_doc_max_bytes` for a rule text, or null when Codex's own 32 KiB limit holds it (with room for the bridge text). */
export const docMaxBytes = (text: string): number | null => (Buffer.byteLength(text) + 16 * 1024 > DOC_LIMIT ? Math.ceil((Buffer.byteLength(text) + 32 * 1024) / 1024) * 1024 : null);

const q = (s: string) => JSON.stringify(s);
/** The `prefix_rule` lines of the Bash rules, and the rules that have no Codex form. */
export function rulesOf(p: SetupBundle["permissions"]): { text: string; count: number; dropped: SetupReport["dropped"] } {
  const lines: string[] = [], dropped: SetupReport["dropped"] = [];
  const kinds: [keyof typeof p & ("allow" | "ask" | "deny"), string][] = [["allow", "allow"], ["ask", "prompt"], ["deny", "forbidden"]];
  for (const [k, decision] of kinds) for (const rule of p[k]) {
    const m = /^Bash\((.*)\)$/.exec(rule), inner = m ? m[1]!.replace(/(:\*|\s\*)$/, "").trim() : "";
    if (!m || !inner || /[*?|&;<>$`()]/.test(inner)) { dropped.push({ part: "permissions", item: `${k} ${rule}`, why: m ? "codex rules match a command prefix only: no wildcard or shell syntax" : "codex rules have no path, URL or tool rules" }); continue; }
    lines.push(`prefix_rule(pattern=[${inner.split(/\s+/).map(q).join(", ")}], decision=${q(decision)}, justification="agentnet setup")`);
  }
  return { text: lines.length ? `# agentnet writes this file again at each start\n${lines.join("\n")}\n` : "", count: lines.length, dropped };
}

/** One server as a plugin `.mcp.json` entry. Variable names go to `env_vars`; a value never does. Null: no form (the reason is the second field). */
function mcpEntry(e: McpEntry, keys: Set<string>): { entry?: Record<string, unknown>; why?: string } {
  if (e.headersHelper) {
    const prefix = `http://${HOST}:${PORT}/connections/`, url = e.url ?? "";
    const name = url.startsWith(prefix) && url.endsWith("/mcp") ? url.slice(prefix.length, -4) : "";
    if (["127.0.0.1", "localhost"].includes(HOST) && /^[a-zA-Z0-9_-]+$/.test(name) && e.headersHelper === connectionHeaderHelper('"$AGENTNET_TOKEN_FILE"'))
      return { entry: { url, bearer_token_env_var: "AGENTNET_MCP_TOKEN" } };
    return { why: "unsupported header helper: the server is not written" };
  }
  if (e.type === "http" || e.url) {
    const headers: Record<string, string> = {}, envHeaders: Record<string, string> = {}; let bearer: string | undefined;
    for (const [name, value] of Object.entries(e.headers ?? {})) {
      const ref = /^(Bearer )?\$\{([A-Za-z_]\w*)\}$/i.exec(value);
      if (ref) {
        if (!keys.has(ref[2]!)) return { why: "a header key is not available" };
        if (ref[1]) { if (name.toLowerCase() !== "authorization" || bearer) return { why: "this header prefix is not supported" }; bearer = ref[2]; }
        else envHeaders[name] = ref[2]!;
      } else if (/\$\{|\$[A-Z_]/.test(value)) return { why: "this header needs unsupported expansion" };
      else headers[name] = value;
    }
    return { entry: { url: e.url, ...(Object.keys(headers).length ? { http_headers: headers } : {}), ...(Object.keys(envHeaders).length ? { env_http_headers: envHeaders } : {}), ...(bearer ? { bearer_token_env_var: bearer } : {}) } };
  }
  const vars: string[] = e.args?.some((a) => a.includes("$AGENTNET_TOKEN_FILE")) ? ["AGENTNET_TOKEN_FILE"] : [], env: Record<string, string> = {}, aliases: string[] = [];
  for (const [n, v] of Object.entries(e.env ?? {})) {
    const ref = /^\$\{([A-Za-z_]\w*)\}$/.exec(v);
    if (ref) {
      if (!/^[A-Za-z_]\w*$/.test(n) || !keys.has(ref[1]!)) return { why: "its environment key is not available" };
      vars.push(ref[1]!); if (n !== ref[1]) aliases.push(`export ${n}="$${ref[1]}"`);
    } else if (keys.has(n)) vars.push(n);
    else if (/\$\{|\$[A-Z_]/.test(v)) return { why: "its environment value needs expansion" };
    else env[n] = v;
  }
  if (aliases.length && !e.command) return { why: "a server with no command" };
  return { entry: { command: aliases.length ? "sh" : e.command, ...(aliases.length ? { args: ["-c", `${aliases.join("; ")}; exec "$@"`, "--", e.command, ...(e.args ?? [])] } : e.args?.length ? { args: e.args } : {}), ...(vars.length ? { env_vars: [...new Set(vars)] } : {}), ...(Object.keys(env).length ? { env } : {}) } };
}

export interface SetupDeps extends ConfigDeps { bun?: string }

/** Write the bundle into the agent's CODEX_HOME and install it with codex's own commands. Run after prepareCodexConfig (which wrote config.toml and the bridge plugin). */
export async function applyCodexSetup(agent: string, bundle: SetupBundle, deps: SetupDeps = {}): Promise<SetupReport> {
  const dir = deps.dir ?? providerDir(agent, "codex"), repo = deps.repo ?? REPO, bun = deps.bun ?? process.execPath, bin = deps.bin ?? codexBinary();
  const market = join(dir, "agentnet-bridge", "codex"), pkg = join(market, SETUP_PLUGIN), marketFile = join(market, ".agents", "plugins", "marketplace.json");
  // plugin:false (a protocol runtime): prepareCodexConfig wrote no bridge plugin, so the setup plugin gets a marketplace of its own and carries no hooks (the runner reports turns).
  const noBridge = deps.plugin === false;
  if (!existsSync(marketFile)) {
    if (!noBridge) throw new Error(`codex setup: ${marketFile} is missing: run prepareCodexConfig first`);
    mkdirSync(dirname(marketFile), { recursive: true });
    writeFileSync(marketFile, JSON.stringify({ name: "agentnet-local", plugins: [] }, null, 2) + "\n");
  }
  const applied = emptyApplied(), dropped: SetupReport["dropped"] = [], files: string[] = [];
  const keys = new Set(bundle.keys);

  rmSync(pkg, { recursive: true, force: true });
  mkdirSync(join(pkg, ".codex-plugin"), { recursive: true });
  // skills: a copy of each folder (a link would follow the owner's files)
  const skills = { ...bundle.skills, ...bundle.lifted.skills };
  for (const [name, from] of Object.entries(skills)) {
    if (!existsSync(join(from, "SKILL.md"))) { dropped.push({ part: "skills", item: name, why: `no SKILL.md in ${from}` }); continue; }
    cpSync(from, join(pkg, "skills", name), { recursive: true, dereference: true }); applied.skills.push(name);
  }
  // MCP servers
  const servers: Record<string, unknown> = {};
  for (const [name, e] of Object.entries({ ...bundle.mcpServers, ...bundle.lifted.mcpServers })) {
    const r = mcpEntry(e, keys);
    if (r.entry) { servers[name] = r.entry; applied.mcpServers.push(name); } else dropped.push({ part: "mcpServers", item: `mcp ${name}`, why: r.why! });
  }
  writeFileSync(join(pkg, ".mcp.json"), JSON.stringify({ mcpServers: servers }, null, 2) + "\n");
  // hooks: every command runs behind the bridge shim
  const hooks: Record<string, unknown[]> = {}, all: SetupHooks = {};
  for (const src of [bundle.hooks, bundle.lifted.hooks]) for (const [ev, gs] of Object.entries(src)) all[ev] = [...(all[ev] ?? []), ...gs];
  for (const [ev, groups] of Object.entries(all)) {
    if (noBridge) { dropped.push({ part: "hooks", item: ev, why: "the runner reports turns itself: no hooks in a protocol agent" }); continue; }
    if (!CODEX_EVENTS.includes(ev)) { dropped.push({ part: "hooks", item: ev, why: "codex has no such event" }); continue; }
    for (const g of groups) {
      const hs = g.hooks.flatMap((h) => {
        if (h.type !== "command" || !h.command) { dropped.push({ part: "hooks", item: `${ev} ${h.type}`, why: "only command hooks run" }); return []; }
        return [{ type: "command", command: `${shq(bun)} ${shq(join(bridgeDir(repo), "hook.ts"))} codex run -- ${h.command}`, ...(h.timeout ? { timeout: h.timeout } : {}) }];
      });
      if (hs.length) { (hooks[ev] ??= []).push({ ...(g.matcher ? { matcher: g.matcher } : {}), hooks: hs }); applied.hooks.push(g.matcher ? `${ev} ${g.matcher}` : ev); }
    }
  }
  const hasHooks = Object.keys(hooks).length > 0;
  if (hasHooks) { mkdirSync(join(pkg, "hooks"), { recursive: true }); writeFileSync(join(pkg, "hooks", "hooks.json"), JSON.stringify({ hooks }, null, 2) + "\n"); }
  writeFileSync(join(pkg, ".codex-plugin", "plugin.json"), JSON.stringify({ name: SETUP_PLUGIN, version: "1.0.0", description: `the setup of ${bundle.agent}`, skills: "./skills/", mcpServers: "./.mcp.json", ...(hasHooks ? { hooks: "./hooks/hooks.json" } : {}) }, null, 2) + "\n");
  if (!existsSync(join(pkg, "skills"))) mkdirSync(join(pkg, "skills"));
  files.push(pkg);
  // marketplace: the bridge's own file gets a second plugin
  const mj = JSON.parse(readFileSync(marketFile, "utf8")) as { plugins: { name: string }[] };
  mj.plugins = [...mj.plugins.filter((p) => p.name !== SETUP_PLUGIN), { name: SETUP_PLUGIN, source: { source: "local", path: `./${SETUP_PLUGIN}` } } as never];
  writeFileSync(marketFile, JSON.stringify(mj, null, 2) + "\n");
  await must(bin, ["plugin", "marketplace", "add", market], dir);
  await must(bin, ["plugin", "add", SETUP_PLUGIN_ID, "--json"], dir);
  if (hasHooks) await trustPluginHooks(dir, bin, SETUP_PLUGIN_ID);
  applied.plugins.push(SETUP_PLUGIN);

  // permissions: rules/agentnet.rules
  const rules = rulesOf(bundle.permissions), rf = join(dir, "rules", "agentnet.rules");
  if (rules.count) { mkdirSync(dirname(rf), { recursive: true }); writeFileSync(rf, rules.text); files.push(rf); applied.permissions.push(`${rules.count} prefix rules`); }
  else rmSync(rf, { force: true });
  dropped.push(...rules.dropped);
  // rules text: a block of the agent's system-level instructions (codexInstructions.ts)
  const text = bundle.rules.text.trim();
  const af = setInstructions(dir, (old) => (text ? setInstructionBlock(old, text, SETUP_PLUGIN) : old.replace(/<!-- agentnet-setup:begin -->[\s\S]*?<!-- agentnet-setup:end -->\n?/, "")));
  if (text) { files.push(af); applied.rules.push(...(bundle.rules.files.length ? bundle.rules.files : ["rules"])); }

  for (const p of SETUP_PARTS) applied[p] = [...new Set(applied[p])];
  return { applied, dropped, files, visible: visibleOf() };
}

/** What Codex still shows beyond the bundle (12.1 Codex row, from the probe). */
export function visibleOf(): string[] {
  return [
    "start-folder skills added after the start: each skill found at start is shut by path, a later one shows",
    ...(existsSync("/etc/codex") ? ["/etc/codex config and skills: present on this machine, no switch shuts it"] : []),
    "start-folder skills shut by path still list, with enabled=false",
    "codex_apps, the built-in apps connector, in the app-server MCP status (0 tools without a login)",
    "cloud-managed or admin config of the account, if any: not verified",
  ];
}

const shq = (s: string) => (/^[A-Za-z0-9_./:@%+=,-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
async function must(bin: string, args: string[], home: string): Promise<void> {
  const p = Bun.spawn([bin, ...args], { env: { ...process.env, CODEX_HOME: home } as Record<string, string>, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => p.kill(), 90_000);
  try {
    const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    if ((await p.exited) !== 0) throw new Error(`codex ${args.slice(0, 3).join(" ")} failed: ${`${o}\n${e}`.trim().split("\n").slice(-2).join(" ").slice(0, 300)}`);
  } finally { clearTimeout(timer); }
}
