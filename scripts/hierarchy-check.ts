#!/usr/bin/env bun
// Validates a hierarchy config (docs/plans/hierarchy-2026-12-06.md): team depth <= max_team_depth, every type known, every spawn
// edge of the default org allowed by the spawn matrix. Also runs refusal cases, so a broken rule cannot pass by accident.
// Usage: bun scripts/hierarchy-check.ts [config] [--brains <dir>]   (config default: config/hierarchy.example.json)
// Prints one PASS or FAIL line per check and a last line PASS/FAIL; the exit code is 0 only on PASS.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { spawnRule, type Caller, type Hierarchy, type Level, type Team } from "../src/net/hierarchy";
export type { Caller, Hierarchy, Verdict } from "../src/net/hierarchy";
/** The spawn rule lives in src/net/hierarchy.ts (the server reads the same one). */
export const maySpawn = spawnRule;

/** Every failed rule of the config, empty when it passes. */
export function validate(h: Hierarchy, brainsDir?: string): string[] {
  const err: string[] = [];
  const known = (t: string) => t in h.member_types || t in h.lead_types;
  if (!(h.max_team_depth >= 1 && h.max_team_depth <= 2)) err.push(`max_team_depth ${h.max_team_depth}: must be 1 or 2`);
  for (const [n, m] of Object.entries(h.member_types)) if (m.spawns?.length) err.push(`member type ${n} spawns ${m.spawns.join(",")}: a member spawns nobody`);
  for (const [n, t] of Object.entries(h.lead_types)) {
    if (!(t.brain in h.member_types)) err.push(`lead type ${n}: brain ${t.brain} is not a member type`);
    if (t.level !== "top" && t.level !== "sub") err.push(`lead type ${n}: level ${t.level} is not top or sub`);
    for (const m of t.members) if (!(m in h.member_types)) err.push(`lead type ${n}: member ${m} is not a member type`);
    for (const s of t.subteam_leads ?? []) if (h.lead_types[s]?.level !== "sub") err.push(`lead type ${n}: sub-team lead ${s} is not a lead type of level sub`);
    if (t.level === "sub" && t.subteam_leads?.length) err.push(`lead type ${n}: a sub-team lead has no sub-team leads (depth ${h.max_team_depth})`);
  }
  for (const d of h.director.spawns_leads) if (h.lead_types[d]?.level !== "top") err.push(`director spawns ${d}: not a top lead type`);
  if (brainsDir) for (const b of [...Object.keys(h.member_types), ...Object.values(h.lead_types).map((t) => t.brain)])
    if (!existsSync(join(brainsDir, `${b}.md`))) err.push(`brain file ${b}.md missing in ${brainsDir}`);
  // The org: walk each product's team tree; check depth, types and every spawn edge through maySpawn.
  const edge = (caller: Caller, child: string, where: string) => { const v = maySpawn(h, caller, child); if (!v.ok) err.push(`${where}: edge refused (${v.rule})`); };
  const walk = (team: Team, depth: number, path: string) => {
    if (depth > h.max_team_depth) { err.push(`${path}: team depth ${depth} > ${h.max_team_depth}`); return; }
    if (!(team.lead in h.lead_types)) { err.push(`${path}: lead ${team.lead} is not a lead type`); return; }
    const want: Level = depth === 1 ? "top" : "sub";
    if (h.lead_types[team.lead].level !== want) err.push(`${path}: lead ${team.lead} has level ${h.lead_types[team.lead].level}, depth ${depth} needs ${want}`);
    if (depth === 1) edge({ kind: "director" }, team.lead, `${path}: root -> ${team.lead}`);
    for (const m of team.members) known(m) ? edge({ kind: "lead", type: team.lead, holdsWork: true }, m, `${path}: ${team.lead} -> ${m}`) : err.push(`${path}: member ${m} unknown`);
    for (const s of team.subteams ?? []) {
      edge({ kind: "lead", type: team.lead, holdsWork: true }, s.lead, `${path}: ${team.lead} -> ${s.lead}`);
      walk(s, depth + 1, `${path}/${s.name ?? s.lead}`);
    }
  };
  const seen = new Set<string>();
  for (const p of h.products) {
    if (!p.product) err.push("a product without a name");
    else if (seen.has(p.product)) err.push(`product ${p.product} twice`); else seen.add(p.product);
    walk(p, 1, p.product ?? "?");
  }
  return err;
}

