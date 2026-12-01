// Links a chat shows that an MCP of a session can fill: which item an address names, the one read-only tool that fetches
// it, and the card (title, status, owner) in the answer. Pure, no imports: the plugin calls the tools, and the service
// reads the same rules to pick an agent for an address.
export type Provider = "gmail" | "jira" | "confluence" | "figma" | "notion" | "linear" | "github";
export interface ItemRef { provider: Provider; /** one per item, whatever form its address has */ key: string; id: Record<string, string> }
export interface Card { title: string; status?: string; owner?: string }
/** `args`: what the tool is called with for an item (null: not this tool for this item). `own`: the item of a call the
 *  agent made itself, from its arguments and its answer (null: unknown). */
export interface ToolDef { name: string; args: (ref: ItemRef) => Record<string, unknown> | null; own: (args: Json, data: unknown) => string | null }
type Json = Record<string, unknown>;

/** A lookup that has no answer by then is given up. */
export const LOOKUP_MS = 3_000;
/** How long a card is used again before the item is read anew. */
export const KEEP_MS = 5 * 60_000;

// ---------- addresses ----------
const KEY = /^[A-Z][A-Z0-9]{1,9}-[1-9]\d{0,6}$/, HEX16 = /^[0-9a-f]{16}$/, GH_NAME = /^(?!\.\.?$)[\w.-]{1,100}$/;
const NOT_OWNER = new Set(["about", "apps", "collections", "enterprises", "events", "explore", "features", "login", "marketplace", "notifications", "orgs", "search", "settings", "sponsors", "topics", "trending", "users"]);
const ref = (provider: Provider, key: string, id: Record<string, string>): ItemRef => ({ provider, key: `${provider}:${key}`, id });
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** The item an address names, or null. */
export function itemOf(url: string): ItemRef | null {
  const m = /^https?:\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(url.trim());
  if (!m) return null;
  const host = m[1]!.toLowerCase().replace(/^www\./, ""), seg = m[2]!.split("/").filter(Boolean), query = m[3] ?? "", hash = decode(m[4] ?? "");
  const param = (name: string) => { const p = query.split("&").find((kv) => kv.startsWith(name + "=")); return p ? decode(p.slice(name.length + 1)) : ""; };
  if (host === "mail.google.com") {
    const last = hash.split("/").pop() ?? "", dec = /^thread-f:(\d{1,20})(?:\|.*)?$/.exec(last)?.[1];
    const thread = dec ? BigInt(dec).toString(16) : hash.includes("/") && HEX16.test(last) ? last : param("th");
    return HEX16.test(thread) ? ref("gmail", thread, { thread }) : null;
  }
  if (host.endsWith(".atlassian.net")) {
    if (seg[0] === "wiki") { const i = seg.indexOf("pages"), page = i < 0 ? "" : seg[i + 1] ?? ""; return /^\d{1,20}$/.test(page) ? ref("confluence", `${host}/${page}`, { host, page }) : null; }
    const key = seg[0] === "browse" && seg.length === 2 ? seg[1]! : param("selectedIssue") || (seg.at(-2) === "issues" ? seg.at(-1)! : "");
    return KEY.test(key) ? ref("jira", `${host}/${key}`, { host, key }) : null;
  }
  if (host === "figma.com") {
    const file = seg[1] ?? "";
    if (!/^(design|file|proto|board|slides)$/.test(seg[0] ?? "") || !/^[A-Za-z0-9]{1,64}$/.test(file)) return null;
    const node = /^(\d+)[-:](\d+)$/.exec(param("node-id")), at = node ? `${node[1]}:${node[2]}` : "0:1";
    return ref("figma", `${file}/${at}`, { file, node: at });
  }
  if (host === "notion.so" || host === "notion.com" || host === "app.notion.com" || host.endsWith(".notion.site")) {
    const page = /(?:^|-)([0-9a-f]{32})$/.exec(seg.at(-1) ?? "")?.[1];
    return page ? ref("notion", page, { page }) : null;
  }
  if (host === "linear.app") {
    const key = (seg[2] ?? "").toUpperCase();
    return seg[1] === "issue" && KEY.test(key) ? ref("linear", key, { key }) : null;
  }
  if (host === "github.com") {
    const [owner, repo, what, number] = seg;
    if (!owner || !repo || NOT_OWNER.has(owner) || !GH_NAME.test(owner) || !GH_NAME.test(repo) || (what !== "pull" && what !== "issues") || !/^[1-9]\d{0,6}$/.test(number ?? "")) return null;
    return ref("github", `${owner}/${repo}#${number}`.toLowerCase(), { owner, repo, number: number!, what });
  }
  return null;
}

