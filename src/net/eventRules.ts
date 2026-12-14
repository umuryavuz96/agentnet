// Events (docs/research/events.md): the one shape every source makes, the source registry and an agent's own rules.
// Pure: no database, no files. events.ts routes; agentEnv.ts checks the `events` field of a setup with isRules.

/** One event, from any source. `id` is the source's own id of it: the dedupe key with `source`. */
export interface AgentEvent { source: string; kind: string; subject: string; id: string; at: number; title: string; url?: string; fields: Record<string, string>;
  /** the agent whose work made it: never routed back to that agent */ from?: string; /** links in a chain of agentnet events: 1 for the first */ depth?: number }
/** One rule of an agent: which events wake it. `kind` may end in `*` (a prefix). `prompt`: extra text for the agent. */
export interface EventRule { source: string; kind: string; where?: Record<string, string>; prompt?: string; /** routes per hour for this agent, 1-60 (default 6) */ perHour?: number }
export const PER_HOUR = 6;

/** The sources. A new source is one entry here and a module that calls handle(). */
export const EVENT_SOURCES: Record<string, { label: string; kinds: string[]; where: string[] }> = {
  plane: { label: "Plane", kinds: ["issue.created", "issue.updated", "issue.deleted", "comment.created", "comment.updated"], where: ["project", "state", "assignee", "label", "priority"] },
  github: { label: "GitHub", kinds: ["issue.opened", "issue.closed", "issue.comment", "pr.opened", "pr.closed", "pr.merged", "review.submitted", "ci.failed", "ci.passed"], where: ["repo", "branch", "author", "label"] },
  agentnet: { label: "agentnet", kinds: ["job.done", "job.failed"], where: ["agent", "boss", "goal"] },
};

const KIND = /^(?:\*|[a-z][a-z0-9_.-]{0,60}\*?)$/;
const RULE_KEYS = ["source", "kind", "where", "prompt", "perHour"];
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** Why a rule is not good: the part of the rule (".where.foo", "" for the whole rule) and the reason; null when it is good. */
function ruleWhy(r: unknown): { at: string; reason: string } | null {
  const no = (at: string, reason: string) => ({ at, reason });
  if (!isObj(r)) return no("", "a rule is an object");
  const extra = Object.keys(r).find((k) => !RULE_KEYS.includes(k)); if (extra) return no(`.${extra}`, `${extra} is not a field of a rule (${RULE_KEYS.join(", ")})`);
  const src = typeof r.source === "string" ? EVENT_SOURCES[r.source] : undefined;
  if (!src) return no(".source", `${typeof r.source === "string" ? r.source : "this"} is not a source (${Object.keys(EVENT_SOURCES).join(", ")})`);
  if (typeof r.kind !== "string" || !KIND.test(r.kind)) return no(".kind", "kind is a kind such as issue.created, or a prefix with * at the end");
  if (r.where !== undefined) {
    if (!isObj(r.where)) return no(".where", "where is an object of fields");
    for (const [k, v] of Object.entries(r.where)) {
      if (!src.where.includes(k)) return no(`.where.${k}`, `${r.source} has no filter ${k} (${src.where.join(", ")})`);
      if (typeof v !== "string" || !v || v.length > 200) return no(`.where.${k}`, `where.${k} is a text of 200 characters at most`);
    }
  }
  if (r.prompt !== undefined && (typeof r.prompt !== "string" || r.prompt.length > 2000)) return no(".prompt", "prompt is a text of 2000 characters at most");
  if (r.perHour !== undefined && (!Number.isInteger(r.perHour) || (r.perHour as number) < 1 || (r.perHour as number) > 60)) return no(".perHour", "perHour is a whole number from 1 to 60");
  return null;
}
/** Why a rule is not good, or null. */
export const ruleProblem = (r: unknown): string | null => ruleWhy(r)?.reason ?? null;
const RULES_MAX = 50;
/** The first bad value of an `events` list: its path from the field ("events[1].where.foo") and the reason; null for a good list. */
export function rulesWhy(x: unknown): { path: string; reason: string } | null {
  if (!Array.isArray(x)) return { path: "events", reason: "events is a list of rules" };
  if (x.length > RULES_MAX) return { path: "events", reason: `events holds ${RULES_MAX} rules at most` };
  for (const [i, r] of x.entries()) { const w = ruleWhy(r); if (w) return { path: `events[${i}]${w.at}`, reason: w.reason }; }
  return null;
}
export const isRules = (x: unknown): x is EventRule[] => rulesWhy(x) === null;

const low = (s: string) => s.toLowerCase();
/** Does this rule take this event? */
export function matches(r: EventRule, e: AgentEvent): boolean {
  if (r.source !== e.source) return false;
  if (r.kind !== "*" && (r.kind.endsWith("*") ? !e.kind.startsWith(r.kind.slice(0, -1)) : r.kind !== e.kind)) return false;
  // A field with more values (assignees, labels) is a comma list: one of them is enough.
  return Object.entries(r.where ?? {}).every(([k, v]) => (e.fields[k] ?? "").split(",").some((x) => x !== "" && low(x.trim()) === low(v)));
}
