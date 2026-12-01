// Every http(s) link the chat shows is one chip (docs/CHAT-TEXT-MARKERS.md): the owner of the address by its logo or site
// icon, a name and a title, never a raw or cut address. Pure: no DOM. md.ts parses the markdown first and asks here about
// each link it found, so a link is always whole. A bare ticket key becomes a link only when the chat knows where its
// project lives, like a GitHub autolink: prefix to address.
import { itemOf } from "../../plugin/hooks/links";
import { iconSvg } from "./chatIcons";
import { esc } from "./chatMarkers";

export type LinkKind = "jira" | "pr" | "issue" | "commit" | "repo" | "figma" | "linear" | "notion" | "web";
/** The brand marks a chip can wear (next/chat/Logos, the same files the tool rows use). */
export type LinkLogo = "github" | "jira" | "atlassian" | "figma" | "linear" | "notion" | "gmail";
export interface KnownLink {
  kind: LinkKind;
  /** a ticket's key, a pull request or issue number, a short commit id; else the address */ id: string;
  /** "owner/repo" on GitHub */ repo?: string;
  logo?: LinkLogo;
  /** what the chip calls the thing; for a page of no known kind, its host */ name: string;
  /** a title the address itself carries */ slug?: string;
  /** which part of the thing the link goes to, when not the thing itself */ part?: string;
  /** the secret filter hid a part of the address */ hidden?: boolean;
}
/** What the service read about a link: a page's title and icon, or a pull request's title. `mcp`: a card an agent's MCP
 *  server read, which names the thing itself and may say its status and owner. */
export interface LinkMeta { title?: string; icon?: string; status?: string; owner?: string; mcp?: boolean }

const HIDDEN = "•••";
const KEY = /^[A-Z][A-Z0-9]{1,9}-[1-9]\d{0,6}$/;
const NUM = /^[1-9]\d{0,5}$/, SHA = /^[0-9a-f]{7,40}$/;
const OWNER = /^[A-Za-z0-9][\w-]{0,38}$/, REPO = /^(?!\.\.?$)[A-Za-z0-9._][\w.-]{0,99}$/;
/** First path parts of github.com that are not an owner. */
const NOT_OWNER = new Set(["about", "apps", "collections", "enterprises", "events", "explore", "features", "login", "marketplace", "notifications", "orgs", "search", "settings", "sponsors", "topics", "trending", "users"]);
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
const spaced = (s: string) => decode(s).replace(/[-_+]+/g, " ").trim();

function github(u: URL, seg: string[]): Omit<KnownLink, "logo"> | null {
  const [owner, name, what, n, sub, sha] = seg;
  if (!owner || !name || NOT_OWNER.has(owner) || !OWNER.test(owner) || !REPO.test(name)) return null;
  const repo = `${owner}/${name}`;
  const commit = (id: string) => ({ kind: "commit" as const, id: id.slice(0, 7), repo, name: `${repo}@${id.slice(0, 7)}` });
  if (what === "commit" && SHA.test(n ?? "")) return commit(n!);
  if ((what === "pull" || what === "issues") && NUM.test(n ?? "")) {
    if (what === "pull" && sub === "commits" && SHA.test(sha ?? "")) return commit(sha!);
    const part = /^#(discussion_r|issuecomment-|pullrequestreview-|diff-.*R\d)/.test(u.hash) ? "comment" : sub;
    return { kind: what === "pull" ? "pr" : "issue", id: n!, repo, name: `${repo}#${n}`, ...(part ? { part } : {}) };
  }
  return { kind: "repo", id: repo, repo, name: repo, ...(what ? { slug: decode(seg.at(-1)!) } : {}) };
}

