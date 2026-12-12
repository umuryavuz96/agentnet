// Chat markdown: agent text to safe HTML. Two layers. (1) marked with every raw HTML token escaped, web images turned into
// links and local ones into a path the file check can turn into a chip (alone on a line they are a picture card, chatBlocks.ts),
// only http/https/mailto links (every http(s) one a chip, chatLinks.ts), our own code and table wrappers. (2) DOMPurify with a short tag and attribute list.
// Without a DOM (no DOMPurify) renderMd fails closed to escaped plain text; mdParse is the pure layer the tests cover.
import DOMPurify from "dompurify";
import { Marked, Renderer, type TokenizerAndRendererExtension, type Tokens } from "marked";
import { markers, parseCallout, calloutHtml, codespanKind, esc, pathCode } from "./chatMarkers";
import { TICKET_MARK, isAvatarSrc, knownLink, learnKeys, linkChip, splitKeys, ticketChip, withSiteKeys, type KeyMap, type LinkMeta } from "./chatLinks";
import { mentionExt, setMentionNames, unmention } from "./agentMention";
import { splitCell } from "./tableCell";
export { esc };

const SAFE_URL = /^(?:https?:\/\/|mailto:)/i;

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
/** The words of a link as plain text, for a chip's title. A chip marker inside them is the text the agent typed. */
const plain = (tokens: Tokens.Generic[]): string => tokens.map((t) => (t.tokens ? plain(t.tokens) : t.type === "cxTicket" ? (t.key as string) : t.type.startsWith("cx") ? t.raw : ((t.text as string | undefined) ?? " ").replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ENTITY[e]!))).join("");

// Bare ticket keys. They are found in the parsed tree: a text run outside links (code is no text run) is cut at the keys.
// A key whose project has a known address becomes a link like any other; any other one stays text.
let keys: KeyMap = {};
// what the page read about a link (linkStore.ts); nothing by default
let metaOf: (href: string) => LinkMeta | undefined = () => undefined;
const linked = new WeakSet<object>();
const markLinked = (tokens: Tokens.Generic[] = []) => { for (const t of tokens) { linked.add(t); markLinked(t.tokens); } };
function linkKeys(token: Tokens.Generic) {
  if (token.type === "link") markLinked(token.tokens);
  if (token.type !== "text" || token.tokens || linked.has(token)) return;
  const text = (s: string) => ({ type: "text", raw: s, text: s, escaped: token.escaped as boolean | undefined });
  const parts = splitKeys(token.text as string, keys);
  if (parts) token.tokens = parts.map((p) => (typeof p === "string" ? text(p) : { type: "link", raw: p.key, href: p.href, title: null, text: p.key, tokens: [text(p.key)] }));
}

// A bare "PR #12" right before the pull request's own link is a second chip for the same thing, and the poorer one: a chat
// reference with no repository. The link is the chip; the bare number and the separators between them are dropped. A bare
// number anywhere else stays a reference chip. The words of one run, in order, are found through bold and italic.
type Slot = { list: Tokens.Generic[]; at: number };
function leaves(tokens: Tokens.Generic[] = [], out: Slot[] = []): Slot[] {
  tokens.forEach((t, at) => { if (t.tokens && t.type !== "link") leaves(t.tokens, out); else out.push({ list: tokens, at }); });
  return out;
}
const SEPARATOR = /^[\s:\u2013\u2014-]*$/;
function absorbPrRefs(token: Tokens.Generic) {
  if (!token.tokens || token.type === "link") return;
  const run = leaves(token.tokens), tok = (s: Slot) => s.list[s.at]!;
  for (let i = 0; i < run.length; i++) {
    const ref = tok(run[i]!), id = ref.type === "cxRef" ? /^PR #(\d+)$/.exec(ref.text as string)?.[1] : undefined;
    if (!id) continue;
    let j = i + 1;
    while (j < run.length && (tok(run[j]!).type === "br" || ((tok(run[j]!).type === "text" || tok(run[j]!).type === "space") && SEPARATOR.test(tok(run[j]!).raw)))) j++;
    const link = run[j] && tok(run[j]!);
    const to = link?.type === "link" ? knownLink(link.href as string) : null;
    if (to?.kind !== "pr" || to.id !== id) continue;
    for (let k = i; k < j; k++) run[k]!.list[run[k]!.at] = { type: "text", raw: "", text: "", escaped: true };
  }
}

