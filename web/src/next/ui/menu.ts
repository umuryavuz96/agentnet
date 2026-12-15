// Menu items for Menu.vue, a table's row menu and its header menu.
import type { IconName } from "../../ui/icons";
import type { Mark } from "../agents/agent";
export interface MenuItem {
  label: string; icon?: IconName; danger?: boolean; disabled?: boolean;
  /** a key hint at the right, e.g. "⌘." */
  keys?: string;
  /** a tick at the left (a column shown, a choice made) */
  checked?: boolean;
  /** a hairline above this item */
  sep?: boolean;
  /** a small label above this item (a group's name) */
  group?: string;
  /** a muted word at the right (a status) */
  hint?: string;
  /** the row of what is on screen: a quiet fill, no tick */
  current?: boolean;
  /** the maker's mark at the left (a runtime declares it) */
  mark?: Mark | null;
  /** the tool's logo at the left */
  tool?: string | null;
  run: () => void;
}
/** The next enabled item from i in direction d (wraps); -1 when none is enabled. */
export function stepItem(items: readonly MenuItem[], i: number, d: 1 | -1): number {
  const n = items.length;
  for (let k = 1; k <= n; k++) { const j = (((i + d * k) % n) + n) % n; if (!items[j].disabled) return j; }
  return -1;
}
