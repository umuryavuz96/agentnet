// The programs of library/servers.json: entries with a `command`, which run on this computer for each agent that names them under
// `servers`. The Connections page shows each one with its command in plain form and the types that name it (docs/api.md "Every server of
// the library"). No value of a key ever leaves here: only names of variables, and a command whose values are masked.
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { redact } from "../../core/redact";
import { agentsDir, readDef, typeDir } from "../agentEnv";

type Json = Record<string, unknown>;
const isObj = (x: unknown): x is Json => !!x && typeof x === "object" && !Array.isArray(x);
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);

/** `about`: only the owner's own line from the library; the page shows the command when there is none. */
export interface Program { id: string; label: string; about?: string; command: string; keys: string[]; env: string[]; types: string[] }

/** The entries of the library: the file as it is, or empty. */
function library(): Json {
  try { const j: unknown = JSON.parse(readFileSync(join(agentsDir(), "library", "servers.json"), "utf8")); return isObj(j) ? j : {}; } catch { return {}; }
}
const isProgram = (e: unknown): e is Json & { command: string } => isObj(e) && typeof e.command === "string" && !!e.command && (e.type === undefined || e.type === "stdio");
/** The ids of the programs, in the file's order. */
export const programIds = (): string[] => Object.entries(library()).flatMap(([id, e]) => (isProgram(e) ? [id] : []));

const SHELLS = new Set(["sh", "bash", "zsh", "dash"]);
/** A flag whose next word is a value to hide. */
const SECRET_FLAG = /^--?[\w-]*(?:key|token|secret|passw(?:or)?d|auth)[\w-]*$/i;
const quoted = (w: string) => (/[\s"'$`\\]/.test(w) && !/^\$\w+$/.test(w) ? JSON.stringify(w) : w);
/** The words of a shell line, with its quotes taken off. */
const shellWords = (s: string) => [...s.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);

/** The command as the owner reads it: home as ~, a shell line as what it runs (the part after `exec`), each value after a flag that names a
 *  key, token, secret or password as ***, and any other long run of letters and digits as *** too (core/redact). A `$NAME` stays: it is a name. */
export function plainCommand(command: string, args: string[]): string {
  let words = [command, ...args];
  const c = words.findIndex((w) => w === "-c" || /^-\w*c$/.test(w));
  if (SHELLS.has(basename(command)) && c > 0 && typeof words[c + 1] === "string") {
    const line = words[c + 1]!, at = line.lastIndexOf("exec ");
    words = shellWords(at >= 0 ? line.slice(at + 5) : line);
  }
  const home = homedir();
  const out = words.map((w, i) => {
    if (i > 0 && SECRET_FLAG.test(words[i - 1]!) && !/^\$\{?\w+\}?$/.test(w)) return "***";
    const eq = /^(--?[\w-]+=)(.*)$/.exec(w);
    if (eq && SECRET_FLAG.test(eq[1]!.slice(0, -1)) && !/^\$\{?\w+\}?$/.test(eq[2]!)) return `${eq[1]}***`;
    return redact(w.split(home).join("~"));
  });
  return out.map((w, i) => (i === 0 ? w.replace(/^\/(?:usr\/)?bin\//, "") : quoted(w))).join(" ");
}

/** The types whose setup names the server under `servers`. A broken setup names nothing. */
export function typesWith(id: string): string[] {
  let types: string[] = []; try { types = readdirSync(join(agentsDir(), "types")).sort(); } catch { /* no setups */ }
  return types.filter((t) => { try { return readDef(join(typeDir(t), "setup.json")).servers.includes(id); } catch { return false; } });
}

export function listPrograms(): Program[] {
  return Object.entries(library()).flatMap(([id, e]) => {
    if (!isProgram(e)) return [];
    const args = strings(e.args), command = plainCommand(e.command, args);
    return [{
      id, label: typeof e.label === "string" && e.label ? e.label : id, ...(typeof e.about === "string" && e.about ? { about: e.about } : {}),
      command, keys: strings(e.keys), env: Array.isArray(e.env) ? strings(e.env) : isObj(e.env) ? Object.keys(e.env) : [], types: typesWith(id),
    }];
  });
}