// `:ticket[..]` (chatLinks.ts ticketChip): code is not read for it, and one that names no ticket is drawn as typed
const TICKET_AT = new RegExp(`^${TICKET_MARK.source}`);
const ticketExt: TokenizerAndRendererExtension = {
  name: "cxTicket", level: "inline",
  start: (s) => s.indexOf(":ticket["),
  tokenizer(src) {
    const m = TICKET_AT.exec(src);
    if (m) return { type: "cxTicket", raw: m[0], tracker: m[1], key: m[2], address: m[3] };
  },
  renderer: (t) => ticketChip(t.tracker as string, t.key as string, t.address as string | undefined, keys, metaOf) ?? esc(t.raw),
};

let inCell = false;
const marked = new Marked({ gfm: true, breaks: true });
marked.use(markers);
marked.use({ extensions: [mentionExt, ticketExt] });
marked.use({
  walkTokens: (token) => { linkKeys(token as Tokens.Generic); absorbPrRefs(token as Tokens.Generic); },
  renderer: {
    // a literal <br> is a line break inside a table cell only; every other raw HTML stays text
    html({ text }: Tokens.HTML | Tokens.Tag) { return inCell && /^<br\s*\/?>$/i.test(text) ? "<br>" : esc(text); },
    blockquote(this: Renderer, token: Tokens.Blockquote) {
      const c = parseCallout(token.text);
      if (!c) return Renderer.prototype.blockquote.call(this, token);
      return calloutHtml(c.kind, c.title, c.body ? marked.parse(c.body, { async: false }) as string : "", c.title ? marked.parseInline(c.title, { async: false }) as string : "");
    },
    table(this: Renderer, token: Tokens.Table) { return `<div class="md-table">${Renderer.prototype.table.call(this, token)}</div>\n`; },
    tablecell(this: Renderer, token: Tokens.TableCell) {
      inCell = true;
      let html: string;
      try { html = Renderer.prototype.tablecell.call(this, token); } finally { inCell = false; }
      return token.header ? html : html.replace(/^(<td[^>]*>)([\s\S]*)(<\/td>\n?)$/, (_: string, a: string, inner: string, z: string) => a + splitCell(inner) + z);
    },
    link(this: Renderer, { href, title, tokens }: Tokens.Link) {
      const chip = linkChip(href, plain(tokens), metaOf(href));
      if (chip) return chip;
      const text = this.parser.parseInline(unmention(tokens));
      if (!SAFE_URL.test(href)) return text;
      return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ""} target="_blank" rel="noopener noreferrer">${text}</a>`;
    },
    image({ href, text }: Tokens.Image) {
      const label = esc(text || href);
      if (codespanKind(href) === "file") return pathCode(href);
      return linkChip(href, text, metaOf(href)) ?? (SAFE_URL.test(href) ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>` : label);
    },
    checkbox({ checked }: Tokens.Checkbox) { return `<span class="md-cb${checked ? " on" : ""}" role="img" aria-label="${checked ? "done" : "not done"}"></span> `; },
  },
});

const CACHE_MAX = 400;
const learnt = new Map<string, string[]>();
/** `base` plus the ticket addresses the links of `src` teach (chatLinks.ts); `base` itself when they teach nothing new. */
export function keysOf(src: string, base: KeyMap = {}): KeyMap {
  if (!src.includes(".atlassian.net/browse/")) return base; // nothing to learn: skip the parse
  let hrefs = learnt.get(src);
  if (!hrefs) {
    const found: string[] = [];
    marked.walkTokens(marked.lexer(src), (t) => {
      const href = t.type === "link" ? (t as Tokens.Link).href : t.type === "cxTicket" ? (t as Tokens.Generic).address as string | undefined : undefined;
      if (href) found.push(href);
    });
    if (learnt.size >= CACHE_MAX) learnt.delete(learnt.keys().next().value!);
    learnt.set(src, (hrefs = found));
  }
  return learnKeys(base, hrefs);
}

/** Markdown to HTML with raw HTML escaped and unsafe links dropped. Pure: no DOM needed. `agents`: names that become
 *  mention placeholders (agentMention.ts); none by default. `known`: the ticket addresses that make bare keys links, the
 *  conversation's when the caller has it, else the text's own. */
export interface LinkLookup { of: (href: string) => LinkMeta | undefined; /** changes when `of` has something new */ version: number }
export function mdParse(src: string, agents: readonly string[] = [], known: KeyMap = keysOf(src), links?: LinkLookup): string {
  setMentionNames(agents);
  keys = withSiteKeys(known);
  metaOf = links?.of ?? (() => undefined);
  try { return marked.parse(src, { async: false }) as string; } catch { return `<p>${esc(src)}</p>`; }
}

/** One cell of a `table` ui block: inline markdown with a table cell's layout (tableCell.ts). */
export function mdCell(src: string, known: KeyMap = {}, links?: LinkLookup): string {
  setMentionNames([]);
  keys = withSiteKeys(known);
  metaOf = links?.of ?? (() => undefined);
  inCell = true;
  try { return splitCell(marked.parseInline(src, { async: false }) as string); } catch { return esc(src); } finally { inCell = false; }
}

