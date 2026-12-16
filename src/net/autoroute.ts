// Spawn-time routing: picks model + effort when the caller gave none. One place: it runs scripts/pick-model.sh (the job's hours pick
// the model; the rules live there and in model-routing.json; no second copy), which logs each pick itself. Personas come from brains (brains.ts), not from here:
// the soul catalog picker (pick-soul.sh) is switched off.
import { join } from "node:path";
import { MODELS, OLD_TIER, SCRIPTS, TIERS, usageModeLater } from "./routing";
import type { Size } from "../runtime/types";
import { brainRole, isDefaultBrain } from "./brains";
import { briefFacts, readBrief } from "./briefFacts";
import { leadPick } from "./hierarchy";
import { inferRole, placementConfig } from "./placement";
import { db } from "../core/db";
import { ensureSchema } from "./store";

export interface RouteInput { name: string; /** the brain picked for this spawn: a routing role when the name is not one */ brainName?: string; job?: string; /** what done looks like: read with the job when there is no brief */ goal?: string; ask?: string; need?: string; risk?: number; model?: string; effort?: string; soul?: string; noLog?: boolean; /** the brief file: gives scope/novelty/risk/ask that were not passed */ brief?: string; /** a lead of a type (or a standing agent with one) takes its type's model, not the size of its boot brief */ standing?: boolean; lead?: boolean; leadType?: string; /** an agent name: route a model other than that agent's, and no weaker pick where one step reaches higher (a verifier of its work) */ unlike?: string }
export interface Routed { pickId?: string; model?: string; /** the tier the picker chose (its `tier=` field) */ tier?: Size; standardTier?: Size; effort?: string; soul?: string; audit: string | null; warnings: string[];
  /** the default provider is at its stop line (why): the spawn goes on only when it lands on another provider or account (routes.ts) */ reserved?: string }
/** Reserve mode: the spawn is refused. `message` is the picker's own explanation; `reasons`: one per provider when rankModels found no candidate. */
export class RouteBlocked extends Error { constructor(message: string, readonly reasons: string[] = []) { super(message); } }

const field = (line: string, k: string) => new RegExp(`(?:^|\\s)${k}=(\\S+)`).exec(line)?.[1];
const clamp = (n: unknown, lo: number, hi: number, dflt: number) => (typeof n === "number" && Number.isInteger(n) && n >= lo && n <= hi ? n : dflt);

