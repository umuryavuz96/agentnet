// The chat tabs of the main window, as pure state (agentnet-mac Sources/Chat ChatNav): tabs in the order they were
// opened, the one on screen, and the last few chats that stay built so a switch back is instant. Every function returns a
// new state.

/** How many chats stay built at once. */
export const KEEP_ALIVE = 3;

export interface Tabs {
  /** open tabs, in the order they were added */
  tabs: string[];
  /** the tab on screen, or null when no chat is open */
  open: string | null;
  /** built chats, oldest first; the open one is last */
  alive: string[];
}

export const noTabs = (): Tabs => ({ tabs: [], open: null, alive: [] });

/** Open a chat: adds its tab when new, puts it on screen, and keeps the KEEP_ALIVE chats used last. */
export function showTab(s: Tabs, agent: string): Tabs {
  if (s.open === agent) return s;
  return {
    tabs: s.tabs.includes(agent) ? s.tabs : [...s.tabs, agent],
    open: agent,
    alive: [...s.alive.filter((a) => a !== agent), agent].slice(-KEEP_ALIVE),
  };
}

/** Leave the chats without closing their tabs ("Back"). */
export const backFromTabs = (s: Tabs): Tabs => ({ ...s, open: null });

/** Close one tab. Closing the one on screen shows the tab that took its place (else the one before); none left: no chat. */
export function closeTab(s: Tabs, agent: string): Tabs {
  const i = s.tabs.indexOf(agent);
  if (i < 0) return s;
  const tabs = s.tabs.filter((a) => a !== agent), alive = s.alive.filter((a) => a !== agent);
  if (s.open !== agent) return { tabs, open: s.open, alive };
  if (!tabs.length) return noTabs();
  return showTab({ tabs, open: null, alive }, tabs[Math.min(i, tabs.length - 1)]!);
}

/** The built chats in the order the page draws them: the tab order, which no switch changes. `alive` is ordered by last
 *  use, and a browser puts a scroll list back at the top when its element is moved. */
export const built = (s: Tabs): string[] => s.tabs.filter((a) => s.alive.includes(a));

/** The live agents that have no tab yet: what "+" offers. */
export const addable = (s: Tabs, live: readonly string[]): string[] => live.filter((a) => !s.tabs.includes(a));

/** The word on a tab with open asks: "1 ask", "3 asks"; "" with none. */
export const askLabel = (n: number): string => (n > 0 ? `${n} ${n === 1 ? "ask" : "asks"}` : "");
