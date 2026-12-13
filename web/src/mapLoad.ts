// What the Agents map shows over itself while it loads (components/MapState.vue): pure, so the rule is under test.
export type MapLoad = "loading" | "slow" | "down" | "empty" | "offline" | "none";
/** everLive: a stream frame came; waiting: the map has agents but has not drawn them yet; waited: ms since the page opened.
 *  The loading state lasts until the first draw, not until the first frame: a reload never shows an empty map (G956). */
export function mapLoad(s: { everLive: boolean; connected: boolean; count: number; waiting: boolean; waited: number }): MapLoad {
  if (!s.everLive) return s.waited > 30_000 ? "down" : s.waited > 15_000 ? "slow" : "loading";
  if (!s.connected) return "offline";
  if (!s.count) return "empty";
  if (s.waiting) return s.waited > 15_000 ? "slow" : "loading";
  return "none";
}