async function run(script: string, args: string[], pickId?: string): Promise<{ code: number; out: string; err: string }> {
  const p = Bun.spawn(["bash", join(SCRIPTS(), script), ...args], { stdout: "pipe", stderr: "pipe", env: { ...process.env, AGENTNET_PICK_ID: pickId } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out: out.trim().split("\n").pop() ?? "", err: err.trim() };
}

/** A full model id (claude-fable-5-2) counts as its alias. */
const alias = (model?: string | null) => MODELS.find((m) => (model ?? "").includes(m));

/** The model alias of an agent's newest run, finished or not. No answer is an error: `unlike` never falls back in silence. */
function modelOf(name: string): string | null {
  ensureSchema();
  const row = db().query("SELECT model FROM agents WHERE name = ? ORDER BY gen DESC LIMIT 1").get(name) as { model: string | null } | null;
  if (!row) throw new Error(`unlike: no agent named ${name}`);
  if (!row.model) throw new Error(`unlike: agent ${name} has no model that agentnet knows (none)`);
  return alias(row.model) ?? null; // another provider's model (no alias): the spawn route skips it among the router's suggestions (routes.ts)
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
  const res: Routed = { pickId: i.noLog ? undefined : crypto.randomUUID(), model: i.model, effort: i.effort, soul: i.soul, audit: null, warnings: [] };
  const other = i.unlike ? modelOf(i.unlike) : null; // before the picker, so a bad name logs no pick
  // No risk/ask given: read them from the brief (an explicit value still wins, field by field).
  const md = i.risk == null || !i.ask ? readBrief(i.brief) : "";
  const bf = md ? briefFacts(md) : null;
  const risk = i.risk ?? bf?.risk, ask = i.ask || bf?.ask;
  // The alias, so the picker logs it and warns when it overrides the routed model.
  const explicit = alias(i.model);
  const lead = (i.standing || i.lead) && i.leadType ? leadPick(i.leadType) : null; // AGENT-1169: every lead of a type, not only a standing one
  const lines: string[] = [];
  // Usage comes from the service's own reading (the same one the Routing page shows), so the picker never depends on the service's env.
  // Per window with the hours left, so each one meets its own stop line and its own pace in the picker.
  const u = await (async () => { try { const m = await usageModeLater(); return m.paces.length ? m.paces.map((w) => `${w.key}=${w.pct}${w.hoursLeft == null ? "" : `/${w.hoursLeft}`}`).join(",") : null; } catch { return null; } })();
  // The name is tried as the role first; an unknown one falls back to roleCandidates (pick-model.sh exits 1 "unknown role" before it logs).
  let m = { code: 1, out: "", err: "" }, picked = "";
  for (const role of roleCandidates(i.name, i.brainName, i.job)) {
    m = await pick(role); picked = role;
    if (!(m.code === 1 && m.err.includes("unknown role"))) break;
  }
  async function pick(role: string, wins: string | null = u, noLog = !!i.noLog, priority?: string) { return run("pick-model.sh", ["--role", role, "--risk", String(clamp(risk, 0, 3, 1)), ...(priority ? ["--priority", priority] : []),
    "--ask", ask ?? "", "--job", i.job ?? "", "--goal", i.goal ?? "", ...(bf ? ["--facts", bf.facts] : []), ...(readBrief(i.brief) ? ["--brief", i.brief!] : []), ...(wins === null ? [] : ["--windows", wins]), ...(noLog ? ["--no-log"] : []), ...(explicit ? ["--explicit", explicit] : []), ...(lead ? ["--lead-type", i.leadType!, "--lead-pick", lead] : [])], noLog ? undefined : res.pickId); }
  if (m.code === 2) {
    // The windows are the default provider's. They stop a spawn that names its model; any other one may still run elsewhere: the tier is
    // read on idle windows, and rankModels looks at each provider and account by its own usage.
    res.reserved = `usage reserve: ${m.err.split("\n").find((l) => l.startsWith("BLOCKED")) ?? m.out}`;
    if (explicit) throw new RouteBlocked(res.reserved);
    m = await pick(picked, "five_hour=0/5,seven_day=0/168");
    m.err = [m.err, res.reserved].filter(Boolean).join("\n");
  }
  if (m.code === 0 && m.out.startsWith("mode=")) {
    lines.push(m.out.replace(/(?:^|\s)model=\S+/, ""));
    res.model ??= field(m.out, "model"); res.effort ??= field(m.out, "effort");
    // The tier for rankModels is the UNCAPPED one: the picker's mode comes from the default provider's windows, so its tier= is eco-capped,
    // and rankModels caps each provider by its own mode. In eco, ask the picker again on idle windows (no log, no risk of a block).
    const t = field(m.out, "tier") as Size | undefined, capped = m.out.startsWith("mode=eco");
    const u0 = capped ? await pick(picked, "five_hour=0/5,seven_day=0/168", true) : null;
    const raw = (u0?.code === 0 ? field(u0.out, "tier") : undefined) as Size | undefined;
    res.tier = lead ? undefined : [raw, t].find((x) => x && TIERS.includes(x)); // a lead type's own model is fixed: the router does not move it
    const standard = lead ? null : await pick(picked, "five_hour=0/5,seven_day=0/168", true, "balance");
    const st = standard?.code === 0 ? field(standard.out, "tier") as Size | undefined : undefined;
    res.standardTier = st && TIERS.includes(st) ? st : res.tier;
    res.warnings.push(...m.err.split("\n").filter(Boolean));
  } else if (m.err) res.warnings.push(`model not routed: ${m.err.split("\n")[0]}`);
  if (other) {
    const routed = alias(res.model);
    if (!res.model) throw new Error(`unlike ${i.unlike}: no model was routed, so agentnet cannot make sure it differs: pass a model`);
    // `unlike` asks for a second pair of eyes: the same model or a weaker one takes one step. An unknown model id is left alone.
    // Steps by tier (AGENT-1289): the alias names its tier until spawn takes a suggestion (job 4).
    const at = TIERS.indexOf(OLD_TIER[other]!), was = routed ? TIERS.indexOf(OLD_TIER[routed]!) : -1;
    const to = at < 2 ? at + 1 : at - 1; // one step up from the two small tiers, one step down from the others
    if (was >= 0 && was <= at) {
      // A model the caller or the ask named is not changed in silence: the caller decides.
      if (i.model || m.out.includes("explicit:")) {
        if (was === at) throw new Error(`unlike ${i.unlike}: ${other} is the model of ${i.unlike}: name another model, or drop unlike`);
        res.warnings.push(`unlike ${i.unlike}: ${routed} is weaker than its model (${other}); the named model stays`);
      } else if (to !== was) {
        res.model = MODELS.find((m) => OLD_TIER[m] === TIERS[to]);
        lines.push(`unlike ${i.unlike} (${other}): model ${routed} -> ${res.model}`);
        res.warnings.push(`unlike ${i.unlike}: model ${routed} -> ${res.model}${m.out.startsWith("mode=eco") && to > was ? "; this wins over the eco cap" : ""}`);
      }
    }
  }
  res.audit = lines.join("\n") || null;
  return res;
}
