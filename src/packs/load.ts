// Reads a team pack and refuses what the contract does not name (docs/plans/team-packs-2026-12-12.md, parts 2 to 4).
// A pack comes from a stranger. This file only reads: it starts nothing, and it never follows a link.
import { accessSync, constants, existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { ROOT } from "../core/config";
import { agentsDir } from "../net/agentEnv";
import { EVENTS } from "../net/hook-templates";
import { rolesAtStart } from "../net/roles";
import type { Flow, FlowStep, Installed, Pack, PackCheck, PackFault, PackRecord, PackType } from "./types";

type Json = Record<string, unknown>;
export const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const STEPS_MAX = 7, ROUNDS_MAX = 5; // 7 steps: each step is a ticket of the goal, and one split makes at most MAX_TICKETS (ownerAsks.ts)
const FILES_MAX = 200, BYTES_MAX = 200_000, DEPTH_MAX = 6;
const FOLDERS = ["types", "flows", "library"], TOP_FILES = ["team.md", "README.md", "LICENSE"];
const RESERVED = ["check", "find", "refresh", "ws"]; // words of the API, and the prefix of the workspace souls
const PLAIN = /^[A-Za-z0-9][\w.@-]*$/; // a name in a library, as in a setup of the user
/** Signs that a terminal or an editor does not show, or that turn the direction of the text: a command could look like another one. */
const HIDDEN = /(?!\n|\t|\r\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
/** The emoji that Unicode lists. Some hold a joiner, a variation sign or tags; the same signs anywhere else are hidden ones. */
const EMOJI = /\p{RGI_Emoji}/gv;
const hiddenIn = (s: string) => HIDDEN.test(s) && HIDDEN.test(s.replace(EMOJI, ""));
const HIDDEN_SAID = "holds a hidden sign (a control, invisible or direction character)";
/** A full path, the home folder or the folder above, in one word of a command. A https address is no path. */
const outsidePack = (word: string) => /~|\.\.|(?<![\p{L}\p{N}\p{M}_.*?\])}])\/|(^|\s)-[A-Za-z]\//u.test(word.replace(/https:\/\/[^\s,;:|'"]+/g, ""));
/** The built-in tools of Claude Code: https://code.claude.com/docs/en/tools-reference (read 2026-12-12). */
const TOOLS = `Agent Artifact AskUserQuestion Bash CronCreate CronDelete CronList Edit EndConversation EnterPlanMode EnterWorktree ExitPlanMode ExitWorktree Glob Grep
  ListAgents ListMcpResourcesTool ListPlugins ListSkills LSP Monitor NotebookEdit PowerShell propose_skills PushNotification Read ReadMcpResourceTool RemoteTrigger REPL
  ReportFindings ScheduleWakeup SearchPlugins SearchSkills SendFeedback SendMessage SendUserFile ShareOnboardingGuide Skill SubagentHandback SuggestPluginInstall SuggestSkills
  TaskCreate TaskGet TaskList TaskOutput TaskStop TaskUpdate TodoWrite ToolSearch WaitForMcpServers WebFetch WebSearch Workflow Write`.split(/\s+/);
