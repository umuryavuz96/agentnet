import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { loadEnvFile } from "./envfile";
import { DEFAULT_HOST, DEFAULT_PORT } from "./defaults";
export { DEFAULT_HOST, DEFAULT_PORT };

export const HOME = homedir();
export const VERSION: string = (JSON.parse(readFileSync(join(import.meta.dir, "../../package.json"), "utf8")) as { version: string }).version;
/** The commit of a dev build, or null for a release. A dev build is a checkout whose commit is not the tag of its own version: it runs
 *  code that no release has, so it must not say a release number alone. A release folder and an app have no `.git` beside them. */
export function devCommit(repo: string, version: string, git: (args: string[]) => string | null = (args) => { try { const r = Bun.spawnSync(["git", "-C", repo, ...args], { stdout: "pipe", stderr: "ignore" }); return r.exitCode === 0 ? r.stdout.toString().trim() : null; } catch { return null; } }): string | null {
  if (!existsSync(join(repo, ".git"))) return null;
  if (git(["describe", "--tags", "--exact-match", "HEAD"]) === `v${version}`) return null;
  const c = git(["rev-parse", "--short=8", "HEAD"]);
  return c && /^[0-9a-f]{7,40}$/.test(c) ? c : null;
}
/** What a build says it is: a release says its number; a dev build says the next number, that it is dev, and its commit (0.8.23-dev+0d28de2a). */
export function versionText(version: string, commit: string | null): string {
  if (!commit) return version;
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return `${m ? `${m[1]}.${m[2]}.${Number(m[3]) + 1}` : version}-dev+${commit}`;
}
/** The version every page, the health answer and a hello show. `VERSION` stays the number of the files (the plugin's, the update's). */
export const VERSION_TEXT: string = versionText(VERSION, devCommit(join(import.meta.dir, "../.."), VERSION));
/** Data folder. AGENTNET_HOME wins; default ~/.local/share/agentnet (macOS and Linux). */
export const ROOT = process.env.AGENTNET_HOME ?? join(HOME, ".local", "share", "agentnet");
loadEnvFile(join(ROOT, "config", "env")); // host-only settings (root session name, usage file, hook log dir); env vars win
export const DIRS = ["config", "data", "logs", "run", "trails", "bgjobs"] as const;
export const dir = (d: (typeof DIRS)[number]) => join(ROOT, d);
/** One tmux server per agent: socket = prefix + name (`agentnet-<name>`, the director `agentnet-root`). A scratch service sets
 *  AGENTNET_TMUX_SOCKET_PREFIX (`scratch-<pid>-`): it then uses only its own sockets and never reads the default one. Read live so a test can set it. */
export const TMUX_SOCKET_PREFIX = "agentnet-";
/** The name of that variable, for code that writes it into a service file (dev/instance.ts). */
export const SOCKET_PREFIX_ENV = "AGENTNET_TMUX_SOCKET_PREFIX";
export const tmuxSocketPrefix = (): string => process.env[SOCKET_PREFIX_ENV] || TMUX_SOCKET_PREFIX;
export const PORT = Number(process.env.AGENTNET_PORT ?? DEFAULT_PORT);
export const HOST = process.env.AGENTNET_HOST ?? DEFAULT_HOST;
