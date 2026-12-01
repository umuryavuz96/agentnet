// Which app a hash opens (docs/desktop-next/H-switch-over.md). The old screens are the default, in a browser, on a phone,
// in embed mode and in the desktop app. The new screens are under "#/next/<page>".
//   #/<page>?k=v      the old page
//   #/old/<page>      the old page too ("#/old/office" is the 3D office)
//   #/next/...        the new screens; also a chat's own window ("#/next/chat/<agent>")
// A window that started on a new screen reads a later plain link as the new page, except for what only the old screens
// can show.
// Imports only the old router: the new router must not read the address before it is rewritten.
import { OLD_PREFIX, parseHash, pageQuery } from "./router";

export type App = "next" | "old";
export interface Landing { app: App; hash: string }

const isUnder = (hash: string, prefix: string) => hash === prefix || [`${prefix}/`, `${prefix}?`].some((p) => hash.startsWith(p));

/** Links only the old screens can show: pairing approval, the 3D office and the director's "Setup again". */
function oldOnly(raw: string): boolean {
  const { page, query } = parseHash(raw);
  return /^#\/pair(\?|$)/.test(raw) || (page === "asks" && !!query.code) || (page === "agents" && (query.view === "3d" || query.setup === "1"));
}

/** `mode` is the app the window started in (startMode). */
export function landing(hash: string, mode: App): Landing {
  if (isUnder(hash, "#/next")) return { app: "next", hash };
  if (mode === "old" || isUnder(hash, OLD_PREFIX) || oldOnly(hash)) return { app: "old", hash };
  const { page, query } = parseHash(hash);
  return { app: "next", hash: `#/next/${page}${pageQuery(query)}` };
}

/** The app of a window that starts on this hash. */
export const startMode = (hash: string): App => (isUnder(hash, "#/next") ? "next" : "old");
