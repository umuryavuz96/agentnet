// Which app a hash opens. The web app is the only app; a chat's own window ("#/next/chat/<agent>", opened by the
// desktop app) is the one other thing a window can start as.
//   #/<page>?k=v      the page
//   #/old/<page>      the page too ("#/old/office" is the 3D office)
//   #/next/chat/<a>   a chat's own window
//   #/next/<page>     an old link: the matching "#/<page>"
// Imports only the router: nothing may read the address before it is rewritten.
import { PAGES, parseHash, pageQuery } from "./router";

export type App = "chat" | "old";
export interface Landing { app: App; hash: string }

const isUnder = (hash: string, prefix: string) => hash === prefix || [`${prefix}/`, `${prefix}?`].some((p) => hash.startsWith(p));
/** A window of its own: a chat's, or the Sidekick's. Both start the same small app (next/main.ts). */
const isChatWindow = (hash: string) => /^#\/next\/(chat\/[^/?]+|sidekick)(\?|$)/.test(hash);

/** `mode` is the app the window started in (startMode). */
export function landing(hash: string, _mode: App): Landing {
  if (isChatWindow(hash)) return { app: "chat", hash };
  if (!isUnder(hash, "#/next")) return { app: "old", hash };
  const [path, search] = hash.slice("#/next".length).split("?", 2);
  const name = path.split("/").filter(Boolean)[0] ?? "";
  const { query } = parseHash(`#/agents${search ? "?" + search : ""}`);
  return { app: "old", hash: `#/${(PAGES as readonly string[]).includes(name) ? name : "agents"}${pageQuery(query)}` };
}

/** The app of a window that starts on this hash. */
export const startMode = (hash: string): App => (isChatWindow(hash) ? "chat" : "old");
