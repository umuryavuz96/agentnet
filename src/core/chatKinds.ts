// What the agentnet chat draws from an agent's reply: the one list. The web renderer takes its block types from here
// (web/src/chatBlocks.ts BLOCK_TYPES), the guide tool opens with it and every session gets its one-line form at start
// (src/net/chatGuide.ts), and web/src/chatGuide.test.ts fails when the renderer and this list part. A new kind is one entry:
// its syntax in one line, and for a text marker a probe the renderer must draw (`drawn` is the class it must put out).
// Details (every field, limits, examples) stay in docs/CHAT-UI-BLOCKS.md and docs/CHAT-TEXT-MARKERS.md.

export type KindGroup = "block" | "marker" | "text";
export interface ChatKind {
  id: string; group: KindGroup;
  /** One line: what to write. */
  syntax: string;
  /** Text markers and text forms: the text the renderer must draw, and what it must put out for it. */
  probe?: string; drawn?: string;
  /** Still read in old chats (drawn flat, read-only) but no longer offered: agents open a Sidekick work instead. */
  legacy?: true;
}
const b = (id: string, syntax: string): ChatKind => ({ id, group: "block", syntax });
const m = (id: string, syntax: string, probe: string, drawn: string): ChatKind => ({ id, group: "marker", syntax, probe, drawn });
const t = (id: string, syntax: string, probe: string, drawn: string): ChatKind => ({ id, group: "text", syntax, probe, drawn });

/** A block goes in a fence with the language `ui`: JSON for one block, or a list of up to 12. */
export const CHAT_KINDS: ChatKind[] = [
  b("card", '{"type":"card","tone":"ok","title":"..","body":".."} a callout; tone info|ok|warn|bad'),
  b("stats", '{"type":"stats","items":[{"label":"..","value":".."}]} 1 to 8 figures'),
  b("table", '{"type":"table","columns":[".."],"rows":[[".."]]} or a markdown table; up to 8 columns, 60 rows'),
  b("checklist", '{"type":"checklist","items":["..",{"text":"..","done":true}]} read-only'),
  b("choices", '{"type":"choices","prompt":"..","options":[{"label":"..","note":"..","send":".."}]} a question; the tap comes back as the owner\'s answer'),
  b("section", '{"type":"section","title":"..","body":".."} folded detail'),
  b("steps", '{"type":"steps","items":[{"text":"..","state":"done|active|todo|failed"}]} progress'),
  b("image", '{"type":"image","src":"/abs/path.png"} a picture on this machine; an https URL shows as a link only'),
  b("video", '{"type":"video","src":"/abs/path.mp4","caption":".."} a video on this machine (mp4, webm, mov), played in the chat; a video path alone on a line is one too'),
  b("file", '{"type":"file","path":"src/a.ts","lines":"40-58"} a file card; a path alone on a line is one too'),
  b("task", '{"type":"task","id":"1.2","title":"..","state":"todo|active|done|blocked|wait"} a step, job, ticket or message'),
  { ...b("draft", '{"type":"draft","title":"..","body":".."} an old chat\'s draft, read-only now: open a text work with work_draft'), legacy: true },
  b("result", '{"type":"result","kind":"commit|shot|report|pr|done","title":"..","figures":[{"value":"..","label":".."}]} a deliverable with its proof'),
  b("tickets", '{"type":"tickets","project":"ABC","tickets":[{"title":"..","key":"ABC-1"}]} tickets already created in a tracker, read-only; tickets to create are a work (work_draft)'),
  { ...b("review", '{"type":"review","pr":"https://github.com/o/r/pull/1","title":".."} an old chat\'s review draft, read-only now: open a review work with work_draft'), legacy: true },
  { id: "ui-html", group: "text", syntax: "a fence with the language ui-html: your own HTML, CSS and script, run in a sandboxed frame" },
  { id: "image-md", group: "text", syntax: "![alt](/abs/path.png) alone on a line, or a file path alone on a line: a file card (a picture shows as the picture)" },
  m("ok", ":ok[4/4 pass] :warn[..] :bad[..] :info[..] :skip[..] state chip, up to 40 characters", ":ok[4/4 pass]", "cx-ok"),
  m("val", ":val[142 of 142] value chip; +3 or −1 reads as a rise or a fall", ":val[+3 −1]", "cx-val"),
  m("tag", ":tag[swift] tag chip", ":tag[swift]", "cx-tag"),
  m("key", ":key[⌘ K] key caps", ":key[⌘ K]", "cx-kbd"),
  m("mark", ":mark[..] blue highlight: something to look at; ==words== highlights; ==One thing needs you.== alone on a line is the key line", ":mark[look here]", "cx-hl look"),
  m("ref", ":ref[<id> words] a reference the owner made in the Sidekick panel (12-letter id): a chip that opens it", ":ref[abc123def456 Use port 4100]", 'data-ref="ref"'),
  t("callout", "> [!OK] Title, then quoted lines: a callout (also NOTE, WARN, BAD)", "> [!OK] Title\n> body", "cx-callout"),
  t("refs", "`839475a` (commit), `src/a.ts:47` (file), #8931, step 1.2, job 14, PR #12: chips the owner hovers for a card", "#8931, step 1.2, job 14, PR #12, `839475a`", "cx-ref"),
  { id: "agent", group: "text", syntax: "@name with an agent's exact name: an agent chip" },
  t("links", "full https://github.com/<owner>/<repo>/pull/<n> for a pull request (never a bare #n); [ABC-123 Title](https://example.atlassian.net/browse/ABC-123) for a Jira ticket", "https://github.com/o/r/pull/12", 'data-repo="o/r"'),
  t("code", "```ts title=src/a.ts:30 a code block with a file header; ```diff washes added and removed lines", "```diff\n+a\n-b\n```", "cx-add"),
];
/** Every block the renderer reads, old ones included. */
export const blockIds = () => CHAT_KINDS.filter((k) => k.group === "block").map((k) => k.id);
/** The kinds an agent is told about: the old draft blocks are left out. */
export const offeredKinds = () => CHAT_KINDS.filter((k) => !k.legacy);
export const markerIds = () => CHAT_KINDS.filter((k) => k.group === "marker").map((k) => k.id);

