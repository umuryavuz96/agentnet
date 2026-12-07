// A link opened while signed out survives the sign-in: /login always lands on "/", so the address is kept until then.
const KEY = "agentnet.after-login", KEEP_MS = 10 * 60_000;
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function keepAddress(hash: string, store: Store = localStorage, now = Date.now()) {
  if (hash.length > 2) store.setItem(KEY, JSON.stringify({ hash, at: now }));
}
/** The kept address for a window that opened on the app's root, once; else null. */
export function keptAddress(hash: string, store: Store = localStorage, now = Date.now()): string | null {
  if (hash !== "" && hash !== "#" && hash !== "#/") return null;
  const raw = store.getItem(KEY);
  if (!raw) return null;
  store.removeItem(KEY);
  try { const k = JSON.parse(raw) as { hash: string; at: number }; return k.hash.startsWith("#/") && now - k.at < KEEP_MS ? k.hash : null; } catch { return null; }
}
