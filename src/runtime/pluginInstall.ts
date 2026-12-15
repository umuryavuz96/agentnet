// "Use agentnet in terminal sessions": install the agentnet plugin into the owner's own Claude Code, the supported way.
// The app's folder is a local marketplace (.claude-plugin/marketplace.json, plugin source ./plugin/claude), so this runs
//   claude plugin marketplace add <app folder> --scope user      then      claude plugin install agentnet@agentnet --scope user
// and an update is `marketplace update` + `plugin update`. Docs: https://code.claude.com/docs/en/discover-plugins and
// https://code.claude.com/docs/en/plugin-marketplaces (local directory marketplaces; plugins are copied to ~/.claude/plugins/cache).
// Nothing here runs until the owner clicks Install (or types `agentnet plugin install`); only a copy that was installed this way is kept current.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Context, Hono } from "hono";
import { audit } from "../core/logger";
import { logEvent } from "../core/logger";
import { problem, type Env } from "../core/http";
import { setupSeams, widenPath } from "../net/setup";
import { pluginSource } from "./pluginDir";

export const MARKET = "agentnet", PLUGIN_ID = "agentnet@agentnet";
const REPO = resolve(import.meta.dir, "../..");
export type Run = (args: string[]) => Promise<{ code: number; out: string }>;
export interface Deps { repo: string; run: Run; claude: string | null }
export type State = "no-claude" | "not-installed" | "current" | "update" | "moved" | "disabled";
export interface Status { state: State; claude: boolean; installed: boolean; installedVersion: string | null; appVersion: string | null; marketplacePath: string | null; appPath: string; enabled: boolean }
export class PluginInstallError extends Error { constructor(readonly code: "no-claude" | "failed", message: string) { super(message); } }

