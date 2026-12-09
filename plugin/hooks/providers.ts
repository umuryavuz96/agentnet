// The provider registry: every product the chat knows by name lives here once. Its hosts, how its addresses read, the
// ids redaction keeps, its label, logo and colour, the server-name spellings and CLIs that are it, its picture hosts, and
// the one read-only MCP tool that fills a card. The plugin (links.ts), the service (src/net) and the page (web/src)
// import it; nothing else names a product. Adding one is one entry here plus one SVG in web/src/next/chat/Logos.
// Pure, no imports: the plugin ships this folder alone.

/** What a link names, independent of who hosts it. */
export type LinkKind = "ticket" | "pr" | "issue" | "commit" | "repo" | "page" | "web";
/** An address cut into the parts a parser reads. `hash` is decoded and without its `#`. */
export interface UrlParts { href: string; host: string; seg: string[]; param: (name: string) => string; has: (name: string) => boolean; hash: string }
/** What a provider reads in an address. `read`: the arguments its MCP tool needs, with `key` the one name of the item
 *  (absent: an MCP cannot read it). */
export interface Parsed {
  kind: LinkKind;
  /** a ticket's key, a pull request or issue number, a short commit id, a page id; the address for kind web */ id: string;
  /** "owner/repo" on a code host */ repo?: string;
  /** what the chip calls the thing when the address carries no key */ name?: string;
  /** a title the address itself carries */ slug?: string;
  /** which part of the thing the link goes to, when not the thing itself */ part?: string;
  key?: string; read?: Record<string, string>;
}
/** What an MCP server said about an item. The first four are every provider's; the rest are what a richer card (a ticket) adds:
 *  `type` the item's own kind name ("Story"), `avatar` an https picture address of the owner (shown through the service),
 *  `comment` the item's last comment as plain text and `commentBy` who wrote it. */
export interface Card { title: string; status?: string; owner?: string; type?: string; priority?: string; reporter?: string; parent?: string; updated?: string; avatar?: string; comment?: string; commentBy?: string; /** past its time: the service says so on a feed item, the page reads it again */ old?: true }
/** The extra card words, in order; the service and the page keep exactly these. */
export const CARD_EXTRAS = ["type", "priority", "reporter", "parent", "updated", "avatar", "comment", "commentBy"] as const;
/** How a kind of item looks: a hue and a mark (path data of a 24 px stroke icon). */
export interface TypeLook { hue: string; mark: string }
type Json = Record<string, unknown>;
/** `args`: what the tool is called with for an item (null: not this tool for this item). `own`: the item key of a call the
 *  agent made itself, from its arguments and its answer (null: unknown). */
export interface ToolDef {
  name: string; args: (read: Record<string, string>) => Json | null; own: (args: Json, data: unknown) => string | null;
  /** other argument sets tried when `args` got no card (a server that wants the site spelled another way) */ alt?: (read: Record<string, string>) => Json[];
  /** a read-only tool whose answer gives arguments `args` cannot know (the site's id); tried last, `patch` merges into `args` */
  lookup?: { name: string; args: Json; patch: (read: Record<string, string>, data: unknown) => Json | null };
}