/** What an address is; null when it is not http(s). */
export function knownLink(href: string): KnownLink | null {
  if (!/^https?:\/\//i.test(href)) return null;
  let u: URL;
  try { u = new URL(href); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  // the address as written, so a hidden part is not read as a strange host or path
  const written = href.replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/, 1)[0]!;
  if (written.includes(HIDDEN) || decode(u.pathname).includes(HIDDEN)) return { kind: "web", id: href, name: written.includes(HIDDEN) ? "Hidden address" : host, hidden: true };
  const seg = u.pathname.split("/").filter(Boolean);
  const web = (logo?: LinkLogo): KnownLink => ({ kind: "web", id: href, name: host, ...(logo ? { logo } : {}) });
  if (host === "github.com") { const g = github(u, seg); return g ? { ...g, logo: "github" } : web("github"); }
  if (host.endsWith(".atlassian.net")) {
    const key = seg[0] === "browse" && seg.length === 2 ? seg[1]! : u.searchParams.get("selectedIssue") ?? (seg.at(-2) === "issues" ? seg.at(-1)! : "");
    if (!KEY.test(key)) return web("atlassian");
    return { kind: "jira", id: key, name: key, logo: "jira", ...(u.searchParams.has("focusedCommentId") ? { part: "comment" } : {}) };
  }
  if (host === "figma.com") {
    if (!/^(design|file|proto|board|slides|make|site|deck)$/.test(seg[0] ?? "") || !seg[1]) return web("figma");
    const slug = seg[2] ? spaced(seg[2]) : "";
    return { kind: "figma", id: seg[1], logo: "figma", name: slug || "Figma file", ...(slug ? { slug } : {}) };
  }
  if (host === "linear.app") {
    const key = (seg[2] ?? "").toUpperCase();
    if (seg[1] !== "issue" || !KEY.test(key)) return web("linear");
    return { kind: "linear", id: key, name: key, logo: "linear", ...(seg[3] ? { slug: spaced(seg[3]) } : {}) };
  }
  if (host === "notion.so" || host === "notion.com" || host === "app.notion.com" || host.endsWith(".notion.site")) {
    const m = /^(?:(.*)-)?([0-9a-f]{32})$/.exec(seg.at(-1) ?? "");
    if (!m) return web("notion");
    const slug = m[1] ? spaced(m[1]) : "";
    return { kind: "notion", id: m[2]!, logo: "notion", name: slug || "Notion page", ...(slug ? { slug } : {}) };
  }
  return web(host === "mail.google.com" ? "gmail" : undefined);
}

/** Words that only spell an address: they are no title. */
const isAddress = (t: string) => /^(https?:\/\/|www\.)\S*$/i.test(t) || /^[\w-]+(\.[\w-]+)+\/\S*$/.test(t);

/** The link's words without the name the chip already shows; empty when they only repeat it or are the address. */
export function linkTitle(words: string, link: Pick<KnownLink, "kind" | "id">): string {
  const t = words.replace(/\s+/g, " ").trim();
  if (isAddress(t)) return "";
  if (link.kind !== "jira" && link.kind !== "linear" && link.kind !== "pr" && link.kind !== "issue") return t;
  const name = link.kind === "jira" || link.kind === "linear" ? link.id : `(?:(?:PR|pull request|issue)\\s*#?|(?:[\\w.-]+/[\\w.-]+)?#)${link.id}`;
  return t.replace(new RegExp(`^[(\\[]?${name}(?!\\w)[)\\]]?\\s*[:,|\\u2013\\u2014-]?\\s*`, "i"), "").replace(new RegExp(`\\s*[(\\[]${name}[)\\]]$`, "i"), "");
}

/** The kinds the chat's reference cards already know by this name; every other link is a plain "link" card. */
const REF: Partial<Record<LinkKind, string>> = { jira: "jira", pr: "pr", issue: "issue" };
const SAME_NAMED = new Set<LinkKind>(["web", "figma", "notion"]);

/** A link as one chip (mark, name and title, the address inside it), or null when it is not http(s). It is a real link, so
 *  it opens also where no chips are wired; `data-ref` gets it a hover card (useRefChips.ts). `data-fetch` asks the page to
 *  read what the address alone does not say (linkStore.ts), which comes back here as `meta`. */
export function linkChip(href: string, words: string, meta?: LinkMeta): string | null {
  const link = knownLink(href);
  if (!link) return null;
  const { kind, id, repo, logo } = link, said = linkTitle(words, link);
  const card = meta?.mcp ? meta : undefined;
  let name = link.name, title = said, fetch = "";
  if (SAME_NAMED.has(kind)) { // the words are the name: there is no number or key to keep beside them
    name = said || card?.title || (kind === "web" && !link.hidden ? meta?.title : "") || link.name; title = link.hidden ? "part of the address is hidden" : "";
  } else if (kind === "repo") {
    title = said && said !== repo ? said : link.slug ?? "";
  } else {
    title = said || card?.title || (kind === "pr" || kind === "issue" ? meta?.title ?? "" : link.slug ?? "");
    if (link.part && !said) title = title ? `${title} · ${link.part}` : link.part;
  }
  // a pull request is always read ahead, for its card, and so is a thing an MCP server can read; a page only when the
  // chip lacks its words
  if (!link.hidden && (kind === "pr" || kind === "web" || (kind === "issue" && !said) || itemOf(href))) fetch = kind === "pr" ? "pr" : "link";
  const icon = kind === "web" && !logo && /^data:image\//.test(meta?.icon ?? "") ? meta!.icon! : null;
  // a pull request wears its own glyph, which takes the colour of its state (useRefChips.ts)
  const mark = kind === "pr" ? iconSvg("git-pull-request") : logo ? `<span class="cx-logo" data-logo="${logo}" aria-hidden="true"></span>` : icon ? `<img class="cx-fav" src="${esc(icon)}" alt="">` : iconSvg("globe");
  return `<a class="cx-chip cx-ref" href="${esc(href)}" target="_blank" rel="noopener noreferrer" data-ref="${REF[kind] ?? "link"}" data-id="${esc(id)}"${repo ? ` data-repo="${esc(repo)}"` : ""}${fetch ? ` data-fetch="${fetch}"` : ""}>${mark}<b${SAME_NAMED.has(kind) ? ' class="cx-title"' : ""}>${esc(name)}</b>${title ? `<span class="cx-lt">${esc(title)}</span>` : ""}${card?.status ? `<span class="cx-st">${esc(card.status)}</span>` : ""}${card?.owner ? `<span class="cx-own">${esc(card.owner)}</span>` : ""}</a>`;
}

/** Where each ticket project lives: "ABC" to "https://example.atlassian.net/browse/". */
export type KeyMap = Readonly<Record<string, string>>;
// a ticket's own page only: that is the address a bare key can be completed with
const JIRA_PAGE = /^(https:\/\/[A-Za-z0-9-]+\.atlassian\.net\/browse\/)(([A-Z][A-Z0-9]{1,9})-[1-9]\d{0,6})\/?$/;
/** `map` plus what these addresses teach; a newer address wins. The same object when nothing is new. */
export function learnKeys(map: KeyMap, hrefs: readonly string[]): KeyMap {
  let out = map;
  for (const href of hrefs) {
    const m = JIRA_PAGE.exec(href);
    if (m && out[m[3]!] !== m[1]) out = { ...out, [m[3]!]: m[1]! };
  }
  return out;
}

const BARE_KEY = /(?<![\w/.@#-])([A-Z][A-Z0-9]{1,9})-[1-9]\d{0,6}(?![\w-]|\.\d)/g;
export type KeyPart = string | { key: string; href: string };
/** A run of prose cut at the keys whose project has a known address; null when it holds none. */
export function splitKeys(text: string, map: KeyMap): KeyPart[] | null {
  const parts: KeyPart[] = [];
  let last = 0;
  for (const m of text.matchAll(BARE_KEY)) {
    if (!Object.hasOwn(map, m[1]!)) continue;
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push({ key: m[0], href: map[m[1]!]! + m[0] });
    last = m.index + m[0].length;
  }
  if (!parts.length) return null;
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