/** The draft rule (docs/plans/sidekick-architecture.md 8.1): what the owner edits or approves before you act is a work in Sidekick,
 *  never a chat block. Sent at session start; the work_draft tool's description says the same. */
export const DRAFT_RULE = "Sidekick works: the chat draws no drafts. When the owner is to edit or approve something before you act (tickets to create; a message, commit, brief or post: kind text; a checklist or table; a PR review: kind review, actions comment, changes, approve, skip), open it with `work_draft` in the same turn, before the reply about it; reply with one line and its `chip`, never the list again. Change it in place by item id; ready: true when you want the owner's decision. A [draft-action] prompt is the owner's button: do it, then work_draft result.";

/** The block every session gets at start: the chat's place, then one line per kind. Measured by a test against CHAT_BRIEF_MAX. */
export const CHAT_BRIEF_MAX = 3600;
export function chatBrief(): string {
  const blocks = offeredKinds().filter((k) => k.group === "block"), rest = offeredKinds().filter((k) => k.group !== "block");
  return [
    "The owner may read your replies in the agentnet chat; a prompt that starts with the agentnet-chat mark was typed there, and is read there. A reply is markdown. Put a block in a fence with the language `ui` (JSON, one block or a list). An unknown or broken block shows as plain code. Details and examples: `mcp__agentnet__agentnet_chat_guide`.",
    "Blocks:", ...blocks.map((k) => `- ${k.id}: ${k.syntax}`),
    "Text:", ...rest.map((k) => `- ${k.syntax}`),
    DRAFT_RULE,
  ].join("\n");
}
/** The same list as a guide section, for the top of the guide tool's answer. */
export const kindsGuide = () => `# What the chat draws\n\n${chatBrief()}\n`;
