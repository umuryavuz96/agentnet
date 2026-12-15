// The launch plan on the wire: `agentnet launch-plan --provider <kind>` reads one JSON object (scripts/spawn-agent.sh), asks the adapter
// for the command, and prints the launch record the launcher posts to POST /agents/<name>/launch. No process, no file.
import { resolveRuntime } from "./index";
import type { LaunchPlan } from "./types";

const STR_FIELDS = ["name", "job", "boss", "url", "tokenFile", "mod", "soulFile", "model", "effort", "permissionMode", "settings", "leanFile", "leanChrome", "channel", "channelFlag", "compactWindow", "configDir", "project", "firstPrompt", "session", "lang"] as const;

/** A plan from JSON text. A missing field is "" and extraArgs is []; anything of another type is an error that names the field. */
export function parsePlan(text: string): LaunchPlan {
  let j: Record<string, unknown>;
  try { j = JSON.parse(text); } catch { throw new Error("The launch plan is not JSON."); }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("The launch plan must be a JSON object.");
  const plan = { extraArgs: [] as string[] } as Record<string, unknown>;
  for (const k of STR_FIELDS) {
    if (j[k] !== undefined && typeof j[k] !== "string") throw new Error(`The launch plan field ${k} must be a string.`);
    plan[k] = j[k] ?? "";
  }
  if (j.extraArgs !== undefined && !(Array.isArray(j.extraArgs) && j.extraArgs.every((x) => typeof x === "string"))) throw new Error("The launch plan field extraArgs must be a list of strings.");
  plan.extraArgs = (j.extraArgs as string[] | undefined) ?? [];
  return plan as unknown as LaunchPlan;
}

/** The record of POST /agents/<name>/launch, keys in the order the launcher always wrote them. `tmux_session` is the name of that field in the
 *  stored record (launchRecord.ts): the field of the plan is the neutral `session`. */
export function launchRecord(provider: string, plan: LaunchPlan): { argv: string[]; first_prompt: string; cwd: string; env: Record<string, string>; files: string[]; tmux_session: string } {
  const out = resolveRuntime({ provider }).launch(plan);
  return { argv: out.argv, first_prompt: plan.firstPrompt, cwd: plan.project, env: out.env, files: out.files, tmux_session: plan.session };
}

/** The program a start of this kind runs (`Command.bin` on the environment of the launcher). */
export const programOf = (provider: string, env: Record<string, string | undefined> = process.env): string => resolveRuntime({ provider }).cmd.bin(env);

/** The end of a boot script for a kind that is not Claude Code: its environment and its command, one `exec`. The script removes itself first. */
export function startScriptOf(provider: string, plan: LaunchPlan): string {
  const rt = resolveRuntime({ provider }), out = rt.launch(plan);
  return rt.cmd.startScript(out.argv, out.env);
}
