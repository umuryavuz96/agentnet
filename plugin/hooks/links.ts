// Links a chat shows that an MCP of a session can fill: which item an address names, the one read-only tool that fetches
// it, and the card (title, status, owner) in the answer. Pure: each provider is an entry of providers.ts. The plugin calls the tools, and the service
// reads the same rules to pick an agent for an address.
import { PROVIDERS, itemIn, parseLink, providerById, type Card, type ToolDef } from "./providers";
export type { Card, ToolDef } from "./providers";
/** A provider's id in the registry (providers.ts). */
export type Provider = string;
export interface ItemRef { provider: Provider; /** one per item, whatever form its address has */ key: string; id: Record<string, string> }
type Json = Record<string, unknown>;

/** A lookup that has no answer by then is given up. */
export const LOOKUP_MS = 3_000;
/** How long a card is used again before the item is read anew. */
export const KEEP_MS = 5 * 60_000;

// ---------- addresses ----------
/** The item an address names that an MCP can read, or null. */
export function itemOf(url: string): ItemRef | null {
  const { provider, parsed } = parseLink(url);
  return provider && parsed?.read && parsed.key ? { provider: provider.id, key: `${provider.id}:${parsed.key}`, id: parsed.read } : null;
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
/** Each provider's read tools, by id. */
export const TOOLS: Record<Provider, ToolDef[]> = Object.fromEntries(PROVIDERS.filter((p) => p.tools).map((p) => [p.id, p.tools!]));

/** Whose server this is, by its name in any spelling (`claude.ai Gmail`, `claude_ai_Gmail`, `plugin:figma:figma`). A server
 *  may read other providers too (`servedBy`). */
export function providerOfServer(name: string): Provider | null {
  const words = name.toLowerCase().split(/[^a-z0-9]+/);
  return PROVIDERS.find((p) => p.servers?.some((w) => words.includes(w)))?.id ?? null;
}
export const serves = (server: string, provider: Provider) => providerOfServer(server) === (providerById(provider)?.servedBy ?? provider);
/** The names the claude.ai connectors have, asked for even before the session has met them. */
export const CONNECTORS = PROVIDERS.flatMap((p) => (p.connector ? [p.connector] : []));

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
/** The data of an answer, for a tool's `lookup.patch`. */
export const cardData = dataOf;
/** The card of an answer: the general reader finds the item node (`want`: the item's read arguments), the provider reads its fields. */
export function cardOf(provider: Provider, result: unknown, want?: Record<string, string>): Card | null {
  const p = providerById(provider), data = dataOf(result);
  return data === null ? null : p?.card?.(itemIn(data, p.idFields, want)) ?? null;
}

/** The item and card of a read the agent made itself: only an allowlisted tool on a server of its kind. */
export function ownCall(tool: string, args: Json, result: unknown): { key: string; card: Card } | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(tool), kind = m ? providerOfServer(m[1]!) : null;
  if (!m || !kind) return null;
  for (const p of PROVIDERS.filter((e) => e.id === kind || e.servedBy === kind)) {
    const def = p.tools?.find((t) => t.name === m[2]);
    if (!def) continue;
    const found = cardOf(p.id, result), key = found ? def.own(args, dataOf(result)) : null;
    return key && found ? { key, card: found } : null;
  }
  return null;
}

/** True when a read failed (a thrown Error, or an `isError` answer) with the words its provider uses for "no such item". */
export function saysGone(provider: Provider, failed: unknown): boolean {
  const r = obj(failed), text = failed instanceof Error ? failed.message : r.isError === true && Array.isArray(r.content) ? r.content.map((b) => str(obj(b).text)).join(" ") : "";
  return !!providerById(provider)?.gone?.test(text);
}

/** Why a read gave no card, in a few words for a log line: the server's error text, or what the answer held. */
export function whyNot(result: unknown): string {
  const r = obj(result), text = Array.isArray(r.content) ? r.content.map((b) => str(obj(b).text)).join(" ") : typeof result === "string" ? result : "";
  const short = (t: string) => t.replace(/\s+/g, " ").trim().slice(0, 160);
  if (r.isError === true) return `error: ${short(text) || "no text"}`;
  const data = dataOf(result);
  return `no card in answer (${Array.isArray(data) ? "list" : typeof data === "object" && data ? `keys ${Object.keys(data).slice(0, 8).join(",")}` : typeof data}${text ? `: ${short(text)}` : ""})`;
}
