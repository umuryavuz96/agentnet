// The context popover's maths, pure: bands of the ring, kinds of the parts, the ordered treemap, figures.
// Parts come from the engine's breakdown (plugin/shared/ctxparts.ts) and add up to the measured tokens.
export interface Part { id: string; name: string; tokens: number }
export type Band = "quiet" | "mid" | "near" | "full";
/** Quiet under 60 %, colour from 85 %, red from 95 % (design board rules). */
export const band = (pct: number): Band => (pct >= 95 ? "full" : pct >= 85 ? "near" : pct >= 60 ? "mid" : "quiet");

export type Kind = "sys" | "tools" | "mem" | "skill" | "res" | "msg";
/** The kinds in legend order, with the label the legend shows. */
export const KINDS: { kind: Kind; label: string }[] = [
  { kind: "sys", label: "System" }, { kind: "tools", label: "Tools" }, { kind: "mem", label: "Memory" },
  { kind: "skill", label: "Skills" }, { kind: "res", label: "Results" }, { kind: "msg", label: "Messages" },
];
const KIND_OF: Record<string, Kind> = {
  system_prompt: "sys", system_tools: "tools", mcp_tools: "tools", mcp_instructions: "tools", custom_agents: "tools",
  memory_files: "mem", skills: "skill", msg_tool_results: "res", msg_tool_calls: "res",
};
/** The kind of a part by its id; an id the design has no hue for reads as a message. */
export const kindOf = (id: string): Kind => KIND_OF[id] ?? "msg";

/** "6.2k", "116k", "1.2M", "840": one decimal under 100k. */
export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 100_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(Math.round(n));
}
/** "61%", or "<1%" for a share that rounds to nothing. */
export const pctText = (v: number) => (v > 0 && v < 0.5 ? "<1%" : `${Math.round(v)}%`);

export interface Block { key: string; id: string; name: string; tokens: number; kind: Kind | "free"; x: number; y: number; w: number; h: number }
const GAP = 3;
/** An ordered binary-split treemap: the items keep their order (a block keeps its slot), each split cuts the longer side
 *  where the sums halve. Areas are proportional to tokens. */
export function treemap(items: { key: string; id: string; name: string; tokens: number; kind: Kind | "free" }[], w: number, h: number): Block[] {
  const out: Block[] = [];
  const rec = (list: typeof items, x: number, y: number, bw: number, bh: number) => {
    if (!list.length) return;
    if (list.length === 1) { out.push({ ...list[0]!, x, y, w: bw, h: bh }); return; }
    const total = list.reduce((s, i) => s + i.tokens, 0);
    let at = 1, acc = list[0]!.tokens, best = Infinity;
    for (let i = 1; i < list.length; i++) { const d = Math.abs(acc - total / 2); if (d < best) { best = d; at = i; } acc += list[i]!.tokens; }
    const a = list.slice(0, at), b = list.slice(at), ta = a.reduce((s, i) => s + i.tokens, 0), f = total ? ta / total : 0.5;
    if (bw >= bh) { const wa = bw * f; rec(a, x, y, wa, bh); rec(b, x + wa, y, bw - wa, bh); }
    else { const ha = bh * f; rec(a, x, y, bw, ha); rec(b, x, y + ha, bw, bh - ha); }
  };
  rec(items.filter((i) => i.tokens > 0), 0, 0, w, h);
  return out.map((b) => ({ ...b, x: b.x + GAP / 2, y: b.y + GAP / 2, w: Math.max(0, b.w - GAP), h: Math.max(0, b.h - GAP) }));
}

/** What the popover draws: the parts in engine order, then the free space, with the figures. */
export function popoverModel(parts: Part[], used: number, window: number, w: number, h: number) {
  const free = Math.max(0, window - used);
  const items = [...parts.map((p) => ({ key: p.id, id: p.id, name: p.name, tokens: p.tokens, kind: kindOf(p.id) as Kind | "free" })), { key: "free", id: "free", name: "Free", tokens: free, kind: "free" as const }];
  const blocks = treemap(items, w, h);
  const legend = KINDS.map((k) => ({ ...k, tokens: parts.filter((p) => kindOf(p.id) === k.kind).reduce((s, p) => s + p.tokens, 0) })).filter((k) => k.tokens > 0);
  return { free, blocks, legend, sum: parts.reduce((s, p) => s + p.tokens, 0) };
}
const SHORT: Record<string, string> = { system_prompt: "System", system_tools: "Tools", mcp_tools: "MCP", mcp_instructions: "MCP", memory_files: "Memory", skills: "Skills", custom_agents: "Agents",
  msg_tool_results: "Results", msg_tool_calls: "Calls", msg_assistant: "Replies", msg_user: "You", msg_attachments: "Files", msg_other: "Other", other: "Other", messages: "Messages" };
/** What a block can say: its name when that fits in one line (about 8.2 px a letter at bold 12 px, 18 px of padding), else a short label,
 *  else nothing (hover gives the name). The figure needs 44 px of height. */
export function blockText(b: { w: number; h: number }, name = "", id = ""): { label: string; tokens: boolean } {
  const fits = (t: string) => b.h >= 22 && t.length * 8.2 + 18 <= b.w;
  const label = fits(name) ? name : SHORT[id] && fits(SHORT[id]!) ? SHORT[id]! : "";
  return { label, tokens: !!label && b.h >= 44 };
}
/** The padding of a block's label. A block with no label takes none: padding is a floor on a box's size, so a small
 *  block drew larger than its slot and covered its neighbours (AGENT-1000). */
export const blockPad = (b: { w: number; h: number }, name = "", id = "") => (blockText(b, name, id).label ? { x: 8, y: 6 } : { x: 0, y: 0 });

/** The numbers of the panel part way (t 0..1) from the old values to the new ones; a new number counts from 0. */
export const lerpNums = (from: Record<string, number>, to: Record<string, number>, t: number): Record<string, number> =>
  Object.fromEntries(Object.entries(to).map(([k, v]) => { const a = from[k] ?? 0; return [k, a + (v - a) * t]; }));
/** A counting figure in the unit and decimals of its target, so its width does not jump on the way. */
export function countText(v: number, target: number): string {
  const end = fmtTokens(target), unit = /[kM]$/.exec(end)?.[0];
  if (v === target || !unit) return fmtTokens(v === target ? target : v);
  return `${(v / (unit === "M" ? 1_000_000 : 1000)).toFixed(/\.(\d)/.test(end) ? 1 : 0)}${unit}`;
}
