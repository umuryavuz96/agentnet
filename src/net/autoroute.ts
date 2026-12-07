// Spawn-time routing: picks model + effort when the caller gave none. One place: it runs scripts/pick-model.sh (the job's hours pick
// the model; the rules live there and in model-routing.json; no second copy), which logs each pick itself. Personas come from brains (brains.ts), not from here:
// the soul catalog picker (pick-soul.sh) is switched off.
import { join } from "node:path";
import { MODELS, SCRIPTS, usageMode } from "./routing";
import { brainRole, isDefaultBrain } from "./brains";
import { briefFacts, readBrief } from "./briefFacts";
import { leadPick } from "./hierarchy";
import { inferRole, placementConfig } from "./placement";

export interface RouteInput { name: string; /** the brain picked for this spawn: a routing role when the name is not one */ brainName?: string; job?: string; /** what done looks like: read with the job when there is no brief */ goal?: string; ask?: string; need?: string; risk?: number; model?: string; effort?: string; soul?: string; noLog?: boolean; /** the brief file: gives scope/novelty/risk/ask that were not passed */ brief?: string; /** a standing agent with a lead type takes its type's model, not the size of its boot brief */ standing?: boolean; leadType?: string }
export interface Routed { model?: string; effort?: string; soul?: string; audit: string | null; warnings: string[] }
/** Reserve mode: the spawn is refused. `message` is the picker's own explanation. */
export class RouteBlocked extends Error {}

const field = (line: string, k: string) => new RegExp(`(?:^|\\s)${k}=(\\S+)`).exec(line)?.[1];
const clamp = (n: unknown, lo: number, hi: number, dflt: number) => (typeof n === "number" && Number.isInteger(n) && n >= lo && n <= hi ? n : dflt);

async function run(script: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  const p = Bun.spawn(["bash", join(SCRIPTS(), script), ...args], { stdout: "pipe", stderr: "pipe", env: process.env });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out: out.trim().split("\n").pop() ?? "", err: err.trim() };
}

/** Roles to try in order: the name, the name with trailing dash parts dropped (web-dev-brains-1 → web-dev → web; the name itself already covers web-dev-brains),
 *  the brain's role (not the default brain's: it names no job), the role the job words name, then placement's default role (a writer). Never a light role: a light fallback let eco cap a code job to haiku.
 *  pick-model.sh itself drops a trailing -N. */
export function roleCandidates(name: string, brain?: string, job?: string): string[] {
  const out = [name];
  const parts = name.replace(/-\d+$/, "").split("-");
  for (let n = parts.length - 1; n >= 1; n--) out.push(parts.slice(0, n).join("-"));
  if (brain && !isDefaultBrain(brain)) out.push(brainRole(brain) ?? brain);
  const cfg = placementConfig();
  if (job) out.push(inferRole(job, cfg).role);
  out.push(cfg.default_role);
  return [...new Set(out)];
}

/** Risk and ask default to the brief's facts (risk 1 without a brief); the picker reads the size of the job from the brief, or from the job and goal text. An explicit model/effort always wins (a soul is passed through untouched); the picker still runs so reserve mode can refuse. A name that is no role falls back along roleCandidates; a missing picker leaves the spawn unrouted (never an error). */
export async function routeSpawn(i: RouteInput): Promise<Routed> {
  const res: Routed = { model: i.model, effort: i.effort, soul: i.soul, audit: null, warnings: [] };
  // No risk/ask given: read them from the brief (an explicit value still wins, field by field).
  const md = i.risk == null || !i.ask ? readBrief(i.brief) : "";
  const bf = md ? briefFacts(md) : null;
  const risk = i.risk ?? bf?.risk, ask = i.ask || bf?.ask;
  // A full model id (claude-fable-5-2) counts as its alias, so the picker logs it and warns when it overrides the routed model.
  const explicit = MODELS.find((m) => i.model === m || (i.model ?? "").includes(m));
  const lead = i.standing && i.leadType ? leadPick(i.leadType) : null;
  const lines: string[] = [];
  // Usage comes from the service's own reading (the same one the Routing page shows), so the picker never depends on the service's env.
  // Per window with the hours left, so each one meets its own stop line and its own pace in the picker.
  const u = (() => { try { const m = usageMode(); return m.paces.length ? m.paces.map((w) => `${w.key}=${w.pct}${w.hoursLeft == null ? "" : `/${w.hoursLeft}`}`).join(",") : null; } catch { return null; } })();
  // The name is tried as the role first; an unknown one falls back to roleCandidates (pick-model.sh exits 1 "unknown role" before it logs).
  let m = { code: 1, out: "", err: "" };
  for (const role of roleCandidates(i.name, i.brainName, i.job)) {
    m = await pick(role);
    if (!(m.code === 1 && m.err.includes("unknown role"))) break;
  }
  async function pick(role: string) { return run("pick-model.sh", ["--role", role, "--risk", String(clamp(risk, 0, 3, 1)),
    "--ask", ask ?? "", "--job", i.job ?? "", "--goal", i.goal ?? "", ...(bf ? ["--facts", bf.facts] : []), ...(readBrief(i.brief) ? ["--brief", i.brief!] : []), ...(u === null ? [] : ["--windows", u]), ...(i.noLog ? ["--no-log"] : []), ...(explicit ? ["--explicit", explicit] : []), ...(lead ? ["--lead-type", i.leadType!, "--lead-pick", lead] : [])]); }
  if (m.code === 2) throw new RouteBlocked(`usage reserve: ${m.err.split("\n").find((l) => l.startsWith("BLOCKED")) ?? m.out}`);
  if (m.code === 0 && m.out.startsWith("mode=")) {
    lines.push(m.out);
    res.model ??= field(m.out, "model"); res.effort ??= field(m.out, "effort");
    res.warnings.push(...m.err.split("\n").filter(Boolean));
  } else if (m.err) res.warnings.push(`model not routed: ${m.err.split("\n")[0]}`);
  res.audit = lines.join("\n") || null;
  return res;
}
