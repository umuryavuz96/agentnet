#!/usr/bin/env bun
// Start a standing product lead (lead-layer spec 2, 5, 6 job 5; hierarchy doc 6): a lead row (lead = 1, lead_type, product = the repo),
// standing, so its done report does not finish it: it idles between works. Its first job is the boot: read the manual and this brief,
// report ready. Root then hands it works with `agentnet goal assign G<n> <name>`.
//
//   bun scripts/lead-start.ts --goal-id G<n> [--name lead-agentnet] [--product DIR] [--lead-type product-lead] [--print]
//
// --print writes the brief and prints the spawn-agent.sh command without starting the lead.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { dir } from "../src/core/config";
import { hierarchyConfig } from "../src/net/hierarchy";

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const name = arg("--name", "lead-agentnet")!, product = resolve(arg("--product", join(import.meta.dir, ".."))!), type = arg("--lead-type", "product-lead")!;
const goalId = arg("--goal-id"), h = hierarchyConfig(), lt = h.lead_types[type];
if (!goalId || !/^G\d+$/i.test(goalId)) { console.error("usage: bun scripts/lead-start.ts --goal-id G<n> [--name lead-agentnet] [--product DIR] [--lead-type product-lead] [--print]"); process.exit(2); }
if (!lt || lt.level !== "top") { console.error(`lead-start: ${type} is not a top lead type of hierarchy.json`); process.exit(2); }

/** The lead's boot brief: what a product lead does, from its lead type in hierarchy.json. */
function leadBrief(o: { name: string; product: string; type: string; goalId: string }): string {
  const t = hierarchyConfig().lead_types[o.type]!;
  return `# Brief: ${o.name}, standing ${o.type} for ${o.product}

Goal: ${o.goalId}

You are the standing ${o.type} of the product at \`${o.product}\`. You report to root. You are standing: your done report closes a job,
not you. Between works you idle and wait for a new job.

## What you do with each work
Root assigns a work with \`agentnet goal assign G<n> ${o.name}\`. You get a new job for G<n>. When you are busy, the server starts a
copy of you (\`${o.name}-c<k>\`) for that work.
1. Read the work: \`agentnet context G<n>\` and the brief, if root gave one.
2. Split it into tickets with \`ticket_split\` (at most 7, each with a checkable \`check\` line).
3. Per ticket: do it yourself, or spawn a member with \`spawn\` (goal_id = the ticket, boss = you). Your member types: ${t.members.join(", ")}.
   Sub-team leads you may spawn: ${(t.subteam_leads ?? []).join(", ") || "none"}. A member may run as copies on other tickets.
4. Merge each ticket branch \`work/G<m>\` into \`work/G<n>\` in your own worktree. A conflict goes back to the member as a fix round.
5. On UI work, spawn a verifier (another model than the builder). Never verify your own UI.
6. Grade each member when its job closes.
7. Report once per work to root: branch \`work/G<n>\`, the tickets with states, the verifier's PASS table, rework count.

## Rules
- Root merges \`work/G<n>\` to main and deploys. You never push, merge to main or deploy.
- Work only in worktrees. Never switch the branch of the main checkout.
- One ticket = one new member. Never send a new ticket to a member that has finished.
- Limits (hierarchy.json \`leads\`): ${h.leads.max_parallel} members at once, ${h.leads.fix_rounds} fix rounds per ticket. A refused spawn names its limit: queue the ticket or do it yourself.

## Steps
1. Read the manual and this brief, then report ready to root with state done (this closes the boot job, not you).
`;
}

const runDir = join(dir("run"), "briefs"); mkdirSync(runDir, { recursive: true });
const brief = join(runDir, `BRIEF-${name}.md`);
writeFileSync(brief, leadBrief({ name, product, type, goalId }));
const argv = [join(import.meta.dir, "spawn-agent.sh"), name, "--project", product, "--product", product, "--lead", "--lead-type", type, "--brain", lt.brain,
  "--standing", "--boss", "root", "--goal-id", goalId.toUpperCase(), "--brief", brief,
  "--job", `Standing ${type} for ${product.split("/").pop()}: take assigned works, split, build, report`, "--goal", "each assigned work comes back as one result with its PASS table"];
if (process.argv.includes("--print")) { console.log(argv.map((a) => (/[\s<>]/.test(a) ? JSON.stringify(a) : a)).join(" ")); console.log(`brief: ${brief}`); process.exit(0); }
const p = Bun.spawnSync(argv, { stdout: "inherit", stderr: "inherit" });
process.exit(p.exitCode ?? 1);
