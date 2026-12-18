// The update of a service that runs from `<home>/versions/current`: the same job, state file, log and events as run.ts, so the
// page, the CLI and the night update follow it unchanged. Fetch the release into its own folder, then versionUpdate.ts: copy the
// databases, switch, restart, health, the sessions. Nothing of the running version is edited, so going back is a switch.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_HOST, DEFAULT_PORT } from "../core/defaults";
import { check } from "./check";
import { expectedSlug } from "./preflight";
import { pruneLogs, writeAtomic, type JobResult, type RunOpts, type Step, type StepId, type UpdateEvent } from "./run";
import { cmp, fromPackage, parseTag, versionOf } from "./version";
import { currentVersion, fromGitHub, installVersion, pruneVersions } from "./versions";
import { updateToVersion, type UDeps, type UStepId } from "./versionUpdate";

export const VERSIONED_STEPS: StepId[] = ["preflight", "checkout", "backup", "swap", "restart", "health", "agents"];
const STEP_OF: Record<UStepId, StepId> = { backup: "backup", switch: "swap", restart: "restart", health: "health", agents: "agents" };
export interface VersionedDeps { fill?: (version: string) => (dir: string) => Promise<void> | void; latest?: () => Promise<string | null>; update?: Partial<UDeps> }

export async function runVersioned(o: RunOpts & { versioned?: VersionedDeps }): Promise<JobResult> {
  const id = o.jobId ?? `upd-${Date.now()}`, home = o.home;
  const host = o.host ?? process.env.AGENTNET_HOST ?? DEFAULT_HOST, port = o.port ?? Number(process.env.AGENTNET_PORT ?? DEFAULT_PORT);
  const runDir = join(home, "run"); mkdirSync(runDir, { recursive: true });
  const logFile = join(runDir, `update-${id}.jsonl`), stateFile = join(runDir, "update-state.json");
  const steps: Step[] = VERSIONED_STEPS.map((s) => ({ id: s, state: "pending" }));
  const emit = (e: UpdateEvent) => { appendFileSync(logFile, JSON.stringify(e) + "\n"); o.onEvent?.(e); };
  const patch = (sid: StepId, p: Partial<Step>) => { const s = steps.find((x) => x.id === sid)!; Object.assign(s, p); emit({ t: Date.now(), type: "step", step: { ...s } }); };
  const cur = currentVersion(home) ?? "", from = cur ? `v${cur}` : "", startedAt = Date.now();
  let to = "";
  let skipTag: string | undefined = (() => { try { return JSON.parse(readFileSync(stateFile, "utf8")).skipTag as string | undefined; } catch { return undefined; } })();
  const state = (running: boolean, r?: JobResult) => writeAtomic(stateFile, JSON.stringify({ ...(r ?? { id, running, from, to, startedAt }), ...(skipTag ? { skipTag } : {}) }));
  const finish = (r: Omit<JobResult, "id" | "from" | "to" | "steps">): JobResult => {
    for (const s of steps) if (s.state === "pending") s.state = "skipped";
    const result: JobResult = { id, from, to, steps: steps.map((s) => ({ ...s })), ...r };
    emit({ t: Date.now(), type: "done", result });
    if (r.outcome === "rolled-back" || r.outcome === "rollback-failed") skipTag = to;
    state(false, result); pruneLogs(runDir);
    return result;
  };

  state(true);
  // preflight: which release, and is it newer
  const t0 = Date.now();
  const latest = o.expectTag ?? (o.versioned?.latest ? await o.versioned.latest() : (await check({ force: true, home, repo: o.repo })).latest?.tag ?? null);
  const want = latest ? parseTag(latest) : null, have = fromPackage(cur);
  to = want?.tag ?? "";
  emit({ t: Date.now(), type: "start", id, from, to, source: o.source, steps: VERSIONED_STEPS });
  patch("preflight", { state: "running" });
  if (!want || !have) { patch("preflight", { state: "failed", detail: "no-release", ms: Date.now() - t0 }); return finish({ outcome: "refused", reason: "no-release", hint: "No release was found to update to. Check the network, then try again." }); }
  if (cmp(want, have) <= 0) { patch("preflight", { state: "ok", detail: "already newest", ms: Date.now() - t0 }); return finish({ outcome: "current" }); }
  const slug = expectedSlug(o.repo);
  if (!slug && !o.versioned?.fill) { patch("preflight", { state: "failed", detail: "no-origin", ms: Date.now() - t0 }); return finish({ outcome: "refused", reason: "no-origin", hint: "This version names no GitHub repository to fetch releases from." }); }
  patch("preflight", { state: "ok", ms: Date.now() - t0 });
  state(true);

  // checkout: the release in its own folder, whole or not at all
  const ver = versionOf(want), t1 = Date.now();
  patch("checkout", { state: "running" });
  try {
    const r = await installVersion(home, ver, (o.versioned?.fill ?? ((v: string) => fromGitHub(slug!, v)))(ver));
    patch("checkout", { state: "ok", detail: r.fresh ? undefined : "installed already", ms: Date.now() - t1 });
  } catch (e) {
    const msg = (e as Error).message;
    patch("checkout", { state: "failed", detail: msg, ms: Date.now() - t1 });
    return finish({ outcome: "rolled-back", reason: `checkout failed: ${msg}` }); // nothing was switched: the running version is untouched
  }

  const r = await updateToVersion({ home, to: ver, host, port, id, deps: o.versioned?.update, onStep: (s) => patch(STEP_OF[s.id], { state: s.state, ...(s.detail ? { detail: s.detail } : {}) }) });
  if (r.outcome === "updated") { try { pruneVersions(home); } catch { /* an old folder that stays is no failure */ } return finish({ outcome: "updated", ...(r.agents ? { agents: r.agents } : {}) }); }
  if (r.outcome === "refused") return finish({ outcome: "refused", reason: "locked", hint: r.reason });
  if (r.outcome === "current") return finish({ outcome: "current" });
  return finish({ outcome: r.outcome, reason: r.reason, ...(r.manual ? { manual: r.manual } : {}) });
}
