// Where agentd keeps its socket. A folder of its own: the tests and a second home never meet the live one.
import { homedir } from "node:os";
import { join } from "node:path";

export const agentdDir = (): string => process.env.AGENTNET_AGENTD_DIR ?? join(process.env.AGENTNET_HOME ?? join(homedir(), ".local", "share", "agentnet"), "run", "agentd");
export const agentdSocket = (dir = agentdDir()): string => join(dir, "agentd.sock");
