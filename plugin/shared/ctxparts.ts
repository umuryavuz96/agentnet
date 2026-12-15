// The parts of one agent's context: what fills the window. Pure: the mod shapes the engine's breakdown with partsOf,
// the service reads what the mod posted with readParts. Parts with no source in the engine are not made up.
export interface CtxPart { id: string; name: string; tokens: number }
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const tok = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
export const MAX_PARTS = 24;

/** The Messages row, split by what the engine itemizes (messageBreakdown). */
const MESSAGE_PARTS: [string, string, string[]][] = [
  ["msg_tool_results", "Tool results", ["toolResultTokens"]], ["msg_tool_calls", "Tool calls", ["toolCallTokens"]],
  ["msg_assistant", "Assistant text", ["assistantMessageTokens"]], ["msg_user", "Your messages", ["userMessageTokens"]],
  ["msg_attachments", "Attachments", ["attachmentTokens"]], ["msg_other", "Other messages", ["redirectedContextTokens", "unattributedTokens"]],
];

/** The parts of a breakdown (`$.session.usage({breakdown}).context.breakdown`), made to add up to `tokens`, the measured
 *  context: a gap above goes to "Other messages" (or "Other"), a gap below takes from every part by its share. */
export function partsOf(breakdown: unknown, tokens: number): CtxPart[] {
  const b = obj(breakdown), cats = Array.isArray(b?.categories) ? (b!.categories as unknown[]) : null;
  if (!cats) return [];
  const mb = obj(b!.messageBreakdown);
  let parts: CtxPart[] = [];
  for (const c of cats.map(obj)) {
    if (!c || c.kind !== "used" || typeof c.name !== "string") continue;
    const t = tok(c.tokens), id = typeof c.id === "string" ? c.id : c.name.toLowerCase().replace(/\W+/g, "_");
    if (!t) continue;
    if (id === "messages" && mb) {
      for (const [pid, name, keys] of MESSAGE_PARTS) { const n = keys.reduce((s, k) => s + tok(mb[k]), 0); if (n) parts.push({ id: pid, name, tokens: n }); }
    } else parts.push({ id, name: c.name, tokens: t });
  }
  const total = tok(tokens), sum = parts.reduce((s, p) => s + p.tokens, 0);
  if (!total || !parts.length) return parts;
  if (sum < total) {
    const at = parts.find((p) => p.id === "msg_other") ?? parts.find((p) => p.id === "messages");
    if (at) at.tokens += total - sum; else parts.push({ id: "other", name: "Other", tokens: total - sum });
  } else if (sum > total) {
    parts = parts.map((p) => ({ ...p, tokens: Math.floor((p.tokens * total) / sum) }));
    const left = total - parts.reduce((s, p) => s + p.tokens, 0), big = parts.reduce((a, p) => (p.tokens > a.tokens ? p : a), parts[0]!);
    big.tokens += left;
    parts = parts.filter((p) => p.tokens > 0);
  }
  return parts;
}

/** What the service keeps of a posted list: well-formed parts only, names cut, at most MAX_PARTS. */
export function readParts(v: unknown): CtxPart[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: CtxPart[] = [];
  for (const x of v) { const o = obj(x); if (o && typeof o.id === "string" && typeof o.name === "string" && tok(o.tokens)) out.push({ id: o.id.slice(0, 40), name: o.name.slice(0, 40), tokens: tok(o.tokens) }); if (out.length === MAX_PARTS) break; }
  return out;
}
