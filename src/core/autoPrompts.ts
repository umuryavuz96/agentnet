// Every text agentnet itself types into a session as a user turn. One registry: the sources build their text with
// `autoPrompt(kind, text)`, the feed (src/net/feed.ts) reads it with `autoKind(text)`. The agent still gets the whole text;
// the owner's chat shows a muted line (or nothing) instead of a "You" bubble.
//   show "note"  = one muted line with `label` (`body`: the text folds behind it).
//   show "hide"  = no row at all.
// `starts` = other fixed heads a source keeps for its own parser ("[draft-action]"); `legacy` = the exact texts written before
// the mark existed, so old transcripts render right. Nothing else is matched: an owner's own words are never read as one.

export interface AutoPrompt { label: string; show: "note" | "hide"; body?: boolean; starts?: string[]; legacy?: RegExp[] }

export const AUTO_PROMPTS = {
  restart: { label: "Session restarted", show: "note", legacy: [/^agentnet restarted your session: same conversation, same agent\./] },
  wake: { label: "Woke from sleep", show: "note", legacy: [/^agentnet woke your session: same conversation, same agent\./] },
  handoff: { label: "Director restarted with a handoff", show: "note", body: true, legacy: [/^agentnet restarted you fresh\. Read the handoff file /] },
  "handoff-ask": { label: "Asked to write a handoff", show: "note", body: true },
  "handoff-agent": { label: "Started fresh with a handoff", show: "note", body: true },
  scan: { label: "Scan started", show: "hide", legacy: [/^Begin the scan\.$/] },
  boot: { label: "Agent started with its brief", show: "note", body: true, legacy: [/^You are [a-z0-9-]+ on (?:the )?agentnet \(boss: [a-z0-9-]+\)\./] },
  "draft-action": { label: "Button pressed in a work", show: "note", body: true, starts: ["[draft-action] "] },
  schedule: { label: "Scheduled job", show: "note", body: true },
  event: { label: "Event", show: "note", body: true },
  "design-change": { label: "A design changed", show: "note", body: true, starts: ["[design-change] "] },
} as const satisfies Record<string, AutoPrompt>;

export type AutoKind = keyof typeof AUTO_PROMPTS;
export const markOf = (kind: AutoKind) => `[agentnet:${kind}]`;
/** The text a source types into a session: the mark, then the words the agent reads. */
export const autoPrompt = (kind: AutoKind, text: string) => `${markOf(kind)} ${text}`;

const MARK_RE = /^\[agentnet:([a-z-]+)\] /;
/** Did agentnet write this text itself? Then it is never shown or handed over as the owner's typed words. */
export const isMarked = (text: string) => { const m = MARK_RE.exec(text.trimStart()); return !!m && m[1]! in AUTO_PROMPTS; };
/** Which automatic prompt is this text, or null (an owner's own words, an agent's). The mark first; then the old texts. */
export function autoKind(text: string): { kind: AutoKind; label: string; show: "note" | "hide"; body: boolean } | null {
  const t = text.trimStart(), m = MARK_RE.exec(t);
  const kind = (m && (m[1]! in AUTO_PROMPTS) ? m[1] as AutoKind : null)
    ?? (Object.keys(AUTO_PROMPTS) as AutoKind[]).find((k) => { const a: AutoPrompt = AUTO_PROMPTS[k]; return a.starts?.some((s) => t.startsWith(s)) || a.legacy?.some((r) => r.test(t)); })
    ?? null;
  if (!kind) return null;
  const a: AutoPrompt = AUTO_PROMPTS[kind];
  return { kind, label: a.label, show: a.show, body: !!a.body };
}
