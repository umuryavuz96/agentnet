// The pairing sheet's logic, without a DOM: when it is open, what it shows, what Approve and Deny do. The sheet
// (PairSheet.vue) opens over any page for "#/<page>?pair=<code>"; the same decidePair as Settings > Devices.
import type { PairReq } from "../../pairs";

/** decidePair, loaded when first used: pairs.ts talks to the service as soon as it loads, which a pure test must not do. */
const decidePair = async (code: string, op: "approve" | "deny"): Promise<string> => (await import("../../pairs")).decidePair(code, op);

/** The code in the address, upper case, or "" when the sheet stays shut. */
export const pairCode = (query: Record<string, string>): string => (query.pair ?? "").trim().toUpperCase();

/** What the sheet says about a code: the request still pending (name, minutes left), or that it is gone. */
export function pairView(code: string, requests: readonly PairReq[], now: number): { found: boolean; name: string; code: string; left: string } {
  const r = requests.find((p) => p.user_code.toUpperCase() === code);
  if (!r) return { found: false, name: "", code, left: "" };
  const m = Math.max(0, Math.ceil((r.expires - now) / 60000));
  return { found: true, name: r.name, code: r.user_code, left: m <= 1 ? "under a minute" : `${m} min` };
}

/** Approve or deny; the words to toast. */
export async function decideOn(code: string, op: "approve" | "deny", name: string, decide: (code: string, op: "approve" | "deny") => Promise<string> = decidePair): Promise<{ ok: boolean; text: string }> {
  const e = await decide(code, op);
  return e ? { ok: false, text: e } : { ok: true, text: op === "approve" ? `${name} is signed in` : "Request denied" };
}