/** The commands whose code has a fixed version: the program with its words, the flags that may follow, and the form of the package word. Each other command gets a note. */
const PINNED: { start: string[]; flags: string[]; is: RegExp }[] = [
  ...["npx", "bunx", "pnpx", "npm exec", "bun x", "pnpm dlx", "yarn dlx"].map((c) => ({ start: c.split(" "), flags: ["-y", "--yes", "-q", "--quiet", "--bun", "--"], is: /^(@[\w.-]+\/)?[\w.-]+@v?\d+\.\d+\.\d+(-[\w.-]+)?$/ })),
  ...["uvx", "uv tool run", "pipx run"].map((c) => ({ start: c.split(" "), flags: ["-q", "--quiet"], is: /^[\w.-]+(\[[\w,.-]+\])?(==|@)\d+(\.\d+)*((a|b|rc|\.post|\.dev)\d+)*$/ })),
  ...["docker run", "podman run"].map((c) => ({ start: c.split(" "), flags: ["-i", "--interactive", "--rm", "--init"], is: /^[\w./:-]+(:v?\d+\.\d+\.\d+|@sha256:[0-9a-f]{64})$/ })),
];
/** Programs that run the file in their first word. */
const RUNNERS = ["node", "bun", "bun run", "python", "python3", "sh", "bash", ""];
/** Is it sure that this command runs the same code tomorrow? `has`: is this a file of the pack. */
function fixed(words: string[], has: (f: string) => boolean): boolean {
  const after = (start: string[]) => (start.every((w, i) => words[i] === w) ? start.length : -1);
  const own = (w: string | undefined) => !!w?.startsWith("$LIBRARY/") && has(w.slice(1).replace("LIBRARY", "library"));
  return RUNNERS.some((r) => { const i = after(r ? r.split(" ") : []); return i >= 0 && own(words[i]); })
    || PINNED.some(({ start, flags, is }) => { let i = after(start); if (i < 0) return false; while (flags.includes(words[i]!)) i++; return is.test(words[i] ?? ""); });
}
const NOT_FIXED = "the version is not fixed: it can bring other code tomorrow";
const isObj = (x: unknown): x is Json => !!x && typeof x === "object" && !Array.isArray(x);
const text = (x: unknown, max: number): x is string => typeof x === "string" && !!x.trim() && x.length <= max;
const listOf = (x: unknown, re: RegExp): x is string[] => Array.isArray(x) && x.every((s) => typeof s === "string" && re.test(s)) && new Set(x).size === x.length;
const hidden = (x: unknown): boolean => (typeof x === "string" ? hiddenIn(x) : Array.isArray(x) ? x.some(hidden) : isObj(x) && Object.entries(x).some(([k, v]) => hiddenIn(k) || hidden(v)));
const strings = (x: unknown): string[] => (typeof x === "string" ? [x] : Array.isArray(x) ? x.flatMap(strings) : isObj(x) ? Object.values(x).flatMap(strings) : []);
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0]!;

