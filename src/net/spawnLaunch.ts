// The spawn tool starts the agent: the server runs the same launcher `agentnet spawn` runs (scripts/spawn-agent.sh), which
// registers the agent (POST /spawn without `launch`) and starts it in tmux. Before this the tool only made a record and the
// director told the owner an agent that never ran was starting (docs/plans/agent-capability-discovery.md 2.6).
import { join } from "node:path";
import { HOST, PORT, ROOT } from "../core/config";
import { rootTokenFile } from "../core/layout";
import { pluginDir } from "../runtime/pluginDir";

const REPO = join(import.meta.dir, "..", "..");
type Json = Record<string, unknown>;
const s = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : undefined);
const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? String(Math.trunc(x)) : undefined);

/** Body of the spawn tool to the launcher's argv: one flag per field the launcher knows. `--no-wait`: the tool answers when tmux has the session, not when the agent is ready. */
export function launchArgs(b: Json): string[] {
  const name = s(b.name) ?? (s(b.role) ? `@${s(b.role)}` : "");
  const env = (b.env && typeof b.env === "object" ? b.env : {}) as Json; // the setup of its own (agentEnv.ts): a type of a team pack has one in its pack
  const flags: [string, string | undefined][] = [["--role", s(b.name) ? s(b.role) : undefined], ["--brain", s(b.brain)], ["--def", s(env.def)], ["--project", s(b.project)], ["--model", s(b.model)], ["--effort", s(b.effort)], ["--unlike", s(b.unlike)], ["--risk", n(b.risk)], ["--need", s(b.need)], ["--ask", s(b.ask)],
    ["--job", s(b.job)], ["--goal", s(b.goal)], ["--boss", s(b.boss)], ["--brief", s(b.brief)], ["--max-steps", n(b.max_steps)], ["--team", s(b.team)], ["--permission-mode", s(b.permissionMode)], ["--provider", s(b.provider)],
    ["--goal-id", s(b.goal_id) ?? (n(b.goal_id) ? `G${n(b.goal_id)}` : undefined)], ["--lead-type", s(b.lead_type)], ["--product", s(b.product)], ["--copy-of", s(b.copy_of)],
    ["--add-mcp", s(b.add_mcp)], ["--add-skill", s(b.add_skill)], ["--shared", s(b.shared)], ["--edits-code", typeof b.edits_code === "boolean" ? (b.edits_code ? "yes" : "no") : undefined]]; // the lead layer fields (lead-layer spec 3.3, 3.4)
  return [name, "--no-wait", ...flags.flatMap(([f, v]) => (v ? [f, v] : [])), ...(b.lead === true ? ["--lead"] : []), ...(b.orphan === true ? ["--orphan"] : [])];
}
export interface LaunchResult { ok: boolean; output: string }
export type Runner = (argv: string[], env: Record<string, string>) => Promise<LaunchResult>;
const run: Runner = async (argv, env) => {
  const p = Bun.spawn([join(REPO, "scripts", "spawn-agent.sh"), ...argv], { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { ok: code === 0, output: (out + err).trim().split("\n").slice(-20).join("\n").slice(0, 2000) };
};
/** Start the agent: the launcher's own answer, registered with `tokenFile` (a lead's own) or root's token; so a refusal (reserve mode, bad project) reaches the director as written. */
export function launchSpawn(b: Json, runner: Runner = run, tokenFile?: string): Promise<LaunchResult> { return launchArgv(launchArgs(b), runner, tokenFile); }
/** The launcher with flags made by the caller (a standing agent's file: standing.ts). */
export function launchArgv(argv: string[], runner: Runner = run, tokenFile?: string): Promise<LaunchResult> {
  return runner(argv, { AGENTNET_HOME: ROOT, AGENTNET_URL: `http://${HOST}:${PORT}/api/v1/agentnet`, AGENTNET_ROOT_TOKEN_FILE: tokenFile ?? rootTokenFile(), AGENTNET_BIN: join(REPO, "bin", "agentnet"), AGENTNET_MOD_DIR: pluginDir() });
}
