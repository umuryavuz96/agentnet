import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, rmdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { ROOT } from "../core/config";
import { defaultConfigDir, userStateFile } from "../core/layout";
import { agentsDir, BASIC_ENV, isKeys } from "./agentEnv";
import { pluginManifestDir, userRulesFile } from "../runtime/setupSource";
import { DENY_HOME_DIRS, DENY_HOME_FILES, DENY_NAMES, sha256File, writeAtomic } from "./adopt-safe";
import { readSharedKeys, sharedKeysFile } from "./sharedKeys";

type Obj = Record<string, unknown>;
export interface MovePaths { home: string; source: string; agents: string; root: string }
export interface MoveItem { id: string; name: string; kind: string; canMove: boolean; why?: string; keys?: string[] }
type Item = MoveItem & { value?: unknown; files?: { source: string; dest: string }[]; group?: string };
type Entry = { target: string; backup: string | null; before: string | null; after: string };
const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);
const obj = (x: unknown): Obj => x && typeof x === "object" && !Array.isArray(x) ? x as Obj : {};
const read = (p: string): Obj => { try { return obj(JSON.parse(readFileSync(p, "utf8"))); } catch { return {}; } };
const badJson = (p: string) => { if (!existsSync(p)) return false; try { const x = JSON.parse(readFileSync(p, "utf8")); return !x || typeof x !== "object" || Array.isArray(x); } catch { return true; } };
const names = (p: string) => { try { return readdirSync(p).sort(); } catch { return []; } };
const plain = (s: string) => /^[A-Za-z0-9][\w.@-]*$/.test(s);
const hash = (x: string) => createHash("sha256").update(x).digest("hex");
export const movePaths = (): MovePaths => { const home = process.env.AGENTNET_REAL_HOME ?? homedir(); return { home, source: defaultConfigDir(home), agents: agentsDir(), root: ROOT }; };
const stateDir = (p: MovePaths) => join(p.root, "setup-move");
const basePath = (p: MovePaths) => join(p.agents, "base", "setup.json");
const catalogPath = (p: MovePaths) => join(p.agents, "library", "servers.json");
const blocked = (path: string, root: string) => { const anchor = resolve(root); for (let d = resolve(path); d === anchor || d.startsWith(anchor + sep); d = dirname(d)) { try { if (lstatSync(d).isSymbolicLink()) return true; } catch { /* missing parent */ } } return false; };
const ruleFiles = (dir: string): string[] => names(dir).flatMap((n) => { const p = join(dir, n); try { const s = lstatSync(p); return s.isDirectory() ? ruleFiles(p) : n.endsWith(".md") ? [p] : []; } catch { return []; } });
const filesIn = (source: string, dest: string): { source: string; dest: string }[] | null => {
  const out: { source: string; dest: string }[] = [];
  const walk = (s: string, d: string): boolean => {
    const st = lstatSync(s); if (st.isSymbolicLink() || DENY_NAMES.some((re) => re.test(basename(s))) || [".ssh", ".aws", ".gnupg", "Keychains"].includes(basename(s))) return false;
    if (st.isDirectory()) return names(s).every((n) => walk(join(s, n), join(d, n)));
    if (!st.isFile() || DENY_NAMES.some((re) => re.test(basename(s)))) return false;
    out.push({ source: s, dest: d }); return true;
  };
  try { return walk(source, dest) ? out : null; } catch { return null; }
};
const linkedSkill = (path: string, dest: string, p: MovePaths) => {
  try {
    if (!lstatSync(path).isSymbolicLink()) return filesIn(path, dest);
    const linkTarget = resolve(dirname(path), readlinkSync(path)), lexical = relative(resolve(p.home), linkTarget);
    if (!lexical || lexical === ".." || lexical.startsWith(".." + sep) || blocked(linkTarget, p.home)) return null;
    const home = realpathSync(p.home), target = realpathSync(path), rel = relative(home, target);
    if (!rel || rel.startsWith(".." + sep) || rel === ".." || rel.split(sep).some((n) => DENY_NAMES.some((r) => r.test(n)))) return null;
    if ([...DENY_HOME_DIRS, ...DENY_HOME_FILES].some((d) => rel === d || rel.startsWith(d + sep))) return null;
    return filesIn(target, dest);
  } catch { return null; }
};
const suspiciousWord = (s: string) => {
  if (/^(?:sk-|gh[pousr]_|glpat-|xox[baprs]-|AKIA|ASIA|eyJ[A-Za-z0-9_-]+\.)/i.test(s)) return true;
  if (/^(?:https?:\/\/|\/|\.\.?\/|@[^/]+\/)/.test(s) || /^[\w.-]+\/[\w./@-]+$/.test(s) || /^v?\d+(?:\.\d+)*(?:[-+][\w.-]+)?$/.test(s)) return false;
  return s.length >= 20 && /[A-Za-z]/.test(s) && /\d/.test(s) && /^[A-Za-z0-9_=-]+$/.test(s);
};
const unsafeArgs = (x: unknown, command: unknown) => {
  if (x === undefined) return false; if (!Array.isArray(x) || x.some((v) => typeof v !== "string")) return true;
  let secretFlag = false, packagePending = typeof command === "string" && /(?:^|\/)(?:npx|uvx)$/.test(command);
  for (const arg of x as string[]) {
    if (secretFlag || /authorization\s*[:=]|"(?:key|token|secret|password|auth)"\s*:/i.test(arg)) return true;
    const isPackage = packagePending && !arg.startsWith("-"); if (isPackage) packagePending = false;
    if (/^(?:sk-|gh[pousr]_|glpat-|xox[baprs]-|AKIA|ASIA)/i.test(arg) || (!isPackage && suspiciousWord(arg))) return true;
    const m = /^(--?[\w-]*(?:key|token|secret|password|auth)[\w-]*)(?:=(.*))?$/i.exec(arg);
    if (m) { if (m[2] !== undefined) return true; secretFlag = true; }
  }
  return false;
};
const unsafeUrl = (v: unknown) => {
  if (v === undefined) return false; if (typeof v !== "string") return true;
  try { const u = new URL(v); return !["http:", "https:"].includes(u.protocol) || !!u.username || !!u.password || [...u.searchParams].some(([k, x]) => /key|token|secret|password|auth/i.test(k) || suspiciousWord(x)) || u.pathname.split("/").some(suspiciousWord); } catch { return true; }
};
const scopedRule = (s: string) => /^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(s)?.[1]?.split(/\r?\n/).some((l) => /^\s*paths\s*:/.test(l)) ?? false;
const expandedGuide = (file: string, p: MovePaths): { text: string; files: string[]; why?: string } => {
  const files: string[] = [], active = new Set<string>();
  const expand = (f: string): string => {
    const root = realpathSync(p.source), actual = realpathSync(f);
    if (!actual.startsWith(root + sep) || blocked(f, p.source) || DENY_NAMES.some((r) => r.test(basename(f))) || active.has(actual)) throw new Error(basename(f));
    const text = readFileSync(f, "utf8"); if (scopedRule(text)) throw new Error(basename(f));
    active.add(actual); files.push(f);
    const result = text.replace(/(^|\s)@([^\s]+\.md)(?=\s|$)/gm, (_m, pre: string, name: string) => {
      const target = resolve(dirname(f), name); try { return pre + expand(target); } catch { throw new Error(basename(name)); }
    });
    active.delete(actual); return result;
  };
  try { return { text: expand(file), files }; } catch (e) { return { text: "", files, why: `Cannot copy import ${basename((e as Error).message)}. Keep it inside the setup folder.` }; }
};
const item = (kind: string, name: string, extra: Partial<Item> = {}): Item => ({ id: `${kind}:${name}`, kind, name, canMove: true, ...extra });
const unavailable = (why: string) => ({ canMove: false, why });
function scan(p: MovePaths): Item[] {
  const out: Item[] = [], base = read(basePath(p)), catalog = read(catalogPath(p)), main = read(join(p.source, "settings.json")), local = read(join(p.source, "settings.local.json"));
  const settings = { ...main, ...local, permissions: { ...obj(main.permissions), ...obj(local.permissions) }, hooks: { ...obj(main.hooks), ...obj(local.hooks) }, mcpServers: { ...obj(main.mcpServers), ...obj(local.mcpServers) }, enabledPlugins: { ...obj(main.enabledPlugins), ...obj(local.enabledPlugins) } }, available = readSharedKeys(p.root);
  const addDir = (kind: string, src: string, dst: string, required: string) => {
    for (const n of names(src)) {
      if (!plain(n) || !existsSync(join(src, n, required))) continue;
      const target = join(dst, n), files = kind === "skill" ? linkedSkill(join(src, n), target, p) : filesIn(join(src, n), target);
      out.push(item(kind, n, { files: files ?? [], ...(existsSync(target) || blocked(target, p.agents) ? unavailable("A file with this name already exists in your library.") : !files ? unavailable("The folder contains a link or a private file.") : `${kind}s` in base ? unavailable("Your base already has this list. Keep it and add this item there yourself.") : {}) }));
    }
  };
  addDir("skill", join(p.source, "skills"), join(p.agents, "library", "skills"), "SKILL.md");
  const ruleTarget = join(p.agents, "base", "rules.md"), rules = [join(p.source, userRulesFile), ...ruleFiles(join(p.source, "rules"))];
  for (const f of rules) if (existsSync(f)) {
    const fileBlocked = blocked(f, p.source), text = fileBlocked ? "" : readFileSync(f, "utf8"), guide = f === join(p.source, userRulesFile) && !fileBlocked ? expandedGuide(f, p) : null;
    const inputs = guide?.files ?? [f];
    out.push(item("rule", basename(f), { id: `rule:${relative(p.source, f)}`, value: guide?.text ?? text, files: inputs.map((source) => ({ source, dest: ruleTarget })), ...(existsSync(ruleTarget) || fileBlocked || blocked(ruleTarget, p.agents) ? unavailable("Your base rules already exist, or the source is a link.") : scopedRule(text) ? unavailable("It loads only for some files.") : guide?.why ? unavailable(guide.why) : {}) }));
  }
  const servers = { ...obj(read(userStateFile(p.home)).mcpServers), ...obj(settings.mcpServers) };
  for (const [n, raw] of Object.entries(servers)) {
    if (!plain(n) || n === "agentnet") continue;
    const c = obj(raw), env = obj(c.env), headers = obj(c.headers), refs = [...JSON.stringify([c.command, c.args, c.url, c.cwd]).matchAll(/\$\{([A-Za-z_]\w*)\}/g)].map((m) => m[1]!), keys = [...Object.keys(env), ...Object.keys(headers).map((h) => `${n}_${h}`.toUpperCase().replace(/\W/g, "_")).map((k) => /^[A-Za-z_]/.test(k) ? k : `KEY_${k}`), ...refs.filter((k) => !BASIC_ENV.includes(k))], badEnv = Object.entries(env).some(([k, v]) => !isKeys([k]) || typeof v !== "string") || Object.values(headers).some((v) => typeof v !== "string"), missingRef = refs.some((k) => !BASIC_ENV.includes(k) && available[k] === undefined) || [Object.values(env), Object.values(headers)].some((values, group) => values.some((v) => { if (typeof v !== "string" || !v.includes("${")) return false; const ref = (group ? /^(?:Bearer )?\$\{([A-Za-z_]\w*)\}$/i : /^\$\{([A-Za-z_]\w*)\}$/).exec(v); return !ref || available[ref[1]!] === undefined; }));
    const uncertain = (!c.command && !c.url) || (c.headers !== undefined && !isObj(c.headers)) || unsafeArgs(c.args, c.command) || unsafeUrl(c.url) || Object.keys(c).some((k) => !["type", "command", "args", "url", "env", "headers", "cwd"].includes(k));
    out.push(item("server", n, { keys, value: c, ...(n in catalog ? unavailable("Your library already has this tool.") : "servers" in base ? unavailable("Your base already has a tool list. Add it there yourself.") : missingRef ? unavailable("A referenced key is not in the shared key file. Add this tool by hand.") : badEnv || uncertain ? unavailable("This tool may hold a key in its arguments, URL or headers. Add it by hand.") : {}) }));
  }
  for (const [event, groups] of Object.entries(obj(settings.hooks))) {
    if (!Array.isArray(groups)) continue;
    groups.forEach((g, index) => {
      const group = structuredClone(obj(g)), all = Array.isArray(group.hooks) ? group.hooks : [], ours = (h: unknown) => /(?:^|[\/\s"'])agentnet(?:\/|\.|\s|$)|\/agentnet-local\/|\$\{?AGENTNET_/i.test(JSON.stringify(h)), handlers = all.filter((h) => !ours(h)), own = all.length > 0 && handlers.length === 0, hookFiles: { source: string; dest: string }[] = [];
      let unsafe = !Array.isArray(group.hooks); group.hooks = handlers;
      const prefixes = [`${p.source}/hooks/`, `~/${basename(p.source)}/hooks/`, `$HOME/${basename(p.source)}/hooks/`, `\${HOME}/${basename(p.source)}/hooks/`];
      for (const raw of handlers) {
        const h = obj(raw); if (typeof h.command !== "string") { unsafe = true; continue; }
        let command = h.command;
        for (const prefix of prefixes) {
          let at = command.indexOf(prefix);
          while (at >= 0) {
            const rel = /^[A-Za-z0-9_.\/-]+/.exec(command.slice(at + prefix.length))?.[0] ?? "";
            const source = join(p.source, "hooks", rel), dest = join(p.agents, "library", "hooks", rel);
            const files = rel && !rel.split("/").includes("..") ? filesIn(source, dest) : null;
            if (!files || files.length !== 1 || existsSync(dest) || blocked(dest, p.agents)) { unsafe = true; break; }
            hookFiles.push(...files); command = command.slice(0, at) + `$LIBRARY/hooks/${rel}` + command.slice(at + prefix.length + rel.length);
            at = command.indexOf(prefix, at + 1);
          }
        }
        if (command.includes(p.source) || command.includes(`~/${basename(p.source)}`) || command.includes(`$HOME/${basename(p.source)}`)) unsafe = true;
        h.command = command;
      }
      out.push(item("hook", `${event} ${index + 1}`, { group: event, value: group, files: hookFiles, ...(own ? unavailable("agentnet already supplies this hook.") : unsafe ? unavailable("A hook file is missing, private, linked, or already exists. Add it by hand.") : event in obj(base.hooks) ? unavailable("Your base already has hooks for this event.") : {}) }));
    });
  }
  for (const [kind, value] of Object.entries(obj(settings.permissions))) {
    const values = Array.isArray(value) ? value : [value];
    values.forEach((v, index) => {
      const tool = typeof v === "string" && ["allow", "ask", "deny"].includes(kind) ? /^([A-Za-z][\w-]*)/.exec(v)?.[1] : undefined;
      const name = `${kind}${tool ? `: ${tool}` : ""} (${index + 1})`;
      out.push(item("permission", name, { value: v, group: kind, ...(kind in obj(base.permissions) ? unavailable("Your base already has this permission rule.") : {}) }));
    });
  }
  const installed = obj(read(join(p.source, "plugins", "installed_plugins.json")).plugins), enabled = obj(settings.enabledPlugins);
  const pluginNames = new Set<string>();
  for (const id of new Set([...Object.keys(installed), ...Object.keys(enabled)])) {
    const raw = installed[id];
    const entries = Array.isArray(raw) ? raw : [], install = obj(entries[0]).installPath, name = id.split("@")[0] ?? id;
    if (!plain(name) || /agentnet/i.test(id)) continue;
    const duplicate = pluginNames.has(name); pluginNames.add(name);
    const src = typeof install === "string" ? resolve(install) : "", allowed = src.startsWith(resolve(p.source) + sep), dst = join(p.agents, "library", "plugins", name), files = allowed ? filesIn(src, dst) : null;
    out.push(item("plugin", name, { id: `plugin:${id}`, files: files ?? [], ...(duplicate ? unavailable("Another plugin has this name in the library.") : existsSync(dst) || blocked(dst, p.agents) ? unavailable("Your library already has this plugin.") : "plugins" in base ? unavailable("Your base already has a plugin list.") : enabled[id] === false ? unavailable("This plugin is switched off in your existing setup.") : !files || !existsSync(join(src, pluginManifestDir)) ? unavailable("The installed plugin is missing, outside the setup folder, or has private files.") : {}) }));
  }
  if (badJson(basePath(p)) || ["permissions", "hooks"].some((k) => k in base && !isObj(base[k]))) return out.map((i) => ({ ...i, ...unavailable("Your base setup is not valid JSON. Repair it before copying.") }));
  if (badJson(catalogPath(p))) return out.map((i) => i.kind === "server" ? { ...i, ...unavailable("Your tool library is not valid JSON. Repair it before copying.") } : i);
  return out;
}
const publicItem = ({ value: _value, files: _files, group: _group, ...rest }: Item): MoveItem => rest;
const fingerprint = (p: MovePaths, items: Item[]) => hash(JSON.stringify(items.map((i) => [publicItem(i), i.value, i.files?.map((f) => [f.source, existsSync(f.source) ? sha256File(f.source) : null])])) + JSON.stringify(read(basePath(p))) + JSON.stringify(read(catalogPath(p))) + JSON.stringify(readSharedKeys(p.root)));
export function moveCounts(p = movePaths()): Record<string, number> | null {
  try { const data = JSON.parse(readFileSync(join(stateDir(p), "manifest.json"), "utf8")); return isObj(data.counts) ? data.counts as Record<string, number> : null; } catch { return null; }
}
export const hasMoveItems = (p = movePaths()) => scan(p).some((i) => i.canMove);
export function previewMove(p = movePaths()) { const items = scan(p); return { id: fingerprint(p, items), items: items.map(publicItem) }; }
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
export function applyMove(p: MovePaths, id: unknown, chosen: unknown): { ok: boolean; copied?: string[]; kept?: string[]; error?: string } {
  const items = scan(p); if (id !== fingerprint(p, items)) return { ok: false, error: "The setup changed. Preview it again." };
  if (!Array.isArray(chosen) || chosen.some((x) => typeof x !== "string")) return { ok: false, error: "Choose items from the preview." };
  const selected = items.filter((i) => chosen.includes(i.id) && i.canMove), picked = new Set(selected.map((i) => i.id));
  if (chosen.some((x) => !picked.has(x))) return { ok: false, error: "An item cannot be copied. Preview it again." };
  const backup = stateDir(p), manifest = join(backup, "manifest.json"); if (existsSync(manifest)) return { ok: false, error: "Undo the last copy before starting another." };
  const changes = new Map<string, Uint8Array>(), modes = new Map<string, number>(), base = read(basePath(p)), catalog = read(catalogPath(p)), keys = readSharedKeys(p.root), originalKeys = { ...keys }, kept: string[] = [];
  const add = (path: string, data: Uint8Array | string, mode = 0o600) => { if (blocked(path, path.startsWith(resolve(p.agents) + sep) ? p.agents : p.root)) throw new Error("A target contains a link."); changes.set(path, typeof data === "string" ? Buffer.from(data) : data); modes.set(path, mode); };
  try {
    const rules: string[] = [];
    for (const i of selected) {
      if (i.kind === "rule") { rules.push(String(i.value)); continue; }
      if (i.kind === "skill" || i.kind === "plugin") { for (const f of i.files ?? []) { if (existsSync(f.dest)) throw new Error("A library file already exists."); add(f.dest, readFileSync(f.source), statSync(f.source).mode & 0o111 ? 0o700 : 0o600); } (base[`${i.kind}s`] ??= [] as string[]); (base[`${i.kind}s`] as string[]).push(i.name); }
      if (i.kind === "permission") { const perm = obj(base.permissions), group = i.group!; if (["allow", "ask", "deny", "additionalDirectories"].includes(group)) perm[group] = [...(Array.isArray(perm[group]) ? perm[group] as unknown[] : []), i.value]; else perm[group] = i.value; base.permissions = perm; }
      if (i.kind === "hook") { for (const f of i.files ?? []) { if (existsSync(f.dest)) throw new Error("A hook file already exists."); add(f.dest, readFileSync(f.source), statSync(f.source).mode & 0o111 ? 0o700 : 0o600); } const hooks = obj(base.hooks), group = i.group!; hooks[group] = [...(Array.isArray(hooks[group]) ? hooks[group] as unknown[] : []), i.value]; base.hooks = hooks; }
      if (i.kind === "server") {
        const c = structuredClone(obj(i.value)), env = obj(c.env), mapped: Obj = {}, used: string[] = [...JSON.stringify([c.command, c.args, c.url, c.cwd]).matchAll(/\$\{([A-Za-z_]\w*)\}/g)].map((m) => m[1]!).filter((k) => !BASIC_ENV.includes(k));
        for (const [k, v] of Object.entries(env)) {
          const value = String(v), ref = /^\$\{([A-Za-z_]\w*)\}$/.exec(value); let key = ref?.[1] ?? k;
          if (ref && keys[key] === undefined) throw new Error(`Key ${key} is not in the shared key file.`);
          if (!ref) { if (key in keys && keys[key] !== value) { const prefix = i.name.toUpperCase().replace(/\W/g, "_"); key = `${prefix}_${k}`; let n = 2; while (key in keys && keys[key] !== value) key = `${prefix}_${k}_${n++}`; } keys[key] = value; }
          mapped[k] = `\${${key}}`; used.push(key);
        }
        const headers = obj(c.headers), mappedHeaders: Obj = {};
        for (const [header, raw] of Object.entries(headers)) {
          const original = String(raw), bearer = /^Bearer /i.test(original) ? original.slice(0, 7) : "", value = original.slice(bearer.length), ref = /^\$\{([A-Za-z_]\w*)\}$/.exec(value);
          const secret = ref ? keys[ref[1]!] : value; if (secret === undefined) throw new Error("A referenced key is missing.");
          let key = `${i.name}_${header}`.toUpperCase().replace(/\W/g, "_"); if (!/^[A-Za-z_]/.test(key)) key = `KEY_${key}`;
          const initial = key; let n = 2; while (key in keys && keys[key] !== secret) key = `${initial}_${n++}`; keys[key] = secret;
          mappedHeaders[header] = `${bearer}\${${key}}`; used.push(key);
        }
        if (Object.keys(mappedHeaders).length) c.headers = mappedHeaders;
        if (Object.keys(mapped).length) c.env = mapped; c.keys = [...new Set(used)]; catalog[i.name] = c; (base.servers ??= [] as string[]); (base.servers as string[]).push(i.name);
      }
    }
    if (rules.length) add(join(p.agents, "base", "rules.md"), rules.join("\n\n"));
    if (selected.length) add(basePath(p), JSON.stringify(base, null, 2) + "\n");
    if (selected.some((i) => i.kind === "server")) add(catalogPath(p), JSON.stringify(catalog, null, 2) + "\n");
    if (JSON.stringify(keys) !== JSON.stringify(originalKeys)) { const file = sharedKeysFile(p.root), old = existsSync(file) ? readFileSync(file, "utf8") : "", added = Object.entries(keys).filter(([k]) => !(k in originalKeys)); add(file, old + (old && !old.endsWith("\n") ? "\n" : "") + added.map(([k, v]) => `${k}=${quote(v)}`).join("\n") + "\n"); }
    mkdirSync(backup, { recursive: true, mode: 0o700 }); chmodSync(backup, 0o700);
    const entries: Entry[] = [], dirs: string[] = []; let n = 0;
    for (const [target, data] of changes) {
      const missing: string[] = []; for (let d = dirname(target); !existsSync(d); d = dirname(d)) missing.push(d);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 }); dirs.push(...missing);
      if (target === sharedKeysFile(p.root)) chmodSync(dirname(target), 0o700);
      const previous = existsSync(target) ? join(backup, `backup-${n++}`) : null;
      if (previous) { copyFileSync(target, previous); chmodSync(previous, 0o600); }
      entries.push({ target, backup: previous, before: previous ? hash(readFileSync(previous).toString("base64")) : null, after: hash(Buffer.from(data).toString("base64")) });
    }
    const counts: Record<string, number> = {}; for (const i of selected) counts[i.kind] = (counts[i.kind] ?? 0) + 1;
    writeAtomic(manifest, JSON.stringify({ entries, dirs, counts }), 0o600);
    for (const [target, data] of changes) writeAtomic(target, data, modes.get(target));
    return { ok: true, copied: selected.map((i) => i.id), kept };
  } catch { return { ok: false, error: "The copy could not finish. Use Undo before trying again." }; }
}
export function undoMove(p = movePaths()): { ok: boolean; kept?: string[]; backup?: string; error?: string } {
  const folder = stateDir(p), manifest = join(folder, "manifest.json"); let entries: Entry[], dirs: string[];
  try { const data = JSON.parse(readFileSync(manifest, "utf8")); entries = data.entries; dirs = data.dirs; if (!Array.isArray(entries) || !Array.isArray(dirs)) throw new Error(); } catch { return { ok: false, error: "There is no copy to undo." }; }
  const kept: string[] = [], saved: { entry: Entry; name: string }[] = [];
  const safeBackup = (path: string | null) => { if (!path || dirname(resolve(path)) !== resolve(folder) || !/^backup-\d+$/.test(basename(path))) return false; try { const stat = lstatSync(path); return stat.isFile() && !stat.isSymbolicLink(); } catch { return false; } };
  const label = (target: string) => target.startsWith(resolve(p.agents) + sep) ? relative(resolve(p.agents), target) : "shared keys";
  for (const e of [...entries].reverse()) {
    const target = resolve(e.target), allowed = [resolve(p.agents), resolve(p.root)].some((r) => target.startsWith(r + sep)), name = allowed ? label(target) : "unavailable file";
    if (!allowed || blocked(target, target.startsWith(resolve(p.agents) + sep) ? p.agents : p.root)) { kept.push(name); saved.push({ entry: e, name }); continue; }
    const now = existsSync(target) ? hash(readFileSync(target).toString("base64")) : null;
    if (now === e.before) continue;
    if ((now && now !== e.after) || (e.backup && !safeBackup(e.backup))) { kept.push(name); saved.push({ entry: e, name }); continue; }
    if (e.backup && safeBackup(e.backup)) writeAtomic(target, readFileSync(e.backup), 0o600);
    else if (!e.backup && now) rmSync(target);
  }
  let backup: string | undefined;
  if (kept.length) {
    try {
      const date = new Date().toISOString().slice(0, 10), archive = mkdtempSync(join(folder, `kept-${date}-`)); chmodSync(archive, 0o700);
      const mapping = saved.map(({ entry, name }, index) => {
        const source = entry.backup, filename = `backup-${index}`;
        if (!source || !safeBackup(source)) return { file: name, backup: null };
        copyFileSync(source, join(archive, filename)); chmodSync(join(archive, filename), 0o600); return { file: name, backup: filename };
      });
      writeAtomic(join(archive, "kept.json"), JSON.stringify(mapping, null, 2) + "\n", 0o600);
      backup = join("setup-move", basename(archive));
    } catch { return { ok: false, kept, error: "Cannot save the kept backups. Try Undo again." }; }
  }
  for (const e of entries) if (e.backup && dirname(resolve(e.backup)) === resolve(folder) && /^backup-\d+$/.test(basename(e.backup))) rmSync(e.backup, { force: true });
  rmSync(manifest, { force: true });
  for (const dir of [...new Set(dirs)].sort((a, b) => b.length - a.length)) { const d = resolve(dir); if ([resolve(p.agents), resolve(p.root)].some((r) => d === r || d.startsWith(r + sep)) && !blocked(d, d.startsWith(resolve(p.agents) + sep) ? p.agents : p.root)) { try { rmdirSync(d); } catch { /* not empty */ } } }
  return { ok: true, kept, ...(backup ? { backup } : {}) };
}