/** Run claude with the given arguments (scratch `env` for tests). A stuck call is killed after 90 s. */
export const realRun = (bin: string, env: Record<string, string | undefined> = process.env): Run => async (args) => {
  const p = Bun.spawn([bin, ...args], { env: env as Record<string, string>, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => p.kill(), 90_000);
  try {
    const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { code: await p.exited, out: `${o}\n${e}` };
  } finally { clearTimeout(timer); }
};
function resolveDeps(o: Partial<Deps> = {}): Deps {
  widenPath();
  const claude = o.claude !== undefined ? o.claude : setupSeams.deps.which("claude");
  return { repo: o.repo ?? REPO, claude, run: o.run ?? realRun(claude ?? "claude") };
}
const same = (a: string, b: string) => { const r = (p: string) => { try { return realpathSync(p); } catch { return resolve(p); } }; return r(a) === r(b); };
const appVersionOf = (repo: string): string | null => { try { return String(JSON.parse(readFileSync(join(pluginSource(repo), ".claude-plugin", "plugin.json"), "utf8")).version) || null; } catch { return null; } };
const jsonList = (out: string): Record<string, unknown>[] => {
  const i = out.indexOf("["); if (i < 0) return [];
  try { const v = JSON.parse(out.slice(i, out.lastIndexOf("]") + 1)); return Array.isArray(v) ? v : []; } catch { return []; }
};
const brief = (out: string) => out.split("\n").map((l) => l.replace(/\x1b\[[0-9;]*m/g, "").trim()).filter(Boolean).slice(-3).join(" ").slice(0, 300);

let chain: Promise<unknown> = Promise.resolve();
/** One change at a time: two clicks never interleave their claude calls. */
const serial = <T>(fn: () => Promise<T>): Promise<T> => { const r = chain.then(fn, fn); chain = r.catch(() => {}); return r; };

async function claudeJson(d: Deps, args: string[]): Promise<Record<string, unknown>[]> {
  const r = await d.run(args);
  if (r.code !== 0) throw new PluginInstallError("failed", `claude ${args.slice(0, 3).join(" ")} failed: ${brief(r.out)}`);
  return jsonList(r.out);
}
async function claudeDo(d: Deps, args: string[]): Promise<void> {
  const r = await d.run(args);
  if (r.code !== 0) throw new PluginInstallError("failed", `claude ${args.slice(0, 3).join(" ")} failed: ${brief(r.out)}`);
}

/** Read-only look: is the plugin installed in the owner's Claude Code, at which version, and from which folder. */
export async function pluginStatus(o: Partial<Deps> = {}): Promise<Status> {
  const d = resolveDeps(o), appVersion = appVersionOf(d.repo);
  const base = { appVersion, appPath: d.repo, claude: !!d.claude, installed: false, installedVersion: null, marketplacePath: null, enabled: false };
  if (!d.claude) return { ...base, state: "no-claude" };
  const [plugins, markets] = [await claudeJson(d, ["plugin", "list", "--json"]), await claudeJson(d, ["plugin", "marketplace", "list", "--json"])];
  const p = plugins.find((x) => x.id === PLUGIN_ID && (x.scope ?? "user") === "user"), m = markets.find((x) => x.name === MARKET);
  const marketplacePath = typeof m?.path === "string" ? m.path : typeof m?.installLocation === "string" ? m.installLocation : null;
  const installedVersion = p && typeof p.version === "string" ? p.version : null, enabled = !!p && p.enabled !== false;
  const st = { ...base, installed: !!p, installedVersion, marketplacePath, enabled };
  if (!p) return { ...st, state: "not-installed" };
  if (!marketplacePath || !same(marketplacePath, d.repo)) return { ...st, state: "moved" };
  if (installedVersion !== appVersion) return { ...st, state: "update" };
  return { ...st, state: enabled ? "current" : "disabled" };
}

/** One line for the CLI. */
export const statusText = (st: Status): string => ({
  "no-claude": "Claude Code is not installed on this machine.",
  "not-installed": `Not installed. Run: agentnet plugin install (the app ships plugin ${st.appVersion ?? "?"}).`,
  current: `Installed, version ${st.installedVersion}, from ${st.appPath}. Terminal claude sessions load it.`,
  update: `Installed ${st.installedVersion}, the app ships ${st.appVersion}. Run: agentnet plugin install`,
  moved: `Installed, but from ${st.marketplacePath ?? "another folder"}; this app is at ${st.appPath}. Run: agentnet plugin install`,
  disabled: "Installed but switched off in Claude Code. Run: agentnet plugin install",
} as Record<State, string>)[st.state];

/** Make the plugin installed and current: marketplace on this app's folder, plugin installed, updated, enabled. Idempotent. */
export function installPlugin(o: Partial<Deps> = {}): Promise<Status> {
  return serial(async () => {
    const d = resolveDeps(o);
    if (!d.claude) throw new PluginInstallError("no-claude", "Claude Code is not installed on this machine. Install it first (Setup), then try again.");
    let st = await pluginStatus(d);
    if (st.state === "current") return st;
    if (st.marketplacePath && !same(st.marketplacePath, d.repo)) { await claudeDo(d, ["plugin", "marketplace", "remove", MARKET]); st = await pluginStatus(d); } // the app moved: forget the old folder (this also drops the plugin copy)
    if (!st.marketplacePath) await claudeDo(d, ["plugin", "marketplace", "add", d.repo, "--scope", "user"]);
    if (!st.installed) await claudeDo(d, ["plugin", "install", PLUGIN_ID, "--scope", "user"]);
    else if (st.installedVersion !== st.appVersion) { await claudeDo(d, ["plugin", "marketplace", "update", MARKET]); await claudeDo(d, ["plugin", "update", PLUGIN_ID, "--scope", "user"]); }
    else if (!st.enabled) await claudeDo(d, ["plugin", "enable", PLUGIN_ID, "--scope", "user"]);
    return pluginStatus(d);
  });
}

/** Take the plugin and its marketplace entry out of the owner's Claude Code again. Nothing installed is fine. */
export function uninstallPlugin(o: Partial<Deps> = {}): Promise<Status> {
  return serial(async () => {
    const d = resolveDeps(o);
    if (!d.claude) throw new PluginInstallError("no-claude", "Claude Code is not installed on this machine.");
    const st = await pluginStatus(d);
    if (st.installed) await claudeDo(d, ["plugin", "uninstall", PLUGIN_ID, "--scope", "user"]);
    if (st.marketplacePath) await claudeDo(d, ["plugin", "marketplace", "remove", MARKET]);
    return pluginStatus(d);
  });
}

/** At server start: a copy the owner installed here follows the app (new version, moved folder, switched off). Never installs a new one. */
export async function syncPluginInstall(o: Partial<Deps> = {}): Promise<State> {
  const st = await pluginStatus(o);
  if (st.state !== "update" && st.state !== "moved" && st.state !== "disabled") return st.state;
  const after = await installPlugin(o);
  logEvent("info", "terminal plugin brought up to date", { from: st.installedVersion, to: after.installedVersion, was: st.state });
  return after.state;
}

export function pluginInstallRoutes(api: Hono<Env>, o: Partial<Deps> = {}) {
  const fail = (c: Context<Env>, e: unknown) => e instanceof PluginInstallError && e.code === "no-claude" ? problem(c, 409, "Can't do that", e.message, { code: "no-claude" }) : problem(c, 422, "Can't do that", (e as Error).message, { code: "failed" });
  api.get("/agentnet/plugin-install", async (c) => { try { return c.json(await pluginStatus(o)); } catch (e) { return fail(c, e); } });
  api.post("/agentnet/plugin-install", async (c) => {
    try { const st = await installPlugin(o); audit(c.get("actor"), "agentnet.plugin-install", st.state, "ok", c.get("trace")); return c.json(st); }
    catch (e) { audit(c.get("actor"), "agentnet.plugin-install", "", "failed", c.get("trace")); return fail(c, e); }
  });
  api.post("/agentnet/plugin-install/uninstall", async (c) => {
    try { const st = await uninstallPlugin(o); audit(c.get("actor"), "agentnet.plugin-uninstall", st.state, "ok", c.get("trace")); return c.json(st); }
    catch (e) { audit(c.get("actor"), "agentnet.plugin-uninstall", "", "failed", c.get("trace")); return fail(c, e); }
  });
}
