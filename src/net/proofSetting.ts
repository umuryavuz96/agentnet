// AGENT-1147, 1149: the proof an agent delivers, chosen by the owner (docs/research/proof-setting.md).
// The first one that has `proof` wins: the agent row, a standing agent's file, its identity's setup.json, the base. None: as before.
// The setting is told at start (proofText, in the handover's `lines`) and checked at step_done (at: step) and at the done report.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { db } from "../core/db";
import { baseFile, standingDir, typeDir } from "./agentEnv";
import { typeOfAgent } from "./agentHome";
import type { Evidence } from "./jobs";

export const PROOF_KINDS = ["shot", "video", "report", "page", "test"] as const;
export type ProofKind = typeof PROOF_KINDS[number];
export interface ProofSetting { kinds: ProofKind[]; at: "job" | "step"; taste?: string }
export type ProofFrom = "agent" | "standing" | "identity" | "base" | "none";

const HELP = 'proof is {"kinds": [one or more of shot, video, report, page, test], "at": "job" or "step", "taste": "one line"}';
export function parseProof(x: unknown): ProofSetting | { error: string } {
  if (!x || typeof x !== "object" || Array.isArray(x)) return { error: HELP };
  const o = x as Record<string, unknown>, kinds = o.kinds, bad = Object.keys(o).filter((k) => !["kinds", "at", "taste"].includes(k));
  if (bad.length) return { error: `${HELP}; not a field: ${bad.join(", ")}` };
  if (!Array.isArray(kinds) || !kinds.length || !kinds.every((k) => (PROOF_KINDS as readonly unknown[]).includes(k))) return { error: HELP };
  if (o.at !== undefined && o.at !== "job" && o.at !== "step") return { error: HELP };
  if (o.taste !== undefined && (typeof o.taste !== "string" || o.taste.length > 200 || /\n/.test(o.taste))) return { error: `${HELP}; taste is one line of 200 characters or fewer` };
  const taste = typeof o.taste === "string" ? o.taste.trim() : "";
  return { kinds: [...new Set(kinds as ProofKind[])], at: o.at === "step" ? "step" : "job", ...(taste ? { taste } : {}) };
}
/** The check of the `proof` field in a setup file (agentEnv.ts FIELDS). */
export const isProof = (x: unknown) => !("error" in parseProof(x));

const fileProof = (f: string): ProofSetting | null => {
  if (!existsSync(f)) return null;
  try { const j = JSON.parse(readFileSync(f, "utf8")) as { proof?: unknown }; if (j?.proof == null) return null; const p = parseProof(j.proof); return "error" in p ? null : p; } catch { return null; }
};
/** The setting of an agent and where it comes from. */
export function proofOf(name: string): { proof: ProofSetting | null; from: ProofFrom } {
  const r = db().query("SELECT proof FROM agents WHERE name = ? ORDER BY gen DESC, rowid DESC LIMIT 1").get(name) as { proof: string | null } | null;
  if (r?.proof) { try { const p = parseProof(JSON.parse(r.proof)); if (!("error" in p)) return { proof: p, from: "agent" }; } catch { /* a bad row reads as unset */ } }
  const levels: [ProofFrom, string][] = [["standing", join(standingDir(), name, "setup.json")], ["identity", join(typeDir(typeOfAgent(name)), "setup.json")], ["base", baseFile()]];
  for (const [from, f] of levels) { const p = fileProof(f); if (p) return { proof: p, from }; }
  return { proof: null, from: "none" };
}
/** Set (or clear with null) the agent's own setting on its live row. */
export function setAgentProof(name: string, p: ProofSetting | null): void {
  db().run("UPDATE agents SET proof = ? WHERE name = ? AND archived_at IS NULL", [p ? JSON.stringify(p) : null, name]);
}

const PIC = /\.(png|jpe?g|webp|gif)$/i, VID = /\.(mp4|webm|mov)$/i, PDF = /\.pdf$/i, URL = /^https?:\/\//i;
const pathOf = (e: Evidence) => e.value.split(/\s+/)[0] ?? "";
/** One evidence line gives this kind. A line the server found false never does. */
export function matches(kind: ProofKind, e: Evidence): boolean {
  if (e.ok === false) return false;
  const p = pathOf(e);
  switch (kind) {
    case "shot": return e.kind === "shot" && e.ok === true && !VID.test(p);
    case "video": return (e.kind === "shot" || e.kind === "file") && e.ok === true && VID.test(p);
    case "report": return e.kind === "file" && e.ok === true && PDF.test(p);
    case "page": return e.kind === "file" && (URL.test(p) || (e.ok === true && !PDF.test(p) && !VID.test(p) && !PIC.test(p)));
    case "test": return e.kind === "check" && e.ok === true;
  }
}
const said = (kind: ProofKind, e: Evidence) => e.kind === "missing" && e.value.split(/\s+/)[0]?.toLowerCase() === kind;
/** The chosen kinds that no line gives and no `missing:` line names. */
export const missingKinds = (s: ProofSetting, list: Evidence[]): ProofKind[] => s.kinds.filter((k) => !list.some((e) => matches(k, e) || said(k, e)));

const LINE: Record<ProofKind, string> = {
  shot: "shot: <path>.png", video: "shot: <path>.mp4", report: "file: <path>.pdf", page: "file: <path or https address of the page>", test: "check: <the PASS line of the test run>",
};
const NAME: Record<ProofKind, string> = { shot: "screenshots", video: "a video", report: "a PDF report", page: "the built file or page", test: "a test result" };
const ask = (ks: ProofKind[]) => `${ks.map((k) => `${NAME[k]} (${LINE[k]})`).join(", ")}. If you cannot make one, say it with missing: <kind> <why>, for example missing: ${ks[0]} this machine has no screen`;
/** step_done with at: step: one chosen kind (or a missing line) on the step. Returns the refusal, or null. */
export function stepProofGate(s: ProofSetting | null, step: string, list: Evidence[]): string | null {
  if (!s || s.at !== "step" || missingKinds(s, list).length < s.kinds.length) return null;
  return `agentnet: step ${step} needs the proof chosen for you: one of ${ask(s.kinds)}.`;
}
/** The done report: each chosen kind once in the job's closed steps. `steps`: the evidence of each closed step. */
export function jobProofGate(s: ProofSetting | null, job: number, steps: Evidence[][]): string | null {
  if (!s) return null;
  const miss = missingKinds(s, steps.flat()); if (!miss.length) return null;
  return `agentnet: job ${job} cannot close without the proof chosen for you. Missing: ${ask(miss)}. Add it to a step that is still open, or ask your boss to change the setting.`;
}
/** The block for the boot prompt. Empty when nothing is chosen. */
export function proofText(s: ProofSetting | null, from: ProofFrom): string {
  if (!s) return "";
  return [`Proof chosen for you (from the ${from} setting):`, ...s.kinds.map((k) => `- ${NAME[k]}: ${LINE[k]}`),
    s.at === "step" ? "Close every step with one of these lines." : "Your done report needs each of these once in the job.",
    ...(s.taste ? [`Taste: ${s.taste}`] : []),
    "A kind you cannot make (no screen, no tool): write missing: <kind> <why> in step_done. Never leave it out silently."].join("\n");
}
