// Every http(s) link the chat shows is one chip (docs/CHAT-TEXT-MARKERS.md): the owner of the address by its logo or site
// icon, a name and a title, never a raw or cut address. Pure: no DOM. md.ts parses the markdown first and asks here about
// each link it found, so a link is always whole. A bare ticket key becomes a link only when the chat knows where its
// project lives, like a GitHub autolink: prefix to address. With no known address it is a chip that is no link.
import { itemOf } from "../../plugin/hooks/links";
import { decode, KEY, parseLink, providerById, typeLook, type Card, type LinkKind } from "../../plugin/hooks/providers";
import { iconSvg } from "./chatIcons";
import { esc } from "./chatMarkers";
import { logoHtml } from "./next/chat/Logos/logoSheet";

export type { LinkKind } from "../../plugin/hooks/providers";
export interface KnownLink {
  kind: LinkKind;
  /** a ticket's key, a pull request or issue number, a short commit id; else the address */ id: string;
  /** "owner/repo" on GitHub */ repo?: string;
  /** the registry entry that owns the address (plugin/hooks/providers.ts) */ provider?: string;
  /** the brand mark the chip wears (next/chat/Logos, the same files the tool rows use) */ logo?: string;
  /** what the chip calls the thing; for a page of no known kind, its host */ name: string;
  /** a title the address itself carries */ slug?: string;
  /** which part of the thing the link goes to, when not the thing itself */ part?: string;
  /** the secret filter hid a part of the address */ hidden?: boolean;
}
/** What the service read about a link: a page's title and icon, or a pull request's title. `mcp`: a card an agent's MCP
 *  server read, which names the thing itself and may say its status and owner. */
export interface LinkMeta extends Partial<Omit<Card, "title">> { title?: string; icon?: string; mcp?: boolean; /** a source says that it has no such thing */ missing?: boolean }

/** The address the page asks for a person's picture: the service's own copy, never the third-party host (src/net/avatars.ts). */
/** True for the address `avatarSrc` makes: the service's own picture route and nothing else (md.ts lets only this src through). */
export const isAvatarSrc = (src: string) => /^(?:\/[\w./-]*)?v1\/panel\/avatar\?url=[\w%.~!*'()-]+$/.test(src);
export const avatarSrc = (picture: string) => `${typeof location === "undefined" ? "/" : new URL("./", location.href).pathname}v1/panel/avatar?url=${encodeURIComponent(picture)}`;
/** Up to two capitals of a name: "Sam Doe" is "SD", "sam" is "S". */
export const initials = (name: string) => [...name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]!)].join("").toUpperCase();
/** A person as a round photo (their own words in the tooltip), or their initials in a circle when there is no photo. */
export const avatarHtml = (name: string, picture?: string) =>
  `<span class="cx-av" role="img" aria-label="${esc(name)}" title="${esc(name)}">${picture ? `<img src="${esc(avatarSrc(picture))}" alt="" loading="lazy" decoding="async">` : esc(initials(name))}</span>`;
/** The mark of a kind of item: a tile of its hue holding its stroke icon. Null when the provider has no table. */
export function typeMarkHtml(provider: string | undefined, name: string): string | null {
  const look = typeLook(provider, name);
  return look ? `<span class="cx-ty" style="--ty:${esc(look.hue)}" data-type="${esc(name.toLowerCase().replace(/[^a-z]+/g, ""))}" title="${esc(name)}"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="${esc(look.mark)}"/></svg></span>` : null;
}

const HIDDEN = "•••";

