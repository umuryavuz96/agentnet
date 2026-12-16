// Install the agentnet bridge (plugin/codex, plugin/gemini) into one agent's CLI home with the CLI's own commands.
// Design: docs/plans/codex-gemini-adapters.md section 14 (B7, X2, G2); research: docs/research/codex-gemini-plugins.md.
// The package folders in the repo hold __BUN__ and __BRIDGE__ placeholders. Each install renders a copy into
// <home>/agentnet-bridge/<cli> with the real paths of this checkout, then installs that copy. Both installs can run again.
//   Codex:  codex plugin marketplace add <copy>; codex plugin add agentnet@agentnet-local; then the plugin's hooks are untrusted until
//           their hashes are in config.toml. The hashes come from `codex app-server` hooks/list and are written as [hooks.state."<key>"].
//           The bypass flag (--dangerously-bypass-hook-trust) is never used.
//   Gemini: gemini extensions install <copy> --consent --skip-settings, with GEMINI_CLI_TRUST_WORKSPACE=true (else it asks on a tty).
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { renderInstructions } from "../core/instructions";
import { bridgeDir, pluginPackageDir } from "../core/layout";
import { INSTRUCTION_FILES, INSTRUCTION_STYLES } from "./instructions";

export const CODEX_PLUGIN_ID = "agentnet@agentnet-local";
const STAMP = "agentnet-bridge";

export interface InstallDeps {
  codexBin?: string;
  geminiBin?: string;
  /** absolute path of bun, written into the MCP and hook commands (default: the bun that runs this) */
  bun?: string;
}
type Paths = { bun: string; bridge: string; shell?: boolean };
const REPO = resolve(import.meta.dir, "../..");

/** Run a CLI to the end (stdin closed, 90 s limit). */
async function run(bin: string, args: string[], env: Record<string, string>): Promise<{ code: number; out: string }> {
  const p = Bun.spawn([bin, ...args], { env: { ...process.env, ...env } as Record<string, string>, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => p.kill(), 90_000);
  try {
    const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { code: await p.exited, out: `${o}\n${e}`.replace(/\x1b\[[0-9;]*m/g, "").trim() };
  } finally { clearTimeout(timer); }
}
const must = async (bin: string, args: string[], env: Record<string, string>) => {
  const r = await run(bin, args, env);
  if (r.code !== 0) throw new Error(`${basename(bin)} ${args.slice(0, 3).join(" ")} failed (${r.code}): ${r.out.split("\n").slice(-3).join(" ").slice(0, 300)}`);
  return r;
};

const shq = (s: string) => (/^[A-Za-z0-9_./:@%+=,-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
const fill = (v: unknown, p: Paths, shell: boolean): unknown => {
  if (typeof v === "string") return v.replace(/__BUN__/g, shell ? shq(p.bun) : p.bun).replace(/__BRIDGE__/g, shell ? shq(p.bridge) : p.bridge);
  if (Array.isArray(v)) return v.map((x) => fill(x, p, shell));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, p, shell || (k === "command" && p.shell === true))]));
  return v;
};

/** Copy a package folder to `out` (replaced whole), filling the placeholders of every .json file. Hook commands run in a shell: their paths are quoted. */
export function renderPackage(src: string, out: string, p: Paths) {
  rmSync(out, { recursive: true, force: true });
  const walk = (from: string, to: string) => {
    mkdirSync(to, { recursive: true });
    for (const f of readdirSync(from)) {
      const a = join(from, f), b = join(to, f);
      if (statSync(a).isDirectory()) walk(a, b);
      else if (f.endsWith(".json")) writeFileSync(b, JSON.stringify(fill(JSON.parse(readFileSync(a, "utf8")), { ...p, shell: f === "hooks.json" }, false), null, 2) + "\n");
      else copyFileSync(a, b);
    }
  };
  walk(src, out);
}

/** config.toml text with a [hooks.state."<key>"] table per entry: an old table of the same key is replaced, other text stays. Same input, same output. */
export function setHookTrust(toml: string, entries: { key: string; hash: string; contentHash: string }[]): string {
  const heads = new Set(entries.map((e) => `[hooks.state.${JSON.stringify(e.key)}]`));
  const kept: string[] = [];
  let skip = false;
  for (const line of toml.split("\n")) {
    if (line.startsWith("[")) skip = heads.has(line.trim());
    else if (line.startsWith("#")) skip = false; // a comment (the managed block's marker) ends the table before it
    if (!skip) kept.push(line);
  }
  const base = kept.join("\n").trimEnd();
  const tables = entries.map((e) => `[hooks.state.${JSON.stringify(e.key)}]\ntrusted_hash = ${JSON.stringify(e.hash)}\ntrusted_content_hash = ${JSON.stringify(e.contentHash)}\n`).join("\n");
  return (base ? base + "\n\n" : "") + tables;
}

