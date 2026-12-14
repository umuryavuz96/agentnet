// Launch-record backfill at boot (spec 3.6 step 2). Apart from launchRecord.ts: this file reads processes (directorFresh.ts), and the routes import the record only.
import { existsSync } from "node:fs";
import { logEvent } from "../core/logger";
import { copyFiles, getLaunch, saveLaunch } from "./launchRecord";
import { readProc, type Proc } from "./directorFresh";
import { runtimeFor } from "../runtime";
import { onBoard } from "./store";

/** Backfill (spec 3.6 step 2): for each live or starting row with a pid and no record, read what the process was started with. A row whose
 *  process is gone gets none (it shows as unrecoverable later). Never throws; returns the ids it filled. */
export function backfillLaunch(deps: { proc?: (pid: number) => Proc | null; now?: number; root?: string } = {}): string[] {
  const read = deps.proc ?? readProc, filled: string[] = [];
  for (const s of onBoard()) {
    if ((s.life !== "live" && s.life !== "starting") || !s.pid || getLaunch(s.id)) continue;
    try {
      const p = read(s.pid); if (!p) continue;
      const cmd = runtimeFor(s.id).cmd, head = cmd.argvHead(p.argv), argv = [...p.argv.slice(0, head), ...cmd.keptArgs(p.argv.slice(head))];
      const wanted = argv.filter((a) => a.startsWith("/") && existsSync(a));
      saveLaunch({ agent_id: s.id, argv, first_prompt: null, cwd: s.project, env: p.env, files: copyFiles(s.id, argv, wanted, deps.root), session_id: s.session, tmux_socket: "default", tmux_session: s.pane?.replace(/^=|:$/g, "") || `agentnet-${s.name}`, source: "backfill" }, deps.now);
      filled.push(s.id);
    } catch (e) { logEvent("warn", "launch backfill failed", { agent: s.id, error: String(e) }); }
  }
  return filled;
}