export interface ProviderDef {
  id: string;
  /** the name people use; also a server's display name when the server is called exactly `id` or one of `names` */ label?: string;
  names?: string[];
  /** it holds tickets: its id is a tracker word of the chat's `:ticket` marker */ tickets?: true;
  /** the brand colour of the mark; none: a black mark that takes the text colour */ brand?: string;
  /** the SVG `connector-<logo>.svg`; default `id` */ logo?: string;
  /** server keys (connectorKey spelling) that show this logo */ aliases?: string[];
  /** every server key that starts with one of these shows this logo, unless an entry's `aliases` name it */ prefixes?: string[];
  /** command names that are this product's CLI */ cli?: string[];
  /** exact hosts; `*.x` is every subdomain of x */ hosts?: string[];
  parse?: (u: UrlParts) => Parsed | null;
  /** one path segment that is an id, not a secret: [before (still filtered), id, after]; `prev` is the segment before */
  keepId?: (seg: string, prev: string) => [string, string, string] | null;
  /** hosts its MCP pictures may come from, their subdomains too */ assetHosts?: string[];
  /** words that name its MCP server */ servers?: string[];
  /** another provider's server reads this one */ servedBy?: string;
  /** titles its pages carry for everyone, signed in or not (a private page answers with these): they name the site, never the page */ placeholderTitles?: string[];
  /** the claude.ai connector name, asked for before the session has met it */ connector?: string;
  tools?: ToolDef[];
  /** the text of a read tool's error that says there is no such item */ gone?: RegExp;
  /** more read-only MCP tools a Sidekick source may call through SourceIO.read; `tools` names are allowed too */ reads?: string[];
  /** the fields that name an item inside an answer (`key`, `number`, ...): the general reader (`itemIn`) finds the node whose
   *  field equals a value of the requested item, wherever it sits in the answer */ idFields?: string[];
  /** the card of the item node `itemIn` found (the whole answer when it is text) */ card?: (node: unknown) => Card | null;
  /** what the card calls the person on it; default "Owner" */ ownerLabel?: string;
  /** what a read card says when nobody is on it; none: no row */ ownerNone?: string;
  /** hosts the pictures of its people may come from (https only; their subdomains too); the service keeps a copy */ avatarHosts?: string[];
  /** how each kind of item looks, by `typeKey` of the kind's name; `typeFallback` for any other name */ types?: Record<string, TypeLook>; typeFallback?: TypeLook;
}

// ---------- helpers the entries share ----------
export const KEY = /^[A-Z][A-Z0-9]{1,9}-[1-9]\d{0,6}$/;
/** Prefixes of encodings, standards, products and versions: they read like a key and name no ticket project. */
const NOT_PROJECTS = new Set("AES ANSI BS COVID CRC CVE DIN ECMA EN ES FIPS GPT HTTP IEC IEEE IPV ISO MD MP NIST PEP RFC RS RSA SHA SSL TCP TLS UDP USB UTF WCAG X".split(" "));
/** The one rule for a bare key, for chat chips and the service alike. `known`: its project has a known address, so it counts
 *  always; any other needs two digits or more and a prefix that is no standard's name. */
