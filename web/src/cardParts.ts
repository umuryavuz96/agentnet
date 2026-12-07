// Pure parts of the agent card: the cost and time line, the tool marks and the fold of a parent's children.
import { mcpOf, toolKind } from "../../src/net/toolName";
import type { IconName } from "./ui/icons";

/** "$1.234": a cost to a tenth of a cent under $100, to the cent from $100 (the width stays 6 to 7 characters); under a tenth of a cent it reads "<$0.001". null for an agent with no cost figure. */
export function costText(n: number | null | undefined): string | null {
  if (n == null || !Number.isFinite(n) || n < 0) return null;
  return n > 0 && n < 0.001 ? "<$0.001" : "$" + n.toFixed(n >= 100 ? 2 : 3);
}
/** The cost line: "$1.23 · 52s"; the time alone when there is no cost figure. */
export const costLine = (cost: number | null | undefined, time: string): string => [costText(cost), time].filter(Boolean).join(" · ");
/** A figure in its characters; each place is one rolling column (digits roll, "$" and "." stay). */
/** An agent's running time to the second: "42s", "19m 21s", "1h 04m 09s" (owner 11928). Under the hour the minutes, past it
 *  the minutes and seconds keep two digits, so the line only grows when a new unit comes in. */
export function runText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60, two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}h ${two(m)}m ${two(r)}s` : m ? `${m}m ${two(r)}s` : `${r}s`;
}
export const costChars = (text: string): string[] => [...text];

/** A tool call's mark: a connector's logo, or an icon for the kind of work. null for the agent's own plumbing. */
export type ToolMark = { key: string; logo: string } | { key: string; icon: IconName };
const ICON: Record<string, IconName> = { command: "terminal", read: "file-text", image: "file-text", edit: "pen", search: "search", web: "globe", browser: "globe", agent: "users" };
export function toolMark(tool: string | null | undefined): ToolMark | null {
  if (!tool || tool === "ToolSearch" || tool === "Skill" || /^(Task|Todo)/.test(tool)) return null;
  const m = mcpOf(tool);
  if (m) return m.server === "agentnet" ? null : { key: "logo:" + m.server, logo: m.server };
  const i = ICON[toolKind(tool, {})];
  return i ? { key: "icon:" + i, icon: i } : { key: "icon:toolbox", icon: "toolbox" };
}
/** The marks of the last `max` different tools, newest last; a tool seen again moves to the end. */
export function pushTool(marks: ToolMark[], tool: string | null | undefined, max = 3): ToolMark[] {
  const m = toolMark(tool); if (!m) return marks;
  return [...marks.filter((x) => x.key !== m.key), m].slice(-max);
}

/** The marks of a row's stored recent tools: the last `max` different marks, newest last. */
export const marksOf = (tools: readonly string[] | null | undefined, max = 3): ToolMark[] => (tools ?? []).reduce<ToolMark[]>((m, t) => pushTool(m, t, max), []);

/** The map clips no text: a box shows what it is given, so a long text is shortened here, at a word. The whole text stays in
 *  the element's title (and the hover panel). */
export function shortenAt(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max), sp = cut.lastIndexOf(" ");
  return (sp >= max / 2 ? cut.slice(0, sp) : cut.slice(0, max - 1)).replace(/[\s,.;:]+$/, "") + "…";
}
/** `text` as `lines` lines of `per` characters at most, broken at words (a longer word is split); the last is shortened. */
export function wrapWords(text: string, per: number, lines: number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > per && out.length < lines - 1) {
    const sp = rest.lastIndexOf(" ", per), at = sp > 0 ? sp : per;
    out.push(rest.slice(0, at)); rest = rest.slice(at).trimStart();
  }
  return [...out, shortenAt(rest, per)];
}
/** Characters the card's step line and a team's goal line hold in three lines or fewer at the narrow card width (280). */
export const STEP_MAX = 105, GOAL_MAX = 110;

/** Ids hidden by a fold: every node under a folded one. */
export function hiddenUnder(nodes: { id: string; kids: unknown[] }[], folded: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  const walk = (ns: { id: string; kids: unknown[] }[], hide: boolean) => { for (const n of ns) { if (hide) out.add(n.id); walk(n.kids as typeof ns, hide || folded.has(n.id)); } };
  walk(nodes, false);
  return out;
}