/** Cases that must be refused. Each mutates a copy of the config or asks maySpawn directly. */
function refusals(h: Hierarchy): { name: string; refused: boolean }[] {
  const copy = (): Hierarchy => structuredClone(h);
  const top = h.director.spawns_leads[0], sub = Object.keys(h.lead_types).find((k) => h.lead_types[k].level === "sub")!;
  const third = copy();
  const withSub = third.products.find((p) => p.subteams?.length) ?? third.products[0];
  (withSub.subteams ??= [{ name: "s", lead: sub, members: [] }])[0].subteams = [{ name: "third", lead: sub, members: ["verifier"] }];
  const unknown = copy(); unknown.products[0].members.push("no-such-type");
  const memberSpawns = copy(); memberSpawns.member_types["web-dev"] = { ...memberSpawns.member_types["web-dev"], spawns: ["verifier"] };
  return [
    { name: "a third team level", refused: validate(third).some((e) => e.includes("team depth 3")) },
    { name: "an unknown type in the org", refused: validate(unknown).some((e) => e.includes("no-such-type")) },
    { name: "a member type that spawns", refused: validate(memberSpawns).length > 0 },
    { name: "builder (web-dev) spawns its verifier", refused: !maySpawn(h, { kind: "member", type: "web-dev" }, "verifier").ok },
    { name: "sub-team lead spawns a sub-team lead", refused: !maySpawn(h, { kind: "lead", type: sub, holdsWork: true }, sub).ok },
    { name: "director spawns a sub-team lead", refused: !maySpawn(h, { kind: "director" }, sub).ok },
    { name: "director spawns a builder on a led work", refused: !maySpawn(h, { kind: "director" }, "web-dev").ok },
    { name: "lead spawns for a work it does not hold", refused: !maySpawn(h, { kind: "lead", type: top, holdsWork: false }, "verifier").ok },
    { name: "lead spawns a type outside its members", refused: !maySpawn(h, { kind: "lead", type: "backend-lead", holdsWork: true }, "ios-dev").ok },
  ];
}

if (import.meta.main) {
  const args = process.argv.slice(2), bi = args.indexOf("--brains");
  const brains = bi >= 0 ? args[bi + 1] : undefined;
  const file = args.find((a, i) => !a.startsWith("--") && (bi < 0 || i !== bi + 1)) ?? join(import.meta.dir, "..", "config", "hierarchy.example.json");
  const h = JSON.parse(readFileSync(file, "utf8")) as Hierarchy;
  const errs = validate(h, brains);
  const edges = h.products.reduce((n, p) => n + 1 + p.members.length + (p.subteams ?? []).reduce((k, s) => k + 1 + s.members.length, 0), 0);
  const levels = (t: Team): number => 1 + Math.max(0, ...(t.subteams ?? []).map(levels));
  const depth = Math.max(...h.products.map(levels));
  console.log(`${errs.length ? "FAIL" : "PASS"} config ${file}: ${h.products.length} products, ${Object.keys(h.lead_types).length} lead types, ${Object.keys(h.member_types).length} member types, ${edges} spawn edges, max team depth ${depth}`);
  for (const e of errs) console.log(`FAIL ${e}`);
  if (brains) console.log(`${errs.some((e) => e.startsWith("brain file")) ? "FAIL" : "PASS"} brain files present in ${brains}`);
  const r = refusals(h);
  for (const c of r) console.log(`${c.refused ? "PASS" : "FAIL"} refused: ${c.name}`);
  const ok = !errs.length && r.every((c) => c.refused);
  console.log(ok ? "PASS" : "FAIL");
  process.exit(ok ? 0 : 1);
}
