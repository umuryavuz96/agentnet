// Routing facts read from a job brief, for a spawn that gave no --scope/--novelty/--risk/--ask: the `## Steps` count and the files
// it names set the scope, a few words in its title and steps set novelty and risk, the owner's quote is the ask. Only the title and
// steps: the rest of a brief (facts, rules, how) names words like "design" or "delete" that are not the job. Crude on purpose: the decision log shows
// which facts were used (`facts`), and an explicit flag always wins.
import { isAbsolute } from "node:path";
import { readFileSync, statSync } from "node:fs";
import { briefSteps } from "./jobs";

/** The brief file of a spawn or a job_open: an absolute .md path of at most 200 KB. Anything else reads as empty. */
export function readBrief(path: string | undefined): string {
  try { return path && isAbsolute(path) && /\.(md|markdown|txt)$/i.test(path) && statSync(path).size <= 200_000 ? readFileSync(path, "utf8") : ""; } catch { return ""; }
}

export interface BriefFacts { scope: number; novelty: number; risk: number; ask?: string; /** one line for the decision log */ facts: string }

const FILE = /(?:[\w.-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:tsx?|vue|py|sh|md|json|swift|m?js|css|html|sql|ya?ml|toml)\b/g;
const NOV_HIGH = /\b(design|redesign|prototype|explore|research|ambiguous|invent|brand|logo|naming|from scratch)\b/gi;
const NOV_LOW = /\b(fix|bug|typo|rename|revert|bump|tweak)\b/gi;
const RISK: [number, RegExp][] = [
  [3, /\b(irreversible|force[- ]push|drop table|rm -rf|wipe)\b/gi],
  [2, /\b(money|payments?|billing|security|secrets?|passwords?|credentials?|delete|deleting|live data|production data)\b/gi],
  [1, /\b(live|deploy|deployed|ui|page|screen)\b/gi],
];
const words = (md: string, re: RegExp) => [...new Set([...md.matchAll(re)].map((m) => m[1]!.toLowerCase()))];
const OWNER = /\bowner\b[^\n"“]{0,80}["“]([^"”\n]{2,300})["”]/i;

export function briefFacts(md: string): BriefFacts {
  const list = briefSteps(md), steps = list.length, files = new Set(md.match(FILE) ?? []).size;
  const stepScope = Math.min(5, 1 + Math.floor(steps / 2));
  const fileScope = files <= 1 ? 1 : files <= 3 ? 2 : files <= 6 ? 3 : files <= 10 ? 4 : 5;
  const focus = [/^#\s+(.+)$/m.exec(md)?.[1] ?? "", ...list].join("\n").trim() || md;
  const hi = words(focus, NOV_HIGH), lo = words(focus, NOV_LOW);
  const novelty = hi.length ? 3 : lo.length ? 1 : 2;
  let risk = 0, rw: string[] = [];
  for (const [lvl, re] of RISK) { const w = words(focus, re); if (w.length) { risk = lvl; rw = w; break; } }
  const ask = OWNER.exec(md)?.[1]?.trim() || undefined;
  const used = [...(hi.length ? hi : lo), ...rw].slice(0, 6);
  const facts = `brief: steps ${steps}, files ${files}${used.length ? `, words ${used.join("/")}` : ""}${ask ? ", owner quote" : ""}`;
  return { scope: Math.max(stepScope, fileScope), novelty, risk, ...(ask ? { ask } : {}), facts };
}