export function ticketKeyOk(key: string, known: boolean): boolean {
  const [prefix = "", number = ""] = key.split("-");
  return known || (number.length >= 2 && !NOT_PROJECTS.has(prefix));
}
/** `:ticket[<tracker> <KEY> <https address, optional>]`: the agent says that a word is a ticket and whose it is. */
export const TICKET_MARK = /:ticket\[([a-z]+) ([^\s\]]+)(?: (https:\/\/[^\s\]]+))?\]/;
/** Where each ticket project lives: "ABC" to "https://example.atlassian.net/browse/". */
export type KeyMap = Readonly<Record<string, string>>;
// the projects of the self-hosted sites the settings name: the service sets them from its sources, the page from the service
let siteKeys: KeyMap = {};
export const setSiteKeys = (keys: KeyMap) => { siteKeys = keys; };
export const knownSiteKeys = (): KeyMap => siteKeys;
const BARE_KEY = /(?<![\w/.@#-])([A-Z][A-Z0-9]{1,9})-([1-9]\d{0,6})(?![\w-]|\.\d)/g;
export type KeyPart = string | { key: string; href: string };
/** A run of prose cut at the keys whose project has a known address; null when it holds none. */
export function splitKeys(text: string, map: KeyMap): KeyPart[] | null {
  const parts: KeyPart[] = [];
  let last = 0;
  for (const m of text.matchAll(BARE_KEY)) {
    if (!Object.hasOwn(map, m[1]!)) continue; // no known address: plain text, a chip always links
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push({ key: m[0], href: map[m[1]!]! + m[0] });
    last = m.index + m[0].length;
  }
  if (!parts.length) return null;
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
/** What a ticket page's address teaches: the project prefix and the address a key of it is appended to; null for any other address. */
export function keyBaseOf(href: string): { prefix: string; base: string } | null {
  const { provider, parsed } = parseLink(href);
  if (!provider?.tickets || parsed?.kind !== "ticket" || !href.replace(/\/$/, "").endsWith("/" + parsed.id) || !/^https:\/\//.test(href)) return null;
  const base = href.replace(/\/$/, "").slice(0, -parsed.id.length);
  return { prefix: parsed.id.slice(0, parsed.id.indexOf("-")), base };
}
/** True when a ticket marker names a ticket: a ticket provider, a key, and a written address that is that tracker's page of it. */
export function ticketMarkOk(tracker: string, key: string, address?: string): boolean {
  if (!providerById(tracker)?.tickets || !KEY.test(key)) return false;
  if (!address) return true;
  const { provider, parsed } = parseLink(address);
  return provider?.id === tracker && parsed?.kind === "ticket" && parsed.id === key;
}
const HEX16 = /^[0-9a-f]{16}$/, NUM = /^[1-9]\d{0,6}$/, SHA = /^[0-9a-f]{7,40}$/;
const OWNER = /^[A-Za-z0-9][\w-]{0,38}$/, REPO = /^(?!\.\.?$)[A-Za-z0-9._][\w.-]{0,99}$/;
/** First path parts of github.com that are not an owner. */
const NOT_OWNER = new Set(["about", "apps", "collections", "enterprises", "events", "explore", "features", "login", "marketplace", "notifications", "orgs", "search", "settings", "sponsors", "topics", "trending", "users"]);
const COMMIT_AT = new Set(["commit", "commits", "blob", "tree", "compare", "blame"]);
export const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
const spaced = (s: string) => decode(s).replace(/[-_+]+/g, " ").trim();
const str = (v: unknown) => (typeof v === "string" ? v : "");
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const clean = (v: unknown, max: number) => str(v).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const who = (v: unknown) => (typeof v === "string" ? v : str(obj(v).displayName) || str(obj(v).name) || str(obj(v).login));
const card = (title: unknown, status?: unknown, owner?: unknown, more: Partial<Pick<Card, typeof CARD_EXTRAS[number]>> = {}): Card | null => {
  const t = clean(title, 200), s = clean(status, 40), o = clean(owner, 80);
  return t ? { title: t, ...(s ? { status: s } : {}), ...(o ? { owner: o } : {}), ...Object.fromEntries(Object.entries(more).filter(([, v]) => v)) } : null;
};
/** The general reader. Finds the node of an answer that is the requested item: the first object, anywhere in the tree (any
 *  wrapper, list or `nodes`), one of whose `idFields` equals a value of `want` (the item's read arguments); else the first
 *  object that has an id field at all; else the answer itself. Text answers are returned as they are. */
export function itemIn(data: unknown, idFields: string[] | undefined, want: Record<string, string> = {}): unknown {
  if (typeof data !== "object" || data === null || !idFields?.length) return data;
  const norm = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).toLowerCase().replace(/-/g, "") : "");
  const wanted = Object.values(want).map(norm).filter(Boolean);
  const hit = (n: Json, exact: boolean) => idFields.some((f) => { const v = norm(n[f]); return v !== "" && (!exact || wanted.some((w) => v === w || (/^https?:/.test(String(n[f])) && v.endsWith(w)))); });
  let first: Json | null = null, seen = 0;
  const walk = (v: unknown, depth: number): Json | null => {
    if (!v || typeof v !== "object" || depth > 8 || ++seen > 5000) return null;
    if (!Array.isArray(v)) { if (wanted.length && hit(v as Json, true)) return v as Json; if (!first && hit(v as Json, false)) first = v as Json; }
    for (const c of Array.isArray(v) ? v : Object.values(v)) { const f = walk(c, depth + 1); if (f) return f; }
    return null;
  };
  return walk(data, 0) ?? first ?? data;
}
const JIRA_FIELDS = ["summary", "status", "assignee", "issuetype", "priority", "reporter", "parent", "updated"];
/** A kind name as a table key: lower case letters only, a leading `[System]` tag dropped ("Sub-task" is "subtask"). */
export const typeKey = (name: string) => name.replace(/\[[^\]]*\]/g, "").toLowerCase().replace(/[^a-z]+/g, "");
/** The look of a kind of item for a provider: its table entry, else the neutral fallback; null when it has no table. */
export function typeLook(provider: string | undefined, name: string): TypeLook | null {
  const p = provider ? PROVIDERS.find((e) => e.id === provider) : undefined;
  return p?.types ? p.types[typeKey(name)] ?? p.typeFallback ?? null : null;
}
const iso = (v: unknown) => { const t = Date.parse(str(v)); return Number.isNaN(t) ? "" : new Date(t).toISOString(); };
/** The picture address of a person on a REST answer: the largest size it lists, https only. */
const avatarOf = (v: unknown) => { const u = obj(obj(v).avatarUrls); const a = str(u["48x48"]) || str(u["32x32"]) || str(Object.values(u)[0]); return /^https:\/\//i.test(a) && a.length <= 500 ? a : ""; };
/** The sites in an answer of getAccessibleAtlassianResources: objects with a `url` and an `id` or `cloudId`, wherever they sit
 *  (real answers: a bare list `[{id, url}]` and `{data: {resources: [{cloudId, url}]}}`). */
const sites = (data: unknown): Json[] => {
  const out: Json[] = []; let seen = 0;
  const walk = (v: unknown, d: number) => {
    if (!v || typeof v !== "object" || d > 5 || ++seen > 500) return;
    if (!Array.isArray(v) && typeof (v as Json).url === "string" && (typeof (v as Json).id === "string" || typeof (v as Json).cloudId === "string")) { out.push(v as Json); return; }
    for (const c of Array.isArray(v) ? v : Object.values(v)) walk(c, d + 1);
  };
  walk(data, 0);
  return out;
};
/** The site of an Atlassian call: its cloudId when that is a site address, else the one the answer links to. */
function site(args: Json, data: unknown): string | null {
  const given = str(args.cloudId).replace(/^https?:\/\//i, "").split("/")[0]!.toLowerCase();
  if (given.endsWith(".atlassian.net")) return given;
  return /https:\/\/([a-z0-9-]+\.atlassian\.net)\//i.exec(typeof data === "string" ? data : JSON.stringify(data) ?? "")?.[1]?.toLowerCase() ?? null;
}
const gh = (name: string, what: "pull" | "issues", numberKey: string): ToolDef => ({
  name,
  args: (r) => (r.what === what ? { method: "get", owner: r.owner, repo: r.repo, [numberKey]: Number(r.number) } : null),
  own: (a) => (a.method === "get" && str(a.owner) && str(a.repo) && Number(a[numberKey]) > 0 ? `github:${str(a.owner)}/${str(a.repo)}#${Number(a[numberKey])}`.toLowerCase() : null),
});

// ---------- the entries (order: the first entry for a host is its fallback logo) ----------
export const PROVIDERS: ProviderDef[] = [
  {
    id: "gmail", label: "Gmail", brand: "#EA4335", aliases: ["bestegmail"], hosts: ["mail.google.com"], servers: ["gmail"], connector: "claude.ai Gmail", ownerLabel: "From",
    parse: (u) => {
      const last = u.hash.split("/").pop() ?? "", dec = /^thread-f:(\d{1,20})(?:\|.*)?$/.exec(last)?.[1];
      const thread = dec ? BigInt(dec).toString(16) : u.hash.includes("/") && HEX16.test(last) ? last : u.param("th");
      return { kind: "web", id: u.href, ...(HEX16.test(thread) ? { key: thread, read: { thread } } : {}) };
    },
    tools: [{ name: "get_thread", args: (r) => ({ threadId: r.thread, messageFormat: "MINIMAL" }), own: (a) => (HEX16.test(str(a.threadId)) ? `gmail:${str(a.threadId)}` : null) }],
    idFields: ["id"],
    card: (data) => {
      const messages = (Array.isArray(obj(data).messages) ? (obj(data).messages as unknown[]) : []).map(obj);
      return card(messages[0]?.subject, messages.some((m) => Array.isArray(m.labelIds) && m.labelIds.includes("UNREAD")) ? "Unread" : "", messages[0]?.sender);
    },
  },
  {
    id: "confluence", label: "Confluence", logo: "atlassian", hosts: ["*.atlassian.net"], servedBy: "jira",
    parse: (u) => {
      if (u.seg[0] !== "wiki") return null;
      const i = u.seg.indexOf("pages"), page = i < 0 ? "" : u.seg[i + 1] ?? "";
      return { kind: "web", id: u.href, ...(/^\d{1,20}$/.test(page) ? { key: `${u.host}/${page}`, read: { host: u.host, page } } : {}) };
    },
    tools: [{ name: "getConfluenceContent", args: (r) => ({ cloudId: r.host, contentId: r.page }), own: (a, d) => { const host = site(a, d), page = String(a.contentId ?? a.pageId ?? a.id ?? ""); return host && /^\d+$/.test(page) ? `confluence:${host}/${page}` : null; } }],
    idFields: ["id"],
    card: (data) => card(obj(data).title),
  },
  {
    id: "jira", label: "Jira", tickets: true, brand: "#2684FF", hosts: ["*.atlassian.net"], servers: ["atlassian", "jira"], connector: "claude.ai Atlassian", ownerLabel: "Assignee",
    avatarHosts: ["atl-paas.net", "atlassian.net", "atlassian.com", "gravatar.com"],
    gone: /issue does not exist/i, // the REST error's own words
    // Jira's own colours are the guide; the mark is the stroke path of a 24 px icon
    types: {
      story: { hue: "#36B37E", mark: "M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" },
      epic: { hue: "#904EE2", mark: "M13 2L3 14h9l-1 8 10-12h-9z" },
      task: { hue: "#4C9AFF", mark: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" },
      spike: { hue: "#F59E0B", mark: "M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM21 21l-4.3-4.3" },
      bug: { hue: "#E5493A", mark: "M12 8a4 4 0 0 0-4 4v3a4 4 0 0 0 8 0v-3a4 4 0 0 0-4-4zM9 5l1.5 2M15 5l-1.5 2M4 13h4M16 13h4M5 19l3-2M19 19l-3-2" },
      improvement: { hue: "#14B8A6", mark: "M12 19V5M5 12l7-7 7 7" },
      subtask: { hue: "#6B9AC4", mark: "M4 4v7a4 4 0 0 0 4 4h12M16 11l4 4-4 4" },
      incident: { hue: "#F97316", mark: "M12 3L2 20h20zM12 10v4M12 17h.01" },
    },
    typeFallback: { hue: "#8896A8", mark: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z" },
    parse: (u) => {
      const key = u.seg[0] === "browse" && u.seg.length === 2 ? u.seg[1]! : u.param("selectedIssue") || (u.seg.at(-2) === "issues" ? u.seg.at(-1)! : "");
      if (!KEY.test(key)) return null;
      return { kind: "ticket", id: key, key: `${u.host}/${key}`, read: { host: u.host, key }, ...(u.has("focusedCommentId") ? { part: "comment" } : {}) };
    },
    tools: [{
      name: "getJiraIssue",
      // explicit fields: the default answer can hold every custom field of a large site
      args: (r) => ({ cloudId: r.host, issueIdOrKey: r.key, fields: JIRA_FIELDS }),
      alt: (r) => [{ cloudId: `https://${r.host}`, issueIdOrKey: r.key, fields: JIRA_FIELDS }],
      lookup: { name: "getAccessibleAtlassianResources", args: {}, patch: (r, data) => { const s = sites(data).find((x) => str(x.url).toLowerCase().replace(/^https?:\/\//, "").split("/")[0] === r.host), id = s?.id ?? s?.cloudId; return typeof id === "string" && id ? { cloudId: id } : null; } },
      own: (a, d) => { const host = site(a, d), key = str(a.issueIdOrKey).toUpperCase(); return host && KEY.test(key) ? `jira:${host}/${key}` : null; },
    }],
    idFields: ["key"],
    // the item node `itemIn` found: the REST issue, `{key, fields: {summary, status: {name}, assignee: {displayName}}}`, or the same fields flat
    card: (node) => {
      const top = obj(node), f = obj(top.fields ?? top), st = f.status;
      const parent = obj(obj(f.parent).fields), pk = str(obj(f.parent).key);
      return card(f.summary, typeof st === "string" ? st : obj(st).name, who(f.assignee), {
        type: clean(typeof f.issuetype === "string" ? f.issuetype : obj(f.issuetype).name, 40), priority: clean(typeof f.priority === "string" ? f.priority : obj(f.priority).name, 40), reporter: clean(who(f.reporter), 80),
        parent: pk ? clean(`${pk} ${str(parent.summary)}`, 120) : "", updated: iso(f.updated), avatar: avatarOf(f.assignee),
      });
    },
  },
  { id: "atlassian", brand: "#2684FF", aliases: ["jiraconfluence"] },
  {
    // self-hosted: it has no host of its own here; the service registers the one its settings name (setSiteHosts)
    id: "plane", label: "Plane", tickets: true, brand: "#3F76FF", ownerLabel: "Assignee", ownerNone: "Unassigned",
    parse: (u) => {
      const [ws = "", browse, key = ""] = u.seg;
      if (u.seg.length !== 3 || browse !== "browse" || !KEY.test(key)) return null;
      return { kind: "ticket", id: key, key: `${u.host}/${ws}/${key}`, read: { host: u.host, ws, key } };
    },
  },
  {
    id: "figma", label: "Figma", brand: "#F24E1E", hosts: ["figma.com"], assetHosts: ["figma.com"], servers: ["figma"], connector: "claude.ai Figma", reads: ["get_screenshot"],
    parse: (u) => {
      const [what = "", file = "", slugSeg] = u.seg;
      if (!/^(design|file|proto|board|slides|make|site|deck)$/.test(what) || !file) return null;
      const slug = slugSeg ? spaced(slugSeg) : "";
      const node = /^(\d+)[-:](\d+)$/.exec(u.param("node-id")), at = node ? `${node[1]}:${node[2]}` : "0:1";
      const readable = /^(design|file|proto|board|slides)$/.test(what) && /^[A-Za-z0-9]{1,64}$/.test(file);
      return { kind: "page", id: file, name: slug || "Figma file", ...(slug ? { slug } : {}), ...(readable ? { key: `${file}/${at}`, read: { file, node: at } } : {}) };
    },
    tools: [{ name: "get_metadata", args: (r) => ({ fileKey: r.file, nodeId: r.node }), own: (a) => (str(a.fileKey) && str(a.nodeId) ? `figma:${str(a.fileKey)}/${str(a.nodeId).replace("-", ":")}` : null) }],
    card: (data) => card(typeof data === "string" ? /\bname="([^"]*)"/.exec(data)?.[1]?.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => NAMED[e]!) : obj(data).name),
  },
  {
    id: "notion", label: "Notion", hosts: ["notion.so", "notion.com", "app.notion.com", "*.notion.site"], servers: ["notion"], connector: "claude.ai Notion",
    parse: (u) => {
      const m = /^(?:(.*)-)?([0-9a-f]{32})$/.exec(u.seg.at(-1) ?? "");
      if (!m) return null;
      const slug = m[1] ? spaced(m[1]) : "";
      return { kind: "page", id: m[2]!, name: slug || "Notion page", ...(slug ? { slug } : {}), key: m[2]!, read: { page: m[2]! } };
    },
    keepId: (seg) => { const page = /^((?:[\w%.-]*-)?)([0-9a-f]{32})((?:#[0-9a-f]{32})?)$/.exec(seg); return page ? [page[1]!, page[2]!, page[3]!] : null; },
    tools: [{ name: "notion-fetch", args: (r) => ({ id: r.page }), own: (a) => { const id = str(a.id), page = /([0-9a-f]{32})(?:[?#].*)?$/.exec(/^https?:/i.test(id) ? id : id.replace(/-/g, ""))?.[1]; return page ? `notion:${page}` : null; } }],
    idFields: ["id", "url"],
    card: (data) => card(obj(data).title), // a page's status says nothing a reader needs
  },
  {
    id: "linear", label: "Linear", tickets: true, brand: "#5E6AD2", hosts: ["linear.app"], servers: ["linear"], connector: "claude.ai Linear", ownerLabel: "Assignee",
    parse: (u) => {
      const key = (u.seg[2] ?? "").toUpperCase();
      if (u.seg[1] !== "issue" || !KEY.test(key)) return null;
      return { kind: "ticket", id: key, key, read: { key }, ...(u.seg[3] ? { slug: spaced(u.seg[3]) } : {}) };
    },
    tools: [{ name: "get_issue", args: (r) => ({ id: r.key }), own: (a) => { const key = str(a.id).toUpperCase(); return KEY.test(key) ? `linear:${key}` : null; } }],
    idFields: ["identifier", "id"],
    card: (data) => { const d = obj(data); return card(d.title, str(d.status) || str(obj(d.state).name) || str(d.state), who(d.assignee)); },
  },
  // a post or reply drafted for X: the mark on its Sidekick card (docs/plans/sidekick-architecture.md 15.12)
  { id: "x", label: "X", hosts: ["x.com", "twitter.com"] },
  {
    id: "github", label: "GitHub", cli: ["gh"], hosts: ["github.com"], servers: ["github"],
    parse: (u) => {
      const [owner, name, what, n, sub, sha] = u.seg;
      if (!owner || !name || NOT_OWNER.has(owner) || !OWNER.test(owner) || !REPO.test(name)) return null;
      const repo = `${owner}/${name}`;
      const commit = (id: string): Parsed => ({ kind: "commit", id: id.slice(0, 7), repo, name: `${repo}@${id.slice(0, 7)}` });
      if (what === "commit" && SHA.test(n ?? "")) return commit(n!);
      if ((what === "pull" || what === "issues") && NUM.test(n ?? "")) {
        if (what === "pull" && sub === "commits" && SHA.test(sha ?? "")) return commit(sha!);
        const part = /^(discussion_r|issuecomment-|pullrequestreview-|diff-.*R\d)/.test(u.hash) ? "comment" : sub;
        return { kind: what === "pull" ? "pr" : "issue", id: n!, repo, name: `${repo}#${n}`, ...(part ? { part } : {}), key: `${repo}#${n}`.toLowerCase(), read: { owner, repo: name, number: n!, what } };
      }
      return { kind: "repo", id: repo, repo, name: repo, ...(what ? { slug: decode(u.seg.at(-1)!) } : {}) };
    },
    keepId: (seg, prev) => (COMMIT_AT.has(prev) && /^[0-9a-f]{7,40}(?:#[\w-]*)?$/.test(seg) ? ["", seg, ""] : null),
    // github-mcp-server README: pull_request_read / issue_read with method "get"; the older get_pull_request / get_issue are not listed
    tools: [gh("pull_request_read", "pull", "pullNumber"), gh("issue_read", "issues", "issue_number")],
    idFields: ["number"],
    card: (data) => {
      const d = obj(data), status = d.merged === true ? "Merged" : d.draft === true && d.state === "open" ? "Draft" : str(d.state).replace(/^./, (c) => c.toUpperCase());
      return card(d.title, status, who(d.user));
    },
  },
  // marks only: a tool row's logo, name and colour
  { id: "gitlab", label: "GitLab", brand: "#FC6D26", cli: ["glab"] },
  { id: "git", brand: "#F05032", cli: ["git"] },
  { id: "chrome", label: "Chrome", names: ["claude-in-chrome"], brand: "#4285F4", aliases: ["claudeinchrome", "chromedevtools", "googlechrome"] },
  { id: "posthog", label: "PostHog", brand: "#F9BD2B" },
  { id: "launchdarkly", label: "LaunchDarkly", brand: "#405BFF" },
  { id: "slack", brand: "#E01E5A" },
  { id: "google", brand: "#4285F4" },
  { id: "supabase", brand: "#3FCF8E", cli: ["supabase"] },
  { id: "sentry", brand: "#8D5494", cli: ["sentry-cli"] },
  { id: "playwright", brand: "#2EAD33", cli: ["playwright"] },
  { id: "xcode", brand: "#147EFB", cli: ["xcodebuild", "xcrun"] },
  { id: "telegram", brand: "#26A5E4" },
  {
    id: "claude", brand: "#D97757", prefixes: ["claude"], aliases: ["claudedocs", "claudecoderemote"], hosts: ["claude.ai"], placeholderTitles: ["Claude Artifact", "Claude"],
    // an artifact starts private: the address alone says only its id, so the chip shows the writer's words or a short id
    parse: (u) => (u.seg[0] === "artifact" && u.seg[1] && /^[\w-]{6,64}$/.test(u.seg[1]) ? { kind: "page", id: u.seg[1], name: `Artifact ${u.seg[1].slice(0, 6)}` } : null),
  },
  { id: "googlecalendar", brand: "#4285F4" },
  { id: "googledrive", brand: "#4285F4" },
  { id: "googlebigquery", brand: "#669DF6", aliases: ["googlecloudbigquery"] },
  { id: "homeassistant", brand: "#18BCF2" },
  { id: "turkishairlines", brand: "#C70A0C" },
  { id: "appstore", brand: "#0D96F6", aliases: ["asc"] },
];

// ---------- lookups ----------
const at = (pattern: string, host: string) => (pattern.startsWith("*.") ? host.endsWith(pattern.slice(1)) : host === pattern);
/** Every entry that owns this host (lower case, no `www.`), in registry order. */
export const providersAt = (host: string): ProviderDef[] => PROVIDERS.filter((p) => p.hosts?.some((h) => at(h, host)) || siteHosts.get(host) === p.id);
const siteHosts = new Map<string, string>(); // host -> provider id
/** The hosts of self-hosted sites, known only at run time (the service's settings; the page asks the service). Replaces the list. */
export function setSiteHosts(sites: readonly { host: string; provider: string }[]): void {
  siteHosts.clear();
  for (const s of sites) siteHosts.set(s.host, s.provider);
}
export const providerAt = (host: string): ProviderDef | null => providersAt(host)[0] ?? null;
/** True when `title` is only what the host's own provider puts on every page (a private page's stand-in), not a page title. */
export const placeholderTitle = (href: string, title: string): boolean => {
  const host = urlParts(href)?.host;
  return !!host && providersAt(host).some((p) => p.placeholderTitles?.some((t) => t.toLowerCase() === title.trim().toLowerCase()));
};
export const providerById = (id: string): ProviderDef | undefined => PROVIDERS.find((p) => p.id === id);

/** The provider a free text names: an address in it whose host is a provider's, else a whole word equal to a provider's label
 *  or one of its `names` (case as written: "X" is the site, "x" is a letter). Null when the text names none. */
export function providerNamedIn(text: string): ProviderDef | null {
  for (const m of text.matchAll(/https?:\/\/[^\s)>\]]+/g)) { const p = parseLink(m[0]).provider; if (p) return p; }
  const words = new Set(text.split(/[^\p{L}\p{N}_-]+/u).filter(Boolean));
  return PROVIDERS.find((p) => [p.label, ...(p.names ?? [])].some((n) => !!n && words.has(n))) ?? null;
}

/** An http(s) address in parts, or null. */
export function urlParts(href: string): UrlParts | null {
  const m = /^https?:\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(href.trim());
  if (!m) return null;
  const host = m[1]!.toLowerCase().replace(/^.*@/, "").replace(/:\d+$/, "").replace(/^www\./, ""), query = m[3] ?? "";
  const pair = (name: string) => query.split("&").find((kv) => kv === name || kv.startsWith(name + "="));
  return {
    href, host, seg: m[2]!.split("/").filter(Boolean), hash: decode(m[4] ?? ""),
    param: (name) => { const p = pair(name); return p && p.length > name.length ? decode(p.slice(name.length + 1)) : ""; },
    has: (name) => pair(name) !== undefined,
  };
}
/** The first provider of the address's host that reads it, with what it read; else the host's first provider (its logo). */
export function parseLink(href: string): { provider: ProviderDef | null; parsed: Parsed | null } {
  const u = urlParts(href);
  if (!u) return { provider: null, parsed: null };
  const owners = providersAt(u.host);
  for (const p of owners) { const parsed = p.parse?.(u) ?? null; if (parsed) return { provider: p, parsed }; }
  return { provider: owners[0] ?? null, parsed: null };
}

export const brandOf = (logo: string): string | undefined => PROVIDERS.find((p) => (p.logo ?? p.id) === logo)?.brand;
/** The logo file key a server key (connectorKey spelling) shows: the entry that lists it in `aliases`, else the one
 *  whose `prefixes` it starts with (every server Claude makes), else the key. */
export const logoOf = (key: string): string => {
  const p = PROVIDERS.find((e) => e.aliases?.includes(key)) ?? PROVIDERS.find((e) => e.prefixes?.some((x) => key.startsWith(x)));
  return p ? p.logo ?? p.id : key;
};
/** A server's display name when the registry has one for exactly this name. */
export const labelOf = (server: string): string | undefined => { const s = server.toLowerCase(); return PROVIDERS.find((p) => p.label && (p.id === s || p.names?.includes(s)))?.label; };
export const cliBrand = (command: string): string | undefined => { const p = PROVIDERS.find((e) => e.cli?.includes(command)); return p ? p.logo ?? p.id : undefined; };
export const assetHosts = (): string[] => PROVIDERS.flatMap((p) => p.assetHosts ?? []);
/** The hosts a person's picture may be kept from (the registry's `avatarHosts`). */
export const avatarHosts = (): string[] => PROVIDERS.flatMap((p) => p.avatarHosts ?? []);