/** What an address is; null when it is not http(s). Every product reads its own addresses (the provider registry). */
export function knownLink(href: string): KnownLink | null {
  if (!/^https?:\/\//i.test(href)) return null;
  let u: URL;
  try { u = new URL(href); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  // the address as written, so a hidden part is not read as a strange host or path
  const written = href.replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/, 1)[0]!;
  if (written.includes(HIDDEN) || decode(u.pathname).includes(HIDDEN)) return { kind: "web", id: href, name: written.includes(HIDDEN) ? "Hidden address" : host, hidden: true };
  const { provider, parsed } = parseLink(href);
  const owner = provider ? { provider: provider.id, logo: provider.logo ?? provider.id } : {};
  if (!parsed || parsed.kind === "web") return { kind: "web", id: href, name: host, ...owner };
  const { kind, id, repo, slug, part } = parsed;
  return { kind, id, name: parsed.name ?? id, ...owner, ...(repo ? { repo } : {}), ...(slug ? { slug } : {}), ...(part ? { part } : {}) };
}

/** Words that only spell an address: they are no title. */
const isAddress = (t: string) => /^(https?:\/\/|www\.)\S*$/i.test(t) || /^[\w-]+(\.[\w-]+)+\/\S*$/.test(t);

/** The link's words without the name the chip already shows; empty when they only repeat it or are the address. */
export function linkTitle(words: string, link: Pick<KnownLink, "kind" | "id">): string {
  const t = words.replace(/\s+/g, " ").trim();
  if (isAddress(t)) return "";
  if (link.kind !== "ticket" && link.kind !== "pr" && link.kind !== "issue") return t;
  const name = link.kind === "ticket" ? link.id : `(?:(?:PR|pull request|issue)\\s*#?|(?:[\\w.-]+/[\\w.-]+)?#)${link.id}`;
  return t.replace(new RegExp(`^[(\\[]?${name}(?!\\w)[)\\]]?\\s*[:,|\\u2013\\u2014-]?\\s*`, "i"), "").replace(new RegExp(`\\s*[(\\[]${name}[)\\]]$`, "i"), "");
}

/** The kinds the chat's reference cards already know by this name; every other link is a plain "link" card. */
const REF: Partial<Record<LinkKind, string>> = { ticket: "ticket", pr: "pr", issue: "issue" };
const SAME_NAMED = new Set<LinkKind>(["web", "page"]);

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
  const kindMark = card?.type ? typeMarkHtml(link.provider, card.type) : null;
  const mark = kindMark ?? (kind === "pr" ? iconSvg("git-pull-request") : logo ? logoHtml(logo) : icon ? `<img class="cx-fav" src="${esc(icon)}" alt="">` : iconSvg("globe"));
  return `<a class="cx-chip cx-ref" href="${esc(href)}" target="_blank" rel="noopener noreferrer" data-ref="${REF[kind] ?? "link"}" data-id="${esc(id)}"${repo ? ` data-repo="${esc(repo)}"` : ""}${fetch ? ` data-fetch="${fetch}"` : ""}>${mark}<b${SAME_NAMED.has(kind) ? ' class="cx-title"' : ""}>${esc(name)}</b>${title ? `<span class="cx-lt">${esc(title)}</span>` : ""}${card?.status ? `<span class="cx-st">${esc(card.status)}</span>` : ""}${card?.owner ? (card.type ? avatarHtml(card.owner, card.avatar) : `<span class="cx-own">${esc(card.owner)}</span>`) : ""}</a>`;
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

// the projects of the self-hosted sites the service named (linkStore.ts loadSites): known in every chat
let siteKeys: KeyMap = {};
export const setSiteKeys = (keys: KeyMap) => { siteKeys = keys; };
/** `map` over what the service's sites teach; an address a chat linked wins. */
export const withSiteKeys = (map: KeyMap): KeyMap => ({ ...siteKeys, ...map });

const BARE_KEY = /(?<![\w/.@#-])([A-Z][A-Z0-9]{1,9})-([1-9]\d{0,6})(?![\w-]|\.\d)/g;
// names of standards and products that read like a key
const NOT_PROJECTS = new Set("AES ANSI COVID CRC DIN ECMA EN ES FIPS GPT HTTP IEC IEEE ISO MD NIST PEP RFC RS SHA TLS USB UTF WCAG".split(" "));
export type KeyPart = string | { key: string; /** empty: the project has no known address */ href: string };
/** A run of prose cut at its ticket keys; null when it holds none. A key of a project with a known address counts always;
 *  any other needs two digits or more and a prefix that is no standard's name. */
export function splitKeys(text: string, map: KeyMap): KeyPart[] | null {
  const parts: KeyPart[] = [];
  let last = 0;
  for (const m of text.matchAll(BARE_KEY)) {
    const known = Object.hasOwn(map, m[1]!);
    if (!known && (m[2]!.length < 2 || NOT_PROJECTS.has(m[1]!))) continue;
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push({ key: m[0], href: known ? map[m[1]!]! + m[0] : "" });
    last = m.index + m[0].length;
  }
  if (!parts.length) return null;
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** `:ticket[<tracker> <KEY> <https address, optional>]`: the agent says that a word is a ticket and whose it is. */
export const TICKET_MARK = /:ticket\[([a-z]+) ([^\s\]]+)(?: (https:\/\/[^\s\]]+))?\]/;
/** The chip of a ticket marker, or null when it names no ticket: the marker then stays as typed. A written address must be
 *  that tracker's page of that key. Without one, the project's known address (`map`) is used when it is that tracker's; with
 *  none, the chip is no link. */
export function ticketChip(tracker: string, key: string, address: string | undefined, map: KeyMap, meta: (href: string) => LinkMeta | undefined): string | null {
  const provider = providerById(tracker);
  if (!provider?.tickets || !KEY.test(key)) return null;
  const prefix = key.slice(0, key.indexOf("-"));
  const href = address ?? (Object.hasOwn(map, prefix) ? map[prefix]! + key : "");
  const { provider: owner, parsed } = parseLink(href);
  if (owner?.id === tracker && parsed?.kind === "ticket" && parsed.id === key) return linkChip(href, "", meta(href));
  if (address) return null;
  return `<span class="cx-chip cx-ref" title="${esc(provider.label ?? tracker)} ticket: no address known">${logoHtml(provider.logo ?? tracker)}<b>${key}</b></span>`;
}
