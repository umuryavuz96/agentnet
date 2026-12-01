// Routes of the new screens. Their addresses live under "#/next/"; a plain "#/<page>" link is rewritten to that form
// before this module loads and on every later change (landing.ts, main.ts).
//   #/next/<page>?k=v          a page in the main window (the Mac app's Page enum, router.ts PAGES)
//   #/next/chat/<agent>        the chat-only window (part D: window.open, one window name per agent)
// Anything else under #/next falls back to the Agents page.
import { ref } from "vue";
import { PAGES, type Page } from "../router";

export type NextRoute =
  | { kind: "page"; page: Page; query: Record<string, string> }
  | { kind: "chat"; agent: string; query: Record<string, string> };

export const NEXT_PREFIX = "#/next";

/** True when a hash belongs to the new screens. */
export const isNextHash = (hash: string) => hash === NEXT_PREFIX || hash.startsWith(NEXT_PREFIX + "/") || hash.startsWith(NEXT_PREFIX + "?");

function readQuery(s: string | undefined): Record<string, string> | null {
  const q: Record<string, string> = {};
  try { for (const [k, v] of new URLSearchParams(s ?? "")) q[k] = v; } catch { return null; }
  return q;
}

export function parseNext(hash: string): NextRoute {
  const home: NextRoute = { kind: "page", page: "agents", query: {} };
  if (!isNextHash(hash)) return home;
  const [path, search] = hash.slice(NEXT_PREFIX.length).split("?", 2);
  const query = readQuery(search);
  if (!query) return home;
  const parts = path.split("/").filter(Boolean);
  if (parts[0] === "chat" && parts.length === 2) {
    let agent = "";
    try { agent = decodeURIComponent(parts[1]); } catch { return home; }
    return agent ? { kind: "chat", agent, query } : home;
  }
  if (parts.length === 1 && (PAGES as readonly string[]).includes(parts[0])) return { kind: "page", page: parts[0] as Page, query };
  return home;
}

export function nextHash(r: NextRoute): string {
  const q = Object.entries(r.query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  const path = r.kind === "chat" ? `/chat/${encodeURIComponent(r.agent)}` : `/${r.page}`;
  return NEXT_PREFIX + path + (q ? "?" + q : "");
}

/** The hash of a page of the new screens, for links: pageHash("usage") is "#/next/usage". */
export const pageHash = (page: Page, query: Record<string, string> = {}) => nextHash({ kind: "page", page, query });

export const nextRoute = ref<NextRoute>(typeof location === "undefined" ? { kind: "page", page: "agents", query: {} } : parseNext(location.hash));
if (typeof addEventListener !== "undefined") addEventListener("hashchange", () => { if (isNextHash(location.hash)) nextRoute.value = parseNext(location.hash); });

export function go(page: Page, query: Record<string, string> = {}) { location.hash = pageHash(page, query); }
