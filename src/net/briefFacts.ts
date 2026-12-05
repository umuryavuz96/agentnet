// Routing facts read from a job brief, for a spawn that gave no --risk/--ask: a few words in its title and steps set the risk (the
// floor under the model the job's hours pick), the owner's quote is the ask (it can name a model). Only the title and steps: the rest
// of a brief (facts, rules, how) names words like "delete" that are not the job. Crude on purpose: the decision log shows which facts
// were used (`facts`), and an explicit flag always wins. The size of the job is not read here: scripts/router-complexity.py reads it.
import { isAbsolute } from "node:path";
import { readFileSync, statSync } from "node:fs";
import { briefSteps } from "./jobs";

/** The brief file of a spawn or a job_open: an absolute .md path of at most 200 KB. Anything else reads as empty. */
export function readBrief(path: string | undefined): string {
  try { return path && isAbsolute(path) && /\.(md|markdown|txt)$/i.test(path) && statSync(path).size <= 200_000 ? readFileSync(path, "utf8") : ""; } catch { return ""; }
}

export interface BriefFacts { risk: number; ask?: string; /** one line for the decision log */ facts: string }

const RISK: [number, RegExp][] = [
  [3, /\b(irreversible|force[- ]push|drop table|rm -rf|wipe)\b/gi],
  [2, /\b(money|payments?|billing|security|secrets?|passwords?|credentials?|delete|deleting|live data|production data)\b/gi],
  [1, /\b(live|deploy|deployed|ui|page|screen)\b/gi],
];
const words = (md: string, re: RegExp) => [...new Set([...md.matchAll(re)].map((m) => m[1]!.toLowerCase()))];
const OWNER = /\bowner\b[^\n"“]{0,80}["“]([^"”\n]{2,300})["”]/i;

export function briefFacts(md: string): BriefFacts {
  const list = briefSteps(md);
  const focus = [/^#\s+(.+)$/m.exec(md)?.[1] ?? "", ...list].join("\n").trim() || md;
  let risk = 0, rw: string[] = [];
  for (const [lvl, re] of RISK) { const w = words(focus, re); if (w.length) { risk = lvl; rw = w; break; } }
  const ask = OWNER.exec(md)?.[1]?.trim() || undefined;
  const facts = `brief: steps ${list.length}${rw.length ? `, words ${rw.slice(0, 6).join("/")}` : ""}${ask ? ", owner quote" : ""}`;
  return { risk, ...(ask ? { ask } : {}), facts };
}
