// One per-agent HOME for every provider (AGENT-1262 12.5 decision 1). A provider reads user-level sources under HOME (`~/.agents/skills`,
// `~/.gemini`, `~/.codex`). A HOME of the agent's own folder shuts them. This helper makes that folder and links a fixed short list back
// to the owner's real HOME, so git, ssh and the tool caches still work. Codex, Gemini and agy all use it: never copy it.
import { existsSync, lstatSync, mkdirSync, readlinkSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Paths under the real HOME that an agent home links to. Each one is a tool config or a cache: none holds a skill, an MCP server or a provider login. */
export const HOME_LINKS: readonly string[] = [
  ".gitconfig", ".config/git", ".config/gh", ".ssh",
  ".npm", ".bun", ".cache", ".cargo", ".rustup", ".nvm", ".pyenv",
];

/** Link one path: the link points at `target`; a wrong link is replaced; a real file or folder of the agent stays. */
function link(from: string, to: string): void {
  try {
    const st = lstatSync(to);
    if (st.isSymbolicLink() && readlinkSync(to) === from) return;
    if (!st.isSymbolicLink()) return;
    rmSync(to, { force: true });
  } catch { /* no entry yet */ }
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  symlinkSync(from, to);
}

export interface AgentHomeOpts {
  /** the real HOME to link from (default: the HOME of this process) */
  realHome?: string;
  /** more paths under the real HOME (the short list is fixed; a caller adds only what its provider needs) */
  extra?: readonly string[];
}
/** Make the agent's own HOME `home`. It links each path of HOME_LINKS that exists under the real HOME. Returns the links it holds. Safe to call at every start. */
export function ensureAgentHome(home: string, opts: AgentHomeOpts = {}): string[] {
  const real = opts.realHome ?? process.env.AGENTNET_REAL_HOME ?? homedir();
  mkdirSync(home, { recursive: true, mode: 0o700 });
  if (real === home) return [];
  const made: string[] = [];
  for (const rel of [...HOME_LINKS, ...(opts.extra ?? [])]) {
    if (rel.startsWith("/") || rel.split("/").includes("..")) throw new Error(`agent home: bad link path ${rel}`);
    const from = join(real, rel);
    if (!existsSync(from)) continue;
    link(from, join(home, rel));
    made.push(rel);
  }
  return made;
}
