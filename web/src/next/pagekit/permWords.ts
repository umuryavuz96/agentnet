// The Permissions tab in plain words: what the settings file holds (allow, deny, mode), written so a new user reads it.
// It adds no rule of its own: every phrase comes from a pattern the file has, and every example writes a plain
// Claude Code pattern the user picks.
import { modeHint } from "../../permissionMode";
import { fromWord, type Level, type Source } from "./standing";

/** Claude Code's own tools, by what they let the agent do. Tools not here read as "use <name>". */
const TOOL: Record<string, string> = {
  Read: "read files", Edit: "change files", Write: "change files", MultiEdit: "change files", NotebookEdit: "change notebooks",
  Glob: "search files", Grep: "search files", WebFetch: "open web pages", WebSearch: "search the web", Skill: "use skills",
};
/** The verb of a tool that takes a path, for "Read(~/projects/**)". */
const ON_PATH: Record<string, string> = { Read: "read", Edit: "change", Write: "change", MultiEdit: "change", NotebookEdit: "change" };

const call = (rule: string): { tool: string; arg: string } | null => {
  const m = /^(\w+)\((.*)\)$/.exec(rule.trim());
  return m ? { tool: m[1]!, arg: m[2]! } : null;
};
const command = (arg: string): string => arg.replace(/:\*$/, "").trim();

/** One rule as what the agent may do: "Bash(git status:*)" reads "run git status". */
export function ruleWord(rule: string): string {
  const c = call(rule);
  if (c?.tool === "Bash") return `run ${command(c.arg)}`;
  if (c?.tool === "WebFetch" && c.arg.startsWith("domain:")) return `open pages on ${c.arg.slice(7)}`;
  if (c && ON_PATH[c.tool]) return `${ON_PATH[c.tool]} ${c.arg}`;
  if (c) return `use ${c.tool}: ${c.arg}`;
  const mcp = /^mcp__([^_]+(?:_[^_]+)*?)(?:__(.+))?$/.exec(rule);
  if (mcp) return mcp[2] ? `use ${mcp[1]}: ${mcp[2]}` : `use every tool of ${mcp[1]}`;
  return TOOL[rule] ?? `use ${rule}`;
}

const some = (names: readonly string[], n = 4): string =>
  names.length <= n ? names.join(", ") : `${names.slice(0, n).join(", ")} and ${names.length - n} more`;
const and = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** A long list as a few phrases with counts: the tools by what they do, the paths by verb, then the commands, the servers, the rest. */
export function summaryOf(rules: readonly string[]): string[] {
  const tools: string[] = [], cmds: string[] = [], servers: string[] = [], rest: string[] = [];
  const paths = new Map<string, string[]>();
  const add = (l: string[], x: string) => { if (!l.includes(x)) l.push(x); };
  for (const r of rules) {
    const c = call(r), mcp = /^mcp__([^_]+(?:_[^_]+)*?)(?:__.+)?$/.exec(r);
    if (c?.tool === "Bash") add(cmds, command(c.arg));
    else if (c && ON_PATH[c.tool]) { const v = ON_PATH[c.tool]!; if (!paths.has(v)) paths.set(v, []); add(paths.get(v)!, c.arg); }
    else if (mcp && !c) add(servers, mcp[1]!);
    else if (c || TOOL[r]) add(tools, ruleWord(r));
    else add(rest, r);
  }
  const out = [...tools];
  for (const [v, l] of paths) out.push(l.length === 1 ? `${v} ${l[0]}` : `${v} ${l.length} paths: ${some(l, 3)}`);
  if (cmds.length) out.push(cmds.length === 1 ? `run ${cmds[0]}` : `run ${cmds.length} commands: ${some(cmds)}`);
  if (servers.length) out.push(`use the tools of ${and(servers)}`);
  if (rest.length) out.push(`${rest.length} more ${rest.length === 1 ? "tool" : "tools"}: ${some(rest, 3)}`);
  return out;
}

/** What the agent asks you for first, by its mode. */
export function askWord(mode: string | null | undefined): string {
  if (!mode || mode === "default") return "Anything else: a tool or command not in the list above.";
  if (mode === "acceptEdits") return "Other tools and commands. It changes files without asking.";
  if (mode === "plan") return "Nothing: it reads and plans only, and changes nothing.";
  if (mode === "bypassPermissions") return "Nothing. Every command runs at once.";
  return modeHint(mode);
}

/** A list split in the rules this level wrote (open) and those a lower level gives (folded under one count). */
export function foldOf<R extends { name: string; from: Source }>(rows: readonly R[], level: Level): { open: R[]; given: R[]; label: string } {
  const open = rows.filter((r) => r.from === level), given = rows.filter((r) => r.from !== level);
  const froms = [...new Set(given.map((r) => fromWord(r.from, level)))];
  const where = froms.length === 1 ? froms[0]! : `from ${and(froms.map((w) => w.replace(/^from /, "")))}`;
  return { open, given, label: `${given.length} ${given.length === 1 ? "rule" : "rules"} ${where}` };
}

/** A plain example to start from: it adds its rules, or (`fill`) puts a pattern in the field with the part to change selected. */
export interface PermPick { label: string; about: string; rules: string[]; fill?: { text: string; from: number; to: number } }
const PICKS: Record<"allow" | "deny", PermPick[]> = {
  allow: [
    { label: "Read git", about: "git status, git log, git diff", rules: ["Bash(git status:*)", "Bash(git log:*)", "Bash(git diff:*)"] },
    { label: "Run tests", about: "bun test, npm test", rules: ["Bash(bun test:*)", "Bash(npm test:*)"] },
    { label: "Read a folder", about: "type the folder's path", rules: [], fill: { text: "Read(~/projects/**)", from: 5, to: 15 } },
  ],
  deny: [
    { label: "Delete as admin", about: "sudo rm", rules: ["Bash(sudo rm:*)"] },
    { label: "Force a push", about: "git push --force, git push -f", rules: ["Bash(git push --force:*)", "Bash(git push -f:*)"] },
    { label: "Read the env file", about: "./.env", rules: ["Read(./.env)"] },
  ],
};
/** The examples for one list that would still add something. */
export const picksFor = (which: "allow" | "deny", have: readonly string[]): PermPick[] =>
  PICKS[which].filter((p) => p.fill || p.rules.some((r) => !have.includes(r)));
