import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { loadEnvFile } from "./envfile";
import { DEFAULT_HOST, DEFAULT_PORT } from "./defaults";
export { DEFAULT_HOST, DEFAULT_PORT };

export const HOME = homedir();
export const VERSION: string = (JSON.parse(readFileSync(join(import.meta.dir, "../../package.json"), "utf8")) as { version: string }).version;
/** Data folder. AGENTNET_HOME wins; default ~/.local/share/agentnet (macOS and Linux). */
export const ROOT = process.env.AGENTNET_HOME ?? join(HOME, ".local", "share", "agentnet");
loadEnvFile(join(ROOT, "config", "env")); // host-only settings (root session name, usage file, hook log dir); env vars win
export const DIRS = ["config", "data", "logs", "run", "trails", "bgjobs"] as const;
export const dir = (d: (typeof DIRS)[number]) => join(ROOT, d);
/** One tmux server per agent: socket = prefix + name (`agentnet-<name>`, the director `agentnet-root`). A scratch service sets
 *  AGENTNET_TMUX_SOCKET_PREFIX (`scratch-<pid>-`): it then uses only its own sockets and never reads the default one. Read live so a test can set it. */
export const TMUX_SOCKET_PREFIX = "agentnet-";
export const tmuxSocketPrefix = (): string => process.env.AGENTNET_TMUX_SOCKET_PREFIX || TMUX_SOCKET_PREFIX;
export const PORT = Number(process.env.AGENTNET_PORT ?? DEFAULT_PORT);
export const HOST = process.env.AGENTNET_HOST ?? DEFAULT_HOST;
