import { ref } from "vue";
import { directorName } from "./director";

export const PAGES = ["agents", "reviews", "works", "usage", "scores", "trails", "lines", "search", "activity", "hooks", "routing", "brains", "library", "connections", "evals", "settings", "commit"] as const;
export type Page = (typeof PAGES)[number];
/** Pages that show only while the service offers them (their gates: pageGates.ts). Menus that cannot ask, such as the
 *  desktop app's Go menu, leave them out. */
export const GATED_PAGES = ["works", "commit"] as const satisfies readonly Page[];
export interface Route { page: Page; query: Record<string, string> }

/** The old screens' own prefix once the new screens are the default (landing.ts): "#/old/<page>". */
export const OLD_PREFIX = "#/old";

/** "#/old/<page>/<part>?q" → "#/<page>?q"; "#/old/office" is the 3D office. Any other hash is unchanged. */
function withoutOld(hash: string): string {
  const m = /^#\/old(?:\/([a-z]*)[a-z/]*)?(?:\?(.*))?$/.exec(hash);
  if (!m) return hash;
  const [, page = "", search = ""] = m;
  if (page === "office") return `#/agents?view=3d${search && `&${search}`}`;
  return `#/${page || "agents"}${search && `?${search}`}`;
}

/** The Sidekick's own window ("#/next/sidekick?q", next/SidekickWindow.vue). */
export const SIDEKICK_WINDOW = /^#\/next\/sidekick(?:\?(.*))?$/;
/** A chat's own window ("#/next/chat/<agent>?q", landing.ts): to the panel it is the agents page with that chat. */
const CHAT_WINDOW = /^#\/next\/chat\/([^/?]+)(?:\?(.*))?$/;

/** The page the owner was last on: where "#/pair?code=X" puts its sheet. */
let lastPage: Page = "agents";

/** "#/scores?x=1" → { page: "scores", query: { x: "1" } }. "", "#", "#/", an unknown page or a malformed hash → agents, {}.
 *  Aliases: "#/teams?team=t" → { page: "agents", query: { team: "t" } }; "#/personas" → brains (the persona page was replaced);
 *  "#/asks" and "#/waiting" (the retired Asks page) → the director's chat home, "#/agents?chat=<director>&work=home" (no `chat` until the director is known);
 *  "#/pair?code=X" (an app's pairing link) → the page the owner was on, with { pair: X } (the pairing sheet opens over it). */
export function parseHash(hash: string): Route {
  const s = SIDEKICK_WINDOW.exec(hash);
  if (s) return { page: "agents", query: Object.fromEntries(new URLSearchParams(s[1] ?? "")) };
  const w = CHAT_WINDOW.exec(hash);
  if (w) { try { return { page: "agents", query: { ...Object.fromEntries(new URLSearchParams(w[2] ?? "")), chat: decodeURIComponent(w[1]) } }; } catch { return { page: "agents", query: {} }; } }
  const m = /^#\/([a-z]+)(?:\?(.*))?$/.exec(withoutOld(hash));
  if (!m) return { page: "agents", query: {} };
  const query: Record<string, string> = {};
  try {
    for (const [k, v] of new URLSearchParams(m[2] ?? "")) query[k] = v;
  } catch { return { page: "agents", query: {} }; }
  if (m[1] === "pair" || (m[1] === "asks" && query.code)) return { page: lastPage, query: { pair: query.code ?? "" } };
  if (m[1] === "asks" || m[1] === "waiting") { const chat = directorName(); return { page: "agents", query: chat ? { chat, work: "home", scope: "all" } : { work: "home", scope: "all" } }; }
  const name = m[1] === "teams" ? "agents" : m[1] === "personas" ? "brains" : m[1];
  if (!(PAGES as readonly string[]).includes(name)) return { page: "agents", query: {} };
  lastPage = name as Page;
  return { page: name as Page, query };
}

/** The Sidekick pane's own parameters (works/panel.ts): a change of page keeps them, since every page shows the one pane. */
const PANE = ["work", "wtab", "wframe", "sk"];
export function carry(from: Route, to: Route): Route {
  if (from.page === to.page || !from.query.work || to.query.work) return to;
  const kept = Object.fromEntries(PANE.flatMap((k) => (from.query[k] ? [[k, from.query[k]!]] : [])));
  return { page: to.page, query: { ...to.query, ...kept } };
}

/** "?k=v&…" (keys in insertion order, values encodeURIComponent), or "". */
export function pageQuery(query: Record<string, string>): string {
  const q = Object.entries(query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  return q && "?" + q;
}

/** Inverse of parseHash. Under "#/old/" the address keeps that prefix, so a reload stays on the old screens. In a chat's
 *  own window the chat's address keeps its form too; another page's address leaves the window's chat. */
export function toHash(r: Route): string {
  const { chat, ...rest } = r.query;
  if (typeof location !== "undefined" && SIDEKICK_WINDOW.test(location.hash)) return `#/next/sidekick${pageQuery(r.query)}`;
  if (r.page === "agents" && chat && typeof location !== "undefined" && CHAT_WINDOW.test(location.hash)) return `#/next/chat/${encodeURIComponent(chat)}${pageQuery(rest)}`;
  const old = typeof location !== "undefined" && location.hash.startsWith(OLD_PREFIX + "/");
  return `${old ? OLD_PREFIX : "#"}/${r.page}${pageQuery(r.query)}`;
}

/** Reactive current route; follows hashchange. */
export const route = ref<Route>(typeof location === "undefined" ? { page: "agents", query: {} } : parseHash(location.hash));
if (typeof addEventListener !== "undefined") addEventListener("hashchange", () => {
  const to = parseHash(location.hash), next = carry(route.value, to);
  if (next !== to) history.replaceState(history.state, "", toHash(next));
  route.value = next;
});
