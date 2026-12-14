// The proof setting in the setup window (docs/research/proof-setting.md): which proof an agent delivers.
// Kinds are the server's (src/net/proofSetting.ts PROOF_KINDS); proof.test.ts fails when the two lists differ.
import { api } from "../../ui/api";

export const PROOF_KINDS = ["shot", "video", "report", "page", "test"] as const;
export type ProofKind = (typeof PROOF_KINDS)[number];
export type ProofFrom = "agent" | "standing" | "identity" | "base" | "none";
export interface Proof { kinds: ProofKind[]; at: "job" | "step"; taste?: string }
export const PROOF_LABEL: Record<ProofKind, string> = { shot: "Screenshots", video: "Video recording", report: "PDF report", page: "Built file or page", test: "Test result" };
export const TASTE_MAX = 200;
export const AT_ITEMS = [["job", "Each job"], ["step", "Each step"]] as const;

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
/** A proof setting from a file value; null when unset or not usable. */
export function proofOf(x: unknown): Proof | null {
  if (!isObj(x)) return null;
  const kinds = PROOF_KINDS.filter((k) => Array.isArray(x.kinds) && x.kinds.includes(k));
  if (!kinds.length) return null;
  return { kinds, at: x.at === "step" ? "step" : "job", ...(typeof x.taste === "string" && x.taste ? { taste: x.taste } : {}) };
}
/** The setting after one kind is switched; the order stays the list's. With no kind left the setting is unset (null). */
export function withKind(p: Proof | null, k: ProofKind, on: boolean): Proof | null {
  const set = new Set(p?.kinds ?? []);
  if (on) set.add(k); else set.delete(k);
  const kinds = PROOF_KINDS.filter((x) => set.has(x));
  if (!kinds.length) return null;
  return { ...(p ?? { at: "job" as const }), kinds, at: p?.at ?? "job" };
}
export const withAt = (p: Proof, at: Proof["at"]): Proof => ({ ...p, at });
export function withTaste(p: Proof, t: string): Proof {
  const out: Proof = { kinds: p.kinds, at: p.at }, s = t.slice(0, TASTE_MAX);
  if (s.trim()) out.taste = s;
  return out;
}
/** "Comes from" in plain words. */
export const FROM_WORD: Record<ProofFrom, string> = { agent: "the agent itself", standing: "the agent's file", identity: "the identity", base: "the base", none: "nothing: no proof is asked" };
export const fromWord = (f: string): string => FROM_WORD[f as ProofFrom] ?? f;

export async function readProof(agent: string): Promise<{ proof: Proof | null; from: ProofFrom }> {
  const r = await api<{ proof?: unknown; from?: string }>(`v1/panel/agents/${encodeURIComponent(agent)}/proof`);
  return { proof: proofOf(r.proof), from: (["agent", "standing", "identity", "base", "none"] as string[]).includes(r.from ?? "") ? (r.from as ProofFrom) : "none" };
}
/** Set an agent's own proof, or `null` to use the one from its identity (or base). */
export async function putProof(agent: string, proof: Proof | null): Promise<{ proof: Proof | null; from: ProofFrom }> {
  const r = await api<{ proof?: unknown; from?: string }>(`v1/panel/agents/${encodeURIComponent(agent)}/proof`, { method: "PUT", body: { proof } });
  return { proof: proofOf(r.proof), from: (r.from as ProofFrom) ?? "none" };
}

// ---------- the job header: which chosen kind is done, from the closed steps' evidence (the same reading as src/net/proofSetting.ts matches) ----------
const PIC = /\.(png|jpe?g|webp|gif)$/i, VID = /\.(mp4|webm|mov)$/i, PDF = /\.pdf$/i, URLP = /^https?:\/\//i;
/** Does one evidence line give this kind. */
export function gives(kind: ProofKind, e: { kind: string; value: string; ok: boolean | null }): boolean {
  if (e.ok === false) return false;
  const p = e.value.split(/\s+/)[0] ?? "";
  switch (kind) {
    case "shot": return e.kind === "shot" && e.ok === true && !VID.test(p);
    case "video": return (e.kind === "shot" || e.kind === "file") && e.ok === true && VID.test(p);
    case "report": return e.kind === "file" && e.ok === true && PDF.test(p);
    case "page": return e.kind === "file" && (URLP.test(p) || (e.ok === true && !PDF.test(p) && !VID.test(p) && !PIC.test(p)));
    case "test": return e.kind === "check" && e.ok === true;
  }
}
export interface KindState { kind: ProofKind; state: "done" | "said" | "missing"; /** the `missing:` reason */ why?: string }
/** Per chosen kind: done (a line gives it), said (a `missing: <kind> <why>` line names it), or missing. */
export function kindStates(p: Proof, lines: readonly { kind: string; value: string; ok: boolean | null }[]): KindState[] {
  return p.kinds.map((k) => {
    if (lines.some((e) => gives(k, e))) return { kind: k, state: "done" as const };
    const m = lines.find((e) => e.kind === "missing" && e.value.split(/\s+/)[0]?.toLowerCase() === k);
    return m ? { kind: k, state: "said" as const, why: m.value.split(/\s+/).slice(1).join(" ") } : { kind: k, state: "missing" as const };
  });
}