const PURIFY = {
  ALLOWED_TAGS: ["p", "br", "strong", "em", "del", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "code", "pre", "a", "hr", "table", "thead", "tbody", "tr", "th", "td", "div", "span", "button", "b", "img", "svg", "path", "circle", "rect", "line"],
  ALLOWED_ATTR: ["href", "src", "alt", "data-logo", "data-fetch", "title", "class", "target", "rel", "type", "align", "start", "role", "aria-label", "data-n", "data-path", "data-pq", "data-ag", "data-ref", "data-id", "data-repo", "data-own-radius", "viewBox", "width", "height", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "d", "cx", "cy", "r", "x", "y", "x1", "x2", "y1", "y2", "rx", "ry", "aria-hidden"],
  ALLOWED_URI_REGEXP: SAFE_URL,
  // DOMPurify drops any attribute value that fails ALLOWED_URI_REGEXP unless it is listed here; only href is a URL.
  ADD_URI_SAFE_ATTR: ["alt", "data-logo", "data-fetch", "start", "align", "type", "target", "rel", "data-n", "data-path", "data-pq", "data-ag", "data-ref", "data-id", "data-repo", "viewBox", "width", "height", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "d", "cx", "cy", "r", "x", "y", "x1", "x2", "y1", "y2", "rx", "ry", "aria-hidden"],
  ALLOW_DATA_ATTR: false,
};
/** The two attributes the allow-lists cannot say, kept in their exact shape only: a ticket type's hue (`--ty:#rrggbb` on its
 *  tile) and a person's photo (the service's own avatar route, a relative address SAFE_URL refuses; its parent is the avatar). */
export const keepsAttr = (attr: string, value: string, tag: string, cls: string, parentCls: string) =>
  (attr === "style" && /(?:^|\s)cx-ty(?:\s|$)/.test(cls) && /^--ty:#[0-9a-f]{6}$/i.test(value))
  || (attr === "src" && tag === "IMG" && /(?:^|\s)cx-av(?:\s|$)/.test(parentCls) && isAvatarSrc(value));
let hooked = false;
const cache = new Map<string, string>();

export function purify(html: string): string {
  if (!hooked) {
    hooked = true;
    // two things the allow-lists above cannot say: a ticket type's hue (`--ty:#rrggbb` on its tile) and a person's photo from the
    // service's own avatar route (a relative address, which SAFE_URL refuses). Each is kept only in its exact shape.
    DOMPurify.addHook("uponSanitizeAttribute", (n, d) => {
      if (keepsAttr(d.attrName, d.attrValue, n.tagName, n.className?.toString() ?? "", n.parentElement?.className?.toString() ?? "")) { d.forceKeepAttr = true; d.keepAttr = true; }
    });
    DOMPurify.addHook("afterSanitizeAttributes", (n) => {
      if (n.tagName === "A") { n.setAttribute("target", "_blank"); n.setAttribute("rel", "noopener noreferrer"); }
      // pictures: a link chip's site icon (handed over as data) and a person's photo from the service's own avatar route; nothing loads from outside
      if (n.tagName === "IMG" && !/^data:image\//.test(n.getAttribute("src") ?? "") && !isAvatarSrc(n.getAttribute("src") ?? "")) n.remove();
    });
  }
  return DOMPurify.sanitize(html, PURIFY);
}
/** Safe HTML of one table cell, or of one line inside a card. */
export const renderCell = (src: string, known: KeyMap = {}, links?: LinkLookup): string => (DOMPurify.isSupported ? purify(mdCell(src, known, links)) : esc(src));
/** Safe HTML of one link chip, or null when the address is not a web link. */
export function renderLink(href: string, links?: LinkLookup): string | null {
  const chip = linkChip(href, "", links?.of(href));
  return chip && DOMPurify.isSupported ? purify(chip) : null;
}

/** Safe HTML for v-html. Cached by text, agent names, ticket addresses and what was read about links: the timeline
 *  re-renders on every feed frame. */
export function renderMd(src: string, agents: readonly string[] = [], known: KeyMap = keysOf(src), links?: LinkLookup): string {
  const ck = setMentionNames(agents) + "\n" + JSON.stringify(known) + "\n" + (links && (src.includes("http") || splitKeys(src, withSiteKeys(known))) ? links.version : "") + "\n" + src;
  const hit = cache.get(ck);
  if (hit != null) return hit;
  let out: string;
  if (!DOMPurify.isSupported) out = `<p>${esc(src)}</p>`;
  else out = purify(mdParse(src, agents, known, links));
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(ck, out);
  return out;
}
