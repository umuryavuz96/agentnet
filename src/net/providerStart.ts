// The first start of an agent whose provider runs a process but is not the default one (spawn-agent.sh only knows the default).
// The adapter makes the config folder (prepareConfig) and the command (launch); the same adapter starts it (Runtime.start), as a wake does.
// Also: the nudge. A message for an idle agent of an adapter with no plugin channel is handed over by its hooks, so an idle session
// needs one fixed line typed to start a turn (adapter.send with `queued`).
import { join } from "node:path";
import { firstTask } from "./firstTask";
import { sharedManualShort } from "../core/layout";
import { spawnsInAgentd, useAgentd } from "../agentd/host";
import { HOST, PORT, ROOT } from "../core/config";
import { db } from "../core/db";
import { logEvent } from "../core/logger";
import { runtimeFor, type LaunchPlan, type Runtime } from "../runtime";
import { BASIC_ENV } from "./agentEnv";
import { INSTRUCTION_FILES } from "../runtime/instructions";
import { effortFor } from "../runtime/modelInfo";
import { launchRecord } from "../runtime/launchPlan";
import { fromBody, saveLaunch } from "./launchRecord";
import { envDefOf, prepareWithSetup } from "./setupApply";
import { setNudger } from "./routes";
import { get } from "./store";

const SHIMS = join(import.meta.dir, "..", "..", "scripts", "shims");
const BIN = join(import.meta.dir, "..", "..", "bin", "agentnet");
export const bootPrompt = (name: string, boss: string, job: string, short = false, pointer = false, goal?: string | null, brief?: string | null) => short
  // A protocol agent: no marker; the pointer to the short manual only when it has no instruction file (the full manual is 45 KB). Its host hands each message over
  // as a new prompt (protocolHost.ts), so the words stop the boot turn from polling the inbox and opening every tool (AGENT-1281: agy boot turn 29.3 s to 2.1 s, model low).
  ? `You are ${name} on agentnet (boss: ${boss}). Your job: ${job}. Messages from the owner and your boss reach you as new prompts: do not poll the inbox. Use the agentnet tools only when the work needs them, and report to your boss when the job is done.${pointer ? ` Read ${sharedManualShort(join(import.meta.dir, "..", ".."))} first: it is short.` : ""}${goal || brief ? `\n${firstTask({ goal, brief })}` : ""}`
  : `[agentnet:boot] You are ${name} on agentnet (boss: ${boss}). Your job: ${job}. Read your instructions, use the agentnet tools, and report to your boss when done.`;

export interface FirstStart { id: string; name: string; tokenFile: string; job: string; /** The goal line and the brief path of the spawn (AGENT-1288). */ goal?: string | null; brief?: string | null; boss: string; model: string | null; /** The effort the spawn named or the router picked; dropped for a model that takes none. */ effort?: string | null; cwd: string; permissionMode?: string | null; account?: string | null; by: string }
/** Make the config folder, the launch record and the process of a new agent. Answers the start result; a failure is logged and returned, never thrown. */
export async function startFirst(a: FirstStart, rt: Runtime = runtimeFor(a.id)): Promise<{ state: "done" } | { state: "failed"; detail: string }> {
  try {
    const dir = (await prepareWithSetup({ id: a.id, name: a.name, env_def: envDefOf(a.id) }, a.cwd, rt, { project: a.cwd, account: a.account ?? null, model: a.model, effort: effortFor(rt, a.model, a.effort) || null, permissionMode: a.permissionMode ?? null })).p.dir;
    const session = `agentnet-${a.name}`, first = bootPrompt(a.name, a.boss, a.job, !!rt.caps.protocol, !!rt.caps.protocol && !(rt.kind in INSTRUCTION_FILES), a.goal, a.brief);
    const plan: LaunchPlan = { name: a.name, job: a.job, boss: a.boss, url: `http://${HOST}:${PORT}/api/v1/agentnet`, tokenFile: a.tokenFile, mod: "", soulFile: "", model: a.model ?? "", effort: effortFor(rt, a.model, a.effort), permissionMode: a.permissionMode ?? "", settings: "",
      leanFile: "", leanChrome: "", channel: "", channelFlag: "", extraArgs: [], compactWindow: "", configDir: dir, project: a.cwd, firstPrompt: first, session, lang: process.env.LANG ?? "" };
    const out = rt.launch(plan), argv = [rt.cmd.bin(process.env), ...out.argv.slice(1)];
    saveLaunch(fromBody(a.id, { ...launchRecord(rt.kind, plan), argv })); // the record of a spawn, as the launcher posts it
    const env: Record<string, string> = Object.fromEntries(BASIC_ENV.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
    Object.assign(env, out.env, { AGENTNET_HOME: ROOT, AGENTNET_BIN: BIN, PATH: `${SHIMS}:${env.PATH ?? ""}` });
    if (spawnsInAgentd()) useAgentd(session); // the machine's switch for new agents (config/terminal.json), as spawn-agent.sh reads it
    const r = await rt.start({ id: a.id, name: a.name, session, tokenFile: a.tokenFile, conversation: null, model: a.model, launch: { argv, env, cwd: a.cwd }, prompt: first, by: a.by });
    if (r.state === "failed") logEvent("error", "agentnet: start failed", { agent: a.name, detail: r.detail });
    return r;
  } catch (e) { logEvent("error", "agentnet: start failed", { agent: a.name, detail: (e as Error).message }); return { state: "failed", detail: (e as Error).message }; }
}

// ---------- the nudge ----------
const NUDGE_GAP_MS = 20_000, last = new Map<string, number>();
const hookDelivered = (rt: Runtime) => rt.caps.process && !rt.caps.plugin && !rt.caps.channels;
/** Mail waits for this agent. A live, awake agent that runs a process with no plugin and sits idle gets the nudge, at most once in NUDGE_GAP_MS. */
export async function nudgeIfIdle(id: string, now = Date.now()): Promise<boolean> {
  const s = get(id);
  if (!s || s.life !== "live" || s.asleepAt || (last.get(id) ?? 0) + NUDGE_GAP_MS > now) return false;
  const row = db().query("SELECT name, provider FROM agents WHERE id = ?").get(id) as { name: string; provider: string | null } | null;
  if (!row?.provider) return false;
  const rt = runtimeFor(id);
  if (!hookDelivered(rt)) return false;
  last.set(id, now);
  const r = await rt.send({ agent: row.name, session: `agentnet-${row.name}`, pid: s.pid, conversation: s.session, project: s.project }, { text: "", queued: true });
  if (!r.ok) logEvent("warn", "agentnet: nudge not typed", { agent: row.name, code: r.code, detail: r.detail });
  return r.ok;
}
setNudger((id) => { void nudgeIfIdle(id).catch((e) => logEvent("warn", "agentnet: nudge failed", { error: String(e) })); });
export const _resetNudge = (): void => { last.clear(); };