/** The hooks of one plugin as `codex app-server` lists them (hooks/list over stdio JSON-RPC). The server is killed by pid when done. */
export async function listHooks(bin: string, home: string, pluginId: string): Promise<{ key: string; hash: string; contentHash: string }[]> {
  const p = Bun.spawn([bin, "app-server"], { env: { ...process.env, CODEX_HOME: home } as Record<string, string>, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  const send = (o: object) => { p.stdin.write(JSON.stringify(o) + "\n"); p.stdin.flush(); };
  const timer = setTimeout(() => p.kill(), 30_000);
  try {
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "agentnet-bridge-install", version: "1" } } });
    const dec = new TextDecoder(); let buf = "";
    for await (const chunk of p.stdout as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(chunk, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let m: any; try { m = JSON.parse(line); } catch { continue; }
        if (m.id === 1) { send({ method: "initialized" }); send({ id: 2, method: "hooks/list", params: { cwds: [home] } }); }
        if (m.id === 2) {
          if (m.error) throw new Error(`codex app-server hooks/list failed: ${String(m.error.message ?? "").slice(0, 200)}`);
          const hooks = ((m.result?.data ?? []) as { hooks?: any[] }[]).flatMap((d) => d.hooks ?? []).filter((h) => h.pluginId === pluginId && typeof h.key === "string" && typeof h.currentHash === "string");
          return hooks.map((h) => { const [hash, contentHash] = String(h.currentHash).split("/"); return { key: h.key as string, hash: hash!, contentHash: contentHash ?? "" }; });
        }
      }
    }
    throw new Error("codex app-server ended before it listed the hooks");
  } finally { clearTimeout(timer); try { p.kill(); } catch { /* gone */ } }
}

/** `old` with the block `name` (default agentnet; the setup writer uses agentnet-setup) set to `body`: an old block is replaced, text around it stays. Same input, same output. */
export function setInstructionBlock(old: string, body: string, name = "agentnet"): string {
  const BLOCK = [`<!-- ${name}:begin -->`, `<!-- ${name}:end -->`] as const;
  const a = old.indexOf(BLOCK[0]), b = old.indexOf(BLOCK[1]);
  const block = `${BLOCK[0]}\n${body.trim()}\n${BLOCK[1]}\n`;
  if (a >= 0 && b > a) return old.slice(0, a) + block + old.slice(b + BLOCK[1].length).replace(/^\n/, "");
  return old.trim() ? old.trimEnd() + "\n\n" + block : block;
}

/** Trust the hooks of one installed plugin: ask `codex app-server` for their hashes and write a [hooks.state."<key>"] table each into config.toml.
 *  The bridge install and the setup writer share this one call. Throws when the plugin lists no hooks and `needHooks` is set. */
export async function trustPluginHooks(codexHome: string, bin: string, pluginId: string, needHooks = true): Promise<number> {
  const hooks = await listHooks(bin, codexHome, pluginId);
  if (!hooks.length) { if (needHooks) throw new Error(`codex lists no hooks for the ${pluginId.split("@")[0]} plugin`); return 0; }
  const file = join(codexHome, "config.toml"), old = existsSync(file) ? readFileSync(file, "utf8") : "";
  const next = setHookTrust(old, hooks);
  if (next !== old) writeFileSync(file, next, { mode: 0o600 });
  return hooks.length;
}

/** Install the agentnet Codex plugin into `codexHome` (CODEX_HOME of one agent) from the repo checkout, then trust its hooks. */
export async function installCodexPlugin(codexHome: string, repo: string = REPO, deps: InstallDeps = {}): Promise<void> {
  const bin = deps.codexBin ?? "codex", env = { CODEX_HOME: codexHome }, dir = join(codexHome, STAMP, "codex");
  renderPackage(pluginPackageDir(repo, "codex"), dir, { bun: deps.bun ?? process.execPath, bridge: bridgeDir(repo) });
  await must(bin, ["plugin", "marketplace", "add", dir], env);
  await must(bin, ["plugin", "add", CODEX_PLUGIN_ID, "--json"], env);
  const agents = join(codexHome, INSTRUCTION_FILES.codex), mine = renderInstructions(INSTRUCTION_STYLES.codex).text;
  const prev = existsSync(agents) ? readFileSync(agents, "utf8") : "", nextAgents = setInstructionBlock(prev, mine);
  if (nextAgents !== prev) writeFileSync(agents, nextAgents);
  await trustPluginHooks(codexHome, bin, CODEX_PLUGIN_ID);
}

/** Install the agentnet Gemini extension into `geminiHome` (GEMINI_CLI_HOME of one agent) from the repo checkout. */
export async function installGeminiExtension(geminiHome: string, repo: string = REPO, deps: InstallDeps = {}): Promise<void> {
  const bin = deps.geminiBin ?? "gemini", env = { GEMINI_CLI_HOME: geminiHome, GEMINI_CLI_TRUST_WORKSPACE: "true" }, dir = join(geminiHome, STAMP, "gemini");
  renderPackage(pluginPackageDir(repo, "gemini"), dir, { bun: deps.bun ?? process.execPath, bridge: bridgeDir(repo) });
  writeFileSync(join(dir, INSTRUCTION_FILES.gemini), renderInstructions(INSTRUCTION_STYLES.gemini).text);
  // The CLI refuses a second install ("already installed, uninstall it first"): an installed copy is replaced, so a changed package takes effect.
  if (existsSync(join(geminiHome, ".gemini", "extensions", "agentnet"))) await must(bin, ["extensions", "uninstall", "agentnet"], env);
  await must(bin, ["extensions", "install", dir, "--consent", "--skip-settings"], env);
}
