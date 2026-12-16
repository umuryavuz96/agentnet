// The system-level instructions of a Codex agent: `developer_instructions` in the config.toml of its own CODEX_HOME. Codex sends them as a
// developer message, beside its own prompt, at each start and after a compaction. The text of AGENTS.md goes out as a user message instead.
// Measured on codex-cli 0.177.4 (16 Dec 2026): the config key stays through a restart and a compaction, and holds 46 KB. Given only once on
// thread/start it is gone after a restart and a compaction. A conversation that started without it never takes it up, so such an agent keeps
// its AGENTS.md until it starts in a new home.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The text in blocks (setInstructionBlock), one per writer: the bridge and the setup. Codex does not read this file itself. */
export const INSTRUCTIONS_FILE = "agentnet-instructions.md", OLD_FILE = "AGENTS.md";
const BEGIN = "# agentnet:instructions-begin", END = "# agentnet:instructions-end";
const read = (f: string): string => (existsSync(f) ? readFileSync(f, "utf8") : "");

/** True: this agent's conversation started with our text in AGENTS.md. */
function startedWithFile(home: string): boolean {
  if (!/<!-- agentnet(-setup)?:begin -->/.test(read(join(home, OLD_FILE)))) return false;
  try { return (readdirSync(join(home, "sessions"), { recursive: true }) as string[]).some((f) => f.endsWith(".jsonl")); } catch { return false; }
}
/** config.toml with the key on top (a key must come before any table). Empty text: no key. Same input, same output. */
export function withInstructions(toml: string, text: string): string {
  const a = toml.indexOf(BEGIN), b = toml.indexOf(END), rest = a >= 0 && b > a ? [toml.slice(0, a).trim(), toml.slice(b + END.length).trimStart()].filter(Boolean).join("\n\n") : toml.trimStart();
  return text.trim() ? `${BEGIN}\ndeveloper_instructions = ${JSON.stringify(text.trim())}\n${END}\n\n${rest}` : rest;
}
/** Change the agent's instruction text, then give it to Codex. Returns the file that holds the text. */
export function setInstructions(home: string, change: (old: string) => string): string {
  const old = startedWithFile(home), file = join(home, old ? OLD_FILE : INSTRUCTIONS_FILE), prev = read(file), next = change(prev);
  if (next !== prev) { if (next.trim()) writeFileSync(file, next, { mode: 0o600 }); else rmSync(file, { force: true }); }
  if (!old) {
    const cfg = join(home, "config.toml"), was = read(cfg), now = withInstructions(was, next.replace(/<!-- agentnet(?:-setup)?:(?:begin|end) -->\n?/g, ""));
    if (now !== was) writeFileSync(cfg, now, { mode: 0o600 });
  }
  return file;
}