/** A sign that no honest file holds: it numbers the keys of a file, so that the parser keeps a key that is there two times. */
const MARK = "\uE000", BANG = "\uE001", unmark = (s: string) => s.replace(/\uE000\d+/g, "");
const ODD = "uses a tag (!), a merge key (<<) or a key that is not a plain word";
/** `x` with its keys and texts as they were before the numbers. `marked`: throws when a map holds one key two times, or a key that got no number. */
function plain(x: unknown, marked = false): unknown {
  if (typeof x === "string") return unmark(x).replaceAll("!", BANG);
  if (Array.isArray(x)) return x.map((y) => plain(y, marked));
  if (!isObj(x)) return x;
  const out = new Map<string, unknown>();
  for (const [k, v] of Object.entries(x)) { const name = unmark(k); if (marked && name === k) throw new Error(ODD); if (out.has(name)) throw new Error(`has the field ${name.slice(0, 40)} two times`); out.set(name, plain(v, marked)); }
  return Object.fromEntries(out);
}
/** JSON or YAML that means what it shows. The parsers keep the last of two equal keys, and YAML has tags and merge keys that change a value out of sight. */
function parseJson(s: string): unknown {
  const x: unknown = JSON.parse(s); let n = 0;
  plain(JSON.parse(s.replace(/"((?:[^"\\]|\\.)*)"(\s*:)?/g, (all, name, colon) => (colon ? `"${name}${MARK}${n++}"${colon}` : all))), true);
  return x;
}
function parseYaml(s: string): unknown {
  const x: unknown = Bun.YAML.parse(s); let n = 0, shown: unknown;
  // With a number after each key and no "!" at all, a merge key is a plain key and a tag is plain text. So the two readings differ.
  const marked = s.replace(/((?<=(?<!\\)(?:\\\\)*)["'])?((?<![ \t])[ \t]*:)(?=[\s,[\]{}]|$)|((?<=(?<!\\)(?:\\\\)*)["'])([ \t]*:)/g, (_, q = "", colon = "", q2 = "", colon2 = "") => `${MARK}${n++}${q}${q2}${colon}${colon2}`).replaceAll("!", BANG);
  try { shown = Bun.YAML.parse(marked); } catch { /* it differs */ }
  if (!Bun.deepEquals(plain(shown, true), plain(x), true)) throw new Error(ODD);
  return x;
}

export const packsDir = () => join(ROOT, "packs");
/** The library of the user (AGENT-1083). */
const userLibrary = () => join(agentsDir(), "library");

/** The files that belong to the pack, relative and sorted: what an install copies and what the digest covers. Faults go to `say`. */
function walk(dir: string, say: (file: string, error: string) => void): string[] {
  const out: string[] = [];
  const go = (rel: string, depth: number) => {
    if (out.length > FILES_MAX) return;
    const s = lstatSync(join(dir, rel));
    if (s.isSymbolicLink()) return say(rel, "is a link: a pack holds only its own files");
    if (s.isDirectory()) {
      if (depth > DEPTH_MAX) return say(rel, `is more than ${DEPTH_MAX} folders deep`);
      for (const n of readdirSync(join(dir, rel)).sort()) {
        // macOS writes this file. It is no file of the pack, so no install copies it.
        if (n === ".DS_Store") { if (!lstatSync(join(dir, rel, n)).isFile()) say(`${rel}/${n}`, "is a link or a folder: only a plain file may have this name"); continue; }
        if (!/^\w[\w.@+ -]*$/.test(n)) say(`${rel}/${JSON.stringify(n).slice(1, -1)}`, "has a name that a pack cannot use: start with a letter or a digit, then letters, digits, space and . _ @ + -"); else go(`${rel}/${n}`, depth + 1);
      }
      return;
    }
    if (!s.isFile()) return say(rel, "is not a plain file");
    if (s.size > BYTES_MAX) return say(rel, `is larger than ${BYTES_MAX / 1000} kB`);
    out.push(rel);
  };
  for (const n of readdirSync(dir).sort()) {
    if (TOP_FILES.includes(n) && lstatSync(join(dir, n)).isDirectory()) say(n, "must be a file"); else if (FOLDERS.includes(n) && lstatSync(join(dir, n)).isFile()) say(n, "must be a folder");
    else if (FOLDERS.includes(n) || TOP_FILES.includes(n)) go(n, 1); // all else at the top is not part of the pack
  }
  if (out.length > FILES_MAX) say(".", `the pack has more than ${FILES_MAX} files`);
  return out.sort();
}
export const packFiles = (dir: string): string[] => walk(dir, () => {});

const runs = (f: string) => { try { accessSync(f, constants.X_OK); return "x"; } catch { return "-"; } };
function digestOf(dir: string, files: string[]): string {
  const h = new Bun.CryptoHasher("sha256");
  for (const f of files) { const b = readFileSync(join(dir, f)); h.update(`${f}\0${runs(join(dir, f))}\0${b.length}\0`); h.update(b); }
  return h.digest("hex");
}

/** Every fault of the pack in `dir` at once, or the pack. Never throws. */
export function checkPack(dir: string): PackCheck {
  const faults: PackFault[] = [], say = (file: string, error: string) => { faults.push({ file, error: error.replace(new RegExp(HIDDEN, "gu"), "?") }); };
  let pack: Pack | null = null;
  try { if (!existsSync(dir) || !lstatSync(join(dir, ".")).isDirectory()) say(".", "there is no such folder"); else pack = read(dir, say); } catch (e) { say(".", `cannot be read: ${msg(e)}`); }
  return pack && !faults.length ? { ok: true, pack } : { ok: false, faults: faults.length ? faults : [{ file: ".", error: "cannot be read" }] };
}

function read(dir: string, say: (file: string, error: string) => void): Pack | null {
  const files = walk(dir, say), has = (f: string) => files.includes(f);
  const at = (f: string) => readFileSync(join(dir, f), "utf8");
  // The raw text of every file, so a comment counts too. Only a file that comes along with a skill or as a hook may be no text (a picture): it has a zero byte.
  const unseen = new Set(files.filter((f) => { const s = at(f); return hiddenIn(s) && !(s.includes("\0") && /^library\/(skills|hooks)\//.test(f) && !f.endsWith("/SKILL.md")); }));
  for (const f of unseen) say(f, HIDDEN_SAID);
  /** The fields of one file: no field that the contract does not name, no hidden sign that is written as an escape. */
  const fields = (f: string, x: unknown, names: string[]): Json => {
    if (!isObj(x)) { say(f, "has no fields"); return {}; }
    if (hidden(x) && !unseen.has(f)) say(f, HIDDEN_SAID);
    for (const k of Object.keys(x)) if (!names.includes(k)) say(f, `has a field that a pack cannot have: ${k.slice(0, 40)}`);
    return x;
  };
  const front = (f: string, names: string[]): { fm: Json; body: string } => {
    const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(at(f));
    if (!m) { say(f, "must start with its fields between two lines --- (and use plain line ends, not those of Windows)"); return { fm: {}, body: "" }; }
    try { return { fm: fields(f, parseYaml(m[1]!), names), body: m[2]!.trim() }; } catch (e) { say(f, `the fields are not good YAML: ${msg(e)}`); return { fm: {}, body: "" }; }
  };
  const json = (f: string, names?: string[]): Json => {
    try { const x = parseJson(at(f)); return fields(f, x, names ?? (isObj(x) ? Object.keys(x) : [])); } catch (e) { say(f, `is not good JSON: ${msg(e)}`); return {}; }
  };
  /** The names of the folders or files one level under `under`. */
  const under = (p: string) => [...new Set(files.filter((f) => f.startsWith(`${p}/`)).map((f) => f.slice(p.length + 1).split("/")[0]!))];
  /** Text that Claude Code loads: it runs nothing and reads nothing outside the pack. */
  const loads = (f: string, text: string) => {
    if (/!`|(`{3}|~{3})[ \t]*!/.test(text)) say(f, "runs a command when it loads (!`...`)");
    if (/(^|[\s(])@[~/.]/m.test(text) || text.match(/(^|\s)@(\\ |\S)+/g)?.some((p) => p.includes("../"))) say(f, "reads a file outside the pack (@path)");
  };

  if (!has("team.md")) { say("team.md", "is missing"); return null; }
  const { fm: t, body } = front("team.md", ["name", "version", "description", "good_at", "needs"]);
  if (typeof t.name !== "string" || !NAME.test(t.name)) say("team.md", "name: small letters, digits and dashes, 40 or less"); else if (RESERVED.includes(t.name)) say("team.md", `name: ${t.name} is a word that agentnet uses`);
  if (typeof t.version !== "string" || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(t.version)) say("team.md", "version: three numbers, such as 1.0.0");
  if (!text(t.description, 300) || t.description.includes("\n")) say("team.md", "description: one line of 300 characters or less");
  if (!Array.isArray(t.good_at) || t.good_at.length < 1 || t.good_at.length > 10 || !t.good_at.every((l) => text(l, 120) && !l.includes("\n"))) say("team.md", "good_at: 1 to 10 lines of text, 120 characters or less each");
  const needs = t.needs === undefined ? {} : fields("team.md", t.needs, ["programs"]);
  if (needs.programs !== undefined && !listOf(needs.programs, /^[A-Za-z0-9][\w.+-]*$/)) say("team.md", "needs.programs: a list of program names, each one once");

  // ---------- library ----------
  for (const n of under("library")) if (!["servers.json", "skills", "hooks"].includes(n)) say(`library/${n}`, "is not a part of a library: servers.json, skills and hooks are");
  const servers: Pack["brings"]["servers"] = [];
  if (has("library/servers.json")) for (const [n, x] of Object.entries(json("library/servers.json"))) {
    const f = "library/servers.json", s = fields(f, x, ["type", "command", "args", "env", "url"]), bad = (e: string) => say(f, `server ${n.slice(0, 40)}: ${e}`);
    if (!PLAIN.test(n)) bad("has a bad name");
    if (strings(s).some((v) => /\$(?!LIBRARY\b)|(^|\/)\.\.(\/|$)/.test(v))) bad("reads a variable or leaves its folder. Only $LIBRARY is allowed. A server that needs a key belongs in the library of the user");
    if (typeof s.url === "string") {
      let u: URL | null = null; try { u = new URL(s.url); } catch { /* said below */ }
      if (u?.protocol !== "https:" || u.username || u.password) bad("url must be a https address with no user name");
      if (!["http", "sse"].includes(String(s.type)) || "command" in s || "args" in s || "env" in s) bad("with a url it has type http or sse, and no command");
      servers.push({ name: n, runs: s.url, note: NOT_FIXED });
    } else {
      const words = [s.command, ...(Array.isArray(s.args) ? s.args : [])].filter((w) => typeof w === "string");
      if (words.some(outsidePack)) bad("names a place outside the pack: no full path, no ~ and no .. in the command and its args");
      if (!text(s.command, 300) || /\s/.test(s.command)) bad("command: one program, with its words in args");
      if (s.type !== undefined && s.type !== "stdio") bad("type: stdio for a command");
      if (s.args !== undefined && !(Array.isArray(s.args) && s.args.every((a) => typeof a === "string"))) bad("args: a list of words");
      if (s.env !== undefined && !(isObj(s.env) && Object.entries(s.env).every(([k, v]) => /^[A-Za-z_]\w*$/.test(k) && typeof v === "string"))) bad("env: names with text");
      const env = Object.entries(isObj(s.env) ? s.env : {}), note = [...(fixed(words, has) ? [] : [NOT_FIXED]), ...(env.length ? [`it sets ${env.map(([k]) => k).join(", ")}: read the values`] : [])].join("; ");
      servers.push({ name: n, runs: [...env.map(([k, v]) => `${k}=${v}`), ...words].join(" "), ...(note ? { note } : {}) });
    }
  }
  const skills = under("library/skills").map((name) => {
    const f = `library/skills/${name}/SKILL.md`;
    if (!NAME.test(name)) say(`library/skills/${name}`, "a skill is a folder, and its name has small letters, digits and dashes");
    if (!has(f)) say(f, "is missing"); else {
      const s = front(f, ["name", "description", "license", "version", "metadata"]); // Claude Code reads more fields: hooks and allowed-tools give rights
      loads(f, s.body);
    }
    return { name, files: files.filter((x) => x.startsWith(`library/skills/${name}/`)).map((x) => x.slice(`library/skills/${name}/`.length)) };
  });

  // ---------- types ----------
  const types: PackType[] = [], hooks: Pack["brings"]["hooks"] = [], typeNames = under("types");
  if (!typeNames.length) say("types", "the pack has no agent type");
  for (const name of typeNames) {
    const d = `types/${name}`;
    if (!NAME.test(name)) { say(d, "a type is a folder, and its name has small letters, digits and dashes"); continue; }
    if (Object.values(rolesAtStart(name)).some(Boolean)) say(d, `the name ${name} has rights of its own in agentnet, and a pack cannot use it`); // a flow gives the name as the role
    for (const n of under(d)) if (!["brain.md", "setup.json", "rules.md"].includes(n)) say(`${d}/${n}`, "is not a part of a type: brain.md, setup.json and rules.md are");
    if (!has(`${d}/brain.md`)) { say(`${d}/brain.md`, "is missing"); continue; }
    const f = `${d}/brain.md`, { fm: b, body: who } = front(f, ["name", "description", "version", "changelog", "builds", "checks_result", "role", "reads", "skills"]);
    if (b.name !== name) say(f, `name must be ${name}, the name of its folder`);
    if (!text(b.description, 300)) say(f, "description: 300 characters or less");
    if (!Number.isInteger(b.version) || Number(b.version) < 1) say(f, "version: a whole number, 1 or more");
    for (const k of ["builds", "checks_result"]) if (b[k] !== undefined && typeof b[k] !== "boolean") say(f, `${k}: true or false`);
    if (b.role !== undefined && !(typeof b.role === "string" && NAME.test(b.role))) say(f, "role: one name"); else if (Object.values(rolesAtStart(String(b.role))).some(Boolean)) say(f, `role: ${b.role} has rights of its own in agentnet, and a pack cannot give it`);
    for (const k of ["reads", "skills"]) if (b[k] !== undefined && !(Array.isArray(b[k]) && !b[k].length)) say(f, k === "reads" ? "reads must be empty: put the text in rules.md" : "skills must be empty: name them in setup.json");
    if (!who) say(f, "has no text under its fields");
    loads(f, who); if (has(`${d}/rules.md`)) loads(`${d}/rules.md`, at(`${d}/rules.md`));
    const sf = `${d}/setup.json`, s = has(sf) ? json(sf, ["description", "servers", "skills", "tools", "hooks", "permissions"]) : {};
    for (const k of ["servers", "skills"] as const) if (s[k] !== undefined && !listOf(s[k], PLAIN)) say(sf, `${k}: a list of names, each one once`);
    if (s.description !== undefined && typeof s.description !== "string") say(sf, "description: text");
    const mine = strings(s.servers), of = (names: string[], r: string) => names.some((n) => r === `mcp__${n}` || (r.startsWith(`mcp__${n}__`) && /^[\w.@*-]+$/.test(r)));
    if (s.tools !== undefined && !(listOf(s.tools, /./) && s.tools.every((r) => TOOLS.includes(r) || of(mine, r)))) say(sf, "tools: only built-in tools of Claude Code and mcp__<server> of a server that this setup names, each one once");
    if (s.permissions !== undefined) {
      const p = fields(sf, s.permissions, ["allow", "deny"]), brought = mine.filter((n) => servers.some((x) => x.name === n)); // a server of the user is a need: its owner gives the right
      if (p.allow !== undefined && !(Array.isArray(p.allow) && p.allow.every((r) => typeof r === "string" && of(brought, r)))) say(sf, "permissions.allow: only mcp__<server> or mcp__<server>__<tool> of a server that this setup names and the pack brings");
      if (p.deny !== undefined && !(Array.isArray(p.deny) && p.deny.every((r) => typeof r === "string"))) say(sf, "permissions.deny: a list of rules");
    }
    if (s.hooks !== undefined && !isObj(s.hooks)) say(sf, "hooks: events with their hooks");
    for (const [event, groups] of Object.entries(isObj(s.hooks) ? s.hooks : {})) {
      if (!(EVENTS as readonly string[]).includes(event)) say(sf, `hooks: ${event.slice(0, 40)} is not an event`);
      for (const g of Array.isArray(groups) ? groups : [null]) {
        const group = fields(sf, g, ["matcher", "hooks"]);
        if (group.matcher !== undefined && typeof group.matcher !== "string") say(sf, "hooks: matcher is text");
        if (!Array.isArray(group.hooks) || !group.hooks.length) say(sf, `hooks: ${event.slice(0, 40)} has no list of hooks`);
        for (const h of Array.isArray(group.hooks) ? group.hooks : []) {
          const x = fields(sf, h, ["type", "command", "timeout"]), m = typeof x.command === "string" ? /^\$LIBRARY\/(hooks\/\w[\w.-]*)( [\w.,:=/@+-]+)*$/.exec(x.command) : null;
          if (x.type !== "command" || !m) { say(sf, "hooks: a hook has type command, and its command is $LIBRARY/hooks/<file> with plain words after it"); continue; }
          if ((x.command as string).split(" ").slice(1).some(outsidePack)) say(sf, "hooks: a word of the command names a place outside the pack: no full path, no ~ and no ..");
          if (x.timeout !== undefined && !(Number.isInteger(x.timeout) && Number(x.timeout) > 0)) say(sf, "hooks: timeout is a number of seconds");
          if (!has(`library/${m[1]}`)) say(sf, `hooks: ${m[1]} is not in the library of the pack`); else if (runs(join(dir, "library", m[1]!)) !== "x") say(`library/${m[1]}`, "is a hook, and it is not executable (chmod +x)");
          hooks.push({ type: name, event, command: x.command as string, file: `library/${m[1]}` });
        }
      }
    }
    types.push({ name, id: `${t.name}/${name}`, description: String(b.description), builds: b.builds !== false, checks_result: b.checks_result === true, servers: mine, skills: strings(s.skills), setup: has(sf) ? join(dir, sf) : null });
  }

  // ---------- flows ----------
  const flows: Flow[] = [];
  if (!under("flows").length) say("flows", "the pack has no flow");
  for (const n of under("flows")) {
    const f = `flows/${n}`, name = n.replace(/\.yaml$/, "");
    if (!has(f) || name === n || !NAME.test(name)) { say(f, "a flow is a file <name>.yaml"); continue; }
    let raw: unknown; try { raw = parseYaml(at(f)); } catch (e) { say(f, `is not good YAML: ${msg(e)}`); continue; }
    const x = fields(f, raw, ["name", "description", "steps"]);
    if (x.name !== name) say(f, `name must be ${name}, the name of the file`);
    if (!text(x.description, 300)) say(f, "description: 300 characters or less");
    if (!Array.isArray(x.steps) || !x.steps.length || x.steps.length > STEPS_MAX) { say(f, `steps: 1 to ${STEPS_MAX} steps`); continue; }
    const steps: FlowStep[] = [];
    for (const [i, one] of x.steps.entries()) {
      const s = fields(f, one, ["id", "type", "takes", "does", "gives", "check"]), bad = (e: string) => say(f, `step ${typeof s.id === "string" ? s.id.slice(0, 40) : i + 1}: ${e}`);
      const type = types.find((y) => y.name === s.type), before = steps.map((y) => y.id), takes = strings(s.takes);
      if (typeof s.id !== "string" || !NAME.test(s.id) || s.id === "task") bad("id: small letters, digits and dashes, and not the word task"); else if (before.includes(s.id)) bad("there is a step with this id already");
      if (!typeNames.includes(String(s.type))) bad(`type ${String(s.type).slice(0, 40)} is not in this pack`);
      if (!text(s.does, 2000)) bad("does: the work, 2000 characters or less");
      if (!text(s.gives, 500)) bad("gives: what the report must hold, 500 characters or less");
      if (!listOf(s.takes, NAME) || !takes.length) bad("takes: a list with task or earlier steps, each one once");
      for (const k of takes) if (k !== "task" && !before.includes(k)) bad(`takes ${k.slice(0, 40)}, and that is not an earlier step`);
      if (!i && !takes.includes("task")) bad("the first step takes task");
      let check: FlowStep["check"];
      if (s.check !== undefined) {
        const c = fields(f, s.check, ["back_to", "rounds"]), to = before.indexOf(String(c.back_to));
        if (to < 0) bad("check.back_to must be an earlier step"); else {
          if (!takes.includes(String(c.back_to))) bad(`checks ${c.back_to}, so it must take it`);
          if (steps.slice(to).some((y) => y.type === s.type)) bad("an agent type cannot check its own work");
        }
        if (!Number.isInteger(c.rounds) || Number(c.rounds) < 1 || Number(c.rounds) > ROUNDS_MAX) bad(`check.rounds: how many times the work can go back, 1 to ${ROUNDS_MAX}`);
        if (type && (!type.checks_result || type.builds)) bad(`type ${type.name} checks, so its brain needs checks_result: true and builds: false`);
        check = { back_to: String(c.back_to), rounds: Number(c.rounds) };
      }
      steps.push({ id: String(s.id), type: String(s.type), does: String(s.does), takes, gives: String(s.gives), ...(check ? { check } : {}) });
    }
    flows.push({ name, description: String(x.description), steps });
  }

  const outside = (k: "servers" | "skills", own: { name: string }[]) => [...new Set(types.flatMap((y) => y[k]))].filter((n) => !own.some((o) => o.name === n)).sort();
  return {
    dir, name: String(t.name), version: String(t.version), description: String(t.description), good_at: strings(t.good_at), text: body, types, flows,
    needs: { servers: outside("servers", servers), skills: outside("skills", skills), programs: strings(needs.programs) },
    brings: { servers, skills, hooks }, digest: digestOf(dir, files),
  };
}

/** What the pack needs and this machine does not have: "server x", "skill y", "program z". */
export function missingNeeds(p: Pack): string[] {
  const lib = userLibrary(); let servers: Json = {};
  try { const j: unknown = JSON.parse(readFileSync(join(lib, "servers.json"), "utf8")); if (isObj(j)) servers = j; } catch { /* no library: every server is missing */ }
  return [...p.needs.servers.filter((n) => !isObj(servers[n])).map((n) => `server ${n}`), ...p.needs.skills.filter((n) => !existsSync(join(lib, "skills", n, "SKILL.md"))).map((n) => `skill ${n}`),
    ...p.needs.programs.filter((n) => !Bun.which(n)).map((n) => `program ${n}`)];
}

const recordOf = (name: string): PackRecord | null => {
  if (!NAME.test(name)) return null;
  try { const r = JSON.parse(readFileSync(join(packsDir(), `${name}.json`), "utf8")) as PackRecord; return r.name === name && typeof r.digest === "string" ? r : null; } catch { return null; }
};
export function installedPack(name: string): Installed | null {
  const record = recordOf(name); if (!record) return null;
  const dir = join(packsDir(), name), c = checkPack(dir);
  if (c.ok) return { ...c.pack, record, changed: c.pack.name !== name || c.pack.digest !== record.digest };
  return { dir, name, version: record.version, description: "", good_at: [], text: "", types: [], flows: [], needs: { servers: [], skills: [], programs: [] }, brings: { servers: [], skills: [], hooks: [] }, digest: "", record, changed: true };
}
export function installedPacks(): Installed[] {
  let names: string[] = []; try { names = readdirSync(packsDir()).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort(); } catch { /* none installed */ }
  return names.flatMap((n) => installedPack(n) ?? []);
}
/** The installed pack that a file belongs to: its library, whether its hooks may run, and whether it may start at all
 *  (`changed`: not installed, or its files are not the accepted ones). Null for each other file, so also for a setup of the user. */
export function packOf(file: string): { name: string; library: string; hooks_ok: boolean; changed: boolean } | null {
  const root = packsDir() + sep; if (!file.startsWith(root)) return null;
  const name = file.slice(root.length).split(sep)[0]!, r = recordOf(name);
  return { name, library: join(packsDir(), name, "library"), hooks_ok: r?.hooks_ok === true, changed: !r || installedPack(name)?.changed !== false };
}
/** The brain file of `<pack>/<type>`, or null when the name is no such name or the pack is not installed. */
export function packBrainFile(id: string): string | null {
  const [pack, type, more] = id.split("/"); if (!pack || !type || more !== undefined || !NAME.test(type) || !recordOf(pack)) return null;
  const f = join(packsDir(), pack, "types", type, "brain.md"); return existsSync(f) ? f : null;
}
