// The role of an agent whose start the service makes itself: its brain, then the machine's local notes. An agent that scripts/spawn-agent.sh
// starts gets the same two in its system prompt file; that script ends before it when the service starts the agent.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { localText } from "../runtime/localLayer";
import { ROOT } from "../core/config";
import { db } from "../core/db";
import { logEvent } from "../core/logger";
import { pickBrain } from "./brains";

const localFiles = (dir: string) => { try { return readdirSync(dir).filter((f) => f.endsWith(".md")).map((name) => ({ name, text: readFileSync(join(dir, name), "utf8") })); } catch { return []; } };
/** "" for an agent with no brain on its row. The brain is read as it is now, so a restart gets its newest version. */
export function roleText(id: string, project: string, dir = join(ROOT, "local")): string {
  const row = (() => { try { return db().query("SELECT name, soul, director FROM agents WHERE id = ?").get(id) as { name: string; soul: string | null; director: number | null } | null; } catch { return null; } })();
  const brain = /^([a-z0-9][a-z0-9/-]*)@v\d+$/.exec(row?.soul ?? "")?.[1];
  if (!row || row.director || !brain) return "";
  let text = "";
  try { const b = pickBrain(brain, brain, project); if (b?.name === brain) text = b.text.trim(); } catch (e) { logEvent("warn", "agentnet: no role text", { agent: row.name, brain, error: (e as Error).message }); }
  return [text, localText(localFiles(dir), { kind: "worker", roles: [brain], brains: [brain, row.soul!] })].filter(Boolean).join("\n\n---\n\n");
}