const URLS = /https?:\/\/[^\s"'`<>()\[\]]+/gi;
/** The http(s) addresses in a text, without the punctuation that ends the sentence around them. */
export const linksIn = (text: string): string[] => [...text.matchAll(URLS)].map((m) => m[0].replace(/[.,;:!?*_]+$/, ""));

/** Finds the links of a reply while it streams. Each is said once, when what follows it has arrived. */
export function linkScan() {
  const said = new Set<string>();
  let tail = "", block = -1;
  const take = (t: string) => linksIn(t).filter((u) => !said.has(u) && said.add(u));
  const end = () => { const out = take(tail); tail = ""; return out; };
  return {
    text(index: number, piece: string): string[] {
      const before = index === block ? [] : end();
      block = index; tail += piece;
      let cut = tail.length;
      while (cut > 0 && !/\s/.test(tail[cut - 1]!)) cut--;
      const whole = tail.slice(0, cut); tail = tail.slice(cut);
      return [...before, ...take(whole)];
    },
    /** Something else than text arrived: the last link may be whole. The text stays, so a link that goes on is found too. */
    pause: (): string[] => take(tail),
    end,
  };
}

// ---------- the allowlist: read one item, nothing else ----------
const str = (v: unknown) => (typeof v === "string" ? v : "");
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
/** The site of an Atlassian call: its cloudId when that is a site address, else the one the answer links to. */
function site(args: Json, data: unknown): string | null {
  const given = str(args.cloudId).replace(/^https?:\/\//i, "").split("/")[0]!.toLowerCase();
  if (given.endsWith(".atlassian.net")) return given;
  return /https:\/\/([a-z0-9-]+\.atlassian\.net)\//i.exec(typeof data === "string" ? data : JSON.stringify(data) ?? "")?.[1]?.toLowerCase() ?? null;
}
const gh = (name: string, what: "pull" | "issues", numberKey: string, method: boolean): ToolDef => ({
  name,
  args: (r) => (r.id.what === what ? { ...(method ? { method: "get" } : {}), owner: r.id.owner, repo: r.id.repo, [numberKey]: Number(r.id.number) } : null),
  own: (a) => ((!method || a.method === "get") && str(a.owner) && str(a.repo) && Number(a[numberKey]) > 0 ? `github:${str(a.owner)}/${str(a.repo)}#${Number(a[numberKey])}`.toLowerCase() : null),
});
export const TOOLS: Record<Provider, ToolDef[]> = {
  gmail: [{ name: "get_thread", args: (r) => ({ threadId: r.id.thread, messageFormat: "MINIMAL" }), own: (a) => (HEX16.test(str(a.threadId)) ? `gmail:${str(a.threadId)}` : null) }],
  jira: [{ name: "getJiraIssue", args: (r) => ({ cloudId: r.id.host, issueIdOrKey: r.id.key }), own: (a, d) => { const host = site(a, d), key = str(a.issueIdOrKey).toUpperCase(); return host && KEY.test(key) ? `jira:${host}/${key}` : null; } }],
  confluence: [{ name: "getConfluencePage", args: (r) => ({ cloudId: r.id.host, pageId: r.id.page }), own: (a, d) => { const host = site(a, d), page = String(a.pageId ?? ""); return host && /^\d+$/.test(page) ? `confluence:${host}/${page}` : null; } }],
  figma: [{ name: "get_metadata", args: (r) => ({ fileKey: r.id.file, nodeId: r.id.node }), own: (a) => (str(a.fileKey) && str(a.nodeId) ? `figma:${str(a.fileKey)}/${str(a.nodeId).replace("-", ":")}` : null) }],
  notion: [{ name: "notion-fetch", args: (r) => ({ id: r.id.page }), own: (a) => { const id = str(a.id), page = /([0-9a-f]{32})(?:[?#].*)?$/.exec(/^https?:/i.test(id) ? id : id.replace(/-/g, ""))?.[1]; return page ? `notion:${page}` : null; } }],
  linear: [{ name: "get_issue", args: (r) => ({ id: r.id.key }), own: (a) => { const key = str(a.id).toUpperCase(); return KEY.test(key) ? `linear:${key}` : null; } }],
  // two spellings of the GitHub server's tools: the current one first
  github: [gh("pull_request_read", "pull", "pullNumber", true), gh("issue_read", "issues", "issue_number", true), gh("get_pull_request", "pull", "pull_number", false), gh("get_issue", "issues", "issue_number", false)],
};

/** Whose server this is, by its name in any spelling (`claude.ai Gmail`, `claude_ai_Gmail`, `plugin:figma:figma`). Jira's
 *  server answers Confluence too. */
export function providerOfServer(name: string): Provider | null {
  const words = name.toLowerCase().split(/[^a-z0-9]+/);
  if (words.includes("atlassian") || words.includes("jira")) return "jira";
  return (["gmail", "figma", "notion", "linear", "github"] as const).find((p) => words.includes(p)) ?? null;
}
export const serves = (server: string, provider: Provider) => providerOfServer(server) === (provider === "confluence" ? "jira" : provider);
/** The names the claude.ai connectors have, asked for even before the session has met them. */
export const CONNECTORS = ["claude.ai Gmail", "claude.ai Atlassian", "claude.ai Figma", "claude.ai Notion", "claude.ai Linear"];

// ---------- answers ----------
/** The data inside an MCP answer: its structured content, else the JSON of its text, else the text. Null when it failed. */
function dataOf(result: unknown): unknown {
  const parse = (t: string): unknown => { try { return JSON.parse(t); } catch { return t; } };
  if (typeof result === "string") return parse(result);
  if (Array.isArray(result)) return parse(result.map((b) => str(obj(b).text)).join(""));
  const r = obj(result);
  if (r.isError === true) return null;
  if (r.structuredContent && typeof r.structuredContent === "object") return r.structuredContent;
  return Array.isArray(r.content) ? dataOf(r.content) : r;
}
const clean = (v: unknown, max: number) => str(v).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const who = (v: unknown) => (typeof v === "string" ? v : str(obj(v).displayName) || str(obj(v).name) || str(obj(v).login));
const card = (title: unknown, status?: unknown, owner?: unknown): Card | null => {
  const t = clean(title, 200), s = clean(status, 40), o = clean(owner, 80);
  return t ? { title: t, ...(s ? { status: s } : {}), ...(o ? { owner: o } : {}) } : null;
};

export function cardOf(provider: Provider, result: unknown): Card | null {
  const data = dataOf(result), d = obj(data);
  if (provider === "figma") {
    const name = typeof data === "string" ? /\bname="([^"]*)"/.exec(data)?.[1]?.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => NAMED[e]!) : d.name;
    return card(name);
  }
  if (provider === "gmail") {
    const messages = (Array.isArray(d.messages) ? d.messages : []).map(obj);
    return card(messages[0]?.subject, messages.some((m) => Array.isArray(m.labelIds) && m.labelIds.includes("UNREAD")) ? "Unread" : "", messages[0]?.sender);
  }
  if (provider === "jira") { const f = obj(d.fields); return card(f.summary, obj(f.status).name, who(f.assignee)); }
  if (provider === "github") {
    const status = d.merged === true ? "Merged" : d.draft === true && d.state === "open" ? "Draft" : str(d.state).replace(/^./, (c) => c.toUpperCase());
    return card(d.title, status, who(d.user));
  }
  if (provider === "linear") return card(d.title, str(d.status) || str(obj(d.state).name) || str(d.state), who(d.assignee));
  return card(d.title); // a Confluence or Notion page: its status says nothing a reader needs
}

/** The item and card of a read the agent made itself: only an allowlisted tool on a server of its kind. */
export function ownCall(tool: string, args: Json, result: unknown): { key: string; card: Card } | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(tool), kind = m ? providerOfServer(m[1]!) : null;
  if (!m || !kind) return null;
  for (const provider of kind === "jira" ? (["jira", "confluence"] as const) : [kind]) {
    const def = TOOLS[provider].find((t) => t.name === m[2]);
    if (!def) continue;
    const found = cardOf(provider, result), key = found ? def.own(args, dataOf(result)) : null;
    return key && found ? { key, card: found } : null;
  }
  return null;
}
